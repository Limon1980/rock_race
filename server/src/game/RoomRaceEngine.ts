import { performance } from 'node:perf_hooks';
import type {
  Car,
  CarClassId,
  CarSnapshot,
  ControlState,
  OnlineRaceEvent,
  OnlineRaceInit,
  OnlineRaceResultEntry,
  ProjectileSnapshot,
  RaceSessionState,
  RaceSnapshot,
  RoomPhase,
  ServerWsMessage,
  Track,
  Vec2,
  Vec3,
} from '../../../src/types/index.ts';
import { calculateStartingAmmo } from '../../../src/core/StatCalculator.ts';
import {
  buildRaceResults,
  initRaceProgress,
  updateRaceProgress,
} from '../../../src/core/RaceProgress.ts';
import { getPlanetByIndex } from '../../../src/tracks/planets.ts';
import { createTrackForPlanet } from '../../../src/tracks/trackCatalog.ts';
import { stepCarPhysics } from '../../../src/physics/carPhysics.ts';
import { resolveCarCollisions } from '../../../src/physics/carCollisions.ts';
import {
  applyWallSpikeDamagePure,
  tryDropMinePure,
  tryFireMissilePure,
  updateCarTimersAndRespawnPure,
  updateProjectilesPure,
} from '../../../src/physics/combatSim.ts';
import {
  createPickupsForTrack,
  respawnPickupsForLap,
  updatePickupsPure,
} from '../../../src/physics/pickupSim.ts';
import { createCar } from '../../../src/entities/CarFactory.ts';
import { BotAIController } from '../../../src/entities/botAI.ts';
import type {
  OnlineRacePlayerResultInput,
  PlayerRepository,
} from '../db/repository.ts';
import type { Room } from '../rooms/Room.ts';

const FIXED_DT = 1 / 60;
const FIXED_DT_MS = 1000 / 60;
const MAX_ACCUM_DT = 0.05;
const SNAPSHOT_EVERY_TICKS = 3; // 60 Гц / 3 = 20 Гц
const START_COUNTDOWN_SEC = 3.0;
const FINISH_GRACE_SEC = 15.0;
const HARD_RACE_TIMEOUT_SEC = 240.0;

const COAST_CONTROLS: ControlState = {
  accelerate: false,
  brake: false,
  turnLeft: false,
  turnRight: false,
  fireMissile: false,
  dropMine: false,
  useNitro: false,
  jump: false,
};

interface PlayerInputBuffer {
  lastSeq: number;
  lastAppliedSeq: number;
  continuous: {
    accelerate: boolean;
    brake: boolean;
    turnLeft: boolean;
    turnRight: boolean;
  };
  latched: {
    fireMissile: boolean;
    dropMine: boolean;
    useNitro: boolean;
    jump: boolean;
  };
}

export interface RoomRaceEngineOptions {
  room: Room;
  roster: OnlineRaceInit['cars'];
  repo: PlayerRepository;
  broadcast: (msg: ServerWsMessage) => void;
  sendToPlayer: (playerId: number, msg: ServerWsMessage) => void;
  onPhaseChanged?: (phase: RoomPhase) => void;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundVec2(v: Vec2): Vec2 {
  return { x: round1(v.x), y: round1(v.y) };
}

function roundVec3(v: Vec3): Vec3 {
  return { x: round1(v.x), y: round1(v.y), z: round1(v.z) };
}

/**
 * Авторитетный серверный движок онлайн-заезда для одной комнаты.
 * Работает на фиксированном шаге 60 Гц, переиспользует чистую физику из /src/,
 * рассылает компактные снапшоты 20 Гц и дискретные события, фиксирует итоги в БД.
 */
export class RoomRaceEngine {
  private readonly room: Room;
  private readonly roster: OnlineRaceInit['cars'];
  private readonly repo: PlayerRepository;
  private readonly broadcast: (msg: ServerWsMessage) => void;
  private readonly sendToPlayer: (playerId: number, msg: ServerWsMessage) => void;
  private readonly onPhaseChanged?: (phase: RoomPhase) => void;

  private readonly track: Track;
  private readonly race: RaceSessionState;
  private readonly botAI: BotAIController;
  private readonly playerIdByCarId = new Map<string, number>();
  private readonly rosterByCarId = new Map<string, OnlineRaceInit['cars'][number]>();
  private readonly inputsByPlayerId = new Map<number, PlayerInputBuffer>();
  private readonly pendingEvents: OnlineRaceEvent[] = [];
  private readonly prevPositions = new Map<string, Vec2>();

  private timerHandle: NodeJS.Timeout | null = null;
  private raceStartWallMs = 0;
  private lastMonoTimeMs = 0;
  private nextTickTargetMs = 0;
  private accumulator = 0;
  private tick = 0;
  private nextProjectileSeq = 1;
  private lastCountdownDigit = Math.ceil(START_COUNTDOWN_SEC);
  private finishGraceTimer: number | null = null;
  private stopped = false;
  private finishing = false;

  constructor(options: RoomRaceEngineOptions) {
    this.room = options.room;
    this.roster = options.roster;
    this.repo = options.repo;
    this.broadcast = options.broadcast;
    this.sendToPlayer = options.sendToPlayer;
    this.onPhaseChanged = options.onPhaseChanged;

    const planet = getPlanetByIndex(this.room.planetIndex);
    this.track = createTrackForPlanet(this.room.planetIndex, this.room.trackIndex);
    this.botAI = new BotAIController({ difficulty: planet.botSkill });

    const cars: Car[] = this.roster.map((entry, gridIndex) => {
      this.rosterByCarId.set(entry.id, entry);
      const member = entry.playerId !== null ? this.room.getMember(entry.playerId) : null;
      const startingAmmo = member ? calculateStartingAmmo(member.profile.ammoStock) : undefined;

      if (entry.playerId !== null && !entry.isBot) {
        this.playerIdByCarId.set(entry.id, entry.playerId);
        this.inputsByPlayerId.set(entry.playerId, {
          lastSeq: 0,
          lastAppliedSeq: 0,
          continuous: {
            accelerate: false,
            brake: false,
            turnLeft: false,
            turnRight: false,
          },
          latched: {
            fireMissile: false,
            dropMine: false,
            useNitro: false,
            jump: false,
          },
        });
      }

      return createCar(this.track, {
        id: entry.id,
        name: entry.name,
        isPlayer: !entry.isBot,
        heroId: entry.heroId,
        classId: entry.classId,
        color: entry.color,
        gridIndex,
        ammo: startingAmmo,
        statsOverride: entry.stats,
      });
    });

    initRaceProgress(cars, this.track);

    this.race = {
      track: this.track,
      cars,
      projectiles: [],
      pickups: createPickupsForTrack(this.track),
      particles: [],
      elapsedTime: 0,
      countdownTimer: START_COUNTDOWN_SEC,
      announcer: null,
      cameraPos: { x: 0, y: 0 },
      screenShake: 0,
      isPaused: false,
      finishDelayTimer: null,
      results: null,
    };
  }

  /**
   * Запускает авторитетный цикл симуляции 60 Гц с самокорректирующимся планировщиком без дрейфа.
   */
  public start(): void {
    if (this.timerHandle !== null || this.stopped) {
      return;
    }

    this.raceStartWallMs = Date.now();
    this.lastMonoTimeMs = performance.now();
    this.nextTickTargetMs = this.lastMonoTimeMs + FIXED_DT_MS;
    this.accumulator = 0;

    // Отправляем стартовый снапшот и первый сигнал отсчёта "3"
    this.broadcast({
      type: 'race_snapshot',
      snapshot: this.buildSnapshot(),
    });
    this.broadcast({
      type: 'race_events',
      events: [{ kind: 'countdown_tick', digit: 3 }],
    });

    this.scheduleNextTick();
  }

  /**
   * Безопасно останавливает таймеры симуляции (при финише или уничтожении комнаты).
   */
  public stop(): void {
    this.stopped = true;
    if (this.timerHandle !== null) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private scheduleNextTick(): void {
    if (this.stopped || this.finishing) {
      return;
    }
    const nowMono = performance.now();
    const delayMs = Math.max(1, Math.round(this.nextTickTargetMs - nowMono));
    this.timerHandle = setTimeout(() => {
      this.timerHandle = null;
      this.onIntervalTick();
    }, delayMs);
    this.timerHandle.unref();
  }

  /**
   * Принимает пакет управления от живого игрока с защёлкой одиночных команд.
   */
  public applyPlayerInput(playerId: number, seq: number, controls: ControlState): void {
    if (this.stopped || this.finishing) {
      return;
    }
    const slot = this.inputsByPlayerId.get(playerId);
    if (!slot) {
      return;
    }
    // Отбрасываем устаревшие пакеты при переупорядочивании
    if (seq <= slot.lastSeq) {
      return;
    }
    slot.lastSeq = seq;
    slot.continuous.accelerate = controls.accelerate;
    slot.continuous.brake = controls.brake;
    slot.continuous.turnLeft = controls.turnLeft;
    slot.continuous.turnRight = controls.turnRight;

    // Одиночные команды защёлкиваются и будут потреблены ровно 1 раз на ближайшем тике 60 Гц
    if (controls.fireMissile) {
      slot.latched.fireMissile = true;
    }
    if (controls.dropMine) {
      slot.latched.dropMine = true;
    }
    if (controls.useNitro) {
      slot.latched.useNitro = true;
    }
    if (controls.jump) {
      slot.latched.jump = true;
    }
  }

  private onIntervalTick(): void {
    if (this.stopped || this.finishing) {
      return;
    }

    const nowMono = performance.now();
    const rawDelta = Math.max(0, (nowMono - this.lastMonoTimeMs) / 1000);
    this.lastMonoTimeMs = nowMono;

    // Ограничение dt <= 0.05 с для защиты от «спирали смерти» и сдвиг базовой метки при паузе event loop
    const clampedDelta = Math.min(rawDelta, MAX_ACCUM_DT);
    if (rawDelta > clampedDelta) {
      this.raceStartWallMs += (rawDelta - clampedDelta) * 1000;
    }
    this.accumulator += clampedDelta;

    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 4 && !this.stopped && !this.finishing) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps += 1;
    }

    // Планируем следующий тик точно к оставшемуся долю шага 16.667 мс без накопления дрейфа
    const remainingMs = Math.max(1, FIXED_DT_MS - this.accumulator * 1000);
    this.nextTickTargetMs = performance.now() + remainingMs;
    this.scheduleNextTick();
  }

  private stepFixed(dt: number): void {
    this.tick += 1;

    // Фаза стартового отсчёта 3..2..1..GO!
    if (this.race.countdownTimer > 0) {
      this.race.countdownTimer = Math.max(0, this.race.countdownTimer - dt);
      const currentDigit = Math.ceil(this.race.countdownTimer);
      if (currentDigit > 0 && currentDigit < this.lastCountdownDigit) {
        this.lastCountdownDigit = currentDigit;
        this.pendingEvents.push({
          kind: 'countdown_tick',
          digit: currentDigit as 3 | 2 | 1,
        });
      }

      if (this.race.countdownTimer <= 0) {
        this.room.phase = 'racing';
        this.onPhaseChanged?.('racing');
        this.pendingEvents.push({ kind: 'countdown_tick', digit: 0 });
        // Очищаем случайные нажатия, сделанные до старта GO!
        for (const slot of this.inputsByPlayerId.values()) {
          slot.latched.fireMissile = false;
          slot.latched.dropMine = false;
          slot.latched.useNitro = false;
          slot.latched.jump = false;
        }
      }

      this.flushNetworkTick();
      return;
    }

    this.race.elapsedTime += dt;

    // 1. Обновление всех 4 машин (таймеры, респавн, ввод/ИИ, физика 2.5D, оружие)
    const prevPositions = this.prevPositions;
    prevPositions.clear();
    for (const car of this.race.cars) {
      const respawned = updateCarTimersAndRespawnPure(car, this.track, dt);
      if (respawned) {
        this.pendingEvents.push({ kind: 'car_respawned', carId: car.id });
      }

      // Позиция ДО шага физики и ПОСЛЕ респавна для точного створа чекпоинтов
      prevPositions.set(car.id, { x: car.pos.x, y: car.pos.y });

      if (car.isDestroyed) {
        continue;
      }

      const controls = this.resolveControlsForCar(car, dt);
      const phys = stepCarPhysics(car, controls, this.track, dt);

      if (phys.nitroActivated) {
        this.pendingEvents.push({ kind: 'car_nitro', carId: car.id });
      }
      if (phys.jumped || phys.rampLaunch) {
        this.pendingEvents.push({
          kind: 'car_jump',
          carId: car.id,
          isRamp: Boolean(phys.rampLaunch && !phys.jumped),
        });
      }

      if (controls.fireMissile) {
        const res = tryFireMissilePure(car, this.race.projectiles, this.nextProjectileId);
        if (res === 'fired') {
          this.pendingEvents.push({ kind: 'car_fired_missile', carId: car.id });
        }
      }

      if (controls.dropMine) {
        const res = tryDropMinePure(car, this.track, this.race.projectiles, this.nextProjectileId);
        if (res === 'fired') {
          this.pendingEvents.push({ kind: 'car_dropped_mine', carId: car.id });
        }
      }

      if (phys.wallHit) {
        const spike = applyWallSpikeDamagePure(car, phys.wallHitSpeed);
        if (phys.wallHitPos && phys.wallHitNormal && (phys.wallHitSpeed > 85 || spike.damaged)) {
          this.pendingEvents.push({
            kind: 'wall_hit',
            carId: car.id,
            speed: round1(phys.wallHitSpeed),
            pos: roundVec3(phys.wallHitPos),
            normal: roundVec2(phys.wallHitNormal),
            destroyed: spike.destroyed,
            damage: spike.amount,
          });
        }
      }
    }

    // 2. Столкновения машина-с-машиной
    const collisions = resolveCarCollisions(this.race.cars);
    for (const col of collisions) {
      if (col.impactSpeed > 55) {
        this.pendingEvents.push({
          kind: 'car_collision',
          carAId: col.carAId,
          carBId: col.carBId,
          impactSpeed: round1(col.impactSpeed),
          pos: roundVec3(col.contactPos),
          normal: roundVec2(col.normal),
        });
      }
    }

    // 3. Обновление ракет и мин
    const hits = updateProjectilesPure(this.race.cars, this.race.projectiles, this.track, dt);
    for (const hit of hits) {
      this.pendingEvents.push({
        kind: 'projectile_hit',
        projKind: hit.kind,
        attackerCarId: hit.attackerCarId,
        targetCarId: hit.targetCarId,
        pos: roundVec3(hit.pos),
        targetDestroyed: hit.targetDestroyed,
      });
    }

    // 4. Подбор пикапов ($ и ремонт)
    const picked = updatePickupsPure(this.race.cars, this.race.pickups, this.track);
    for (const ev of picked) {
      this.pendingEvents.push({
        kind: 'pickup_collected',
        carId: ev.carId,
        pickupKind: ev.kind,
        pos: roundVec2(ev.pos),
        groundZ: round1(ev.groundZ),
      });
    }

    // 5. Трекинг чекпоинтов, кругов, рангов 1ST..4TH и финиша
    const prog = updateRaceProgress(this.race, prevPositions);
    if (prog.lapCompleted.length > 0) {
      respawnPickupsForLap(this.race.pickups, prog.highestLapReached);
      for (const lapEv of prog.lapCompleted) {
        this.pendingEvents.push({
          kind: 'lap_completed',
          carId: lapEv.car.id,
          newLap: lapEv.newLap,
          isFinalLap: lapEv.isFinalLap,
        });
      }
    }

    if (prog.newLeader) {
      this.pendingEvents.push({
        kind: 'lead_changed',
        carId: prog.newLeader.id,
        name: prog.newLeader.name,
      });
    }

    for (const finishedCar of prog.carsFinished) {
      // Защита финишировавшей машины от взрыва во время выката
      finishedCar.invulnerableTimer = Math.max(finishedCar.invulnerableTimer, FINISH_GRACE_SEC + 2);
      this.pendingEvents.push({
        kind: 'car_finished',
        carId: finishedCar.id,
        rank: finishedCar.rank,
        finishTime: round2(finishedCar.finishTime ?? this.race.elapsedTime),
      });
    }

    // 6. Проверка условий завершения онлайн-гонки
    if (this.checkRaceCompletion(dt)) {
      this.flushNetworkTick(true);
      void this.finishRace();
      return;
    }

    this.flushNetworkTick();
  }

  private resolveControlsForCar(car: Car, dt: number): ControlState {
    if (car.finished) {
      return COAST_CONTROLS;
    }

    const playerId = this.playerIdByCarId.get(car.id);
    if (playerId === undefined) {
      return this.botAI.computeControls(car, this.race, dt);
    }

    // Если живой игрок отключился посреди заезда — передаём управление BotAI
    const member = this.room.getMember(playerId);
    if (!member || !member.connected) {
      return this.botAI.computeControls(car, this.race, dt);
    }

    const slot = this.inputsByPlayerId.get(playerId);
    if (!slot) {
      return COAST_CONTROLS;
    }

    slot.lastAppliedSeq = slot.lastSeq;

    const controls: ControlState = {
      accelerate: slot.continuous.accelerate,
      brake: slot.continuous.brake,
      turnLeft: slot.continuous.turnLeft,
      turnRight: slot.continuous.turnRight,
      fireMissile: slot.latched.fireMissile,
      dropMine: slot.latched.dropMine,
      useNitro: slot.latched.useNitro,
      jump: slot.latched.jump,
    };

    // Потребляем защёлкнутые одиночные команды ровно один раз
    slot.latched.fireMissile = false;
    slot.latched.dropMine = false;
    slot.latched.useNitro = false;
    slot.latched.jump = false;

    return controls;
  }

  private checkRaceCompletion(dt: number): boolean {
    const humanCars: Car[] = [];
    const connectedHumanCars: Car[] = [];

    for (const car of this.race.cars) {
      const playerId = this.playerIdByCarId.get(car.id);
      if (playerId !== undefined) {
        humanCars.push(car);
        const member = this.room.getMember(playerId);
        if (member && member.connected) {
          connectedHumanCars.push(car);
        }
      }
    }

    // Если хоть один живой игрок финишировал — запускаем 15-секундный таймер ожидания остальных
    if (this.finishGraceTimer === null && humanCars.some((c) => c.finished)) {
      this.finishGraceTimer = FINISH_GRACE_SEC;
    }

    if (this.finishGraceTimer !== null) {
      this.finishGraceTimer = Math.max(0, this.finishGraceTimer - dt);
    }

    const allConnectedFinished =
      connectedHumanCars.length > 0 && connectedHumanCars.every((c) => c.finished);
    const graceExpired = this.finishGraceTimer !== null && this.finishGraceTimer <= 0;
    const hardTimeout = this.race.elapsedTime >= HARD_RACE_TIMEOUT_SEC;

    return allConnectedFinished || graceExpired || hardTimeout;
  }

  private flushNetworkTick(force = false): void {
    if (!force && this.tick % SNAPSHOT_EVERY_TICKS !== 0) {
      return;
    }

    this.broadcast({
      type: 'race_snapshot',
      snapshot: this.buildSnapshot(),
    });

    if (this.pendingEvents.length > 0) {
      const batch = this.pendingEvents.splice(0, this.pendingEvents.length);
      this.broadcast({
        type: 'race_events',
        events: batch,
      });
    }
  }

  private buildSnapshot(): RaceSnapshot {
    const cars: CarSnapshot[] = this.race.cars.map((car) => {
      const playerId = this.playerIdByCarId.get(car.id);
      const inputSlot = playerId !== undefined ? this.inputsByPlayerId.get(playerId) : undefined;
      return {
        id: car.id,
        x: round1(car.pos.x),
        y: round1(car.pos.y),
        z: round1(car.pos.z),
        vx: round1(car.vel.x),
        vy: round1(car.vel.y),
        vz: round1(car.vel.z),
        angle: round3(car.angle),
        pitch: round3(car.pitch),
        groundZ: round1(car.groundZ),
        isAirborne: car.isAirborne,
        hp: Math.round(car.hp),
        nitroTimer: round2(car.nitroTimer),
        fireCooldown: round2(car.fireCooldown),
        invulnerableTimer: round2(car.invulnerableTimer),
        respawnTimer: round2(car.respawnTimer),
        isDestroyed: car.isDestroyed,
        lap: car.lap,
        nextCheckpointIndex: car.nextCheckpointIndex,
        rank: car.rank,
        finished: car.finished,
        finishTime: car.finishTime !== null ? round2(car.finishTime) : null,
        kills: car.kills,
        moneyCollected: Math.round(car.moneyCollected),
        ammo: {
          missiles: car.ammo.missiles,
          mines: car.ammo.mines,
          nitro: car.ammo.nitro,
          jumps: car.ammo.jumps,
        },
        ...(inputSlot !== undefined ? { lastInputSeq: inputSlot.lastAppliedSeq } : {}),
      };
    });

    const projectiles: ProjectileSnapshot[] = [];
    for (const proj of this.race.projectiles) {
      if (!proj.active) {
        continue;
      }
      projectiles.push({
        id: proj.id,
        kind: proj.kind,
        ownerId: proj.ownerId,
        x: round1(proj.pos.x),
        y: round1(proj.pos.y),
        z: round1(proj.pos.z),
        vx: round1(proj.vel.x),
        vy: round1(proj.vel.y),
        angle: round3(proj.angle),
        armDelay: round2(proj.armDelay),
        ttl: round2(proj.ttl),
      });
    }

    const pickupStates = this.race.pickups.map((p) => p.active);

    return {
      tick: this.tick,
      // Строго монотонная серверная метка симуляции (ровно 50 мс между 20 Гц снапшотами без джиттера таймера)
      serverTime: Math.round(this.raceStartWallMs + this.tick * FIXED_DT_MS),
      elapsedTime: round2(this.race.elapsedTime),
      countdownTimer: round2(this.race.countdownTimer),
      finishGraceTimer: this.finishGraceTimer !== null ? round1(this.finishGraceTimer) : null,
      cars,
      projectiles,
      pickupStates,
    };
  }

  private async finishRace(): Promise<void> {
    if (this.finishing) {
      return;
    }
    this.finishing = true;
    this.stop();

    this.room.phase = 'finished';
    this.onPhaseChanged?.('finished');

    const baseResults = buildRaceResults(this.race);
    const results: OnlineRaceResultEntry[] = baseResults.map((entry) => {
      const rosterEntry = this.rosterByCarId.get(entry.carId);
      const playerId = rosterEntry?.playerId ?? null;
      const isBot = rosterEntry?.isBot ?? playerId === null;
      const classId: CarClassId = rosterEntry?.classId ?? 'dirt_devil';
      return {
        ...entry,
        playerId,
        isBot,
        classId,
      };
    });

    const dbInputs: OnlineRacePlayerResultInput[] = [];
    for (const row of results) {
      if (row.playerId !== null && !row.isBot) {
        dbInputs.push({
          playerId: row.playerId,
          rank: row.rank,
          scoreEarned: row.scoreEarned,
          moneyEarned: row.prizeMoney + row.pickupMoney + row.killBonus,
          kills: row.kills,
          finishTimeMs: row.finishTime !== null ? Math.round(row.finishTime * 1000) : null,
        });
      }
    }

    let updatedProfiles = new Map<number, import('../../../src/types/index.ts').PlayerProfile>();
    if (dbInputs.length > 0) {
      try {
        updatedProfiles = await this.repo.recordOnlineRaceResults({
          roomCode: this.room.code,
          mode: 'online',
          trackId: this.track.id,
          planetIndex: this.room.planetIndex,
          results: dbInputs,
        });
      } catch (err: unknown) {
        console.error(`[race] Failed to record results for room ${this.room.code}:`, err);
      }
    }

    // Обновляем локальный кэш профиля в комнате и отправляем персональный race_finished каждому игроку
    for (const playerId of this.room.getConnectedPlayerIds()) {
      const updatedProfile = updatedProfiles.get(playerId);
      if (updatedProfile) {
        const member = this.room.getMember(playerId);
        if (member) {
          member.profile = updatedProfile;
        }
      }

      // Для каждого игрока помечаем isPlayer = (row.playerId === playerId)
      const personalizedResults: OnlineRaceResultEntry[] = results.map((row) => ({
        ...row,
        isPlayer: row.playerId === playerId,
      }));

      this.sendToPlayer(playerId, {
        type: 'race_finished',
        results: personalizedResults,
        updatedProfile,
      });
    }

    this.room.touch();
  }

  private readonly nextProjectileId = (): string => {
    const id = `srv-p-${this.nextProjectileSeq}`;
    this.nextProjectileSeq += 1;
    return id;
  };
}
