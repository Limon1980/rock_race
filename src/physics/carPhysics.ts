import type {
  Car,
  CarPhysicsEvents,
  CarPhysicsStepOptions,
  ControlState,
  Track,
} from '../types/index.ts';
import { projectPointOnTrack, sampleBumpAt, sampleRampAt } from '../tracks/trackGeometry.ts';

/**
 * Константы аркадной 2.5D-физики вождения (плоскость XY + ось Z).
 */
export const CAR_COLLISION_RADIUS = 20;
export const NITRO_DURATION = 0.85;
export const MINE_CLEARANCE_Z = 14;

const GRAVITY = 640;
const GROUND_EPSILON = 2.5;
const GROUND_SNAP_MAX_DROP = 9.0;
const AIR_TURN_FACTOR = 0.28;
const AIR_DRAG = 0.18;
const NITRO_ACCEL_MULTIPLIER = 1.45;
const NITRO_MAX_SPEED_MULTIPLIER = 1.25;
const NITRO_AIR_THRUST_RATIO = 0.45;
const SPEED_DECAY_RATE = 3.2;

const SLOPE_GRAVITY_FACTOR = 0.32;
const DOWNHILL_MAX_SPEED_BONUS = 0.10;
const CREST_COOLDOWN_SEC = 0.35;
const CREST_MIN_SPEED_RATIO = 0.60;
const CREST_MIN_BEHIND_SLOPE = 0.10;
const CREST_MAX_AHEAD_SLOPE = -0.10;
const CREST_MIN_GEOMETRIC_DROP = 0.24;
const ROLLER_MIN_SPEED_RATIO = 0.50;
const CONCAVE_MIN_SLOPE_RISE = 0.035;
const CONCAVE_SLOPE_RISE_SPAN = 0.08;
const CONCAVE_DRAG_RATE = 0.55;
const HARD_LANDING_VZ = 120;
const BUMP_HIGH_SPEED_RATIO = 0.52;
const BUMP_HOP_MIN_VZ = 58;
const WASHBOARD_MIN_SPEED = 65;
const WASHBOARD_DRAG_RATE = 1.30;

const BRAKE_FORCE_MULTIPLIER = 1.65;
const REVERSE_SPEED_RATIO = 0.42;
const ROLLING_DRAG = 0.8;
const LINEAR_FRICTION = 85;
const IDLE_TURN_FACTOR = 0.68;
const WALL_RESTITUTION = 0.42;
const WALL_TANGENT_RETENTION = 0.68;
const DRIFT_MIN_LATERAL_SPEED = 55;
const DRIFT_MAX_LATERAL_SPEED = 200;
const MIN_FORWARD_FOR_DRIFT = 90;
const TURN_SCRUB_MIN_LATERAL_SPEED = 35;
const TURN_SCRUB_DRAG_RATE = 0.42;
const PITCH_SMOOTHING_RATE = 12;
const PITCH_MIN_AIR = -0.36;
const PITCH_MAX_AIR = 0.46;
const PITCH_MIN_GROUND = -0.38;
const PITCH_MAX_GROUND = 0.42;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Вычисляет чистый геометрический уклон dZ/dS сегмента осевой линии трассы.
 * Не зависит от шага dt и мелких подруливаний игрока.
 */
function getTrackSegmentSlope(track: Track, segmentIndex: number): number {
  const pts = track.centerline;
  const count = pts.length;
  if (count < 2) {
    return 0;
  }
  const i0 = ((segmentIndex % count) + count) % count;
  const i1 = i0 + 1 < count ? i0 + 1 : 0;
  const p0 = pts[i0];
  const p1 = pts[i1];
  const ds = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  return ds > 1e-4 ? (p1.elevation - p0.elevation) / ds : 0;
}

/**
 * Нормализует угол в диапазон [-PI, PI].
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
 * Чистый шаг симуляции 2.5D-физики машины:
 * - танковый поворот корпуса (ослабленный в воздухе);
 * - разложение скорости на продольную и боковую (модель дрифта через lateralGrip);
 * - активация нитро с бустом ускорения и максимальной скорости;
 * - гравитация по оси Z, активный прыжок по кнопке и вылет с трамплинов;
 * - упругий отскок от шипастых отбойников с выталкиванием внутрь полотна.
 *
 * Не зависит от DOM, Canvas и AudioContext.
 */
export function stepCarPhysics(
  car: Car,
  controls: ControlState,
  track: Track,
  dt: number,
  stepOptions?: CarPhysicsStepOptions,
): CarPhysicsEvents {
  const events: CarPhysicsEvents = {
    wallHit: false,
    wallHitSpeed: 0,
    rampLaunch: false,
    landed: false,
    driftIntensity: 0,
  };

  if (!Number.isFinite(dt) || dt <= 0 || car.isDestroyed) {
    return events;
  }

  const wasAirborne = car.isAirborne;

  // Эффективное гашение неровностей и приземлений от подвески SPRINGS и воздушной подушки Air Blade
  const rawDamping = Number.isFinite(car.stats.bumpDamping) ? (car.stats.bumpDamping ?? 0) : 0;
  const hoverSmooth = clamp(
    Number.isFinite(car.stats.hoverSmoothness) ? (car.stats.hoverSmoothness ?? 0) : 0,
    0,
    1,
  );
  const effectiveBumpAbsorption = Math.max(clamp(rawDamping, 0, 1), hoverSmooth);
  const bumpSeverity = 1 - effectiveBumpAbsorption;
  const iceBonus = clamp(
    Number.isFinite(car.stats.iceGripBonus) ? (car.stats.iceGripBonus ?? 0) : 0,
    0,
    1,
  );
  const turnRetention = clamp(
    Number.isFinite(car.stats.turnSpeedRetention) ? (car.stats.turnSpeedRetention ?? 0) : 0,
    0,
    0.8,
  );

  // 1. Обновление таймера нитро и анти-дребезг таймера гребня
  if (car.nitroTimer > 0) {
    car.nitroTimer = Math.max(0, car.nitroTimer - dt);
  }
  if ((car.crestCooldown ?? 0) > 0) {
    car.crestCooldown = Math.max(0, (car.crestCooldown ?? 0) - dt);
  }

  if (controls.useNitro && car.nitroTimer <= 0) {
    if (car.ammo.nitro > 0) {
      car.ammo.nitro -= 1;
      car.nitroTimer = NITRO_DURATION;
      events.nitroActivated = true;
    } else {
      events.outOfNitroCharges = true;
    }
  }

  const isNitroActive = car.nitroTimer > 0;

  // 2. Активный прыжок по кнопке (доступен только на земле)
  const isOnGroundBeforeStep = !car.isAirborne && car.pos.z <= car.groundZ + GROUND_EPSILON;
  if (controls.jump && isOnGroundBeforeStep) {
    if (car.ammo.jumps > 0) {
      car.ammo.jumps -= 1;
      car.vel.z = car.stats.jumpImpulse;
      car.isAirborne = true;
      events.jumped = true;
    } else {
      events.outOfJumpCharges = true;
    }
  }

  // 3. Танковый поворот корпуса (в воздухе управление сильно ослаблено)
  const turnInput = (controls.turnRight ? 1 : 0) - (controls.turnLeft ? 1 : 0);
  const currentPlanarSpeed = Math.hypot(car.vel.x, car.vel.y);
  const speedRatio = Math.min(1, currentPlanarSpeed / Math.max(1, car.stats.maxSpeed * 0.35));
  const groundTurnFactor = IDLE_TURN_FACTOR + (1 - IDLE_TURN_FACTOR) * speedRatio;
  const turnFactor = car.isAirborne ? AIR_TURN_FACTOR : groundTurnFactor;
  car.angle = normalizeAngle(car.angle + turnInput * car.stats.turnRate * turnFactor * dt);

  // 4. Разложение текущей скорости на продольную и поперечную составляющие
  const forwardX = Math.cos(car.angle);
  const forwardY = Math.sin(car.angle);
  const rightX = -forwardY;
  const rightY = forwardX;

  let forwardSpeed = car.vel.x * forwardX + car.vel.y * forwardY;
  let lateralSpeed = car.vel.x * rightX + car.vel.y * rightY;

  const rawPace = stepOptions?.paceMultiplier;
  const paceScale =
    typeof rawPace === 'number' && Number.isFinite(rawPace) ? clamp(rawPace, 0.92, 1.08) : 1.0;

  const effectiveAccel =
    car.stats.acceleration * (isNitroActive ? NITRO_ACCEL_MULTIPLIER : 1) * paceScale;
  const effectiveMaxSpeed =
    car.stats.maxSpeed * (isNitroActive ? NITRO_MAX_SPEED_MULTIPLIER : 1) * paceScale;
  const maxReverseSpeed = car.stats.maxSpeed * REVERSE_SPEED_RATIO;

  // Снимаем уклон и неровность под машиной ДО шага по XY для расчёта тяги, сцепления и рельефа
  let prevGroundSlope = 0;
  let prevDirectionalSlope = 0;

  if (!car.isAirborne) {
    const prevProj = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track, {
      hintSegmentIndex: car.trackSegmentIndex,
      currentZ: car.pos.z,
    });
    car.trackSegmentIndex = prevProj.segmentIndex;
    prevGroundSlope = prevProj.groundSlope;
    const prevHeadingAlign = forwardX * prevProj.tangent.x + forwardY * prevProj.tangent.y;
    prevDirectionalSlope = prevGroundSlope * prevHeadingAlign;

    const prevRampSample = sampleRampAt({ x: car.pos.x, y: car.pos.y }, track, car.angle);
    const prevBumpSample =
      prevRampSample === null ? sampleBumpAt({ x: car.pos.x, y: car.pos.y }, track) : null;

    // Модификатор сцепления покрытия планеты (1.0 норма, 0.72 лёд NHO) с учётом перка iceGripBonus (Battle Trak)
    const rawGrip = track.gripMultiplier;
    const gripMultiplier =
      Number.isFinite(rawGrip) && rawGrip > 0
        ? Math.max(0.35, Math.min(1.5, rawGrip))
        : 1.0;
    const effectiveGripMultiplier =
      gripMultiplier < 1
        ? gripMultiplier + (1 - gripMultiplier) * iceBonus
        : gripMultiplier;
    // На скользком покрытии тяга разгона слегка снижается, гусеницы Battle Trak компенсируют пробуксовку
    const tractionFactor =
      effectiveGripMultiplier < 1 ? 0.75 + 0.25 * effectiveGripMultiplier : 1.0;

    // На крутом спуске допускаем временный прирост максимальной скорости до +10%
    const downhillBonus =
      prevDirectionalSlope < -0.01
        ? Math.min(DOWNHILL_MAX_SPEED_BONUS, -prevDirectionalSlope * 0.32)
        : 0;
    const slopeMaxSpeed = effectiveMaxSpeed * (1 + downhillBonus);

    // 5a. На земле: газ, нитро, тормоз, влияние уклона (slope) и боковое сцепление
    if (isNitroActive || (controls.accelerate && !controls.brake)) {
      forwardSpeed += effectiveAccel * tractionFactor * dt;
      // Продольная проекция гравитации на подъёмах и спусках
      forwardSpeed -= GRAVITY * prevDirectionalSlope * SLOPE_GRAVITY_FACTOR * dt;
      if (forwardSpeed > slopeMaxSpeed) {
        // Плавное возвращение к пределу после нитро или выравнивания спуска
        const excess = forwardSpeed - slopeMaxSpeed;
        forwardSpeed = slopeMaxSpeed + excess * Math.exp(-SPEED_DECAY_RATE * dt);
      }
    } else if (controls.brake && !controls.accelerate) {
      if (forwardSpeed > 15) {
        forwardSpeed = Math.max(
          0,
          forwardSpeed -
            car.stats.acceleration * BRAKE_FORCE_MULTIPLIER * effectiveGripMultiplier * dt,
        );
      } else {
        forwardSpeed = Math.max(
          -maxReverseSpeed,
          forwardSpeed - car.stats.acceleration * 0.75 * tractionFactor * dt,
        );
      }
      forwardSpeed -= GRAVITY * prevDirectionalSlope * SLOPE_GRAVITY_FACTOR * 0.5 * dt;
    } else {
      forwardSpeed -= GRAVITY * prevDirectionalSlope * SLOPE_GRAVITY_FACTOR * dt;
      const effectiveRollingDrag = ROLLING_DRAG * effectiveGripMultiplier;
      const effectiveLinearFriction = LINEAR_FRICTION * effectiveGripMultiplier;
      const dragFactor = Math.exp(-effectiveRollingDrag * dt);
      forwardSpeed *= dragFactor;
      if (Math.abs(forwardSpeed) <= effectiveLinearFriction * dt) {
        forwardSpeed = 0;
      } else {
        forwardSpeed -= Math.sign(forwardSpeed) * effectiveLinearFriction * dt;
      }
    }

    // Потеря продольной скорости от бокового трения шин в повороте; turnSpeedRetention (Air Blade) снижает скраб
    if (
      turnInput !== 0 &&
      Math.abs(lateralSpeed) > TURN_SCRUB_MIN_LATERAL_SPEED &&
      forwardSpeed > 40
    ) {
      const scrubRatio = clamp(
        (Math.abs(lateralSpeed) - TURN_SCRUB_MIN_LATERAL_SPEED) / 165,
        0,
        1,
      );
      const effectiveScrubRate = TURN_SCRUB_DRAG_RATE * (1 - turnRetention);
      forwardSpeed *= Math.exp(-effectiveScrubRate * scrubRatio * dt);
    }

    // Гашение скорости на гребёнке («стиральной доске») пропорционально bumpSeverity подвески
    let bumpGripMultiplier = 1;
    if (prevBumpSample !== null) {
      if (prevBumpSample.zone.kind === 'washboard') {
        if (currentPlanarSpeed > WASHBOARD_MIN_SPEED && bumpSeverity > 0.02) {
          forwardSpeed *= Math.exp(-WASHBOARD_DRAG_RATE * bumpSeverity * dt);
          const washSpeedRatio = clamp(
            (currentPlanarSpeed - WASHBOARD_MIN_SPEED) /
              Math.max(1, car.stats.maxSpeed - WASHBOARD_MIN_SPEED),
            0,
            1,
          );
          events.washboardIntensity = clamp(washSpeedRatio * bumpSeverity, 0, 1);
        }
      } else if (
        currentPlanarSpeed >= car.stats.maxSpeed * BUMP_HIGH_SPEED_RATIO &&
        bumpSeverity > 0.05
      ) {
        // Кратковременная потеря части бокового сцепления на кочке/яме при высокой скорости
        bumpGripMultiplier = 1 - 0.35 * bumpSeverity;
      }
    }

    // Ускоренное выравнивание вектора тяги после выхода из поворота (перк turnSpeedRetention)
    const exitAlignBoost =
      turnInput === 0 && Math.abs(lateralSpeed) > 20 ? 1 + turnRetention * 0.65 : 1;

    // Гашение поперечного скольжения с учётом планетарного сцепления и перка iceGripBonus
    const effectiveLateralGrip = Math.max(
      0.1,
      car.stats.lateralGrip * effectiveGripMultiplier * bumpGripMultiplier * exitAlignBoost,
    );
    const lateralDecay = Math.exp(-effectiveLateralGrip * dt);
    lateralSpeed *= lateralDecay;

    const absLateral = Math.abs(lateralSpeed);
    if (absLateral > DRIFT_MIN_LATERAL_SPEED && Math.abs(forwardSpeed) > MIN_FORWARD_FOR_DRIFT) {
      events.driftIntensity = Math.min(
        1,
        (absLateral - DRIFT_MIN_LATERAL_SPEED) / (DRIFT_MAX_LATERAL_SPEED - DRIFT_MIN_LATERAL_SPEED),
      );
    }

    car.vel.x = forwardX * forwardSpeed + rightX * lateralSpeed;
    car.vel.y = forwardY * forwardSpeed + rightY * lateralSpeed;
  } else {
    // 5b. В воздухе: сохраняем инерцию полёта с минимальным сопротивлением
    const airFactor = Math.exp(-AIR_DRAG * dt);
    car.vel.x *= airFactor;
    car.vel.y *= airFactor;

    // Реактивная тяга нитро работает и в полёте (ослабленно)
    if (isNitroActive) {
      car.vel.x += forwardX * effectiveAccel * NITRO_AIR_THRUST_RATIO * dt;
      car.vel.y += forwardY * effectiveAccel * NITRO_AIR_THRUST_RATIO * dt;
      const airSpeed = Math.hypot(car.vel.x, car.vel.y);
      if (airSpeed > effectiveMaxSpeed) {
        const scale = effectiveMaxSpeed / airSpeed;
        car.vel.x *= scale;
        car.vel.y *= scale;
      }
    }
  }

  // 6. Интегрирование позиции в плоскости XY
  car.pos.x += car.vel.x * dt;
  car.pos.y += car.vel.y * dt;

  // 7. Проверка границ трассы и упругий отскок от шипастых отбойников
  const projection = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track, {
    hintSegmentIndex: car.trackSegmentIndex,
    currentZ: car.pos.z,
  });
  car.trackSegmentIndex = projection.segmentIndex;
  const maxAllowedOffset = Math.max(0, projection.halfWidth - CAR_COLLISION_RADIUS);

  if (projection.distanceFromCenter > maxAllowedOffset) {
    const nx = projection.inwardNormal.x;
    const ny = projection.inwardNormal.y;

    // Выталкиваем машину строго на внутреннюю границу отбойника
    car.pos.x = projection.closestPoint.x - nx * maxAllowedOffset;
    car.pos.y = projection.closestPoint.y - ny * maxAllowedOffset;

    // Разложение скорости по нормали стены и касательной
    const normalVelocity = car.vel.x * nx + car.vel.y * ny;
    if (normalVelocity < 0) {
      const tx = -ny;
      const ty = nx;
      const tangentVelocity = car.vel.x * tx + car.vel.y * ty;

      const reflectedNormal = -normalVelocity * WALL_RESTITUTION;
      const dampedTangent = tangentVelocity * WALL_TANGENT_RETENTION;

      car.vel.x = nx * reflectedNormal + tx * dampedTangent;
      car.vel.y = ny * reflectedNormal + ty * dampedTangent;

      events.wallHit = true;
      events.wallHitSpeed = -normalVelocity;
      events.wallHitNormal = { x: nx, y: ny };
      events.wallHitPos = {
        x: car.pos.x - nx * CAR_COLLISION_RADIUS * 0.7,
        y: car.pos.y - ny * CAR_COLLISION_RADIUS * 0.7,
        z: car.pos.z + 8,
      };
    }
  }

  // 8. Вертикальная физика (ось Z): трамплины, бугры/ямы, отрыв на горках, гравитация и приземление
  const baseGroundZ = projection.groundZ;
  const rampSample = sampleRampAt({ x: car.pos.x, y: car.pos.y }, track, car.angle);
  const bumpSample =
    rampSample === null ? sampleBumpAt({ x: car.pos.x, y: car.pos.y }, track) : null;

  let surfaceZ = baseGroundZ;
  if (rampSample !== null) {
    const rampSurfaceZ = baseGroundZ + rampSample.height;
    // Если машина заезжает с правильной стороны или уже находится над рампой
    if (rampSample.aligned || car.pos.z >= rampSurfaceZ - 6) {
      surfaceZ = Math.max(baseGroundZ, rampSurfaceZ);
    }
  } else if (bumpSample !== null) {
    // Воздушная подушка (hoverSmoothness = 1.0 у Air Blade) сглаживает локальные бугры/ямы/гребёнку
    surfaceZ = baseGroundZ + bumpSample.heightOffset * (1 - hoverSmooth);
  }

  car.groundZ = surfaceZ;

  const planarSpeed = Math.hypot(car.vel.x, car.vel.y);
  const currHeadingAlign = forwardX * projection.tangent.x + forwardY * projection.tangent.y;
  const currDirectionalSlope = projection.groundSlope * currHeadingAlign;

  // Подъём по трамплину и вылет с верхней кромки
  if (rampSample !== null && rampSample.aligned) {
    const rampCos = Math.cos(rampSample.ramp.angle);
    const rampSin = Math.sin(rampSample.ramp.angle);
    const rampForwardSpeed = car.vel.x * rampCos + car.vel.y * rampSin;

    if (rampForwardSpeed > 65 && car.pos.z <= surfaceZ + 5) {
      if (rampSample.progress >= 0.78) {
        const launchSpeedRatio = Math.min(1.3, rampForwardSpeed / Math.max(1, car.stats.maxSpeed));
        const rampBoostMult = clamp(
          Number.isFinite(car.stats.rampBoostMultiplier)
            ? (car.stats.rampBoostMultiplier ?? 1)
            : 1,
          0.8,
          1.35,
        );
        const desiredLaunchVz =
          (rampForwardSpeed * rampSample.slope * 1.15 +
            rampSample.ramp.launchBoost * (0.45 + 0.55 * launchSpeedRatio)) *
          rampBoostMult;

        if (car.vel.z < desiredLaunchVz * 0.75) {
          car.vel.z = desiredLaunchVz;
          car.pos.z = Math.max(car.pos.z, surfaceZ + 1.5);
          car.isAirborne = true;
          events.rampLaunch = true;
        }
      } else if (!events.jumped) {
        // Плавный подъём по поверхности трамплина без раннего отрыва
        car.pos.z = Math.max(car.pos.z, surfaceZ);
        car.vel.z = Math.max(car.vel.z, rampForwardSpeed * rampSample.slope * 0.9);
      }
    }
  } else if (!wasAirborne && !car.isAirborne && !events.jumped) {
    // 8a. Короткий подброс на одиночном бугре (bump) или выходе из ямы (dip) на высокой скорости
    if (
      bumpSample !== null &&
      (bumpSample.zone.kind === 'bump' || bumpSample.zone.kind === 'dip') &&
      planarSpeed >= car.stats.maxSpeed * BUMP_HIGH_SPEED_RATIO &&
      bumpSeverity > 0.05
    ) {
      const inLaunchWindow =
        bumpSample.zone.kind === 'bump'
          ? bumpSample.progress >= 0.45 && bumpSample.progress <= 0.75
          : bumpSample.progress >= 0.65 && bumpSample.progress <= 0.92;

      if (inLaunchWindow) {
        const bumpSpeedRatio = clamp(planarSpeed / Math.max(1, car.stats.maxSpeed), 0, 1.3);
        const rawImpact = clamp(bumpSpeedRatio * bumpSeverity, 0, 1);
        const rawHopVz = bumpSample.zone.amplitude * 13.5 * bumpSpeedRatio * bumpSeverity;
        if (rawHopVz >= BUMP_HOP_MIN_VZ) {
          car.vel.z = clamp(rawHopVz, 70, 165);
          car.pos.z = Math.max(car.pos.z, surfaceZ + 2.0);
          car.isAirborne = true;
          events.bumpImpact = rawImpact;
        } else {
          // Прокачанная подвеска гасит удар без отрыва колёс
          events.bumpImpact = rawImpact * 0.45;
        }
      }
    }

    // 8b. Естественный вылет с гребня-нырка (crest_drop) по чисто геометрическому перелому
    // между сегментами seg - 1 (подъём) и seg + 1 (нырок вниз), без шумного деления на dt
    if (
      !car.isAirborne &&
      (car.crestCooldown ?? 0) <= 0 &&
      planarSpeed > car.stats.maxSpeed * CREST_MIN_SPEED_RATIO &&
      currHeadingAlign > 0.45
    ) {
      const slopeBehind = getTrackSegmentSlope(track, projection.segmentIndex - 1);
      const slopeAhead = getTrackSegmentSlope(track, projection.segmentIndex + 1);
      const geometricCrestDrop = slopeBehind - slopeAhead;

      if (
        slopeBehind > CREST_MIN_BEHIND_SLOPE &&
        slopeAhead < CREST_MAX_AHEAD_SLOPE &&
        geometricCrestDrop > CREST_MIN_GEOMETRIC_DROP &&
        projection.groundSlope < slopeBehind * 0.65
      ) {
        const launchClimbSlope = Math.max(prevDirectionalSlope, slopeBehind * currHeadingAlign);
        const launchVerticalVel = planarSpeed * launchClimbSlope;
        car.vel.z = clamp(launchVerticalVel * 1.45, 130, 245);
        car.pos.z = Math.max(car.pos.z, surfaceZ + GROUND_EPSILON + 1.0);
        car.isAirborne = true;
        car.crestCooldown = CREST_COOLDOWN_SEC;
        events.crestLaunch = true;
      }
    }

    // 8c. Мягкое демпфирование скорости на выраженных вогнутых перегибах (без деления на dt и спама bumpImpact)
    if (
      !car.isAirborne &&
      planarSpeed > car.stats.maxSpeed * ROLLER_MIN_SPEED_RATIO &&
      bumpSeverity > 0.02 &&
      currHeadingAlign > 0.35
    ) {
      const geometricSlopeRise = projection.groundSlope - prevGroundSlope;
      if (geometricSlopeRise > CONCAVE_MIN_SLOPE_RISE) {
        const compRatio = clamp(
          (geometricSlopeRise - CONCAVE_MIN_SLOPE_RISE) / CONCAVE_SLOPE_RISE_SPAN,
          0,
          1,
        );
        const dragFactor = Math.exp(-CONCAVE_DRAG_RATE * compRatio * bumpSeverity * dt);
        car.vel.x *= dragFactor;
        car.vel.y *= dragFactor;
      }
    }
  }

  // Гравитация и интегрирование высоты (на крутых спусках без предшествующего подъёма машина прижата к полотну)
  const stayGrounded =
    !wasAirborne &&
    !car.isAirborne &&
    !events.jumped &&
    !events.rampLaunch &&
    !events.crestLaunch &&
    car.vel.z <= 0 &&
    car.pos.z - surfaceZ <= GROUND_SNAP_MAX_DROP;

  if (stayGrounded) {
    car.pos.z = surfaceZ;
    car.vel.z = 0;
    car.isAirborne = false;
  } else {
    if (car.pos.z > surfaceZ || car.vel.z > 0) {
      car.vel.z -= GRAVITY * dt;
      car.pos.z += car.vel.z * dt;
    }

    // Проверка контакта с поверхностью и жёсткого приземления (демпфирование от SPRINGS)
    if (car.pos.z <= surfaceZ) {
      const impactVz = -car.vel.z;
      if (wasAirborne && impactVz > 85) {
        events.landed = true;
        if (impactVz > HARD_LANDING_VZ && bumpSeverity > 0.02) {
          const impactFactor = clamp((impactVz - HARD_LANDING_VZ) / 180, 0.25, 1.0);
          const landingImpact = clamp(impactFactor * bumpSeverity, 0, 1);
          const speedLoss = clamp(0.05 + 0.05 * impactFactor, 0, 0.1) * bumpSeverity;
          car.vel.x *= 1 - speedLoss;
          car.vel.y *= 1 - speedLoss;
          events.bumpImpact = Math.max(events.bumpImpact ?? 0, landingImpact);
        }
      }
      car.pos.z = surfaceZ;
      car.vel.z = 0;
      car.isAirborne = false;
    } else {
      car.isAirborne = car.pos.z - surfaceZ > GROUND_EPSILON;
    }
  }

  // 9. Расчёт наклона корпуса по тангажу (pitch): полёт -> трамплин -> уклон и кочки полотна
  let targetPitch = 0;
  if (car.isAirborne) {
    const rawAirPitch = Math.atan2(car.vel.z, Math.max(140, planarSpeed)) * 0.85;
    targetPitch = clamp(rawAirPitch, PITCH_MIN_AIR, PITCH_MAX_AIR);
  } else if (rampSample !== null && rampSample.aligned) {
    targetPitch = Math.atan(rampSample.slope);
  } else {
    const localBumpSlope = bumpSample !== null ? bumpSample.slopeOffset * (1 - hoverSmooth) : 0;
    const washboardVibration =
      bumpSample !== null &&
      bumpSample.zone.kind === 'washboard' &&
      planarSpeed > WASHBOARD_MIN_SPEED
        ? Math.sin(bumpSample.progress * Math.PI * Math.max(1, bumpSample.zone.cycles) * 2) *
          0.05 *
          bumpSeverity
        : 0;
    targetPitch = clamp(
      Math.atan(currDirectionalSlope + localBumpSlope * 0.45) + washboardVibration,
      PITCH_MIN_GROUND,
      PITCH_MAX_GROUND,
    );
  }

  const currentPitch = Number.isFinite(car.pitch) ? car.pitch : 0;
  const pitchAlpha = 1 - Math.exp(-PITCH_SMOOTHING_RATE * dt);
  car.pitch = currentPitch + (targetPitch - currentPitch) * pitchAlpha;

  // Защита от NaN по всем осям
  if (
    !Number.isFinite(car.pos.x) ||
    !Number.isFinite(car.pos.y) ||
    !Number.isFinite(car.pos.z) ||
    !Number.isFinite(car.vel.x) ||
    !Number.isFinite(car.vel.y) ||
    !Number.isFinite(car.vel.z) ||
    !Number.isFinite(car.pitch)
  ) {
    const fallback = track.startGrid[0];
    const fallbackProj = projectPointOnTrack(fallback.pos, track);
    car.pos.x = fallback.pos.x;
    car.pos.y = fallback.pos.y;
    car.pos.z = fallbackProj.groundZ;
    car.vel.x = 0;
    car.vel.y = 0;
    car.vel.z = 0;
    car.pitch = 0;
    car.groundZ = fallbackProj.groundZ;
    car.trackSegmentIndex = fallbackProj.segmentIndex;
    car.crestCooldown = 0;
    car.isAirborne = false;
  }

  return events;
}
