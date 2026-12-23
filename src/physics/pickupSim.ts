import type { Car, Pickup, PickupKind, Track, Vec2 } from '../types/index.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';

export const MONEY_PICKUP_VALUE = 500;
export const REPAIR_PICKUP_RATIO = 0.45;

const PICKUP_RADIUS = 20;
const CAR_PICKUP_RADIUS = 20;
const PICKUP_MAX_ALTITUDE_Z = 34;

export interface PickupCollectedDetail {
  carId: string;
  kind: PickupKind;
  value: number;
  pos: Vec2;
  groundZ: number;
}

/**
 * Создаёт начальный набор пикапов по точкам спавна трассы (DOM-free).
 */
export function createPickupsForTrack(track: Track): Pickup[] {
  return track.pickupSpawns.map((spawn, idx) => ({
    id: `pickup-${idx}-${spawn.id}`,
    spawnId: spawn.id,
    kind: spawn.kind,
    pos: { x: spawn.pos.x, y: spawn.pos.y },
    groundZ: projectPointOnTrack(spawn.pos, track).groundZ,
    radius: PICKUP_RADIUS,
    value: spawn.kind === 'money' ? MONEY_PICKUP_VALUE : REPAIR_PICKUP_RATIO,
    active: true,
    respawnOnLap: 1,
  }));
}

/**
 * Чистая проверка подбора активных пикапов машинами (с допуском по высоте).
 */
export function updatePickupsPure(
  cars: Car[],
  pickups: Pickup[],
  track: Track,
): PickupCollectedDetail[] {
  const collected: PickupCollectedDetail[] = [];

  for (const pickup of pickups) {
    if (!pickup.active) {
      continue;
    }

    for (const car of cars) {
      if (car.isDestroyed) {
        continue;
      }

      const dx = car.pos.x - pickup.pos.x;
      const dy = car.pos.y - pickup.pos.y;
      const hitDist = CAR_PICKUP_RADIUS + pickup.radius;
      if (dx * dx + dy * dy > hitDist * hitDist) {
        continue;
      }

      // Небольшой допуск по высоте, чтобы пикап можно было подхватить на невысоком прыжке
      const altitude = car.pos.z - car.groundZ;
      if (altitude > PICKUP_MAX_ALTITUDE_Z) {
        continue;
      }

      if (pickup.kind === 'money') {
        car.moneyCollected += pickup.value;
      } else {
        const healAmount = Math.round(car.maxHp * pickup.value);
        car.hp = Math.min(car.maxHp, car.hp + healAmount);
      }

      pickup.active = false;
      pickup.respawnOnLap = car.lap + 1;

      const proj = projectPointOnTrack(pickup.pos, track);
      collected.push({
        carId: car.id,
        kind: pickup.kind,
        value: pickup.value,
        pos: { x: pickup.pos.x, y: pickup.pos.y },
        groundZ: proj.groundZ,
      });
      break;
    }
  }

  return collected;
}

/**
 * Восстанавливает подобранные пикапы при переходе на новый круг (DOM-free).
 */
export function respawnPickupsForLap(
  pickups: Pickup[],
  currentLap: number,
  forceAll = false,
): number {
  let restored = 0;
  for (const pickup of pickups) {
    if (!pickup.active && (forceAll || currentLap >= pickup.respawnOnLap)) {
      pickup.active = true;
      pickup.respawnOnLap = currentLap;
      restored += 1;
    }
  }
  return restored;
}
