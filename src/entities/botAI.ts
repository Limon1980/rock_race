import type {
  Car,
  ControlState,
  DifficultyLevel,
  RaceSessionState,
  Track,
  Vec2,
} from '../types/index.ts';
import { getDifficultyPreset, type DifficultyPreset } from '../core/GameData.ts';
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
  evadeLaneOffset: number;
  evadeTimer: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseTurnDir: -1 | 1;
  lastProgress: number | null;
  goodProgressTimer: number;
  combatCooldown: number;
  nitroCooldown: number;
}

interface MineAheadInfo {
  id: string;
  forwardDist: number;
  signedLateral: number;
}

export interface BotAIConfig {
  /** Коэффициент сложности планеты (0.70..1.05; 0.92 — базовый для Division B, >1.0 — Division A). */
  difficulty: number;
  /** Пресет уровня сложности ('easy' | 'normal' | 'hard'; по умолчанию 'normal'). */
  preset?: DifficultyLevel;
  /** Включает мягкий rubberbanding (true в одиночке, false в онлайне; по умолчанию false). */
  enableRubberbanding?: boolean;
}

const DEFAULT_BOT_CONFIG: BotAIConfig = {
  difficulty: 0.94,
  preset: 'normal',
  enableRubberbanding: false,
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
 * Плавная S-кривая smoothstep для мягкого rubberbanding без рывков.
 */
function smoothstep(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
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
 * Оценивает пиковую локальную кривизну трассы на скользящем окне из windowSize узлов
 * в пределах горизонта [startOffset..endOffset] узлов впереди.
 * Такой подход отличает плавную длинную дугу (которую проходят на полном газу в дрифте)
 * от настоящей острой шпильки с резким разворотом на коротком участке.
 * Знак peakSigned совпадает с направлением rightNormal: >0 — поворот вправо, <0 — влево.
 */
function computePeakWindowCurvature(
  track: Track,
  baseIndex: number,
  startOffset: number,
  endOffset: number,
  windowSize: number,
): { peakAbs: number; peakSigned: number } {
  const count = endOffset - startOffset + 1;
  if (count <= 0) {
    return { peakAbs: 0, peakSigned: 0 };
  }

  const deltas: number[] = new Array<number>(count);
  const prevTangent = getCenterlineTangent(track, baseIndex + startOffset - 1);
  let prevAngle = Math.atan2(prevTangent.y, prevTangent.x);

  for (let i = 0; i < count; i += 1) {
    const currTangent = getCenterlineTangent(track, baseIndex + startOffset + i);
    const currAngle = Math.atan2(currTangent.y, currTangent.x);
    deltas[i] = normalizeAngle(currAngle - prevAngle);
    prevAngle = currAngle;
  }

  const win = Math.max(1, Math.min(windowSize, count));
  let peakAbs = 0;
  let peakSigned = 0;

  for (let start = 0; start <= count - win; start += 1) {
    let winAbs = 0;
    let winSigned = 0;
    for (let k = 0; k < win; k += 1) {
      const d = deltas[start + k];
      winAbs += Math.abs(d);
      winSigned += d;
    }
    if (winAbs > peakAbs) {
      peakAbs = winAbs;
      peakSigned = winSigned;
    }
  }

  return { peakAbs, peakSigned };
}

/**
 * ИИ-контроллер соперников: управляет движением по осевой линии трассы с динамическим упреждением,
 * оценкой кривизны и апексов, прогресс-детектором застревания, объездом/перепрыгиванием мин,
 * боевым поведением и мягким rubberbanding (в одиночной карьере).
 */
export class BotAIController {
  private readonly states = new Map<string, BotRuntimeState>();
  private readonly difficulty: number;
  private readonly preset: DifficultyPreset;
  private readonly enableRubberbanding: boolean;

  constructor(config: Partial<BotAIConfig> = {}) {
    const rawDifficulty = config.difficulty ?? DEFAULT_BOT_CONFIG.difficulty;
    this.difficulty = Number.isFinite(rawDifficulty)
      ? Math.max(0.65, Math.min(1.35, rawDifficulty))
      : DEFAULT_BOT_CONFIG.difficulty;
    this.preset = getDifficultyPreset(config.preset ?? DEFAULT_BOT_CONFIG.preset);
    this.enableRubberbanding = Boolean(config.enableRubberbanding);
  }

  /**
   * Сбрасывает накопленное состояние ботов при старте нового заезда.
   */
  public reset(): void {
    this.states.clear();
  }

  /**
   * Вычисляет мягкий динамический множитель темпа бота (rubberbanding) в диапазоне [0.92, 1.08].
   * Всегда возвращает 1.0 при отключённом rubberbanding (в онлайне), для игрока или финишировавших машин.
   */
  public computeRubberbandScale(car: Car, race: RaceSessionState): number {
    if (!this.enableRubberbanding || car.isPlayer || car.finished) {
      return 1.0;
    }

    const playerCar = race.cars.find((c) => c.isPlayer);
    if (!playerCar || playerCar.finished) {
      return 1.0;
    }

    // Разница прогресса в чекпоинтах (>0 — игрок впереди, <0 — бот впереди)
    const gap = playerCar.raceProgress - car.raceProgress;
    if (!Number.isFinite(gap)) {
      return 1.0;
    }

    // На HARD мягкое подтягивание отстающих начинается раньше (с 1.0 чекпоинта, выход на +8% к 3.2)
    const boostStartGap = this.preset.id === 'hard' ? 1.0 : 1.8;
    const boostSpan = this.preset.id === 'hard' ? 2.2 : 2.7;
    if (gap > boostStartGap && this.preset.rubberbandMaxBoost > 0) {
      const t = smoothstep((gap - boostStartGap) / boostSpan);
      return clamp(1 + this.preset.rubberbandMaxBoost * t, 0.92, 1.08);
    }

    if (gap < -2.2 && this.preset.rubberbandMaxSlowdown > 0) {
      const t = smoothstep((-gap - 2.2) / 2.8);
      return clamp(1 - this.preset.rubberbandMaxSlowdown * t, 0.92, 1.08);
    }

    return 1.0;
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

    // 3. Оценка пиковой локальной кривизны (скользящее окно 4 узлов) и выбор точки упреждения
    const isHard = this.preset.id === 'hard';
    const isEasy = this.preset.id === 'easy';
    const nearWindow = computePeakWindowCurvature(track, projection.segmentIndex, 1, 6, 4);
    const farWindow = computePeakWindowCurvature(track, projection.segmentIndex, 1, 14, 4);
    const peakWindowTurn = Math.max(nearWindow.peakAbs, farWindow.peakAbs);
    const signedWindowTurn =
      Math.abs(nearWindow.peakSigned) >= Math.abs(farWindow.peakSigned)
        ? nearWindow.peakSigned
        : farWindow.peakSigned;

    // Заблаговременная проверка мин спереди (для объезда на HARD и прыжка на NORMAL/HARD/EASY)
    const mineAhead = car.finished ? null : this.findMineAhead(car, race);
    let jumpForMine = false;
    if (mineAhead !== null) {
      if (this.preset.mineReaction === 'evade_or_jump') {
        const maxEvadeOffset = Math.max(0, projection.halfWidth - 36);
        let canEvade = false;
        if (mineAhead.forwardDist > 75 && Math.abs(mineAhead.signedLateral) <= 36) {
          // Текущее боковое смещение бота относительно оси трассы
          const rightNormalX = -projection.tangent.y;
          const rightNormalY = projection.tangent.x;
          const botTrackLat =
            (car.pos.x - projection.closestPoint.x) * rightNormalX +
            (car.pos.y - projection.closestPoint.y) * rightNormalY;
          const mineTrackLat = botTrackLat + mineAhead.signedLateral;

          // Выбираем сторону объезда от мины к центру полотна с безопасным запасом от борта
          const preferredDir = mineTrackLat >= 0 ? -1 : 1;
          const candidateA = clamp(mineTrackLat + preferredDir * 54, -maxEvadeOffset, maxEvadeOffset);
          const candidateB = clamp(mineTrackLat - preferredDir * 54, -maxEvadeOffset, maxEvadeOffset);

          if (Math.abs(candidateA - mineTrackLat) >= 42) {
            state.evadeLaneOffset = candidateA;
            state.evadeTimer = 0.55;
            canEvade = true;
          } else if (Math.abs(candidateB - mineTrackLat) >= 42) {
            state.evadeLaneOffset = candidateB;
            state.evadeTimer = 0.55;
            canEvade = true;
          }
        }

        if (
          !canEvade &&
          mineAhead.forwardDist <= 95 &&
          Math.abs(mineAhead.signedLateral) <= 32 &&
          car.ammo.jumps > 0 &&
          !car.isAirborne
        ) {
          jumpForMine = true;
        }
      } else if (this.preset.mineReaction === 'jump') {
        if (
          mineAhead.forwardDist >= 26 &&
          mineAhead.forwardDist <= 118 &&
          Math.abs(mineAhead.signedLateral) <= 30 &&
          car.ammo.jumps > 0 &&
          !car.isAirborne
        ) {
          jumpForMine = true;
        }
      } else if (this.preset.mineReaction === 'low') {
        // На EASY детерминированная ~25% реакция на конкретную мину, чтобы боты иногда подрывались
        const shouldReact = this.hashId(`${car.id}:${mineAhead.id}`) % 4 === 0;
        if (
          shouldReact &&
          mineAhead.forwardDist >= 26 &&
          mineAhead.forwardDist <= 105 &&
          Math.abs(mineAhead.signedLateral) <= 28 &&
          car.ammo.jumps > 0 &&
          !car.isAirborne
        ) {
          jumpForMine = true;
        }
      }
    }

    // Дистанционно-инвариантное упреждение под плотный сплайн (SPLINE_SUBDIVISIONS = 14)
    const densityScale = clamp(centerline.length / 140, 0.85, 1.35);
    const speedRatio = clamp(speed / Math.max(1, car.stats.maxSpeed), 0, 1.25);
    const lookAheadBase = (isHard ? 5.6 : isEasy ? 6.1 : 5.8) * densityScale;
    const lookAheadNodes = clamp(
      lookAheadBase +
        speedRatio * 3.4 * densityScale -
        Math.min(2.2, peakWindowTurn * 2.4) * densityScale,
      5.0 * densityScale,
      9.8 * densityScale,
    );
    const targetSample = sampleCenterlineAt(
      track,
      projection.segmentIndex + projection.segmentT + lookAheadNodes,
    );

    // Ограничиваем боковое смещение безопасным коридором и плавно сводим к центру/апексу в поворотах
    const maxSafeLane = Math.max(16, targetSample.halfWidth * 0.45);
    const curvatureLaneScale = clamp(1 - (peakWindowTurn - 0.22) / 0.55, 0.15, 1);
    const edgeLaneScale =
      projection.distanceToEdge < 55 ? clamp(projection.distanceToEdge / 55, 0, 1) : 1;
    let effectiveLane =
      clamp(state.laneOffset, -maxSafeLane, maxSafeLane) * curvatureLaneScale * edgeLaneScale;

    // На HARD при входе в поворот плавно смещаемся к внутреннему апексу (с запасом >= 38 ед. от борта)
    if (isHard && peakWindowTurn > 0.28 && Math.abs(signedWindowTurn) > 0.18) {
      const apexDir = Math.sign(signedWindowTurn);
      const maxApexOffset = Math.max(0, targetSample.halfWidth - 38);
      const apexBlend = clamp((peakWindowTurn - 0.28) / 0.45, 0, 0.85);
      const desiredApexLane = apexDir * maxApexOffset * 0.82;
      effectiveLane = effectiveLane * (1 - apexBlend) + desiredApexLane * apexBlend;
    }

    // Приоритетное смещение полосы при активном объезде мины на HARD
    if (state.evadeTimer > 0) {
      const safeEvadeBound = Math.max(0, targetSample.halfWidth - 36);
      effectiveLane = clamp(state.evadeLaneOffset, -safeEvadeBound, safeEvadeBound);
    }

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

    const turnDeadzone = isHard ? 0.06 : isEasy ? 0.11 : 0.075;
    const turnLeft = angleError < -turnDeadzone;
    const turnRight = angleError > turnDeadzone;

    // Аркадное управление газом: плавные и средние дуги проходятся в дрифте на полном газу,
    // сброс газа и тормоз применяются только на острых шпильках, льду или сильном срыве курса
    const gripMultiplier =
      Number.isFinite(track.gripMultiplier) && track.gripMultiplier > 0
        ? clamp(track.gripMultiplier, 0.65, 1.1)
        : 1.0;
    const gripSpeedFactor = 0.86 + 0.14 * gripMultiplier;
    const skillProgress = clamp((this.difficulty - 0.7) / 0.35, 0, 1);
    const baseCornerRatio = isHard
      ? clamp((0.94 + skillProgress * 0.05) * gripSpeedFactor, 0.9, 0.99)
      : isEasy
        ? clamp((0.72 + skillProgress * 0.08) * gripSpeedFactor, 0.66, 0.8)
        : clamp((0.84 + skillProgress * 0.08) * gripSpeedFactor, 0.78, 0.92);
    const minCornerRatio = isHard ? 0.72 : isEasy ? 0.5 : 0.6;
    const sharpTurnThreshold = (isHard ? 0.6 : isEasy ? 0.46 : 0.52) * gripMultiplier;
    const approachingSharpTurn = peakWindowTurn > sharpTurnThreshold;
    const cornerSlope = isHard ? 0.22 : isEasy ? 0.34 : 0.28;
    const cornerTargetSpeed =
      car.stats.maxSpeed *
      clamp(
        baseCornerRatio - Math.max(0, peakWindowTurn - sharpTurnThreshold) * cornerSlope,
        minCornerRatio,
        0.99,
      );
    const hardMisaligned = absAngleError > (isHard ? 1.05 : isEasy ? 0.88 : 0.98);
    const coastAngleThreshold = isHard ? 0.78 : isEasy ? 0.55 : 0.68;

    let accelerate = true;
    let brake = false;

    if (hardMisaligned && speed > car.stats.maxSpeed * (isHard ? 0.65 : 0.5)) {
      accelerate = false;
      brake = true;
    } else if (approachingSharpTurn && speed > cornerTargetSpeed) {
      accelerate = false;
      const extremeIceHairpin =
        gripMultiplier < 0.8 && peakWindowTurn > 0.78 && speed > cornerTargetSpeed * 1.06;
      const extremeHairpin =
        peakWindowTurn > (isHard ? 0.98 : isEasy ? 0.76 : 0.88) * gripMultiplier &&
        speed > cornerTargetSpeed * (isHard ? 1.14 : 1.1);
      brake = extremeIceHairpin || extremeHairpin;
    } else if (absAngleError > coastAngleThreshold && speed > car.stats.maxSpeed * baseCornerRatio) {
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
    const jump = jumpForMine;

    const aggression = this.preset.weaponAggression;

    // Оружие (с кулдауном принятия решений, масштабируемым по weaponAggression)
    if (state.combatCooldown <= 0) {
      if (car.ammo.missiles > 0 && car.fireCooldown <= 0 && this.hasTargetInFrontCone(car, race)) {
        fireMissile = true;
        state.combatCooldown = Math.max(0.32, 1.15 / (this.difficulty * aggression));
      } else if (
        car.ammo.mines > 0 &&
        car.mineCooldown <= 0 &&
        this.hasPursuerBehind(car, race, peakWindowTurn)
      ) {
        dropMine = true;
        state.combatCooldown = Math.max(0.45, 1.4 / (this.difficulty * aggression));
      }
    }

    // Нитро на прямых, подъёмах и выходах из поворотов (на HARD — значительно агрессивнее)
    const nitroMaxAngle = isHard ? 0.24 : isEasy ? 0.14 : 0.2;
    const nitroMaxCurve = isHard ? 0.45 : isEasy ? 0.3 : 0.38;
    const nitroMinSpeedRatio = isHard ? 0.48 : isEasy ? 0.58 : 0.52;
    const nitroMinEdge = isHard ? 32 : 38;
    if (
      state.nitroCooldown <= 0 &&
      car.ammo.nitro > 0 &&
      car.nitroTimer <= 0 &&
      !car.isAirborne &&
      absAngleError < nitroMaxAngle &&
      peakWindowTurn < nitroMaxCurve &&
      projection.distanceToEdge > nitroMinEdge &&
      speed > car.stats.maxSpeed * nitroMinSpeedRatio
    ) {
      useNitro = true;
      state.nitroCooldown = isHard
        ? 1.6
        : Math.max(2.0, 3.6 / (this.difficulty * Math.max(0.75, aggression)));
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
        evadeLaneOffset: 0,
        evadeTimer: 0,
        stuckTimer: 0,
        reverseTimer: 0,
        reverseTurnDir: hash % 2 === 0 ? 1 : -1,
        lastProgress: null,
        goodProgressTimer: 0,
        combatCooldown: 1.0 + (hash % 4) * 0.35,
        nitroCooldown:
          this.preset.id === 'hard' ? 1.2 + (hash % 3) * 0.4 : 1.8 + (hash % 3) * 0.7,
      };
      this.states.set(car.id, existing);
    }
    return existing;
  }

  private updateTimers(state: BotRuntimeState, dt: number): void {
    if (state.reverseTimer > 0) {
      state.reverseTimer = Math.max(0, state.reverseTimer - dt);
    }
    if (state.evadeTimer > 0) {
      state.evadeTimer = Math.max(0, state.evadeTimer - dt);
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
   * На HARD добавляет линейное упреждение по скорости цели и увеличивает дальность прицела.
   */
  private hasTargetInFrontCone(bot: Car, race: RaceSessionState): boolean {
    const isHard = this.preset.id === 'hard';
    const isEasy = this.preset.id === 'easy';
    const maxRange = (isHard ? 430 : isEasy ? 330 : 360) + this.difficulty * 80;
    const coneHalfAngle = isHard ? 0.19 : isEasy ? 0.14 : 0.16;

    for (const other of race.cars) {
      if (other.id === bot.id || other.isDestroyed) {
        continue;
      }
      if (Math.abs(other.pos.z - bot.pos.z) > 22) {
        continue;
      }
      const rawDx = other.pos.x - bot.pos.x;
      const rawDy = other.pos.y - bot.pos.y;
      const dist = Math.hypot(rawDx, rawDy);
      if (dist < 58 || dist > maxRange) {
        continue;
      }

      // На HARD учитываем линейное упреждение цели (0.12..0.20 с)
      let aimDx = rawDx;
      let aimDy = rawDy;
      if (isHard) {
        const leadTime = clamp(dist / 2200, 0.12, 0.2);
        aimDx = rawDx + other.vel.x * leadTime;
        aimDy = rawDy + other.vel.y * leadTime;
      }

      const angleToTarget = Math.atan2(aimDy, aimDx);
      const diff = Math.abs(normalizeAngle(angleToTarget - bot.angle));
      if (diff <= coneHalfAngle) {
        return true;
      }
    }
    return false;
  }

  /**
   * Проверяет наличие преследователя сзади для сброса мины (или тактический сброс лидером на HARD).
   */
  private hasPursuerBehind(bot: Car, race: RaceSessionState, upcomingCurvature: number): boolean {
    const isHard = this.preset.id === 'hard';
    const isEasy = this.preset.id === 'easy';
    const backAngle = normalizeAngle(bot.angle + Math.PI);
    const maxRange = isHard ? 260 : isEasy ? 140 : 185;
    const coneHalfAngle = isHard ? 0.65 : isEasy ? 0.45 : 0.52;

    for (const other of race.cars) {
      if (other.id === bot.id || other.isDestroyed) {
        continue;
      }
      if (Math.abs(other.pos.z - bot.pos.z) > 28) {
        continue;
      }
      const dx = other.pos.x - bot.pos.x;
      const dy = other.pos.y - bot.pos.y;
      const dist = Math.hypot(dx, dy);

      const angleToOther = Math.atan2(dy, dx);
      const diff = Math.abs(normalizeAngle(angleToOther - backAngle));

      if (dist >= 42 && dist <= maxRange && diff <= coneHalfAngle) {
        return true;
      }

      // Тактический сброс мины лидером на HARD перед входом в поворот, если сзади едет соперник
      if (
        isHard &&
        bot.rank === 1 &&
        upcomingCurvature > 0.32 &&
        dist >= 45 &&
        dist <= 320 &&
        diff <= 0.85
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Находит ближайшую опасную мину по курсу бота с дистанцией и знаковым боковым смещением.
   */
  private findMineAhead(bot: Car, race: RaceSessionState): MineAheadInfo | null {
    const cosA = Math.cos(bot.angle);
    const sinA = Math.sin(bot.angle);
    const maxScanDist =
      this.preset.id === 'hard' ? 165 : this.preset.id === 'normal' ? 120 : 105;

    let closest: MineAheadInfo | null = null;

    for (const proj of race.projectiles) {
      if (!proj.active || proj.kind !== 'mine' || proj.armDelay > 0.15) {
        continue;
      }
      // Игнорируем мины, лежащие на другом уровне моста-восьмёрки
      if (Math.abs(proj.pos.z - bot.pos.z) > 26) {
        continue;
      }
      const dx = proj.pos.x - bot.pos.x;
      const dy = proj.pos.y - bot.pos.y;

      // Проекция положения мины в локальные оси машины (вперёд / вправо)
      const forwardDist = dx * cosA + dy * sinA;
      const signedLateral = -dx * sinA + dy * cosA;

      if (forwardDist >= 22 && forwardDist <= maxScanDist && Math.abs(signedLateral) <= 38) {
        if (closest === null || forwardDist < closest.forwardDist) {
          closest = {
            id: proj.id,
            forwardDist,
            signedLateral,
          };
        }
      }
    }
    return closest;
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
