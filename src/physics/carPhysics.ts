import type { Car, CarPhysicsEvents, ControlState, Track } from '../types/index.ts';
import { projectPointOnTrack, sampleRampAt } from '../tracks/trackGeometry.ts';

/**
 * Константы аркадной 2.5D-физики вождения (плоскость XY + ось Z).
 */
export const CAR_COLLISION_RADIUS = 20;
export const NITRO_DURATION = 0.85;
export const MINE_CLEARANCE_Z = 14;

const GRAVITY = 640;
const GROUND_EPSILON = 2.5;
const AIR_TURN_FACTOR = 0.28;
const AIR_DRAG = 0.18;
const NITRO_ACCEL_MULTIPLIER = 1.45;
const NITRO_MAX_SPEED_MULTIPLIER = 1.25;
const NITRO_AIR_THRUST_RATIO = 0.45;
const SPEED_DECAY_RATE = 3.2;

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
const PITCH_SMOOTHING_RATE = 12;
const PITCH_MIN_AIR = -0.34;
const PITCH_MAX_AIR = 0.42;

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

  // 1. Обновление таймера и активация нитро
  if (car.nitroTimer > 0) {
    car.nitroTimer = Math.max(0, car.nitroTimer - dt);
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

  const effectiveAccel = car.stats.acceleration * (isNitroActive ? NITRO_ACCEL_MULTIPLIER : 1);
  const effectiveMaxSpeed = car.stats.maxSpeed * (isNitroActive ? NITRO_MAX_SPEED_MULTIPLIER : 1);
  const maxReverseSpeed = car.stats.maxSpeed * REVERSE_SPEED_RATIO;

  if (!car.isAirborne) {
    // Модификатор сцепления покрытия планеты (1.0 норма, 0.72 лёд NHO) с безопасным clamp
    const rawGrip = track.gripMultiplier;
    const gripMultiplier =
      Number.isFinite(rawGrip) && rawGrip > 0
        ? Math.max(0.35, Math.min(1.5, rawGrip))
        : 1.0;

    // 5a. На земле: газ, нитро, тормоз и боковое сцепление (дрифт с учётом покрытия планеты)
    if (isNitroActive || (controls.accelerate && !controls.brake)) {
      forwardSpeed += effectiveAccel * dt;
      if (forwardSpeed > effectiveMaxSpeed) {
        // Плавное возвращение к пределу после окончания нитро
        const excess = forwardSpeed - effectiveMaxSpeed;
        forwardSpeed = effectiveMaxSpeed + excess * Math.exp(-SPEED_DECAY_RATE * dt);
      }
    } else if (controls.brake && !controls.accelerate) {
      if (forwardSpeed > 15) {
        forwardSpeed = Math.max(0, forwardSpeed - car.stats.acceleration * BRAKE_FORCE_MULTIPLIER * dt);
      } else {
        forwardSpeed = Math.max(-maxReverseSpeed, forwardSpeed - car.stats.acceleration * 0.75 * dt);
      }
    } else {
      const effectiveRollingDrag = ROLLING_DRAG * gripMultiplier;
      const effectiveLinearFriction = LINEAR_FRICTION * gripMultiplier;
      const dragFactor = Math.exp(-effectiveRollingDrag * dt);
      forwardSpeed *= dragFactor;
      if (Math.abs(forwardSpeed) <= effectiveLinearFriction * dt) {
        forwardSpeed = 0;
      } else {
        forwardSpeed -= Math.sign(forwardSpeed) * effectiveLinearFriction * dt;
      }
    }

    // Гашение поперечного скольжения с учётом планетарного сцепления (на льду занос ощутимо шире)
    const effectiveLateralGrip = Math.max(0.1, car.stats.lateralGrip * gripMultiplier);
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
  const projection = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track);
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

  // 8. Вертикальная физика (ось Z): трамплины, гравитация и приземление
  const baseGroundZ = projection.groundZ;
  const rampSample = sampleRampAt({ x: car.pos.x, y: car.pos.y }, track, car.angle);

  let surfaceZ = baseGroundZ;
  if (rampSample !== null) {
    const rampSurfaceZ = baseGroundZ + rampSample.height;
    // Если машина заезжает с правильной стороны или уже находится над рампой
    if (rampSample.aligned || car.pos.z >= rampSurfaceZ - 6) {
      surfaceZ = Math.max(baseGroundZ, rampSurfaceZ);
    }
  }

  car.groundZ = surfaceZ;

  // Подъём по трамплину и вылет с верхней кромки
  if (rampSample !== null && rampSample.aligned) {
    const rampCos = Math.cos(rampSample.ramp.angle);
    const rampSin = Math.sin(rampSample.ramp.angle);
    const rampForwardSpeed = car.vel.x * rampCos + car.vel.y * rampSin;

    if (rampForwardSpeed > 65 && car.pos.z <= surfaceZ + 5) {
      if (rampSample.progress >= 0.78) {
        const launchSpeedRatio = Math.min(1.3, rampForwardSpeed / Math.max(1, car.stats.maxSpeed));
        const desiredLaunchVz =
          rampForwardSpeed * rampSample.slope * 1.15 +
          rampSample.ramp.launchBoost * (0.45 + 0.55 * launchSpeedRatio);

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
  }

  // Гравитация и интегрирование высоты
  if (car.pos.z > surfaceZ || car.vel.z > 0) {
    car.vel.z -= GRAVITY * dt;
    car.pos.z += car.vel.z * dt;
  }

  // Проверка контакта с поверхностью и приземления
  if (car.pos.z <= surfaceZ) {
    if (wasAirborne && car.vel.z < -85) {
      events.landed = true;
    }
    car.pos.z = surfaceZ;
    car.vel.z = 0;
    car.isAirborne = false;
  } else {
    car.isAirborne = car.pos.z - surfaceZ > GROUND_EPSILON;
  }

  // 9. Расчёт наклона корпуса по тангажу (pitch): полёт -> трамплин -> ровное полотно
  const planarSpeed = Math.hypot(car.vel.x, car.vel.y);
  let targetPitch = 0;
  if (car.isAirborne) {
    const rawAirPitch = Math.atan2(car.vel.z, Math.max(140, planarSpeed)) * 0.85;
    targetPitch = Math.max(PITCH_MIN_AIR, Math.min(PITCH_MAX_AIR, rawAirPitch));
  } else if (rampSample !== null && rampSample.aligned) {
    targetPitch = Math.atan(rampSample.slope);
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
    car.pos.x = fallback.pos.x;
    car.pos.y = fallback.pos.y;
    car.pos.z = 0;
    car.vel.x = 0;
    car.vel.y = 0;
    car.vel.z = 0;
    car.pitch = 0;
    car.groundZ = 0;
    car.isAirborne = false;
  }

  return events;
}
