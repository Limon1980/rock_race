import type { Car, CarPhysicsEvents, ControlState, Track } from '../types/index.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';

/**
 * Константы аркадной физики вождения (плоскость XY).
 */
export const CAR_COLLISION_RADIUS = 20;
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
 * Чистый шаг симуляции физики машины в плоскости XY:
 * - танковый поворот корпуса;
 * - разложение скорости на продольную и боковую (модель дрифта через lateralGrip);
 * - упругий отскок от отбойников с выталкиванием внутрь полотна.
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

  // 1. Танковый поворот корпуса
  const turnInput = (controls.turnRight ? 1 : 0) - (controls.turnLeft ? 1 : 0);
  const currentPlanarSpeed = Math.hypot(car.vel.x, car.vel.y);
  const speedRatio = Math.min(1, currentPlanarSpeed / Math.max(1, car.stats.maxSpeed * 0.35));
  const turnFactor = IDLE_TURN_FACTOR + (1 - IDLE_TURN_FACTOR) * speedRatio;
  car.angle = normalizeAngle(car.angle + turnInput * car.stats.turnRate * turnFactor * dt);

  // 2. Разложение текущей скорости на продольную (вдоль носа) и поперечную (боковое скольжение)
  const forwardX = Math.cos(car.angle);
  const forwardY = Math.sin(car.angle);
  const rightX = -forwardY;
  const rightY = forwardX;

  let forwardSpeed = car.vel.x * forwardX + car.vel.y * forwardY;
  let lateralSpeed = car.vel.x * rightX + car.vel.y * rightY;

  // 3. Газ, тормоз и задний ход
  const maxReverseSpeed = car.stats.maxSpeed * REVERSE_SPEED_RATIO;

  if (controls.accelerate && !controls.brake) {
    forwardSpeed += car.stats.acceleration * dt;
    if (forwardSpeed > car.stats.maxSpeed) {
      forwardSpeed = car.stats.maxSpeed;
    }
  } else if (controls.brake && !controls.accelerate) {
    if (forwardSpeed > 15) {
      forwardSpeed = Math.max(0, forwardSpeed - car.stats.acceleration * BRAKE_FORCE_MULTIPLIER * dt);
    } else {
      forwardSpeed = Math.max(-maxReverseSpeed, forwardSpeed - car.stats.acceleration * 0.75 * dt);
    }
  } else {
    // Плавное естественное замедление при отпущенной педали газа
    const dragFactor = Math.exp(-ROLLING_DRAG * dt);
    forwardSpeed *= dragFactor;
    if (Math.abs(forwardSpeed) <= LINEAR_FRICTION * dt) {
      forwardSpeed = 0;
    } else {
      forwardSpeed -= Math.sign(forwardSpeed) * LINEAR_FRICTION * dt;
    }
  }

  // 4. Гашение поперечного скольжения (ощутимый дрифт на поворотах)
  const lateralDecay = Math.exp(-Math.max(0.1, car.stats.lateralGrip) * dt);
  lateralSpeed *= lateralDecay;

  const absLateral = Math.abs(lateralSpeed);
  if (absLateral > DRIFT_MIN_LATERAL_SPEED && Math.abs(forwardSpeed) > MIN_FORWARD_FOR_DRIFT) {
    events.driftIntensity = Math.min(
      1,
      (absLateral - DRIFT_MIN_LATERAL_SPEED) / (DRIFT_MAX_LATERAL_SPEED - DRIFT_MIN_LATERAL_SPEED),
    );
  }

  // 5. Сборка мирового вектора скорости и интегрирование позиции
  car.vel.x = forwardX * forwardSpeed + rightX * lateralSpeed;
  car.vel.y = forwardY * forwardSpeed + rightY * lateralSpeed;
  car.vel.z = 0;

  car.pos.x += car.vel.x * dt;
  car.pos.y += car.vel.y * dt;

  // 6. Проверка границ трассы и упругий отскок от шипастых отбойников
  const projection = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, track);
  car.groundZ = projection.groundZ;
  car.pos.z = car.groundZ;
  car.isAirborne = false;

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
    }
  }

  // Защита от NaN
  if (!Number.isFinite(car.pos.x) || !Number.isFinite(car.pos.y)) {
    const fallback = track.startGrid[0];
    car.pos.x = fallback.pos.x;
    car.pos.y = fallback.pos.y;
    car.vel.x = 0;
    car.vel.y = 0;
  }

  return events;
}
