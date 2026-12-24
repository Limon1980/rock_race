import type {
  Car,
  CarSnapshot,
  ControlState,
  OnlineRaceEvent,
  OnlineRaceInit,
  OnlineRaceResultEntry,
  PlanetConfig,
  PlayerProfile,
  RaceSessionState,
  RaceSnapshot,
  ServerWsMessage,
  Vec2,
  Vec3,
} from '../types/index.ts';
import type { AudioEngine } from '../audio/AudioEngine.ts';
import type { Announcer } from '../core/Announcer.ts';
import type { InputManager } from '../core/InputManager.ts';
import { getPlanetByIndex } from '../tracks/planets.ts';
import { createTrackForPlanet } from '../tracks/trackCatalog.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';
import { stepCarPhysics } from '../physics/carPhysics.ts';
import { createPickupsForTrack } from '../physics/pickupSim.ts';
import { MINE_RADIUS, MISSILE_RADIUS } from '../physics/combatSim.ts';
import { createCar } from '../entities/CarFactory.ts';
import {
  applyDistanceScreenShake,
  computeWallHitShake,
  decayScreenShake,
  SCREEN_SHAKE_CAR_EXPLOSION,
  SCREEN_SHAKE_MINE_HIT,
  SCREEN_SHAKE_MISSILE_HIT,
  SCREEN_SHAKE_MISSILE_WALL,
  WALL_SHAKE_THRESHOLD,
} from '../entities/CarDamage.ts';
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

const INTERP_DELAY_MS = 100;
const MAX_EXTRAPOLATION_SEC = 0.1; // <= 100 мс при джиттере сети
const MAX_SNAPSHOT_BUFFER = 14;
const CLOCK_OFFSET_RESET_THRESHOLD_MS = 500;
const CLOCK_OFFSET_EMA_ALPHA = 0.05;
const VISUAL_OFFSET_TAU_SEC = 0.04; // плавное затухание расхождения за ~80 мс
const VISUAL_OFFSET_MAX_DIST = 60;
const VISUAL_OFFSET_TRIGGER_DIST = 3.0;
const VISUAL_OFFSET_EPSILON = 0.05;
const OVERPASS_EXTRAP_Z_TOLERANCE = 35;
const START_GRID_MISMATCH_DIST = 300;
const GRAVITY = 640;
const TELEPORT_DIST_SQ = 180 * 180;
const LOCAL_INTERP_TELEPORT_DIST_SQ = 160 * 160;
const INPUT_SEND_INTERVAL_SEC = 0.033; // 30 Гц + немедленная отправка при изменении клавиш/действий
const MAX_PENDING_INPUTS = 45; // <= 0.75 с неподтверждённых шагов 60 Гц
const RECONCILE_HARD_SNAP_DIST = 110;
const RECONCILE_HARD_SNAP_Z_DIFF = 35;
const RECONCILE_SOFT_DIST = 7.5;
const RECONCILE_SOFT_ANGLE = 0.06;
const RECONCILE_SOFT_Z = 6;
const RECONCILE_BLEND_FACTOR = 0.16;
const RECONCILE_BLEND_MAX_FACTOR = 0.28;
const RECONCILE_BLEND_RAMP_START = 35;
const RECONCILE_BLEND_RAMP_END = 85;
const LOCAL_SFX_DEDUP_MS = 320;
const GO_BANNER_DURATION = 0.75;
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
  serverTimeMs: number;
  receivedAtMs: number;
  snapshot: RaceSnapshot;
}

interface PendingInputFrame {
  seq: number;
  dt: number;
  controls: ControlState;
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
 * - отправляет локальный ControlState с защёлкой одиночных команд (edge + 30 Гц);
 * - выполняет Client-Side Prediction + Server Reconciliation для локальной машины (0 мс задержки);
 * - выполняет плавную интерполяцию 3 машин соперников (INTERP_DELAY_MS = 100 мс), снарядов и пикапов;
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
  private readonly prevCarMap = new Map<string, CarSnapshot>();
  private readonly visualOffsets = new Map<string, Vec3>();
  private readonly lastHintUpdateTick = new Map<string, number>();
  private readonly initialLocalStartPos: Vec2;
  private readonly pendingInputs: PendingInputFrame[] = [];
  private readonly reconcileCar: Car;
  private readonly prevLocalPos: Vec3;
  private prevLocalGroundZ = 0;
  private prevLocalAngle = 0;
  private prevLocalPitch = 0;
  private hasPrevLocalPose = false;

  private readonly savedLocalPos: Vec3 = { x: 0, y: 0, z: 0 };
  private savedLocalGroundZ = 0;
  private savedLocalAngle = 0;
  private savedLocalPitch = 0;
  private localRenderInterpolated = false;

  private clockOffsetMs: number | null = null;
  private lastRenderServerTime = Number.NEGATIVE_INFINITY;
  private lastInterpolateNowMs: number | null = null;
  private wasExtrapolating = false;
  private hasAppliedFirstSnapshot = false;
  private hasReconciledLocalOnce = false;
  private serverSupportsInputSeq = false;
  private trackMismatchWarned = false;
  private lastReceivedTick = -1;
  private inputSeq = 0;
  private inputSendTimer = 0;
  private lastLocalDriftIntensity = 0;
  private lastLocalPredictedNitroMs = -Infinity;
  private lastLocalPredictedJumpMs = -Infinity;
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
      const initialProj = projectPointOnTrack(car.pos, track);
      car.trackSegmentIndex = initialProj.segmentIndex;
      this.carsById.set(car.id, car);
      this.visualOffsets.set(car.id, { x: 0, y: 0, z: 0 });
      return car;
    });

    const localCar = this.carsById.get(init.localCarId) ?? cars[0];
    this.initialLocalStartPos = { x: localCar.pos.x, y: localCar.pos.y };
    this.prevLocalPos = { x: localCar.pos.x, y: localCar.pos.y, z: localCar.pos.z };
    this.syncPrevLocalPose(localCar);
    // Переиспользуемая рабочая копия локальной машины для Server Reconciliation (0 аллокаций на снапшот)
    this.reconcileCar = {
      ...localCar,
      pos: { x: localCar.pos.x, y: localCar.pos.y, z: localCar.pos.z },
      vel: { x: localCar.vel.x, y: localCar.vel.y, z: localCar.vel.z },
      stats: { ...localCar.stats },
      ammo: { ...localCar.ammo },
    };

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
      cameraZ: 0,
      screenShake: 0,
      isPaused: false,
      finishDelayTimer: null,
      results: null,
    };

    if (init.trackId && init.trackId !== track.id) {
      this.reportTrackMismatch(
        `server trackId="${init.trackId}" !== client trackId="${track.id}"`,
        `SERVER ${init.trackId} != CLIENT ${track.id}`,
      );
    }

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
   * Вызывается ровно 1 раз на каждый render-кадр монитора (60/75/120/144 Гц):
   * - интерполирует 3 соперников, снаряды и пикапы по серверным часам;
   * - выполняет субкадровую интерполяцию локальной предсказанной машины по alpha
   *   (с последующим восстановлением через restoreLocalCarAfterRender() после отрисовки кадра).
   */
  public interpolateForRender(nowMs: number, alpha = 1): void {
    if (this.disposed) {
      return;
    }
    this.restoreLocalCarAfterRender();
    this.applyInterpolatedState(nowMs);

    const localCar = this.getLocalCar();
    if (!this.hasPrevLocalPose || localCar.isDestroyed) {
      return;
    }

    const clampedAlpha = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
    const dx = localCar.pos.x - this.prevLocalPos.x;
    const dy = localCar.pos.y - this.prevLocalPos.y;
    if (dx * dx + dy * dy > LOCAL_INTERP_TELEPORT_DIST_SQ) {
      return;
    }

    // Сохраняем точные физические координаты, чтобы субкадровый рендер не искажал симуляцию
    this.savedLocalPos.x = localCar.pos.x;
    this.savedLocalPos.y = localCar.pos.y;
    this.savedLocalPos.z = localCar.pos.z;
    this.savedLocalGroundZ = localCar.groundZ;
    this.savedLocalAngle = localCar.angle;
    this.savedLocalPitch = localCar.pitch;
    this.localRenderInterpolated = true;

    localCar.pos.x = this.prevLocalPos.x + dx * clampedAlpha;
    localCar.pos.y = this.prevLocalPos.y + dy * clampedAlpha;
    localCar.pos.z = this.prevLocalPos.z + (localCar.pos.z - this.prevLocalPos.z) * clampedAlpha;
    localCar.groundZ =
      this.prevLocalGroundZ + (localCar.groundZ - this.prevLocalGroundZ) * clampedAlpha;
    localCar.angle = normalizeAngle(
      this.prevLocalAngle + normalizeAngle(localCar.angle - this.prevLocalAngle) * clampedAlpha,
    );
    localCar.pitch =
      this.prevLocalPitch + (localCar.pitch - this.prevLocalPitch) * clampedAlpha;
  }

  /**
   * Восстанавливает точные физические координаты локальной машины после отрисовки кадра.
   */
  public restoreLocalCarAfterRender(): void {
    if (!this.localRenderInterpolated) {
      return;
    }
    this.localRenderInterpolated = false;
    const localCar = this.getLocalCar();
    localCar.pos.x = this.savedLocalPos.x;
    localCar.pos.y = this.savedLocalPos.y;
    localCar.pos.z = this.savedLocalPos.z;
    localCar.groundZ = this.savedLocalGroundZ;
    localCar.angle = this.savedLocalAngle;
    localCar.pitch = this.savedLocalPitch;
  }

  private syncPrevLocalPose(car: Car): void {
    this.prevLocalPos.x = car.pos.x;
    this.prevLocalPos.y = car.pos.y;
    this.prevLocalPos.z = car.pos.z;
    this.prevLocalGroundZ = car.groundZ;
    this.prevLocalAngle = car.angle;
    this.prevLocalPitch = car.pitch;
    this.hasPrevLocalPose = true;
  }

  /**
   * Вызывается на каждом фиксированном шаге 60 Гц:
   * - отправляет ввод на сервер;
   * - выполняет мгновенный локальный шаг физики (Client-Side Prediction) для машины игрока;
   * - обновляет частицы, комментатора, тряску камеры и звук двигателя.
   */
  public update(dt: number, suppressInput = false): void {
    if (this.disposed) {
      return;
    }
    this.restoreLocalCarAfterRender();

    if (this.goBannerTimer > 0) {
      this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);
    }

    // 1. Сбор и отправка локального управления на сервер (edge + 30 Гц)
    const predictControls = this.pumpInput(dt, suppressInput);

    // 2. Client-Side Prediction для локальной машины игрока (0 мс задержки управления)
    const localCar = this.getLocalCar();
    this.lastLocalDriftIntensity = 0;

    // Фиксируем позу до шага физики (если машина стоит на отсчёте или уничтожена, prev == curr)
    this.syncPrevLocalPose(localCar);

    if (this.race.countdownTimer <= 0 && !localCar.isDestroyed) {
      if (!localCar.finished) {
        const phys = stepCarPhysics(localCar, predictControls, this.race.track, dt);
        localCar.ammo.nitro = Math.max(0, localCar.ammo.nitro);
        localCar.ammo.jumps = Math.max(0, localCar.ammo.jumps);
        this.lastLocalDriftIntensity = phys.driftIntensity;

        const nowMs = performance.now();
        if (phys.nitroActivated) {
          this.lastLocalPredictedNitroMs = nowMs;
          this.audio.playNitro();
        }
        if (phys.jumped || phys.rampLaunch || (phys.crestLaunch && localCar.vel.z > 120)) {
          this.lastLocalPredictedJumpMs = nowMs;
          this.audio.playJump();
        }

        this.pendingInputs.push({
          seq: this.inputSeq,
          dt,
          controls: predictControls,
        });
        if (this.pendingInputs.length > MAX_PENDING_INPUTS) {
          this.pendingInputs.splice(0, this.pendingInputs.length - MAX_PENDING_INPUTS);
        }
      } else {
        // Плавный выкат после финиша на 60 Гц (совпадает с COAST_CONTROLS на сервере)
        const phys = stepCarPhysics(localCar, COAST_CONTROLS, this.race.track, dt);
        this.lastLocalDriftIntensity = phys.driftIntensity;
      }
    }

    // 3. Локальные визуальные частицы (дрифт, нитро, дым повреждений, шлейф ракет)
    if (this.race.countdownTimer <= 0) {
      for (const car of this.race.cars) {
        if (car.isDestroyed) {
          continue;
        }
        const driftIntensity =
          car.id === this.localCarId
            ? this.lastLocalDriftIntensity
            : this.estimateDriftIntensity(car);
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
    decayScreenShake(this.race, dt);

    // 4. Обновление звука двигателя по мгновенному состоянию локальной машины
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

  private pumpInput(dt: number, suppressInput: boolean): ControlState {
    const localCar = this.getLocalCar();
    const locked = suppressInput || localCar.finished || this.race.countdownTimer > 0;
    const raw = locked ? COAST_CONTROLS : this.input.getControlState();

    // Управление для локального предсказания (снаряды создаёт только авторитетный сервер)
    const predictControls: ControlState = {
      accelerate: raw.accelerate,
      brake: raw.brake,
      turnLeft: raw.turnLeft,
      turnRight: raw.turnRight,
      fireMissile: false,
      dropMine: false,
      useNitro: raw.useNitro,
      jump: raw.jump,
    };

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

    // Пока идёт активный заезд, шлём heartbeat-пакеты 30 Гц даже на выкате,
    // чтобы lastInputSeq продвигался монотонно и окно pendingInputs точно соответствовало RTT
    const activeHeartbeat = !locked && !localCar.isDestroyed;

    this.inputSendTimer += dt;
    const shouldSend =
      continuousChanged ||
      hasLatched ||
      (activeHeartbeat && this.inputSendTimer >= INPUT_SEND_INTERVAL_SEC);

    if (!shouldSend) {
      return predictControls;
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

    return predictControls;
  }

  private reportTrackMismatch(details: string, bannerSubtext: string): void {
    if (this.trackMismatchWarned) {
      return;
    }
    this.trackMismatchWarned = true;
    console.warn(
      `[OnlineRace] Track desync detected (${details}). Rebuild & restart server/dist/index.js!`,
    );
    this.announcer.announce('TRACK SYNC MISMATCH!', {
      subtext: bannerSubtext,
      ttl: 5.5,
      priority: 5,
    });
    this.race.announcer = this.announcer.getCurrent();
  }

  private applyInterpolatedState(nowMs: number): void {
    const count = this.snapshotBuffer.length;
    if (count === 0) {
      return;
    }

    const renderDt =
      this.lastInterpolateNowMs !== null
        ? Math.min(0.05, Math.max(0, (nowMs - this.lastInterpolateNowMs) / 1000))
        : 1 / 60;
    this.lastInterpolateNowMs = nowMs;
    const offsetDecay = Math.exp(-renderDt / VISUAL_OFFSET_TAU_SEC);

    const latest = this.snapshotBuffer[count - 1];
    const clockOffset = this.clockOffsetMs ?? (latest.serverTimeMs - latest.receivedAtMs);
    const estimatedServerNowMs = nowMs + clockOffset;
    let renderServerTime = estimatedServerNowMs - INTERP_DELAY_MS;

    // Гарантируем монотонность renderServerTime (защита от визуального отката назад при коррекции EMA часов)
    if (Number.isFinite(this.lastRenderServerTime)) {
      const delta = renderServerTime - this.lastRenderServerTime;
      if (Math.abs(delta) <= CLOCK_OFFSET_RESET_THRESHOLD_MS && delta < 0) {
        renderServerTime = this.lastRenderServerTime;
      }
    }
    this.lastRenderServerTime = renderServerTime;

    // Обновляем общие таймеры гонки из последнего снапшота
    this.race.elapsedTime = latest.snapshot.elapsedTime;
    this.race.countdownTimer = latest.snapshot.countdownTimer;
    this.finishGraceTimer = latest.snapshot.finishGraceTimer;

    const isExtrapolating = count > 1 && renderServerTime >= latest.serverTimeMs;
    const modeChanged = this.hasAppliedFirstSnapshot && isExtrapolating !== this.wasExtrapolating;

    // 1. Интерполяция / ограниченная экстраполяция 3 машин соперников (локальную машину НЕ трогаем)
    if (count === 1 || renderServerTime <= this.snapshotBuffer[0].serverTimeMs) {
      const target = this.snapshotBuffer[0].snapshot;
      for (let i = 0; i < target.cars.length; i += 1) {
        const snap = target.cars[i];
        if (snap.id === this.localCarId) {
          continue;
        }
        this.applyCarSnapshotDirect(snap, 0, renderDt, offsetDecay, modeChanged);
      }
      this.syncProjectiles(target, 0);
    } else if (isExtrapolating) {
      // Джиттер сети: мягкая экстраполяция не более 100 мс с защищённой проекцией на склон трассы
      const extrapSec = Math.min(
        MAX_EXTRAPOLATION_SEC,
        (renderServerTime - latest.serverTimeMs) / 1000,
      );
      for (let i = 0; i < latest.snapshot.cars.length; i += 1) {
        const snap = latest.snapshot.cars[i];
        if (snap.id === this.localCarId) {
          continue;
        }
        this.applyCarSnapshotDirect(
          snap,
          extrapSec,
          renderDt,
          offsetDecay,
          modeChanged,
        );
      }
      this.syncProjectiles(latest.snapshot, extrapSec);
    } else {
      // Находим пару [prev, next], охватывающую renderServerTime
      let prev = this.snapshotBuffer[0];
      let next = this.snapshotBuffer[1];
      for (let i = 0; i < count - 1; i += 1) {
        if (
          this.snapshotBuffer[i].serverTimeMs <= renderServerTime &&
          this.snapshotBuffer[i + 1].serverTimeMs >= renderServerTime
        ) {
          prev = this.snapshotBuffer[i];
          next = this.snapshotBuffer[i + 1];
          break;
        }
      }

      const span = Math.max(1, next.serverTimeMs - prev.serverTimeMs);
      const alpha = Math.max(0, Math.min(1, (renderServerTime - prev.serverTimeMs) / span));

      // Переиспользуемая Map без покадровых аллокаций
      const prevCarMap = this.prevCarMap;
      prevCarMap.clear();
      for (let i = 0; i < prev.snapshot.cars.length; i += 1) {
        const c = prev.snapshot.cars[i];
        prevCarMap.set(c.id, c);
      }

      for (let i = 0; i < next.snapshot.cars.length; i += 1) {
        const nextSnap = next.snapshot.cars[i];
        if (nextSnap.id === this.localCarId) {
          continue;
        }
        const prevSnap = prevCarMap.get(nextSnap.id);
        if (!prevSnap) {
          this.applyCarSnapshotDirect(nextSnap, 0, renderDt, offsetDecay, modeChanged);
        } else {
          this.applyCarSnapshotInterpolated(
            prevSnap,
            nextSnap,
            alpha,
            next.snapshot.tick,
            renderDt,
            offsetDecay,
            modeChanged,
          );
        }
      }

      const projExtrap = Math.min(
        MAX_EXTRAPOLATION_SEC,
        Math.max(0, (estimatedServerNowMs - latest.serverTimeMs) / 1000),
      );
      this.syncProjectiles(latest.snapshot, projExtrap);
    }

    this.wasExtrapolating = isExtrapolating;
    this.hasAppliedFirstSnapshot = true;

    // 2. Синхронизация состояния пикапов по битовому массиву
    const states = latest.snapshot.pickupStates;
    for (let i = 0; i < this.race.pickups.length && i < states.length; i += 1) {
      this.race.pickups[i].active = Boolean(states[i]);
    }
  }

  /**
   * Применяет вычисленную целевую позицию с мягким сглаживанием расхождений (< 60 ед.)
   * при переходе интерполяция <-> экстраполяция, исключая визуальные ступеньки-телепорты.
   */
  private commitCarVisualPosition(
    car: Car,
    targetX: number,
    targetY: number,
    targetZ: number,
    teleported: boolean,
    renderDt: number,
    offsetDecay: number,
    modeChanged: boolean,
  ): void {
    let offset = this.visualOffsets.get(car.id);
    if (!offset) {
      offset = { x: 0, y: 0, z: 0 };
      this.visualOffsets.set(car.id, offset);
    }

    if (!this.hasAppliedFirstSnapshot || teleported || car.isDestroyed) {
      offset.x = 0;
      offset.y = 0;
      offset.z = 0;
      car.pos.x = targetX;
      car.pos.y = targetY;
      car.pos.z = Math.max(car.groundZ, targetZ);
      return;
    }

    // Выделяем предыдущую целевую позицию без остатка смещения, чтобы offset затухал монотонно к 0
    const prevTargetX = car.pos.x - offset.x;
    const prevTargetY = car.pos.y - offset.y;
    const prevTargetZ = car.pos.z - offset.z;

    const stepX = prevTargetX + car.vel.x * renderDt - targetX;
    const stepY = prevTargetY + car.vel.y * renderDt - targetY;
    const stepZ = prevTargetZ - targetZ;
    const stepDist = Math.hypot(stepX, stepY);

    if (stepDist >= VISUAL_OFFSET_MAX_DIST) {
      offset.x = 0;
      offset.y = 0;
      offset.z = 0;
    } else if (modeChanged || stepDist > VISUAL_OFFSET_TRIGGER_DIST) {
      const nextOffX = offset.x + stepX;
      const nextOffY = offset.y + stepY;
      if (Math.hypot(nextOffX, nextOffY) < VISUAL_OFFSET_MAX_DIST) {
        offset.x = nextOffX;
        offset.y = nextOffY;
        offset.z = Math.max(-24, Math.min(24, offset.z + stepZ));
      } else {
        offset.x = 0;
        offset.y = 0;
        offset.z = 0;
      }
    }

    offset.x *= offsetDecay;
    offset.y *= offsetDecay;
    offset.z *= offsetDecay;
    if (
      Math.abs(offset.x) < VISUAL_OFFSET_EPSILON &&
      Math.abs(offset.y) < VISUAL_OFFSET_EPSILON &&
      Math.abs(offset.z) < VISUAL_OFFSET_EPSILON
    ) {
      offset.x = 0;
      offset.y = 0;
      offset.z = 0;
    }

    car.pos.x = targetX + offset.x;
    car.pos.y = targetY + offset.y;
    car.pos.z = Math.max(car.groundZ, targetZ + offset.z);
  }

  private applyCarSnapshotDirect(
    snap: CarSnapshot,
    extrapSec: number,
    renderDt: number,
    offsetDecay: number,
    modeChanged: boolean,
  ): void {
    const car = this.carsById.get(snap.id);
    if (!car) {
      return;
    }

    const teleported = car.isDestroyed !== snap.isDestroyed;
    const canExtrap = extrapSec > 0 && !snap.isDestroyed && this.race.countdownTimer <= 0;
    const targetX = snap.x + (canExtrap ? snap.vx * extrapSec : 0);
    const targetY = snap.y + (canExtrap ? snap.vy * extrapSec : 0);
    let targetZ: number;

    if (canExtrap) {
      // Проецируем экстраполированную позицию на трассу, блокируя резкий перескок Z на восьмёрках
      const proj = projectPointOnTrack({ x: targetX, y: targetY }, this.race.track, {
        hintSegmentIndex: car.trackSegmentIndex,
        currentZ: snap.z,
      });
      const zMatchesDeck = Math.abs(proj.groundZ - snap.groundZ) <= OVERPASS_EXTRAP_Z_TOLERANCE;
      const safeGroundZ = zMatchesDeck ? proj.groundZ : snap.groundZ;
      if (zMatchesDeck) {
        car.trackSegmentIndex = proj.segmentIndex;
      }
      car.groundZ = safeGroundZ;

      if (!snap.isAirborne) {
        targetZ = safeGroundZ;
      } else {
        const ballisticZ = snap.z + snap.vz * extrapSec - 0.5 * GRAVITY * extrapSec * extrapSec;
        targetZ = Math.max(safeGroundZ, ballisticZ);
      }
    } else {
      car.groundZ = snap.groundZ;
      targetZ = Math.max(snap.groundZ, snap.z);
    }

    this.applyCarDiscreteFields(car, snap);
    this.commitCarVisualPosition(
      car,
      targetX,
      targetY,
      targetZ,
      teleported,
      renderDt,
      offsetDecay,
      modeChanged,
    );

    car.vel.x = snap.vx;
    car.vel.y = snap.vy;
    car.vel.z = snap.vz;
    car.angle = snap.angle;
    car.pitch = snap.pitch;
  }

  private applyCarSnapshotInterpolated(
    a: CarSnapshot,
    b: CarSnapshot,
    t: number,
    nextTick: number,
    renderDt: number,
    offsetDecay: number,
    modeChanged: boolean,
  ): void {
    const car = this.carsById.get(b.id);
    if (!car) {
      return;
    }

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const teleported =
      dx * dx + dy * dy > TELEPORT_DIST_SQ || a.isDestroyed !== b.isDestroyed;

    if (teleported) {
      this.applyCarSnapshotDirect(b, 0, renderDt, offsetDecay, false);
      return;
    }

    const targetX = lerp(a.x, b.x, t);
    const targetY = lerp(a.y, b.y, t);
    const targetZ = lerp(a.z, b.z, t);
    const targetGroundZ = lerp(a.groundZ, b.groundZ, t);

    car.groundZ = targetGroundZ;
    this.applyCarDiscreteFields(car, b);
    this.commitCarVisualPosition(
      car,
      targetX,
      targetY,
      targetZ,
      false,
      renderDt,
      offsetDecay,
      modeChanged,
    );

    car.vel.x = lerp(a.vx, b.vx, t);
    car.vel.y = lerp(a.vy, b.vy, t);
    car.vel.z = lerp(a.vz, b.vz, t);
    // Кратчайшая угловая дуга для исключения рывка на 360° при переходе через +-PI
    car.angle = normalizeAngle(a.angle + normalizeAngle(b.angle - a.angle) * t);
    car.pitch = lerp(a.pitch, b.pitch, t);

    // Поддерживаем актуальный hint сегмента раз в снапшот (O(1)), чтобы экстраполяция на восьмёрках не теряла уровень
    if (this.lastHintUpdateTick.get(car.id) !== nextTick && t >= 0.5) {
      this.lastHintUpdateTick.set(car.id, nextTick);
      const proj = projectPointOnTrack({ x: targetX, y: targetY }, this.race.track, {
        hintSegmentIndex: car.trackSegmentIndex,
        currentZ: targetZ,
      });
      if (Math.abs(proj.groundZ - targetGroundZ) <= OVERPASS_EXTRAP_Z_TOLERANCE) {
        car.trackSegmentIndex = proj.segmentIndex;
      }
    }
  }

  /**
   * Мгновенная серверная сверка (Server Reconciliation) локальной машины при приходе нового снапшота:
   * - применяет авторитетные дискретные поля (hp, lap, rank, ammo, finished, isDestroyed);
   * - отбрасывает подтверждённые кадры pendingInputs <= lastInputSeq и перепроигрывает оставшиеся;
   * - мягко подтягивает локальную позицию при расхождении >= 7.5 ед. (откалибровано под пинг 80–150 мс).
   */
  private reconcileLocalCar(snapshot: RaceSnapshot): void {
    this.restoreLocalCarAfterRender();
    this.race.elapsedTime = snapshot.elapsedTime;
    this.race.countdownTimer = snapshot.countdownTimer;
    this.finishGraceTimer = snapshot.finishGraceTimer;

    let localSnap: CarSnapshot | undefined;
    for (let i = 0; i < snapshot.cars.length; i += 1) {
      if (snapshot.cars[i].id === this.localCarId) {
        localSnap = snapshot.cars[i];
        break;
      }
    }
    if (!localSnap) {
      return;
    }

    const localCar = this.getLocalCar();
    const wasDestroyed = localCar.isDestroyed;
    const wasFinished = localCar.finished;

    // Авторитетные дискретные поля всегда принимаем напрямую с сервера
    localCar.hp = localSnap.hp;
    localCar.fireCooldown = localSnap.fireCooldown;
    localCar.invulnerableTimer = localSnap.invulnerableTimer;
    localCar.respawnTimer = localSnap.respawnTimer;
    localCar.isDestroyed = localSnap.isDestroyed;
    localCar.lap = localSnap.lap;
    localCar.nextCheckpointIndex = localSnap.nextCheckpointIndex;
    localCar.rank = localSnap.rank;
    localCar.finished = localSnap.finished;
    localCar.finishTime = localSnap.finishTime;
    localCar.kills = localSnap.kills;
    localCar.moneyCollected = localSnap.moneyCollected;
    localCar.ammo.missiles = Math.max(0, localSnap.ammo.missiles);
    localCar.ammo.mines = Math.max(0, localSnap.ammo.mines);

    const mustHardReset =
      !this.hasReconciledLocalOnce ||
      localSnap.isDestroyed ||
      (wasDestroyed && !localSnap.isDestroyed) ||
      (!wasFinished && localSnap.finished) ||
      snapshot.countdownTimer > 0;

    if (mustHardReset) {
      this.hasReconciledLocalOnce = true;
      this.pendingInputs.length = 0;
      localCar.pos.x = localSnap.x;
      localCar.pos.y = localSnap.y;
      localCar.pos.z = Math.max(localSnap.groundZ, localSnap.z);
      localCar.vel.x = localSnap.vx;
      localCar.vel.y = localSnap.vy;
      localCar.vel.z = localSnap.vz;
      localCar.angle = localSnap.angle;
      localCar.pitch = localSnap.pitch;
      localCar.groundZ = localSnap.groundZ;
      localCar.isAirborne = localSnap.isAirborne;
      localCar.nitroTimer = localSnap.nitroTimer;
      localCar.ammo.nitro = Math.max(0, localSnap.ammo.nitro);
      localCar.ammo.jumps = Math.max(0, localSnap.ammo.jumps);
      localCar.crestCooldown = 0;

      const proj = projectPointOnTrack({ x: localSnap.x, y: localSnap.y }, this.race.track, {
        hintSegmentIndex: localCar.trackSegmentIndex,
        currentZ: localSnap.z,
      });
      localCar.trackSegmentIndex = proj.segmentIndex;

      this.syncPrevLocalPose(localCar);
      return;
    }

    // 1. Очищаем подтверждённые сервером кадры ввода из очереди pendingInputs
    if (localSnap.lastInputSeq !== undefined) {
      this.serverSupportsInputSeq = true;
      const ackSeq = localSnap.lastInputSeq;
      let keepFrom = 0;
      while (keepFrom < this.pendingInputs.length && this.pendingInputs[keepFrom].seq <= ackSeq) {
        keepFrom += 1;
      }
      if (keepFrom > 0) {
        this.pendingInputs.splice(0, keepFrom);
      }
    } else if (!this.serverSupportsInputSeq && this.pendingInputs.length > 0) {
      // Обратная совместимость при работе со старым сервером без lastInputSeq
      const pingMs = this.wsClient.getPingMs();
      const maxFallbackFrames = Math.max(
        1,
        Math.min(12, Math.round((pingMs !== null && pingMs > 0 ? pingMs : 50) / 16.67)),
      );
      if (this.pendingInputs.length > maxFallbackFrames) {
        this.pendingInputs.splice(0, this.pendingInputs.length - maxFallbackFrames);
      }
    }

    if (localSnap.finished) {
      this.pendingInputs.length = 0;
    }

    // 2. Перепроигрываем неподтверждённые кадры на переиспользуемой копии reconcileCar
    const rc = this.reconcileCar;
    rc.pos.x = localSnap.x;
    rc.pos.y = localSnap.y;
    rc.pos.z = Math.max(localSnap.groundZ, localSnap.z);
    rc.vel.x = localSnap.vx;
    rc.vel.y = localSnap.vy;
    rc.vel.z = localSnap.vz;
    rc.angle = localSnap.angle;
    rc.pitch = localSnap.pitch;
    rc.groundZ = localSnap.groundZ;
    rc.isAirborne = localSnap.isAirborne;
    rc.nitroTimer = localSnap.nitroTimer;
    rc.isDestroyed = false;
    rc.crestCooldown = localCar.crestCooldown ?? 0;
    rc.ammo.missiles = Math.max(0, localSnap.ammo.missiles);
    rc.ammo.mines = Math.max(0, localSnap.ammo.mines);
    rc.ammo.nitro = Math.max(0, localSnap.ammo.nitro);
    rc.ammo.jumps = Math.max(0, localSnap.ammo.jumps);

    const snapProj = projectPointOnTrack({ x: localSnap.x, y: localSnap.y }, this.race.track, {
      hintSegmentIndex: localCar.trackSegmentIndex,
      currentZ: localSnap.z,
    });
    rc.trackSegmentIndex = snapProj.segmentIndex;

    for (let i = 0; i < this.pendingInputs.length; i += 1) {
      const entry = this.pendingInputs[i];
      stepCarPhysics(rc, entry.controls, this.race.track, entry.dt);
    }

    // Всегда синхронизируем расходуемые заряды нитро и прыжка с учётом перепроигранного окна
    localCar.ammo.nitro = Math.max(0, rc.ammo.nitro);
    localCar.ammo.jumps = Math.max(0, rc.ammo.jumps);

    // 3. Оцениваем расхождение и применяем мягкую или жёсткую коррекцию
    const errX = rc.pos.x - localCar.pos.x;
    const errY = rc.pos.y - localCar.pos.y;
    const errZ = rc.pos.z - localCar.pos.z;
    const errAngle = normalizeAngle(rc.angle - localCar.angle);
    const errDist = Math.hypot(errX, errY);
    const groundZDiff = Math.abs(rc.groundZ - localCar.groundZ);

    if (errDist > RECONCILE_HARD_SNAP_DIST || groundZDiff > RECONCILE_HARD_SNAP_Z_DIFF) {
      // Жёсткий десинк, телепорт или расхождение уровней на восьмёрке — мгновенно принимаем авторитет
      localCar.pos.x = rc.pos.x;
      localCar.pos.y = rc.pos.y;
      localCar.pos.z = Math.max(rc.groundZ, rc.pos.z);
      localCar.vel.x = rc.vel.x;
      localCar.vel.y = rc.vel.y;
      localCar.vel.z = rc.vel.z;
      localCar.angle = rc.angle;
      localCar.pitch = rc.pitch;
      localCar.groundZ = rc.groundZ;
      localCar.isAirborne = rc.isAirborne;
      localCar.nitroTimer = rc.nitroTimer;
      localCar.trackSegmentIndex = rc.trackSegmentIndex;
      localCar.crestCooldown = rc.crestCooldown;
      this.syncPrevLocalPose(localCar);
    } else if (
      errDist >= RECONCILE_SOFT_DIST ||
      Math.abs(errAngle) > RECONCILE_SOFT_ANGLE ||
      Math.abs(errZ) > RECONCILE_SOFT_Z
    ) {
      // Мягкая подтяжка под пинг 80–150 мс: базовый коэффициент 0.16, плавный рост до 0.28 при errDist > 35
      let k = RECONCILE_BLEND_FACTOR;
      if (errDist > RECONCILE_BLEND_RAMP_START) {
        const rampT = Math.min(
          1,
          (errDist - RECONCILE_BLEND_RAMP_START) /
            (RECONCILE_BLEND_RAMP_END - RECONCILE_BLEND_RAMP_START),
        );
        k = lerp(RECONCILE_BLEND_FACTOR, RECONCILE_BLEND_MAX_FACTOR, rampT);
      }

      const deltaX = errX * k;
      const deltaY = errY * k;
      const deltaGroundZ = (rc.groundZ - localCar.groundZ) * k;
      const deltaAngle = errAngle * k;
      const deltaPitch = (rc.pitch - localCar.pitch) * k;
      const prevZBefore = localCar.pos.z;

      localCar.pos.x += deltaX;
      localCar.pos.y += deltaY;
      localCar.vel.x += (rc.vel.x - localCar.vel.x) * k;
      localCar.vel.y += (rc.vel.y - localCar.vel.y) * k;
      localCar.vel.z += (rc.vel.z - localCar.vel.z) * k;
      localCar.angle = normalizeAngle(localCar.angle + deltaAngle);
      localCar.pitch += deltaPitch;
      localCar.groundZ += deltaGroundZ;
      localCar.pos.z = Math.max(localCar.groundZ, localCar.pos.z + errZ * k);
      localCar.nitroTimer = rc.nitroTimer;
      localCar.isAirborne = rc.isAirborne;
      if (errDist > 30) {
        localCar.trackSegmentIndex = rc.trackSegmentIndex;
      }

      // Сдвигаем prevLocalPose на ту же поправку, чтобы субкадровый lerp не давал рывка
      if (this.hasPrevLocalPose) {
        const actualDeltaZ = localCar.pos.z - prevZBefore;
        this.prevLocalPos.x += deltaX;
        this.prevLocalPos.y += deltaY;
        this.prevLocalPos.z += actualDeltaZ;
        this.prevLocalGroundZ += deltaGroundZ;
        this.prevLocalAngle = normalizeAngle(this.prevLocalAngle + deltaAngle);
        this.prevLocalPitch += deltaPitch;
      }
    } else if (Math.abs(rc.nitroTimer - localCar.nitroTimer) > 0.12) {
      localCar.nitroTimer = rc.nitroTimer;
    }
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
    const src = snapshot.projectiles;
    const dst = this.race.projectiles;

    // Переиспользуем существующий массив и объекты Projectile на месте (0 аллокаций на кадр)
    for (let i = 0; i < src.length; i += 1) {
      const p = src[i];
      const move = p.kind === 'missile' && extrapSec > 0;
      const px = p.x + (move ? p.vx * extrapSec : 0);
      const py = p.y + (move ? p.vy * extrapSec : 0);
      const radius = p.kind === 'missile' ? MISSILE_RADIUS : MINE_RADIUS;

      if (i < dst.length) {
        const existing = dst[i];
        existing.id = p.id;
        existing.kind = p.kind;
        existing.ownerId = p.ownerId;
        existing.pos.x = px;
        existing.pos.y = py;
        existing.pos.z = p.z;
        existing.vel.x = p.vx;
        existing.vel.y = p.vy;
        existing.vel.z = 0;
        existing.angle = p.angle;
        existing.radius = radius;
        existing.damage = 32;
        existing.ttl = p.ttl;
        existing.armDelay = p.armDelay;
        existing.active = true;
      } else {
        dst.push({
          id: p.id,
          kind: p.kind,
          ownerId: p.ownerId,
          pos: { x: px, y: py, z: p.z },
          vel: { x: p.vx, y: p.vy, z: 0 },
          angle: p.angle,
          radius,
          damage: 32,
          ttl: p.ttl,
          armDelay: p.armDelay,
          active: true,
        });
      }
    }

    dst.length = src.length;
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
            this.race.countdownTimer = 0;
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
          if (
            ev.carId === this.localCarId &&
            performance.now() - this.lastLocalPredictedNitroMs >= LOCAL_SFX_DEDUP_MS
          ) {
            this.audio.playNitro();
          }
          break;
        }

        case 'car_jump': {
          if (
            ev.carId === this.localCarId &&
            performance.now() - this.lastLocalPredictedJumpMs >= LOCAL_SFX_DEDUP_MS
          ) {
            this.audio.playJump();
          }
          break;
        }

        case 'wall_hit': {
          spawnSparks(this.race.particles, ev.pos, ev.normal, ev.speed / 160);
          const isLocal = ev.carId === this.localCarId;
          if (isLocal && ev.speed > WALL_SHAKE_THRESHOLD) {
            applyDistanceScreenShake(
              this.race,
              ev.pos,
              computeWallHitShake(ev.speed),
              true,
            );
          }
          if (ev.destroyed) {
            spawnExplosion(this.race.particles, ev.pos, 1.75);
            applyDistanceScreenShake(
              this.race,
              ev.pos,
              SCREEN_SHAKE_CAR_EXPLOSION,
              isLocal,
            );
            this.audio.playExplosion(1.35);
            if (isLocal) {
              const car = this.carsById.get(ev.carId);
              this.announcer.announceWrecked(car?.name ?? 'PLAYER');
              this.audio.playVoice('ouch');
            }
          } else if (isLocal && ev.damage >= 8) {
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
          break;
        }

        case 'projectile_hit': {
          const attacker = this.carsById.get(ev.attackerCarId);
          const target = ev.targetCarId ? this.carsById.get(ev.targetCarId) : undefined;
          const isDirectPlayerHit = ev.targetCarId === this.localCarId;

          const hitScale = !ev.targetCarId ? 0.9 : ev.projKind === 'mine' ? 1.25 : 1.15;
          spawnExplosion(this.race.particles, ev.pos, hitScale);
          const baseShake = !ev.targetCarId
            ? SCREEN_SHAKE_MISSILE_WALL
            : ev.projKind === 'mine'
              ? SCREEN_SHAKE_MINE_HIT
              : SCREEN_SHAKE_MISSILE_HIT;
          applyDistanceScreenShake(this.race, ev.pos, baseShake, isDirectPlayerHit);
          this.audio.playExplosion(ev.targetDestroyed ? 1.45 : 0.85);

          if (!ev.targetCarId) {
            break;
          }

          if (ev.targetDestroyed && target) {
            spawnExplosion(this.race.particles, target.pos, 1.75);
            applyDistanceScreenShake(
              this.race,
              target.pos,
              SCREEN_SHAKE_CAR_EXPLOSION,
              isDirectPlayerHit,
            );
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
      // Отбрасываем устаревшие или переупорядоченные снапшоты
      if (msg.snapshot.tick <= this.lastReceivedTick) {
        return;
      }
      this.lastReceivedTick = msg.snapshot.tick;

      const nowMs = performance.now();
      const serverTimeMs = Number.isFinite(msg.snapshot.serverTime)
        ? msg.snapshot.serverTime
        : Date.now();
      const sampleOffset = serverTimeMs - nowMs;

      // Симметричная спокойная оценка смещения часов клиента (с мгновенным сбросом при скачке > 500 мс)
      if (
        this.clockOffsetMs === null ||
        Math.abs(sampleOffset - this.clockOffsetMs) > CLOCK_OFFSET_RESET_THRESHOLD_MS
      ) {
        this.clockOffsetMs = sampleOffset;
        this.lastRenderServerTime = Number.NEGATIVE_INFINITY;
      } else {
        this.clockOffsetMs += (sampleOffset - this.clockOffsetMs) * CLOCK_OFFSET_EMA_ALPHA;
      }

      // Диагностика рассинхрона версии трасс между клиентом и сервером (например, неперезапущенный pm2)
      if (!this.trackMismatchWarned) {
        if (msg.snapshot.pickupStates.length !== this.race.pickups.length) {
          this.reportTrackMismatch(
            `pickup count server=${msg.snapshot.pickupStates.length} !== client=${this.race.pickups.length} on "${this.race.track.id}"`,
            'RESTART SERVER TO SYNC TRACKS',
          );
        } else if (msg.snapshot.countdownTimer > 2.0) {
          const localSnap = msg.snapshot.cars.find((c) => c.id === this.localCarId);
          if (localSnap) {
            const startDelta = Math.hypot(
              localSnap.x - this.initialLocalStartPos.x,
              localSnap.y - this.initialLocalStartPos.y,
            );
            if (startDelta > START_GRID_MISMATCH_DIST) {
              this.reportTrackMismatch(
                `start grid offset=${Math.round(startDelta)} on "${this.race.track.id}"`,
                'OUTDATED SERVER TRACK — RESTART SERVER',
              );
            }
          }
        }
      }

      // Мгновенная серверная сверка локальной машины без ожидания буфера INTERP_DELAY_MS
      this.reconcileLocalCar(msg.snapshot);

      this.snapshotBuffer.push({
        serverTimeMs,
        receivedAtMs: nowMs,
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
