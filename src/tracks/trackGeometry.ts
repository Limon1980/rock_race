import type {
  RampSample,
  Track,
  TrackPoint,
  TrackProjection,
  Vec2,
} from '../types/index.ts';

const EPSILON = 1e-6;

export interface TrackRibbonNode {
  center: Vec2;
  left: Vec2;
  right: Vec2;
  tangent: Vec2;
  rightNormal: Vec2;
  halfWidth: number;
  elevation: number;
}

/**
 * Ограничивает значение диапазоном [min, max].
 */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Нормализует 2D-вектор с защитой от деления на ноль.
 */
function normalize2D(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len < EPSILON) {
    return { x: 1, y: 0 };
  }
  return { x: x / len, y: y / len };
}

/**
 * Вычисляет ориентированную площадь замкнутого контура трассы по формуле шнурков (shoelace).
 * В системе координат с осью Y вниз положительное значение соответствует обходу
 * по часовой стрелке (CW) на экране.
 */
export function computeTrackSignedArea(centerline: readonly TrackPoint[]): number {
  const count = centerline.length;
  if (count < 3) {
    return 0;
  }

  let twiceArea = 0;
  for (let i = 0; i < count; i += 1) {
    const curr = centerline[i];
    const next = centerline[(i + 1) % count];
    twiceArea += curr.x * next.y - next.x * curr.y;
  }

  return twiceArea * 0.5;
}

/**
 * Проверяет, ориентирована ли замкнутая трасса по часовой стрелке (CW) на экране.
 */
export function isTrackClockwise(centerline: readonly TrackPoint[]): boolean {
  return computeTrackSignedArea(centerline) > 0;
}

/**
 * Проецирует произвольную точку (x, y) на замкнутый полигон осевой линии трассы.
 * Возвращает ближайшую точку, расстояние до края, нормаль возврата внутрь трассы,
 * высоту полотна groundZ и прогресс вдоль круга.
 */
export function projectPointOnTrack(pos: Vec2, track: Track): TrackProjection {
  const points = track.centerline;
  const count = points.length;

  if (count < 2) {
    return {
      closestPoint: { x: pos.x, y: pos.y },
      tangent: { x: 1, y: 0 },
      inwardNormal: { x: 0, y: 0 },
      distanceFromCenter: 0,
      halfWidth: 100,
      distanceToEdge: 100,
      groundZ: 0,
      segmentIndex: 0,
      segmentT: 0,
      normalizedProgress: 0,
    };
  }

  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestSegmentIndex = 0;
  let bestT = 0;
  let bestClosestX = points[0].x;
  let bestClosestY = points[0].y;
  let bestTangentX = 1;
  let bestTangentY = 0;

  for (let i = 0; i < count; i += 1) {
    const p0 = points[i];
    const p1 = points[(i + 1) % count];

    const segX = p1.x - p0.x;
    const segY = p1.y - p0.y;
    const segLenSq = segX * segX + segY * segY;

    let t = 0;
    if (segLenSq > EPSILON) {
      t = clamp(((pos.x - p0.x) * segX + (pos.y - p0.y) * segY) / segLenSq, 0, 1);
    }

    const cx = p0.x + segX * t;
    const cy = p0.y + segY * t;
    const dx = pos.x - cx;
    const dy = pos.y - cy;
    const distSq = dx * dx + dy * dy;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestSegmentIndex = i;
      bestT = t;
      bestClosestX = cx;
      bestClosestY = cy;
      bestTangentX = segX;
      bestTangentY = segY;
    }
  }

  const p0 = points[bestSegmentIndex];
  const p1 = points[(bestSegmentIndex + 1) % count];

  const halfWidth = (p0.width + (p1.width - p0.width) * bestT) * 0.5;
  const groundZ = p0.elevation + (p1.elevation - p0.elevation) * bestT;
  const distanceFromCenter = Math.sqrt(bestDistSq);

  // Нормаль возврата направлена от текущей позиции к ближайшей точке на осевой линии
  let inwardNormal: Vec2 = { x: 0, y: 0 };
  if (distanceFromCenter > EPSILON) {
    inwardNormal = {
      x: (bestClosestX - pos.x) / distanceFromCenter,
      y: (bestClosestY - pos.y) / distanceFromCenter,
    };
  }

  const tangent = normalize2D(bestTangentX, bestTangentY);

  return {
    closestPoint: { x: bestClosestX, y: bestClosestY },
    tangent,
    inwardNormal,
    distanceFromCenter,
    halfWidth,
    distanceToEdge: halfWidth - distanceFromCenter,
    groundZ,
    segmentIndex: bestSegmentIndex,
    segmentT: bestT,
    normalizedProgress: (bestSegmentIndex + bestT) / count,
  };
}

/**
 * Определяет, находится ли точка на одном из трамплинов трассы, и возвращает его профиль.
 */
export function sampleRampAt(
  pos: Vec2,
  track: Track,
  headingAngle?: number,
): RampSample | null {
  for (const ramp of track.ramps) {
    const dx = pos.x - ramp.pos.x;
    const dy = pos.y - ramp.pos.y;

    const cosA = Math.cos(ramp.angle);
    const sinA = Math.sin(ramp.angle);

    // Перевод в локальную систему координат трамплина:
    // localX — вдоль направления заезда, localY — поперёк трамплина
    const localX = dx * cosA + dy * sinA;
    const localY = -dx * sinA + dy * cosA;

    const halfLength = ramp.length * 0.5;
    const halfWidth = ramp.width * 0.5;

    if (Math.abs(localX) <= halfLength && Math.abs(localY) <= halfWidth) {
      const progress = ramp.length > EPSILON
        ? clamp((localX + halfLength) / ramp.length, 0, 1)
        : 0;
      const height = progress * ramp.height;
      const slope = ramp.length > EPSILON ? ramp.height / ramp.length : 0;

      const aligned = headingAngle === undefined
        ? true
        : Math.cos(headingAngle - ramp.angle) > 0.25;

      return {
        ramp,
        progress,
        height,
        slope,
        aligned,
      };
    }
  }

  return null;
}

/**
 * Строит замкнутую геометрию ленты трассы (левая и правая кромки) со сглаженными
 * нормалями в узлах, исключая разрывы на стыке первого и последнего сегментов.
 */
export function buildTrackRibbon(centerline: TrackPoint[]): TrackRibbonNode[] {
  const count = centerline.length;
  if (count < 2) {
    return [];
  }

  const nodes: TrackRibbonNode[] = [];

  for (let i = 0; i < count; i += 1) {
    const prev = centerline[(i - 1 + count) % count];
    const curr = centerline[i];
    const next = centerline[(i + 1) % count];

    const tPrev = normalize2D(curr.x - prev.x, curr.y - prev.y);
    const tNext = normalize2D(next.x - curr.x, next.y - curr.y);
    const tangent = normalize2D(tPrev.x + tNext.x, tPrev.y + tNext.y);

    // Правая нормаль в плоскости XY (при повороте по часовой стрелке)
    const rightNormal: Vec2 = { x: -tangent.y, y: tangent.x };
    const halfWidth = curr.width * 0.5;

    nodes.push({
      center: { x: curr.x, y: curr.y },
      left: {
        x: curr.x - rightNormal.x * halfWidth,
        y: curr.y - rightNormal.y * halfWidth,
      },
      right: {
        x: curr.x + rightNormal.x * halfWidth,
        y: curr.y + rightNormal.y * halfWidth,
      },
      tangent,
      rightNormal,
      halfWidth,
      elevation: curr.elevation,
    });
  }

  return nodes;
}
