import type { Car, RaceSessionState } from '../types/index.ts';
import {
  applyDamagePure,
  applyWallSpikeDamagePure,
  INVULNERABLE_DURATION,
  KILL_BONUS_MONEY,
  RESPAWN_DURATION,
  updateCarTimersAndRespawnPure,
  type DamageResult,
} from '../physics/combatSim.ts';
import { spawnExplosion } from './ParticleSystem.ts';

export { INVULNERABLE_DURATION, KILL_BONUS_MONEY, RESPAWN_DURATION };
export type { DamageResult };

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
  const result = applyDamagePure(car, amount, attackerCar);
  if (result.destroyed) {
    spawnExplosion(race.particles, car.pos, 1.75);
    race.screenShake = Math.max(race.screenShake, 12);
  }
  return result;
}

/**
 * Начисляет микро-урон при сильном ударе о шипастые отбойники.
 */
export function applyWallSpikeDamage(
  car: Car,
  wallHitSpeed: number,
  race: RaceSessionState,
): DamageResult {
  const result = applyWallSpikeDamagePure(car, wallHitSpeed);
  if (result.destroyed) {
    spawnExplosion(race.particles, car.pos, 1.75);
    race.screenShake = Math.max(race.screenShake, 12);
  }
  return result;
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
  return updateCarTimersAndRespawnPure(car, race.track, dt);
}
