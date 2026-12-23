import type {
  Car,
  CarSnapshot,
  ControlState,
  OnlineRaceEvent,
  OnlineRaceInit,
  OnlineRaceResultEntry,
  PlanetConfig,
  PlayerProfile,
  Projectile,
  RaceSessionState,
  RaceSnapshot,
  ServerWsMessage,
} from '../types/index.ts';
import type { AudioEngine } from '../audio/AudioEngine.ts';
import type { Announcer } from '../core/Announcer.ts';
import type { InputManager } from '../core/InputManager.ts';
import { getPlanetByIndex } from '../tracks/planets.ts';
import { createTrackForPlanet } from '../tracks/trackCatalog.ts';
import { createPickupsForTrack } from '../physics/pickupSim.ts';
import { MINE_RADIUS, MISSILE_RADIUS } from '../physics/combatSim.ts';
import { createCar } from '../entities/CarFactory.ts';
import {
  spawnDamageSmoke,
  spawnDriftParticles,
  spawnExplosion,
  spawnMissileTrail,
  spawnNitroFlame,
  spawnPickupBurst,
  spawnSparks,
  updateParticles,
} from '../entities/ParticleSystem.ts';
import type { WsClient, WsConnectionStatus } from './WsClient.ts';

const INTERP_DELAY_MS = 70;
const MAX_EXTRAPOLATION_SEC = 0.1; // <= 100 мс при джиттере сети
const MAX_SNAPSHOT_BUFFER = 6;
const TELEPORT_DIST_SQ = 180 * 180;
const INPUT_SEND_INTERVAL_SEC = 0.05; // 20 Гц при удержании газа/поворота
const GO_BANNER_DURATION = 0.75;
const WALL_SHAKE_THRESHOLD = 110;
const DRIFT_MIN_LATERAL = 55;
const DRIFT_MAX_LATERAL = 200;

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

interface TimedSnapshot {
  receivedAtMs: number;
  snapshot: RaceSnapshot;
}

export interface OnlineRaceCallbacks {
  onRaceFinished: (results: OnlineRaceResultEntry[], updatedProfile?: PlayerProfile) => void;
  onConnectionLost: (reason: string) => void;
}

function normalizeAngle(angle: number): number {
  let result = angle;
  while (result > Math.PI) {
    result -= Math.PI * 2;
  }
  while (result < -Math.PI) {
    result += Math.PI * 2;
  }
  return result;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Клиентский контроллер онлайн-заезда:
 * - принимает race_snapshot (20 Гц) и race_events от сервера через WsClient;
 * - отправляет локальный ControlState с защёлкой одиночных команд (edge + 20 Гц);
 * - выполняет плавную интерполяцию всех 4 машин на 60 Гц (с кратчайшей дугой угла и защитой от телепорта);
 * - генерирует локальные частицы, тряску экрана, SFX и реплики комментатора Ларри.
 */
export class OnlineRaceController {
  public readonly init: OnlineRaceInit;
  public readonly planet: PlanetConfig;
  public readonly race: RaceSessionState;
  public readonly localCarId: string;

  private readonly wsClient: WsClient;
  private readonly input: InputManager;
  private readonly audio: AudioEngine;
  private readonly announcer: Announcer;
  private readonly callbacks: OnlineRaceCallbacks;

  private readonly unsubMessage: () => void;
  private readonly unsubStatus: () => void;

  private readonly snapshotBuffer: TimedSnapshot[] = [];
  private readonly carsById = new Map<string, Car>();

  private inputSeq = 0;
  private inputSendTimer = 0;
  private lastSentContinuous = {
    accelerate: false,
    brake: false,
    turnLeft: false,
    turnRight: false,
  };
  private latchedActions = {
    fireMissile: false,
    dropMine: false,
    useNitro: false,
    jump: false,
  };

  private goBannerTimer = 0;
  private finishGraceTimer: number | null = null;
  private disposed = false;

  constructor(
    init: OnlineRaceInit,
    wsClient: WsClient,
    input: InputManager,
    audio: AudioEngine,
    announcer: Announcer,
    callbacks: OnlineRaceCallbacks,
  ) {
    this.init = init;
    this.localCarId = init.localCarId;
    this.wsClient = wsClient;
    this.input = input;
    this.audio = audio;
    this.announcer = announcer;
    this.callbacks = callbacks;

    this.planet = getPlanetByIndex(init.planetIndex);
    const track = createTrackForPlanet(init.planetIndex, init.trackIndex);

    const cars: Car[] = init.cars.map((entry, gridIndex) => {
      const car = createCar(track, {
        id: entry.id,
        name: entry.name,
        isPlayer: entry.id === init.localCarId,
        heroId: entry.heroId,
        classId: entry.classId,
        color: entry.color,
        gridIndex,
        statsOverride: entry.stats,
      });
      this.carsById.set(car.id, car);
      return car;
    });

    const localCar = this.carsById.get(init.localCarId) ?? cars[0];

    this.race = {
      track,
      cars,
      projectiles: [],
      pickups: createPickupsForTrack(track),
      particles: [],
      elapsedTime: 0,
      countdownTimer: 3.0,
      announcer: null,
      cameraPos: { x: localCar.pos.x, y: localCar.pos.y },
      cameraZ: localCar.groundZ * 0.75,
      screenShake: 0,
      isPaused: false,
      finishDelayTimer: null,
      results: null,
    };

    this.unsubMessage = this.wsClient.onMessage(this.handleServerMessage);
    this.unsubStatus = this.wsClient.onStatusChange(this.handleWsStatusChange);
  }

  public getGoBannerTimer(): number {
    return this.goBannerTimer;
  }

  public getFinishGraceTimer(): number | null {
    return this.finishGraceTimer;
  }

  public getLocalCar(): Car {
    return this.carsById.get(this.localCarId) ?? this.race.cars[0];
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubMessage();
    this.unsubStatus();
  }

  /**
   * Вызывается на каждом шаге 60 Гц из экрана Race в онлайн-режиме.
   */
  public update(dt: number, suppressInput = false): void {
    if (this.disposed) {
      return;
    }

    if (this.goBannerTimer > 0) {
      this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);
    }

    // 1. Сбор и отправка локального управления на сервер
    this.pumpInput(dt, suppressInput);

    // 2. Плавная интерполяция машин, снарядов и пикапов из буфера снапшотов
    this.applyInterpolatedState(performance.now());

    // 3. Локальные визуальные частицы (дрифт, нитро, дым повреждений, шлейф ракет)
    if (this.race.countdownTimer <= 0) {
      for (const car of this.race.cars) {
        if (car.isDestroyed) {
          continue;
        }
        const driftIntensity = this.estimateDriftIntensity(car);
        spawnDriftParticles(this.race.particles, car, driftIntensity);
        spawnNitroFlame(this.race.particles, car);
        spawnDamageSmoke(this.race.particles, car, dt);
      }

      for (const proj of this.race.projectiles) {
        if (proj.active && proj.kind === 'missile') {
          spawnMissileTrail(this.race.particles, proj);
        }
      }
    }

    updateParticles(this.race.particles, dt);
    this.race.announcer = this.announcer.update(dt);

    if (this.race.screenShake > 0) {
      this.race.screenShake = Math.max(0, this.race.screenShake - dt * 24);
    }

    // 4. Обновление звука двигателя по локальной машине
    const localCar = this.getLocalCar();
    if (this.race.countdownTimer > 0) {
      this.audio.updateEngine(0.06, false, false, true);
    } else {
      const planarSpeed = Math.hypot(localCar.vel.x, localCar.vel.y);
      const speedRatio = planarSpeed / Math.max(1, localCar.stats.maxSpeed);
      this.audio.updateEngine(
        localCar.finished ? speedRatio * 0.45 : speedRatio,
        localCar.nitroTimer > 0,
        localCar.isAirborne,
        !localCar.isDestroyed,
      );
    }
  }

  private pumpInput(dt: number, suppressInput: boolean): void {
    const localCar = this.getLocalCar();
    const locked = suppressInput || localCar.finished || this.race.countdownTimer > 0;
    const raw = locked ? COAST_CONTROLS : this.input.getControlState();

    // Подсказка комментатора при попытке использовать пустой слот боезапаса
    if (!locked && !localCar.isDestroyed) {
      if (
        (raw.fireMissile && localCar.ammo.missiles <= 0) ||
        (raw.dropMine && localCar.ammo.mines <= 0) ||
        (raw.useNitro && localCar.ammo.nitro <= 0 && localCar.nitroTimer <= 0) ||
        (raw.jump && localCar.ammo.jumps <= 0 && !localCar.isAirborne)
      ) {
        this.announcer.announceOutOfCharges();
      }
    }

    if (raw.fireMissile) {
      this.latchedActions.fireMissile = true;
    }
    if (raw.dropMine) {
      this.latchedActions.dropMine = true;
    }
    if (raw.useNitro) {
      this.latchedActions.useNitro = true;
    }
    if (raw.jump) {
      this.latchedActions.jump = true;
    }

    const continuousChanged =
      raw.accelerate !== this.lastSentContinuous.accelerate ||
      raw.brake !== this.lastSentContinuous.brake ||
      raw.turnLeft !== this.lastSentContinuous.turnLeft ||
      raw.turnRight !== this.lastSentContinuous.turnRight;

    const hasLatched =
      this.latchedActions.fireMissile ||
      this.latchedActions.dropMine ||
      this.latchedActions.useNitro ||
      this.latchedActions.jump;

    const anyHeld = raw.accelerate || raw.brake || raw.turnLeft || raw.turnRight;

    this.inputSendTimer += dt;
    const shouldSend =
      continuousChanged ||
      hasLatched ||
      (anyHeld && this.inputSendTimer >= INPUT_SEND_INTERVAL_SEC);

    if (!shouldSend) {
      return;
    }

    this.inputSendTimer = 0;
    this.inputSeq += 1;
    this.lastSentContinuous = {
      accelerate: raw.accelerate,
      brake: raw.brake,
      turnLeft: raw.turnLeft,
      turnRight: raw.turnRight,
    };

    const controls: ControlState = {
      accelerate: raw.accelerate,
      brake: raw.brake,
      turnLeft: raw.turnLeft,
      turnRight: raw.turnRight,
      fireMissile: this.latchedActions.fireMissile,
      dropMine: this.latchedActions.dropMine,
      useNitro: this.latchedActions.useNitro,
      jump: this.latchedActions.jump,
    };

    this.latchedActions.fireMissile = false;
    this.latchedActions.dropMine = false;
    this.latchedActions.useNitro = false;
    this.latchedActions.jump = false;

    this.wsClient.send({
      type: 'input',
      seq: this.inputSeq,
      controls,
    });
  }

  private applyInterpolatedState(nowMs: number): void {
    const count = this.snapshotBuffer.length;
    if (count === 0) {
      return;
    }

    const renderTime = nowMs - INTERP_DELAY_MS;
    const latest = this.snapshotBuffer[count - 1];

    // Обновляем общие таймеры гонки из последнего снапшота
    this.race.elapsedTime = latest.snapshot.elapsedTime;
    this.race.countdownTimer = latest.snapshot.countdownTimer;
    this.finishGraceTimer = latest.snapshot.finishGraceTimer;

    // 1. Интерполяция / ограниченная экстраполяция машин
    if (count === 1 || renderTime <= this.snapshotBuffer[0].receivedAtMs) {
      const target = this.snapshotBuffer[0].snapshot;
      for (const snap of target.cars) {
        this.applyCarSnapshotDirect(snap, 0);
      }
      this.syncProjectiles(target, 0);
    } else if (renderTime >= latest.receivedAtMs) {
      // Джиттер сети: мягкая экстраполяция не более 100 мс
      const extrapSec = Math.min(MAX_EXTRAPOLATION_SEC, (renderTime - latest.receivedAtMs) / 1000);
      for (const snap of latest.snapshot.cars) {
        this.applyCarSnapshotDirect(snap, extrapSec);
      }
      this.syncProjectiles(latest.snapshot, extrapSec);
    } else {
      // Находим пару [prev, next], охватывающую renderTime
      let prev = this.snapshotBuffer[0];
      let next = this.snapshotBuffer[1];
      for (let i = 0; i < count - 1; i += 1) {
        if (
          this.snapshotBuffer[i].receivedAtMs <= renderTime &&
          this.snapshotBuffer[i + 1].receivedAtMs >= renderTime
        ) {
          prev = this.snapshotBuffer[i];
          next = this.snapshotBuffer[i + 1];
          break;
        }
      }

      const span = Math.max(1, next.receivedAtMs - prev.receivedAtMs);
      const alpha = Math.max(0, Math.min(1, (renderTime - prev.receivedAtMs) / span));

      const prevCarMap = new Map<string, CarSnapshot>();
      for (const c of prev.snapshot.cars) {
        prevCarMap.set(c.id, c);
      }

      for (const nextSnap of next.snapshot.cars) {
        const prevSnap = prevCarMap.get(nextSnap.id);
        if (!prevSnap) {
          this.applyCarSnapshotDirect(nextSnap, 0);
        } else {
          this.applyCarSnapshotInterpolated(prevSnap, nextSnap, alpha);
        }
      }

      const projExtrap = Math.min(MAX_EXTRAPOLATION_SEC, Math.max(0, (nowMs - latest.receivedAtMs) / 1000));
      this.syncProjectiles(latest.snapshot, projExtrap);
    }

    // 2. Синхронизация состояния пикапов по битовому массиву
    const states = latest.snapshot.pickupStates;
    for (let i = 0; i < this.race.pickups.length && i < states.length; i += 1) {
      this.race.pickups[i].active = Boolean(states[i]);
    }
  }

  private applyCarSnapshotDirect(snap: CarSnapshot, extrapSec: number): void {
    const car = this.carsById.get(snap.id);
    if (!car) {
      return;
    }

    const canExtrap = extrapSec > 0 && !snap.isDestroyed && this.race.countdownTimer <= 0;
    car.pos.x = snap.x + (canExtrap ? snap.vx * extrapSec : 0);
    car.pos.y = snap.y + (canExtrap ? snap.vy * extrapSec : 0);
    car.pos.z = Math.max(snap.groundZ, snap.z + (canExtrap ? snap.vz * extrapSec : 0));
    car.vel.x = snap.vx;
    car.vel.y = snap.vy;
    car.vel.z = snap.vz;
    car.angle = snap.angle;
    car.pitch = snap.pitch;
    car.groundZ = snap.groundZ;
    this.applyCarDiscreteFields(car, snap);
  }

  private applyCarSnapshotInterpolated(a: CarSnapshot, b: CarSnapshot, t: number): void {
    const car = this.carsById.get(b.id);
    if (!car) {
      return;
    }

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const teleported =
      dx * dx + dy * dy > TELEPORT_DIST_SQ || a.isDestroyed !== b.isDestroyed;

    if (teleported) {
      this.applyCarSnapshotDirect(b, 0);
      return;
    }

    car.pos.x = lerp(a.x, b.x, t);
    car.pos.y = lerp(a.y, b.y, t);
    car.pos.z = lerp(a.z, b.z, t);
    car.vel.x = lerp(a.vx, b.vx, t);
    car.vel.y = lerp(a.vy, b.vy, t);
    car.vel.z = lerp(a.vz, b.vz, t);
    // Кратчайшая угловая дуга для исключения рывка на 360° при переходе через +-PI
    car.angle = normalizeAngle(a.angle + normalizeAngle(b.angle - a.angle) * t);
    car.pitch = lerp(a.pitch, b.pitch, t);
    car.groundZ = lerp(a.groundZ, b.groundZ, t);
    this.applyCarDiscreteFields(car, b);
  }

  private applyCarDiscreteFields(car: Car, snap: CarSnapshot): void {
    car.isAirborne = snap.isAirborne;
    car.hp = snap.hp;
    car.nitroTimer = snap.nitroTimer;
    car.fireCooldown = snap.fireCooldown;
    car.invulnerableTimer = snap.invulnerableTimer;
    car.respawnTimer = snap.respawnTimer;
    car.isDestroyed = snap.isDestroyed;
    car.lap = snap.lap;
    car.nextCheckpointIndex = snap.nextCheckpointIndex;
    car.rank = snap.rank;
    car.finished = snap.finished;
    car.finishTime = snap.finishTime;
    car.kills = snap.kills;
    car.moneyCollected = snap.moneyCollected;
    car.ammo.missiles = snap.ammo.missiles;
    car.ammo.mines = snap.ammo.mines;
    car.ammo.nitro = snap.ammo.nitro;
    car.ammo.jumps = snap.ammo.jumps;
  }

  private syncProjectiles(snapshot: RaceSnapshot, extrapSec: number): void {
    const nextList: Projectile[] = snapshot.projectiles.map((p) => {
      const move = p.kind === 'missile' && extrapSec > 0;
      return {
        id: p.id,
        kind: p.kind,
        ownerId: p.ownerId,
        pos: {
          x: p.x + (move ? p.vx * extrapSec : 0),
          y: p.y + (move ? p.vy * extrapSec : 0),
          z: p.z,
        },
        vel: { x: p.vx, y: p.vy, z: 0 },
        angle: p.angle,
        radius: p.kind === 'missile' ? MISSILE_RADIUS : MINE_RADIUS,
        damage: 32,
        ttl: p.ttl,
        armDelay: p.armDelay,
        active: true,
      };
    });
    this.race.projectiles = nextList;
  }

  private estimateDriftIntensity(car: Car): number {
    if (car.isAirborne) {
      return 0;
    }
    const forwardX = Math.cos(car.angle);
    const forwardY = Math.sin(car.angle);
    const forwardSpeed = car.vel.x * forwardX + car.vel.y * forwardY;
    if (forwardSpeed < 90) {
      return 0;
    }
    const lateralSpeed = Math.abs(-forwardY * car.vel.x + forwardX * car.vel.y);
    if (lateralSpeed <= DRIFT_MIN_LATERAL) {
      return 0;
    }
    return Math.min(1, (lateralSpeed - DRIFT_MIN_LATERAL) / (DRIFT_MAX_LATERAL - DRIFT_MIN_LATERAL));
  }

  private handleRaceEvents(events: readonly OnlineRaceEvent[]): void {
    for (const ev of events) {
      switch (ev.kind) {
        case 'countdown_tick': {
          if (ev.digit === 0) {
            this.goBannerTimer = GO_BANNER_DURATION;
            this.audio.playCountdown(true);
            this.announcer.announceStart();
            this.audio.playVoice('carnage');
          } else {
            this.audio.playCountdown(false);
          }
          break;
        }

        case 'car_fired_missile': {
          this.audio.playMissile();
          break;
        }

        case 'car_dropped_mine': {
          this.audio.playMineDrop();
          if (ev.carId === this.localCarId) {
            this.audio.playVoice('mines');
          }
          break;
        }

        case 'car_nitro': {
          if (ev.carId === this.localCarId) {
            this.audio.playNitro();
          }
          break;
        }

        case 'car_jump': {
          if (ev.carId === this.localCarId) {
            this.audio.playJump();
          }
          break;
        }

        case 'wall_hit': {
          spawnSparks(this.race.particles, ev.pos, ev.normal, ev.speed / 160);
          if (ev.carId === this.localCarId && ev.speed > WALL_SHAKE_THRESHOLD) {
            this.race.screenShake = Math.max(
              this.race.screenShake,
              Math.min(8, ev.speed * 0.025),
            );
          }
          if (ev.destroyed) {
            spawnExplosion(this.race.particles, ev.pos, 1.75);
            this.race.screenShake = Math.max(this.race.screenShake, 12);
            this.audio.playExplosion(1.35);
            if (ev.carId === this.localCarId) {
              const car = this.carsById.get(ev.carId);
              this.announcer.announceWrecked(car?.name ?? 'PLAYER');
              this.audio.playVoice('ouch');
            }
          } else if (ev.carId === this.localCarId && ev.damage >= 8) {
            this.audio.playVoice('ouch');
          }
          break;
        }

        case 'car_collision': {
          spawnSparks(
            this.race.particles,
            ev.pos,
            ev.normal,
            Math.min(1.6, ev.impactSpeed / 150),
          );
          if (ev.carAId === this.localCarId || ev.carBId === this.localCarId) {
            this.race.screenShake = Math.max(
              this.race.screenShake,
              Math.min(6, ev.impactSpeed * 0.022),
            );
          }
          break;
        }

        case 'projectile_hit': {
          const hitScale = !ev.targetCarId ? 0.9 : ev.projKind === 'mine' ? 1.25 : 1.15;
          spawnExplosion(this.race.particles, ev.pos, hitScale);
          this.race.screenShake = Math.max(
            this.race.screenShake,
            !ev.targetCarId ? 4.5 : ev.projKind === 'mine' ? 8.5 : 7,
          );
          this.audio.playExplosion(ev.targetDestroyed ? 1.45 : 0.85);

          if (!ev.targetCarId) {
            break;
          }

          const attacker = this.carsById.get(ev.attackerCarId);
          const target = this.carsById.get(ev.targetCarId);

          if (ev.targetDestroyed && target) {
            spawnExplosion(this.race.particles, target.pos, 1.75);
            this.race.screenShake = Math.max(this.race.screenShake, 12);
            if (attacker && attacker.id !== target.id) {
              this.announcer.announceLightsHimUp(attacker.name, true);
              if (attacker.id === this.localCarId && target.id !== this.localCarId) {
                this.audio.playVoice('lights-up');
              } else if (target.id === this.localCarId) {
                this.audio.playVoice('ouch');
              }
            } else {
              this.announcer.announceWrecked(target.name);
              if (target.id === this.localCarId) {
                this.audio.playVoice('ouch');
              }
            }
          } else if (
            attacker &&
            attacker.id === this.localCarId &&
            target &&
            target.id !== this.localCarId
          ) {
            this.announcer.announceLightsHimUp(attacker.name, false);
            this.audio.playVoice('lights-up');
          } else if (
            target &&
            target.id === this.localCarId &&
            (!attacker || attacker.id !== target.id)
          ) {
            this.audio.playVoice('ouch');
          }
          break;
        }

        case 'pickup_collected': {
          spawnPickupBurst(this.race.particles, ev.pos, ev.groundZ, ev.pickupKind);
          if (ev.carId === this.localCarId) {
            this.audio.playPickup(ev.pickupKind);
            this.announcer.announcePickup(ev.pickupKind);
          }
          break;
        }

        case 'lap_completed': {
          if (ev.carId === this.localCarId && ev.isFinalLap) {
            this.announcer.announceFinalLap();
            this.audio.playVoice('last-lap');
          }
          break;
        }

        case 'car_finished': {
          if (ev.carId === this.localCarId) {
            const localCar = this.getLocalCar();
            this.announcer.announceRaceFinish(localCar.name, ev.rank);
            this.audio.playVoice('finish');
          }
          break;
        }

        case 'car_respawned': {
          if (ev.carId === this.localCarId) {
            const localCar = this.getLocalCar();
            this.announcer.announce(`${localCar.name} BACK IN ACTION!`, {
              ttl: 1.8,
              priority: 2,
            });
          }
          break;
        }

        case 'lead_changed': {
          this.announcer.announceLeadChange(ev.name);
          break;
        }
      }
    }
  }

  private readonly handleServerMessage = (msg: ServerWsMessage): void => {
    if (this.disposed) {
      return;
    }

    if (msg.type === 'race_snapshot') {
      this.snapshotBuffer.push({
        receivedAtMs: performance.now(),
        snapshot: msg.snapshot,
      });
      if (this.snapshotBuffer.length > MAX_SNAPSHOT_BUFFER) {
        this.snapshotBuffer.shift();
      }
      return;
    }

    if (msg.type === 'race_events') {
      this.handleRaceEvents(msg.events);
      return;
    }

    if (msg.type === 'race_finished') {
      this.callbacks.onRaceFinished(msg.results, msg.updatedProfile);
    }
  };

  private readonly handleWsStatusChange = (status: WsConnectionStatus, reason?: string): void => {
    if (this.disposed) {
      return;
    }
    if (status === 'disconnected' || status === 'error') {
      this.callbacks.onConnectionLost(reason || 'CONNECTION LOST');
    }
  };
}
