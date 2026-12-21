import type { Pickup, PickupKind, RaceSessionState, Track, Vec2 } from '../types/index.ts';
import { world2DToIso, worldToIso } from '../tracks/isoProjection.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';
import { spawnPickupBurst } from './ParticleSystem.ts';

export const MONEY_PICKUP_VALUE = 500;
export const REPAIR_PICKUP_RATIO = 0.45;

const PICKUP_RADIUS = 20;
const CAR_PICKUP_RADIUS = 20;
const PICKUP_MAX_ALTITUDE_Z = 34;

const pickupGlowCache = new Map<PickupKind, HTMLCanvasElement>();

/**
 * Лениво создаёт кэшированный offscreen-спрайт 64×64 для ореола свечения пикапа.
 */
function getPickupGlowSprite(kind: PickupKind): HTMLCanvasElement | null {
  const cached = pickupGlowCache.get(kind);
  if (cached) {
    return cached;
  }
  if (typeof document === 'undefined') {
    return null;
  }

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const gCtx = canvas.getContext('2d');
  if (!gCtx) {
    return null;
  }

  const half = size * 0.5;
  const grad = gCtx.createRadialGradient(half, half, 3, half, half, half);
  if (kind === 'money') {
    grad.addColorStop(0, 'rgba(255, 215, 64, 0.52)');
    grad.addColorStop(1, 'rgba(255, 215, 64, 0)');
  } else {
    grad.addColorStop(0, 'rgba(64, 240, 180, 0.50)');
    grad.addColorStop(1, 'rgba(64, 240, 180, 0)');
  }

  gCtx.fillStyle = grad;
  gCtx.beginPath();
  gCtx.arc(half, half, half, 0, Math.PI * 2);
  gCtx.fill();

  pickupGlowCache.set(kind, canvas);
  return canvas;
}

export interface PickupCollectedEvent {
  carId: string;
  kind: PickupKind;
  value: number;
}

/**
 * Создаёт начальный набор пикапов по точкам спавна трассы.
 */
export function createPickupsForTrack(track: Track): Pickup[] {
  return track.pickupSpawns.map((spawn, idx) => ({
    id: `pickup-${idx}-${spawn.id}`,
    spawnId: spawn.id,
    kind: spawn.kind,
    pos: { x: spawn.pos.x, y: spawn.pos.y },
    radius: PICKUP_RADIUS,
    value: spawn.kind === 'money' ? MONEY_PICKUP_VALUE : REPAIR_PICKUP_RATIO,
    active: true,
    respawnOnLap: 1,
  }));
}

/**
 * Проверяет подбор активных пикапов машинами (с небольшим допуском по высоте).
 */
export function updatePickups(race: RaceSessionState): PickupCollectedEvent[] {
  const collected: PickupCollectedEvent[] = [];

  for (const pickup of race.pickups) {
    if (!pickup.active) {
      continue;
    }

    for (const car of race.cars) {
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

      const proj = projectPointOnTrack(pickup.pos, race.track);
      spawnPickupBurst(race.particles, pickup.pos, proj.groundZ, pickup.kind);

      collected.push({
        carId: car.id,
        kind: pickup.kind,
        value: pickup.value,
      });
      break;
    }
  }

  return collected;
}

/**
 * Восстанавливает подобранные пикапы при переходе на новый круг (или принудительно для теста).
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

/**
 * Рисует пикап на трассе (золотой мешок $ или ремкомплект-ключ) с левитацией и тенью.
 */
export function renderPickup(
  ctx: CanvasRenderingContext2D,
  pickup: Pickup,
  camera: Vec2,
  viewportCenter: Vec2,
  timeSec: number,
): void {
  if (!pickup.active) {
    return;
  }

  const phase = timeSec * 4.5 + pickup.pos.x * 0.02 + pickup.pos.y * 0.02;
  const hoverZ = 10 + Math.sin(phase) * 4;

  const shadow = world2DToIso(pickup.pos, camera, viewportCenter, 0);
  const center = worldToIso(
    { x: pickup.pos.x, y: pickup.pos.y, z: hoverZ },
    camera,
    viewportCenter,
  );

  ctx.save();
  // Тень на полотне
  ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
  ctx.beginPath();
  ctx.ellipse(shadow.x, shadow.y, 11, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (pickup.kind === 'money') {
    // Золотой ореол свечения из кэшированного спрайта (0 createRadialGradient на кадр)
    const glowSprite = getPickupGlowSprite('money');
    if (glowSprite) {
      ctx.drawImage(glowSprite, center.x - 20, center.y - 20, 40, 40);
    } else {
      ctx.fillStyle = 'rgba(255, 215, 64, 0.28)';
      ctx.beginPath();
      ctx.arc(center.x, center.y, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Мешок денег ($)
    ctx.fillStyle = '#e9b930';
    ctx.strokeStyle = '#3a2705';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(center.x, center.y + 1, 10, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Завязка мешка сверху
    ctx.fillStyle = '#c99318';
    ctx.fillRect(center.x - 4, center.y - 10, 8, 4);
    ctx.strokeRect(center.x - 4, center.y - 10, 8, 4);

    // Знак доллара $
    ctx.fillStyle = '#185c2b';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('$', center.x, center.y + 2);
  } else {
    // Бирюзово-зелёный ореол ремкомплекта из кэшированного спрайта
    const glowSprite = getPickupGlowSprite('repair');
    if (glowSprite) {
      ctx.drawImage(glowSprite, center.x - 20, center.y - 20, 40, 40);
    } else {
      ctx.fillStyle = 'rgba(64, 240, 180, 0.28)';
      ctx.beginPath();
      ctx.arc(center.x, center.y, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Подложка-эмблема ремкомплекта
    ctx.fillStyle = '#183638';
    ctx.strokeStyle = '#4ef2b8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(center.x, center.y, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Стилизованный гаечный ключ по диагонали
    ctx.strokeStyle = '#e6f4f1';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(center.x - 4.5, center.y + 4.5);
    ctx.lineTo(center.x + 4.5, center.y - 4.5);
    ctx.stroke();

    ctx.fillStyle = '#e6f4f1';
    ctx.beginPath();
    ctx.arc(center.x + 4.5, center.y - 4.5, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#183638';
    ctx.beginPath();
    ctx.arc(center.x + 5.8, center.y - 5.8, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
