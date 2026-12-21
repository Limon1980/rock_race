import type { Car, RaceSessionState } from '../types/index.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';
import { spawnExplosion } from './ParticleSystem.ts';

export const RESPAWN_DURATION = 1.8;
export const INVULNERABLE_DURATION = 1.5;
export const KILL_BONUS_MONEY = 500;

const SPIKE_DAMAGE_SPEED_THRESHOLD = 145;
const SPIKE_DAMAGE_SCALE = 0.065;
const SPIKE_DAMAGE_MIN = 4;
const SPIKE_DAMAGE_MAX = 14;

export interface DamageResult {
  damaged: boolean;
  destroyed: boolean;
  amount: number;
}

/**
 * Применяет урон к машине с учётом неуязвимости.
 * При падении HP до 0 запускает взрыв, тряску камеры и таймер респавна.
 */
export function applyDamage(
  car: Car,
  amount: number,
  race: RaceSessionState,
  attackerCar?: Car,
): DamageResult {
  if (car.isDestroyed || car.invulnerableTimer > 0 || !Number.isFinite(amount) || amount <= 0) {
    return { damaged: false, destroyed: false, amount: 0 };
  }

  const applied = Math.max(1, Math.round(amount));
  car.hp = Math.max(0, car.hp - applied);

  if (car.hp <= 0) {
    car.isDestroyed = true;
    car.respawnTimer = RESPAWN_DURATION;
    car.vel.x = 0;
    car.vel.y = 0;
    car.vel.z = 0;
    car.pitch = 0;
    car.nitroTimer = 0;
    car.isAirborne = false;

    if (attackerCar && attackerCar.id !== car.id) {
      attackerCar.kills += 1;
      attackerCar.moneyCollected += KILL_BONUS_MONEY;
    }

    spawnExplosion(race.particles, car.pos, 1.75);
    race.screenShake = Math.max(race.screenShake, 12);
    return { damaged: true, destroyed: true, amount: applied };
  }

  return { damaged: true, destroyed: false, amount: applied };
}

/**
 * Начисляет микро-урон при сильном ударе о шипастые отбойники.
 */
export function applyWallSpikeDamage(
  car: Car,
  wallHitSpeed: number,
  race: RaceSessionState,
): DamageResult {
  if (wallHitSpeed < SPIKE_DAMAGE_SPEED_THRESHOLD) {
    return { damaged: false, destroyed: false, amount: 0 };
  }

  // Более бронированные машины (апгрейд ARMOR / тяжёлый корпус) получают меньше урона от шипов
  const armorMitigation = Math.max(0.5, 1 - Math.max(0, car.maxHp - 100) * 0.003);
  const rawDamage =
    ((wallHitSpeed - SPIKE_DAMAGE_SPEED_THRESHOLD) * SPIKE_DAMAGE_SCALE + SPIKE_DAMAGE_MIN) *
    armorMitigation;
  const clampedDamage = Math.min(SPIKE_DAMAGE_MAX, Math.max(2, Math.round(rawDamage)));
  return applyDamage(car, clampedDamage, race);
}

/**
 * Обновляет боевые кулдауны, таймер неуязвимости и респавн уничтоженной машины
 * в центре полотна у последнего пройденного чекпоинта.
 */
export function updateCarTimersAndRespawn(
  car: Car,
  race: RaceSessionState,
  dt: number,
): boolean {
  if (!Number.isFinite(dt) || dt <= 0) {
    return false;
  }

  if (car.fireCooldown > 0) {
    car.fireCooldown = Math.max(0, car.fireCooldown - dt);
  }
  if (car.mineCooldown > 0) {
    car.mineCooldown = Math.max(0, car.mineCooldown - dt);
  }
  if (car.invulnerableTimer > 0) {
    car.invulnerableTimer = Math.max(0, car.invulnerableTimer - dt);
  }

  if (!car.isDestroyed) {
    return false;
  }

  car.respawnTimer -= dt;
  if (car.respawnTimer > 0) {
    return false;
  }

  const checkpoints = race.track.checkpoints;
  let spawnX = race.track.startGrid[0]?.pos.x ?? 0;
  let spawnY = race.track.startGrid[0]?.pos.y ?? 0;
  let spawnAngle = race.track.startGrid[0]?.angle ?? 0;

  if (checkpoints.length > 0) {
    const lastPassedIndex =
      (car.nextCheckpointIndex - 1 + checkpoints.length) % checkpoints.length;
    const cp = checkpoints[lastPassedIndex];
    spawnX = cp.pos.x;
    spawnY = cp.pos.y;
    spawnAngle = Math.atan2(cp.normal.y, cp.normal.x);
  }

  const projection = projectPointOnTrack({ x: spawnX, y: spawnY }, race.track);
  car.pos.x = projection.closestPoint.x;
  car.pos.y = projection.closestPoint.y;
  car.pos.z = projection.groundZ;
  car.groundZ = projection.groundZ;
  car.vel.x = 0;
  car.vel.y = 0;
  car.vel.z = 0;
  car.angle = spawnAngle;
  car.pitch = 0;
  car.isAirborne = false;

  car.hp = car.maxHp;
  car.isDestroyed = false;
  car.respawnTimer = 0;
  car.invulnerableTimer = INVULNERABLE_DURATION;

  return true;
}
