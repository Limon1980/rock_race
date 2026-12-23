import type {
  Car,
  ControlState,
  RaceSessionState,
  Track,
  Vec2,
} from '../types/index.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';

const EMPTY_CONTROLS: ControlState = {
  accelerate: false,
  brake: false,
  turnLeft: false,
  turnRight: false,
  fireMissile: false,
  dropMine: false,
  useNitro: false,
  jump: false,
};

interface BotRuntimeState {
  laneOffset: number;
  targetLaneOffset: number;
  laneChangeTimer: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseTurnDir: -1 | 1;
  lastProgress: number | null;
  goodProgressTimer: number;
  combatCooldown: number;
  nitroCooldown: number;
}

export interface BotAIConfig {
  /** Коэффициент сложности (0.75..1.25; 0.92 — базовый для Division B, >1.0 — Division A). */
  difficulty: number;
}

const DEFAULT_BOT_CONFIG: BotAIConfig = {
  difficulty: 0.94,
};

/**
 * Нормализует разницу углов в диапазон [-PI, PI].
 */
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

/**
 * Ограничивает значение диапазоном [min, max].
 */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Вычисляет единичную касательную осевой линии в узле index с замкнутой индексацией.
 */
function getCenterlineTangent(track: Track, index: number): Vec2 {
  const pts = track.centerline;
  const n = pts.length;
  const prev = pts[((index - 1) % n + n) % n];
  const next = pts[((index + 1) % n + n) % n];
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    return { x: 1, y: 0 };
  }
  return { x: dx / len, y: dy / len };
}

/**
 * Вычисляет интерполированную точку, правую нормаль и полуширину вдоль centerline
 * для дробного индекса floatIndex (плавное упреждение без рывков между узлами).
 */
function sampleCenterlineAt(
  track: Track,
  floatIndex: number,
): { pos: Vec2; rightNormal: Vec2; halfWidth: number } {
  const pts = track.centerline;
  const n = pts.length;
  const wrapped = ((floatIndex % n) + n) % n;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % n;
  const frac = wrapped - i0;

  const p0 = pts[i0];
  const p1 = pts[i1];
  const t0 = getCenterlineTangent(track, i0);
  const t1 = getCenterlineTangent(track, i1);

  const tx = t0.x + (t1.x - t0.x) * frac;
  const ty = t0.y + (t1.y - t0.y) * frac;
  const tLen = Math.hypot(tx, ty);
  const ux = tLen > 1e-6 ? tx / tLen : 1;
  const uy = tLen > 1e-6 ? ty / tLen : 0;

  return {
    pos: {
      x: p0.x + (p1.x - p0.x) * frac,
      y: p0.y + (p1.y - p0.y) * frac,
    },
    rightNormal: { x: -uy, y: ux },
    halfWidth: (p0.width + (p1.width - p0.width) * frac) * 0.5,
  };
}

/**
 * Оценивает суммарную и пиковую кривизну трассы на горизонте [startOffset..endOffset] узлов вперёд.
 */
function computeUpcomingCurvature(
  track: Track,
  baseIndex: number,
  startOffset: number,
  endOffset: number,
): number {
  let cumulativeTurn = 0;
  let prevTangent = getCenterlineTangent(track, baseIndex + startOffset - 1);
  let prevAngle = Math.atan2(prevTangent.y, prevTangent.x);

  for (let offset = startOffset; offset <= endOffset; offset += 1) {
    const currTangent = getCenterlineTangent(track, baseIndex + offset);
    const currAngle = Math.atan2(currTangent.y, currTangent.x);
    cumulativeTurn += Math.abs(normalizeAngle(currAngle - prevAngle));
    prevAngle = currAngle;
  }

  return cumulativeTurn;
}

/**
 * ИИ-контроллер соперников: управляет движением по осевой линии трассы с динамическим упреждением,
 * оценкой кривизны впереди, прогресс-детектором застревания и боевым поведением.
 */
export class BotAIController {
  private readonly states = new Map<string, BotRuntimeState>();
  private readonly difficulty: number;

  constructor(config: Partial<BotAIConfig> = {}) {
    const rawDifficulty = config.difficulty ?? DEFAULT_BOT_CONFIG.difficulty;
    this.difficulty = Number.isFinite(rawDifficulty)
      ? Math.max(0.65, Math.min(1.35, rawDifficulty))
      : DEFAULT_BOT_CONFIG.difficulty;
  }

  /**
   * Сбрасывает накопленное состояние ботов при старте нового заезда.
   */
  public reset(): void {
    this.states.clear();
  }

  /**
   * Вычисляет управляющее воздействие ControlState для конкретного бота на текущем шаге.
   */
  public computeControls(car: Car, race: RaceSessionState, dt: number): ControlState {
    if (car.isDestroyed || !Number.isFinite(dt) || dt <= 0) {
      return { ...EMPTY_CONTROLS };
    }

    const state = this.getOrCreateState(car);
    this.updateTimers(state, dt);

    const track = race.track;
    const centerline = track.centerline;
    if (centerline.length < 3) {
      return { ...EMPTY_CONTROLS };
    }

    const projection = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track, {
      hintSegmentIndex: car.trackSegmentIndex,
      currentZ: car.pos.z,
    });
    car.trackSegmentIndex = projection.segmentIndex;
    const speed = Math.hypot(car.vel.x, car.vel.y);
    const tangentSpeed = car.vel.x * projection.tangent.x + car.vel.y * projection.tangent.y;

    // 1. Прогресс-детектор застревания: отслеживает реальное продвижение вдоль трассы
    let progressDelta = 0;
    if (state.lastProgress !== null) {
      progressDelta = projection.normalizedProgress - state.lastProgress;
      if (progressDelta < -0.5) {
        progressDelta += 1;
      } else if (progressDelta > 0.5) {
        progressDelta -= 1;
      }
    }
    state.lastProgress = projection.normalizedProgress;

    const progressRate = progressDelta / dt;
    const isStalled = speed < 34 || progressRate < 0.0022 || tangentSpeed < 22;

    if (!car.isAirborne && (isStalled || state.reverseTimer > 0)) {
      state.stuckTimer += dt;
      state.goodProgressTimer = 0;

      if (state.stuckTimer > 1.85) {
        this.recoverStuckBot(car, track);
        state.stuckTimer = 0;
        state.reverseTimer = 0;
        state.goodProgressTimer = 0;
        state.lastProgress = null;
        return { ...EMPTY_CONTROLS, accelerate: true };
      }

      if (state.stuckTimer > 0.75 && state.reverseTimer <= 0) {
        state.reverseTimer = 0.55;
        // Выбираем направление разворота при заднем ходе, чтобы отвести нос к центру полотна
        const crossWall =
          Math.cos(car.angle) * projection.inwardNormal.y -
          Math.sin(car.angle) * projection.inwardNormal.x;
        state.reverseTurnDir = crossWall >= 0 ? -1 : 1;
      }
    } else if (!car.isAirborne) {
      state.goodProgressTimer += dt;
      // Сбрасываем таймер застревания только при устойчивом движении вперёд, а не от короткого отскока
      if (state.goodProgressTimer > 0.22) {
        state.stuckTimer = Math.max(0, state.stuckTimer - dt * 1.15);
      }
    }

    if (state.reverseTimer > 0) {
      return {
        ...EMPTY_CONTROLS,
        brake: true,
        turnLeft: state.reverseTurnDir < 0,
        turnRight: state.reverseTurnDir > 0,
      };
    }

    // 2. Плавная смена полосы движения (чтобы боты не ехали паровозиком)
    state.laneOffset += (state.targetLaneOffset - state.laneOffset) * Math.min(1, dt * 1.8);

    // 3. Оценка кривизны впереди (4..12 узлов) и выбор точки упреждения вдоль centerline
    const nearCurvature = computeUpcomingCurvature(track, projection.segmentIndex, 1, 8);
    const farCurvature = computeUpcomingCurvature(track, projection.segmentIndex, 4, 12);
    const upcomingCurvature = Math.max(nearCurvature, farCurvature);

    const speedRatio = clamp(speed / Math.max(1, car.stats.maxSpeed), 0, 1.2);
    const lookAheadNodes = clamp(4.0 + speedRatio * 3.0 - Math.min(1.8, upcomingCurvature * 1.2), 3.5, 7.0);
    const targetSample = sampleCenterlineAt(
      track,
      projection.segmentIndex + projection.segmentT + lookAheadNodes,
    );

    // Ограничиваем боковое смещение безопасным коридором и плавно сводим к центру в поворотах/у борта
    const maxSafeLane = Math.max(16, targetSample.halfWidth * 0.45);
    const curvatureLaneScale = clamp(1 - (upcomingCurvature - 0.25) / 0.85, 0.12, 1);
    const edgeLaneScale = projection.distanceToEdge < 55
      ? clamp(projection.distanceToEdge / 55, 0, 1)
      : 1;
    const effectiveLane =
      clamp(state.laneOffset, -maxSafeLane, maxSafeLane) * curvatureLaneScale * edgeLaneScale;

    let targetX = targetSample.pos.x + targetSample.rightNormal.x * effectiveLane;
    let targetY = targetSample.pos.y + targetSample.rightNormal.y * effectiveLane;

    // Усиленный возврат курса к центру полотна при приближении к отбойнику
    if (projection.distanceToEdge < 42) {
      const pullStrength = clamp((42 - projection.distanceToEdge) / 42, 0, 0.85);
      const centerAheadX = projection.closestPoint.x + projection.tangent.x * 95;
      const centerAheadY = projection.closestPoint.y + projection.tangent.y * 95;
      targetX = targetX * (1 - pullStrength) + centerAheadX * pullStrength;
      targetY = targetY * (1 - pullStrength) + centerAheadY * pullStrength;
    }

    const desiredAngle = Math.atan2(targetY - car.pos.y, targetX - car.pos.x);
    const angleError = normalizeAngle(desiredAngle - car.angle);
    const absAngleError = Math.abs(angleError);

    const turnDeadzone = 0.075;
    const turnLeft = angleError < -turnDeadzone;
    const turnRight = angleError > turnDeadzone;

    // Управление газом и упреждающее притормаживание с учётом кривизны и сцепления планеты
    const gripMultiplier =
      Number.isFinite(track.gripMultiplier) && track.gripMultiplier > 0
        ? clamp(track.gripMultiplier, 0.65, 1.1)
        : 1.0;
    const gripSpeedFactor = 0.78 + 0.22 * gripMultiplier;
    const baseCornerRatio = Math.min(0.95, (0.56 + this.difficulty * 0.24) * gripSpeedFactor);
    const sharpTurnThreshold = 0.52 * gripMultiplier;
    const approachingSharpTurn = upcomingCurvature > sharpTurnThreshold;
    const cornerTargetSpeed =
      car.stats.maxSpeed *
      clamp(baseCornerRatio - Math.max(0, upcomingCurvature - sharpTurnThreshold) * 0.22, 0.42, 0.95);
    const hardMisaligned = absAngleError > 0.92;

    let accelerate = true;
    let brake = false;

    if (hardMisaligned && speed > car.stats.maxSpeed * 0.45) {
      accelerate = false;
      brake = true;
    } else if (approachingSharpTurn && speed > cornerTargetSpeed) {
      accelerate = false;
      brake = upcomingCurvature > 0.85 * gripMultiplier && speed > cornerTargetSpeed * 1.12;
    } else if (absAngleError > 0.48 && speed > car.stats.maxSpeed * (baseCornerRatio + 0.06)) {
      accelerate = false;
    }

    // Если бот уже финишировал, он просто спокойно доезжает по трассе на умеренной скорости
    if (car.finished) {
      return {
        accelerate: speed < car.stats.maxSpeed * 0.45,
        brake: speed > car.stats.maxSpeed * 0.55,
        turnLeft,
        turnRight,
        fireMissile: false,
        dropMine: false,
        useNitro: false,
        jump: false,
      };
    }

    // 4. Боевое поведение: ракета, мина, нитро, прыжок через мину
    let fireMissile = false;
    let dropMine = false;
    let useNitro = false;
    let jump = false;

    // Прыжок перед обнаруженной миной спереди (высший приоритет)
    if (car.ammo.jumps > 0 && !car.isAirborne && this.hasMineAhead(car, race)) {
      jump = true;
    }

    // Оружие (с небольшим кулдауном принятия решений)
    if (state.combatCooldown <= 0) {
      if (car.ammo.missiles > 0 && car.fireCooldown <= 0 && this.hasTargetInFrontCone(car, race)) {
        fireMissile = true;
        state.combatCooldown = Math.max(0.45, 1.15 / this.difficulty);
      } else if (
        car.ammo.mines > 0 &&
        car.mineCooldown <= 0 &&
        this.hasPursuerBehind(car, race)
      ) {
        dropMine = true;
        state.combatCooldown = Math.max(0.65, 1.4 / this.difficulty);
      }
    }

    // Нитро на прямом участке
    if (
      state.nitroCooldown <= 0 &&
      car.ammo.nitro > 0 &&
      car.nitroTimer <= 0 &&
      !car.isAirborne &&
      absAngleError < 0.16 &&
      upcomingCurvature < 0.36 &&
      projection.distanceToEdge > 38 &&
      speed > car.stats.maxSpeed * 0.55
    ) {
      useNitro = true;
      state.nitroCooldown = Math.max(2.2, 3.6 / this.difficulty);
    }

    return {
      accelerate,
      brake,
      turnLeft,
      turnRight,
      fireMissile,
      dropMine,
      useNitro,
      jump,
    };
  }

  private getOrCreateState(car: Car): BotRuntimeState {
    let existing = this.states.get(car.id);
    if (!existing) {
      const hash = this.hashId(car.id);
      const initialLane = ((hash % 3) - 1) * 34; // -34, 0 или +34
      existing = {
        laneOffset: initialLane,
        targetLaneOffset: initialLane,
        laneChangeTimer: 1.5 + (hash % 5) * 0.6,
        stuckTimer: 0,
        reverseTimer: 0,
        reverseTurnDir: hash % 2 === 0 ? 1 : -1,
        lastProgress: null,
        goodProgressTimer: 0,
        combatCooldown: 1.0 + (hash % 4) * 0.35,
        nitroCooldown: 1.8 + (hash % 3) * 0.7,
      };
      this.states.set(car.id, existing);
    }
    return existing;
  }

  private updateTimers(state: BotRuntimeState, dt: number): void {
    if (state.reverseTimer > 0) {
      state.reverseTimer = Math.max(0, state.reverseTimer - dt);
    }
    if (state.combatCooldown > 0) {
      state.combatCooldown = Math.max(0, state.combatCooldown - dt);
    }
    if (state.nitroCooldown > 0) {
      state.nitroCooldown = Math.max(0, state.nitroCooldown - dt);
    }

    state.laneChangeTimer -= dt;
    if (state.laneChangeTimer <= 0) {
      state.laneChangeTimer = 2.4 + Math.random() * 2.6;
      state.targetLaneOffset = (Math.random() - 0.5) * 92;
    }
  }

  /**
   * Возвращает застрявшего более 2 секунд бота на ближайшую точку осевой линии по курсу трассы.
   */
  private recoverStuckBot(car: Car, track: Track): void {
    const proj = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track, {
      hintSegmentIndex: car.trackSegmentIndex,
      currentZ: car.pos.z,
    });
    car.pos.x = proj.closestPoint.x;
    car.pos.y = proj.closestPoint.y;
    car.pos.z = proj.groundZ;
    car.groundZ = proj.groundZ;
    car.trackSegmentIndex = proj.segmentIndex;
    car.crestCooldown = 0;
    car.vel.x = proj.tangent.x * 75;
    car.vel.y = proj.tangent.y * 75;
    car.vel.z = 0;
    car.angle = Math.atan2(proj.tangent.y, proj.tangent.x);
    car.isAirborne = false;
  }

  /**
   * Проверяет наличие соперника в узком конусе спереди для выстрела ракетой.
   */
  private hasTargetInFrontCone(bot: Car, race: RaceSessionState): boolean {
    const maxRange = 360 + this.difficulty * 80;
    const coneHalfAngle = 0.16;

    for (const other of race.cars) {
      if (other.id === bot.id || other.isDestroyed) {
        continue;
      }
      if (Math.abs(other.pos.z - bot.pos.z) > 22) {
        continue;
      }
      const dx = other.pos.x - bot.pos.x;
      const dy = other.pos.y - bot.pos.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 58 || dist > maxRange) {
        continue;
      }

      const angleToTarget = Math.atan2(dy, dx);
      const diff = Math.abs(normalizeAngle(angleToTarget - bot.angle));
      if (diff <= coneHalfAngle) {
        return true;
      }
    }
    return false;
  }

  /**
   * Проверяет наличие преследователя вплотную сзади для сброса мины.
   */
  private hasPursuerBehind(bot: Car, race: RaceSessionState): boolean {
    const backAngle = normalizeAngle(bot.angle + Math.PI);
    for (const other of race.cars) {
      if (other.id === bot.id || other.isDestroyed) {
        continue;
      }
      const dx = other.pos.x - bot.pos.x;
      const dy = other.pos.y - bot.pos.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 42 || dist > 185) {
        continue;
      }

      const angleToOther = Math.atan2(dy, dx);
      const diff = Math.abs(normalizeAngle(angleToOther - backAngle));
      if (diff <= 0.52) {
        return true;
      }
    }
    return false;
  }

  /**
   * Проверяет, лежит ли по курсу бота опасная мина, которую стоит перепрыгнуть.
   */
  private hasMineAhead(bot: Car, race: RaceSessionState): boolean {
    const cosA = Math.cos(bot.angle);
    const sinA = Math.sin(bot.angle);

    for (const proj of race.projectiles) {
      if (!proj.active || proj.kind !== 'mine' || proj.armDelay > 0.15) {
        continue;
      }
      const dx = proj.pos.x - bot.pos.x;
      const dy = proj.pos.y - bot.pos.y;

      // Проекция положения мины в локальные оси машины (вперёд / вбок)
      const forwardDist = dx * cosA + dy * sinA;
      const lateralDist = Math.abs(-dx * sinA + dy * cosA);

      if (forwardDist >= 26 && forwardDist <= 118 && lateralDist <= 30) {
        return true;
      }
    }
    return false;
  }

  private hashId(id: string): number {
    let hash = 0;
    for (let i = 0; i < id.length; i += 1) {
      hash = (hash * 31 + id.charCodeAt(i)) | 0;
    }
    return Math.abs(hash);
  }
}

/**
 * Утилита-обёртка для вычисления направления на точку (экспортируется при необходимости тестов).
 */
export function computeSteeringError(from: Vec2, headingAngle: number, target: Vec2): number {
  const desired = Math.atan2(target.y - from.y, target.x - from.x);
  return normalizeAngle(desired - headingAngle);
}
