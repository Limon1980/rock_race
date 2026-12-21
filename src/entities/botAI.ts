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
 * ИИ-контроллер соперников: управляет движением по чекпоинтам с боковым смещением,
 * притормаживанием перед крутыми поворотами, защитой от застревания и боевым поведением.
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
    const checkpoints = track.checkpoints;
    if (checkpoints.length === 0) {
      return { ...EMPTY_CONTROLS };
    }

    const projection = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track);
    const speed = Math.hypot(car.vel.x, car.vel.y);

    // 1. Детектор застревания: если бот почти стоит, сдаёт назад; если > 2.2 с — возвращается на ось трассы
    if (speed < 34 && !car.isAirborne) {
      state.stuckTimer += dt;
      if (state.stuckTimer > 2.25) {
        this.recoverStuckBot(car, track);
        state.stuckTimer = 0;
        state.reverseTimer = 0;
        return { ...EMPTY_CONTROLS, accelerate: true };
      }
      if (state.stuckTimer > 1.05 && state.reverseTimer <= 0) {
        state.reverseTimer = 0.65;
        // Определяем сторону поворота так, чтобы отъехать от ближайшего борта
        const crossWall =
          Math.cos(car.angle) * projection.inwardNormal.y -
          Math.sin(car.angle) * projection.inwardNormal.x;
        state.reverseTurnDir = crossWall >= 0 ? -1 : 1;
      }
    } else {
      state.stuckTimer = Math.max(0, state.stuckTimer - dt * 1.8);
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

    // 3. Выбор целевой точки по последовательности чекпоинтов
    const nextCpIndex = car.nextCheckpointIndex % checkpoints.length;
    const afterNextCpIndex = (nextCpIndex + 1) % checkpoints.length;
    const nextCp = checkpoints[nextCpIndex];
    const afterNextCp = checkpoints[afterNextCpIndex];

    // Правая нормаль чекпоинта для бокового смещения
    const cpRightX = -nextCp.normal.y;
    const cpRightY = nextCp.normal.x;
    const maxSafeLane = Math.max(20, nextCp.width * 0.28);
    const clampedLane = Math.max(-maxSafeLane, Math.min(maxSafeLane, state.laneOffset));

    let targetX = nextCp.pos.x + cpRightX * clampedLane;
    let targetY = nextCp.pos.y + cpRightY * clampedLane;

    // Если бот уже близко к текущему чекпоинту, смещаем прицел к следующему для плавного входа в дугу
    const distToNextCp = Math.hypot(nextCp.pos.x - car.pos.x, nextCp.pos.y - car.pos.y);
    if (distToNextCp < 155) {
      const blend = Math.max(0, Math.min(0.65, (155 - distToNextCp) / 155));
      const nextRightX = -afterNextCp.normal.y;
      const nextRightY = afterNextCp.normal.x;
      const afterX = afterNextCp.pos.x + nextRightX * clampedLane * 0.7;
      const afterY = afterNextCp.pos.y + nextRightY * clampedLane * 0.7;
      targetX = targetX * (1 - blend) + afterX * blend;
      targetY = targetY * (1 - blend) + afterY * blend;
    }

    // Корректировка курса при приближении к отбойнику
    if (projection.distanceToEdge < 48) {
      const pullStrength = Math.max(0, Math.min(0.75, (48 - projection.distanceToEdge) / 48));
      const centerAheadX = projection.closestPoint.x + projection.tangent.x * 115;
      const centerAheadY = projection.closestPoint.y + projection.tangent.y * 115;
      targetX = targetX * (1 - pullStrength) + centerAheadX * pullStrength;
      targetY = targetY * (1 - pullStrength) + centerAheadY * pullStrength;
    }

    const desiredAngle = Math.atan2(targetY - car.pos.y, targetX - car.pos.x);
    const angleError = normalizeAngle(desiredAngle - car.angle);
    const absAngleError = Math.abs(angleError);

    // Оценка крутизны предстоящего поворота
    const nextTurnAngle = Math.abs(
      normalizeAngle(
        Math.atan2(afterNextCp.pos.y - nextCp.pos.y, afterNextCp.pos.x - nextCp.pos.x) -
          Math.atan2(nextCp.pos.y - car.pos.y, nextCp.pos.x - car.pos.x),
      ),
    );

    const turnDeadzone = 0.085;
    const turnLeft = angleError < -turnDeadzone;
    const turnRight = angleError > turnDeadzone;

    // Управление газом и притормаживанием перед шпильками
    const cornerSpeedRatio = Math.min(0.95, 0.56 + this.difficulty * 0.24);
    const approachingSharpTurn = distToNextCp < 240 && nextTurnAngle > 0.75;
    const hardMisaligned = absAngleError > 0.95;

    let accelerate = true;
    let brake = false;

    if (hardMisaligned && speed > car.stats.maxSpeed * 0.48) {
      accelerate = false;
      brake = true;
    } else if (approachingSharpTurn && speed > car.stats.maxSpeed * cornerSpeedRatio) {
      accelerate = false;
      brake = nextTurnAngle > 1.15 && speed > car.stats.maxSpeed * 0.8;
    } else if (absAngleError > 0.52 && speed > car.stats.maxSpeed * (cornerSpeedRatio + 0.08)) {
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
      nextTurnAngle < 0.48 &&
      distToNextCp > 190 &&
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
    const proj = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track);
    car.pos.x = proj.closestPoint.x;
    car.pos.y = proj.closestPoint.y;
    car.pos.z = proj.groundZ;
    car.groundZ = proj.groundZ;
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
