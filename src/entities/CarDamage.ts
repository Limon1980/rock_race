import type { Car, RaceSessionState, Vec2 } from '../types/index.ts';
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

/** Единые константы тряски экрана (белый список сильных боевых и аварийных событий). */
export const SCREEN_SHAKE_MAX = 11;
export const SCREEN_SHAKE_DECAY_RATE = 28;
export const SCREEN_SHAKE_FULL_DIST = 160;
export const SCREEN_SHAKE_ZERO_DIST = 520;
export const WALL_SHAKE_THRESHOLD = 175;
export const SCREEN_SHAKE_CAR_EXPLOSION = 10.5;
export const SCREEN_SHAKE_MISSILE_HIT = 6.5;
export const SCREEN_SHAKE_MISSILE_WALL = 3.2;
export const SCREEN_SHAKE_MINE_HIT = 8.0;

/**
 * Рассчитывает амплитуду тряски для жёсткого удара машины игрока о стену/отбойник.
 * Лёгкое чирканье о борт (<= 175 ед/с) возвращает 0.
 */
export function computeWallHitShake(wallHitSpeed: number): number {
  if (!Number.isFinite(wallHitSpeed) || wallHitSpeed <= WALL_SHAKE_THRESHOLD) {
    return 0;
  }
  return Math.min(5.5, (wallHitSpeed - WALL_SHAKE_THRESHOLD) * 0.03 + 2.0);
}

/**
 * Применяет импульс тряски камеры с квадратичным затуханием по расстоянию от источника до камеры.
 * Прямое попадание по игроку применяется со 100% амплитудой; события за экраном (dist >= 520) дают 0.
 */
export function applyDistanceScreenShake(
  race: RaceSessionState,
  sourcePos: Vec2,
  baseAmplitude: number,
  isDirectPlayerHit = false,
): void {
  if (!Number.isFinite(baseAmplitude) || baseAmplitude <= 0) {
    return;
  }

  let effectiveAmplitude = baseAmplitude;
  if (!isDirectPlayerHit) {
    if (
      !Number.isFinite(sourcePos.x) ||
      !Number.isFinite(sourcePos.y) ||
      !Number.isFinite(race.cameraPos.x) ||
      !Number.isFinite(race.cameraPos.y)
    ) {
      return;
    }

    const dist = Math.hypot(sourcePos.x - race.cameraPos.x, sourcePos.y - race.cameraPos.y);
    if (dist >= SCREEN_SHAKE_ZERO_DIST) {
      return;
    }
    if (dist > SCREEN_SHAKE_FULL_DIST) {
      // Плавное квадратичное затухание от 100% на 160 ед. до 0% на 520 ед.
      const t =
        1 -
        (dist - SCREEN_SHAKE_FULL_DIST) /
          (SCREEN_SHAKE_ZERO_DIST - SCREEN_SHAKE_FULL_DIST);
      effectiveAmplitude = baseAmplitude * t * t;
    }
  }

  if (effectiveAmplitude <= 0) {
    return;
  }

  const current = Number.isFinite(race.screenShake) ? race.screenShake : 0;
  race.screenShake = Math.min(SCREEN_SHAKE_MAX, Math.max(current, effectiveAmplitude));
}

/**
 * Быстро и чисто гасит тряску камеры, формируя короткий упругий импульс без затяжной болтанки.
 */
export function decayScreenShake(race: RaceSessionState, dt: number): void {
  if (!Number.isFinite(race.screenShake) || race.screenShake <= 0) {
    race.screenShake = 0;
    return;
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  race.screenShake = Math.max(
    0,
    Math.min(SCREEN_SHAKE_MAX, race.screenShake - safeDt * SCREEN_SHAKE_DECAY_RATE),
  );
}

/**
 * Применяет урон к машине с учётом неуязвимости.
 * При падении HP до 0 запускает взрыв, тряску камеры (с затуханием по дистанции) и таймер респавна.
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
    applyDistanceScreenShake(race, car.pos, SCREEN_SHAKE_CAR_EXPLOSION, car.isPlayer);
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
    applyDistanceScreenShake(race, car.pos, SCREEN_SHAKE_CAR_EXPLOSION, car.isPlayer);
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
