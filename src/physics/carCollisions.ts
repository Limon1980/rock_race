import type { Car, Vec2, Vec3 } from '../types/index.ts';
import { CAR_COLLISION_RADIUS } from './carPhysics.ts';

const CAR_VERTICAL_CLEARANCE = 22;
const COLLISION_RESTITUTION = 0.55;
const MIN_SEPARATION_IMPULSE = 35;
const MAX_IMPULSE = 380;

export interface CarCollisionEvent {
  carAId: string;
  carBId: string;
  impactSpeed: number;
  contactPos: Vec3;
  normal: Vec2;
}

/**
 * Разрешает упругие аркадные столкновения между всеми парами машин в плоскости XY
 * с учётом высоты z (машины в прыжке могут перелетать друг над другом) и массы (stats.mass).
 * Чистая физическая функция без зависимостей от DOM, Canvas и AudioContext.
 */
export function resolveCarCollisions(cars: Car[]): CarCollisionEvent[] {
  const events: CarCollisionEvent[] = [];
  const minDist = CAR_COLLISION_RADIUS * 2;
  const minDistSq = minDist * minDist;

  for (let i = 0; i < cars.length; i += 1) {
    const carA = cars[i];
    if (carA.isDestroyed) {
      continue;
    }

    for (let j = i + 1; j < cars.length; j += 1) {
      const carB = cars[j];
      if (carB.isDestroyed) {
        continue;
      }

      // Если разница высот больше порога — одна машина безопасно перелетает другую
      if (Math.abs(carA.pos.z - carB.pos.z) > CAR_VERTICAL_CLEARANCE) {
        continue;
      }

      const dx = carB.pos.x - carA.pos.x;
      const dy = carB.pos.y - carA.pos.y;
      const distSq = dx * dx + dy * dy;

      if (distSq >= minDistSq) {
        continue;
      }

      const dist = Math.sqrt(distSq);
      let nx: number;
      let ny: number;

      if (dist > 1e-4) {
        nx = dx / dist;
        ny = dy / dist;
      } else {
        // Защита от точного совпадения координат
        const fallbackAngle = carA.angle + Math.PI * 0.5;
        nx = Math.cos(fallbackAngle);
        ny = Math.sin(fallbackAngle);
      }

      const massA = Math.max(0.5, carA.stats.mass);
      const massB = Math.max(0.5, carB.stats.mass);
      const invMassA = 1 / massA;
      const invMassB = 1 / massB;
      const invMassSum = invMassA + invMassB;

      // 1. Позиционное выталкивание обратно пропорционально массе
      const overlap = minDist - dist;
      if (overlap > 0) {
        const ratioA = invMassA / invMassSum;
        const ratioB = invMassB / invMassSum;
        carA.pos.x -= nx * overlap * ratioA;
        carA.pos.y -= ny * overlap * ratioA;
        carB.pos.x += nx * overlap * ratioB;
        carB.pos.y += ny * overlap * ratioB;
      }

      // 2. Обмен импульсом вдоль нормали столкновения
      const rvx = carB.vel.x - carA.vel.x;
      const rvy = carB.vel.y - carA.vel.y;
      const relVelNormal = rvx * nx + rvy * ny;

      let impactSpeed = 0;
      if (relVelNormal < 0) {
        impactSpeed = -relVelNormal;
        const rawImpulse = (-(1 + COLLISION_RESTITUTION) * relVelNormal) / invMassSum;
        const impulse = Math.min(MAX_IMPULSE, Math.max(MIN_SEPARATION_IMPULSE, rawImpulse));

        carA.vel.x -= nx * impulse * invMassA;
        carA.vel.y -= ny * impulse * invMassA;
        carB.vel.x += nx * impulse * invMassB;
        carB.vel.y += ny * impulse * invMassB;
      } else if (overlap > 2) {
        // Мягкое разведение, если машины трутся бортами на почти равной скорости
        const pushImpulse = MIN_SEPARATION_IMPULSE * 0.45;
        carA.vel.x -= nx * pushImpulse * invMassA;
        carA.vel.y -= ny * pushImpulse * invMassA;
        carB.vel.x += nx * pushImpulse * invMassB;
        carB.vel.y += ny * pushImpulse * invMassB;
      }

      const contactPos: Vec3 = {
        x: (carA.pos.x + carB.pos.x) * 0.5,
        y: (carA.pos.y + carB.pos.y) * 0.5,
        z: Math.max(carA.pos.z, carB.pos.z) + 10,
      };

      events.push({
        carAId: carA.id,
        carBId: carB.id,
        impactSpeed,
        contactPos,
        normal: { x: nx, y: ny },
      });
    }
  }

  return events;
}
