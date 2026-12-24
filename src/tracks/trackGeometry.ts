import type {
  BumpSample,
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

export interface TrackProjectionOptions {
  hintSegmentIndex?: number;
  currentZ?: number;
  searchWindow?: number; // по умолчанию 18 сегментов в каждую сторону
}

const DEFAULT_PROJECTION_SEARCH_WINDOW = 18;
const LOCAL_WINDOW_EDGE_MARGIN = 90;

/**
 * Проецирует произвольную точку (x, y) на замкнутый полигон осевой линии трассы.
 * При переданном options.hintSegmentIndex выполняет быстрый O(1)-поиск в локальном окне
 * [hint - window .. hint + window] с безопасным fallback на полный проход.
 * Возвращает ближайшую точку, расстояние до края, нормаль возврата внутрь трассы,
 * высоту полотна groundZ и прогресс вдоль круга.
 */
export function projectPointOnTrack(
  pos: Vec2,
  track: Track,
  options?: TrackProjectionOptions,
): TrackProjection {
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
      groundSlope: 0,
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

  let needFullScan = true;
  const hint = options?.hintSegmentIndex;
  const rawWindow = options?.searchWindow ?? DEFAULT_PROJECTION_SEARCH_WINDOW;
  const searchWindow = Number.isFinite(rawWindow) ? Math.max(1, Math.floor(rawWindow)) : DEFAULT_PROJECTION_SEARCH_WINDOW;

  // Быстрый локальный поиск O(1) вокруг кэшированного сегмента машины
  if (
    hint !== undefined &&
    Number.isInteger(hint) &&
    hint >= 0 &&
    hint < count &&
    count > searchWindow * 2 + 1
  ) {
    let bestOffset = searchWindow;

    for (let offset = -searchWindow; offset <= searchWindow; offset += 1) {
      let i = hint + offset;
      if (i < 0) {
        i += count;
      } else if (i >= count) {
        i -= count;
      }

      const p0 = points[i];
      const p1 = points[i + 1 < count ? i + 1 : 0];

      const segX = p1.x - p0.x;
      const segY = p1.y - p0.y;
      const segLenSq = segX * segX + segY * segY;

      let t = 0;
      if (segLenSq > EPSILON) {
        const rawT = ((pos.x - p0.x) * segX + (pos.y - p0.y) * segY) / segLenSq;
        t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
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
        bestOffset = offset;
      }
    }

    // Принимаем локальный результат только если оптимум строго внутри окна и рядом с полотном
    if (Math.abs(bestOffset) < searchWindow) {
      const bp0 = points[bestSegmentIndex];
      const bp1 = points[bestSegmentIndex + 1 < count ? bestSegmentIndex + 1 : 0];
      const localMaxDist = (bp0.width + (bp1.width - bp0.width) * bestT) * 0.5 + LOCAL_WINDOW_EDGE_MARGIN;
      if (bestDistSq <= localMaxDist * localMaxDist) {
        needFullScan = false;
      }
    }
  }

  if (needFullScan) {
    bestDistSq = Number.POSITIVE_INFINITY;
    let bestScore = Number.POSITIVE_INFINITY;
    const rawCurrentZ = options?.currentZ;
    const useHeightPenalty =
      typeof rawCurrentZ === 'number' && Number.isFinite(rawCurrentZ);
    const currentZ = useHeightPenalty ? rawCurrentZ : 0;

    for (let i = 0; i < count; i += 1) {
      const p0 = points[i];
      const p1 = points[i + 1 < count ? i + 1 : 0];

      const segX = p1.x - p0.x;
      const segY = p1.y - p0.y;
      const segLenSq = segX * segX + segY * segY;

      let t = 0;
      if (segLenSq > EPSILON) {
        const rawT = ((pos.x - p0.x) * segX + (pos.y - p0.y) * segY) / segLenSq;
        t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
      }

      const cx = p0.x + segX * t;
      const cy = p0.y + segY * t;
      const dx = pos.x - cx;
      const dy = pos.y - cy;
      const distSq = dx * dx + dy * dy;

      // При наличии currentZ штрафуем сегменты с другого уровня (для трасс-восьмёрок с мостом)
      let score = distSq;
      if (useHeightPenalty) {
        const segZ = p0.elevation + (p1.elevation - p0.elevation) * t;
        const dz = segZ - currentZ;
        score = distSq + dz * dz * 6;
      }

      if (score < bestScore) {
        bestScore = score;
        bestDistSq = distSq;
        bestSegmentIndex = i;
        bestT = t;
        bestClosestX = cx;
        bestClosestY = cy;
        bestTangentX = segX;
        bestTangentY = segY;
      }
    }
  }

  const pPrev = points[(bestSegmentIndex - 1 + count) % count];
  const p0 = points[bestSegmentIndex];
  const p1 = points[(bestSegmentIndex + 1) % count];
  const pNext = points[(bestSegmentIndex + 2) % count];

  const halfWidth = (p0.width + (p1.width - p0.width) * bestT) * 0.5;

  // C1-гладкая кубическая интерполяция Эрмита высоты полотна groundZ и продольного уклона groundSlope = dZ/dS
  const lenPrev = Math.hypot(p0.x - pPrev.x, p0.y - pPrev.y);
  const lenCurr = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const lenNext = Math.hypot(pNext.x - p1.x, pNext.y - p1.y);

  const span0 = lenPrev + lenCurr;
  const span1 = lenCurr + lenNext;
  const slope0 = span0 > EPSILON ? (p1.elevation - pPrev.elevation) / span0 : 0;
  const slope1 = span1 > EPSILON ? (pNext.elevation - p0.elevation) / span1 : 0;

  const z0 = p0.elevation;
  const z1 = p1.elevation;
  const m0 = slope0 * lenCurr;
  const m1 = slope1 * lenCurr;

  const t2 = bestT * bestT;
  const t3 = t2 * bestT;
  const rawGroundZ =
    (2 * t3 - 3 * t2 + 1) * z0 +
    (t3 - 2 * t2 + bestT) * m0 +
    (-2 * t3 + 3 * t2) * z1 +
    (t3 - t2) * m1;
  const groundZ = Number.isFinite(rawGroundZ)
    ? clamp(rawGroundZ, Math.min(z0, z1) - 4, Math.max(z0, z1) + 4)
    : z0;

  const dZdt =
    (6 * t2 - 6 * bestT) * z0 +
    (3 * t2 - 4 * bestT + 1) * m0 +
    (-6 * t2 + 6 * bestT) * z1 +
    (3 * t2 - 2 * bestT) * m1;
  const rawSlope = lenCurr > EPSILON ? dZdt / lenCurr : 0;
  const groundSlope = Number.isFinite(rawSlope) ? clamp(rawSlope, -0.55, 0.55) : 0;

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
    groundSlope,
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
 * Определяет, находится ли точка в одной из зон неровностей полотна (бугор, яма, гребёнка),
 * и возвращает локальное смещение высоты heightOffset и локальный уклон slopeOffset.
 */
export function sampleBumpAt(pos: Vec2, track: Track): BumpSample | null {
  const bumps = track.bumps;
  if (!bumps || bumps.length === 0) {
    return null;
  }

  for (let i = 0; i < bumps.length; i += 1) {
    const zone = bumps[i];
    const dx = pos.x - zone.pos.x;
    const dy = pos.y - zone.pos.y;

    const cosA = Math.cos(zone.angle);
    const sinA = Math.sin(zone.angle);

    // Локальные координаты зоны: localX — вдоль полотна, localY — поперёк
    const localX = dx * cosA + dy * sinA;
    const localY = -dx * sinA + dy * cosA;

    const halfLength = zone.length * 0.5;
    const halfWidth = zone.width * 0.5;

    if (Math.abs(localX) <= halfLength && Math.abs(localY) <= halfWidth) {
      const safeLen = Math.max(EPSILON, zone.length);
      const progress = clamp((localX + halfLength) / safeLen, 0, 1);

      // Поперечное сглаживание по краям зоны исключает резкий рывок при заезде сбоку
      const normY = Math.abs(localY) / Math.max(1, halfWidth);
      const edgeFade = Math.max(0, 1 - normY * normY * normY * normY);

      let heightOffset = 0;
      let slopeOffset = 0;

      if (zone.kind === 'bump') {
        const phase = Math.PI * progress;
        heightOffset = zone.amplitude * Math.sin(phase) * edgeFade;
        slopeOffset = ((zone.amplitude * Math.PI) / safeLen) * Math.cos(phase) * edgeFade;
      } else if (zone.kind === 'dip') {
        const phase = Math.PI * progress;
        heightOffset = -zone.amplitude * Math.sin(phase) * edgeFade;
        slopeOffset = -((zone.amplitude * Math.PI) / safeLen) * Math.cos(phase) * edgeFade;
      } else {
        // Гребёнка (washboard): серия поперечных полуволн с гладкой синусоидальной огибающей
        const cycles = Math.max(1, zone.cycles);
        const envPhase = Math.PI * progress;
        const wavePhase = Math.PI * cycles * progress;
        const env = Math.sin(envPhase);
        const wave = Math.sin(wavePhase);

        heightOffset = zone.amplitude * env * wave * edgeFade;
        const dProfileDp =
          Math.PI * Math.cos(envPhase) * wave +
          Math.PI * cycles * env * Math.cos(wavePhase);
        slopeOffset = (zone.amplitude / safeLen) * dProfileDp * edgeFade;
      }

      return {
        zone,
        progress,
        heightOffset: Number.isFinite(heightOffset) ? heightOffset : 0,
        slopeOffset: Number.isFinite(slopeOffset) ? clamp(slopeOffset, -0.45, 0.45) : 0,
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

/** Внешнее смещение отбойника от кромки полотна для проверки заломов и самопересечений. */
export const TRACK_BARRIER_OFFSET = 12;

export interface TrackRibbonMetrics {
  minEdgeProj: number;
  minEdgeProjNode: number;
  minEdgeProjSide: 'left' | 'right';
  foldCount: number;
  minCurvatureRatio: number;
  minCurvatureNode: number;
  leftSelfIntersections: number;
  rightSelfIntersections: number;
  firstLeftIntersection: [number, number] | null;
  firstRightIntersection: [number, number] | null;
}

/**
 * Определяет знак векторного произведения (b - a) × (c - a) для проверки пересечения отрезков.
 */
function cross2D(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/**
 * Проверяет, лежит ли точка p внутри ограничивающего прямоугольника отрезка ab.
 */
function pointOnSegmentBounds(a: Vec2, b: Vec2, p: Vec2): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - EPSILON &&
    p.x <= Math.max(a.x, b.x) + EPSILON &&
    p.y >= Math.min(a.y, b.y) - EPSILON &&
    p.y <= Math.max(a.y, b.y) + EPSILON
  );
}

/**
 * Проверяет пересечение двух замкнутых 2D-отрезков [a1, a2] и [b1, b2].
 */
export function segmentsIntersect2D(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  // Быстрая отсечка по AABB
  if (
    Math.max(a1.x, a2.x) < Math.min(b1.x, b2.x) - EPSILON ||
    Math.max(b1.x, b2.x) < Math.min(a1.x, a2.x) - EPSILON ||
    Math.max(a1.y, a2.y) < Math.min(b1.y, b2.y) - EPSILON ||
    Math.max(b1.y, b2.y) < Math.min(a1.y, a2.y) - EPSILON
  ) {
    return false;
  }

  const d1 = cross2D(a1, a2, b1);
  const d2 = cross2D(a1, a2, b2);
  const d3 = cross2D(b1, b2, a1);
  const d4 = cross2D(b1, b2, a2);

  if (((d1 > EPSILON && d2 < -EPSILON) || (d1 < -EPSILON && d2 > EPSILON)) &&
      ((d3 > EPSILON && d4 < -EPSILON) || (d3 < -EPSILON && d4 > EPSILON))) {
    return true;
  }

  if (Math.abs(d1) <= EPSILON && pointOnSegmentBounds(a1, a2, b1)) return true;
  if (Math.abs(d2) <= EPSILON && pointOnSegmentBounds(a1, a2, b2)) return true;
  if (Math.abs(d3) <= EPSILON && pointOnSegmentBounds(b1, b2, a1)) return true;
  if (Math.abs(d4) <= EPSILON && pointOnSegmentBounds(b1, b2, a2)) return true;

  return false;
}

/**
 * Вычисляет параметры [tA, tB] ∈ [0, 1] точки пересечения двух пересекающихся 2D-отрезков.
 * Для коллинеарных отрезков возвращает [0.5, 0.5] для оценки средней высоты сегментов.
 */
function segmentIntersectionParams2D(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): [number, number] {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const denom = rx * sy - ry * sx;

  if (Math.abs(denom) <= EPSILON) {
    return [0.5, 0.5];
  }

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const tA = clamp((qpx * sy - qpy * sx) / denom, 0, 1);
  const tB = clamp((qpx * ry - qpy * rx) / denom, 0, 1);
  return [tA, tB];
}

/**
 * Считает количество пар несмежных пересекающихся сегментов замкнутого контура.
 * При заданном minVerticalClearance > 0 игнорирует 2D-пересечения, разделённые по высоте
 * на величину >= minVerticalClearance (разноуровневый мост трассы-восьмёрки).
 */
function countClosedContourSelfIntersections(
  contour: readonly Vec2[],
  elevations?: readonly number[],
  minVerticalClearance = 0,
): { count: number; firstPair: [number, number] | null } {
  const n = contour.length;
  let count = 0;
  let firstPair: [number, number] | null = null;
  const checkClearance =
    elevations !== undefined &&
    elevations.length === n &&
    Number.isFinite(minVerticalClearance) &&
    minVerticalClearance > 0;

  for (let i = 0; i < n; i += 1) {
    const iNext = (i + 1) % n;
    const a1 = contour[i];
    const a2 = contour[iNext];
    for (let j = i + 2; j < n; j += 1) {
      // Исключаем смежный стык первого и последнего сегментов
      if (i === 0 && j === n - 1) {
        continue;
      }
      const jNext = (j + 1) % n;
      const b1 = contour[j];
      const b2 = contour[jNext];
      if (segmentsIntersect2D(a1, a2, b1, b2)) {
        if (checkClearance) {
          const [tA, tB] = segmentIntersectionParams2D(a1, a2, b1, b2);
          const zA = elevations[i] + (elevations[iNext] - elevations[i]) * tA;
          const zB = elevations[j] + (elevations[jNext] - elevations[j]) * tB;
          if (Math.abs(zA - zB) >= minVerticalClearance) {
            continue;
          }
        }
        count += 1;
        if (!firstPair) {
          firstPair = [i, j];
        }
      }
    }
  }

  return { count, firstPair };
}

export interface TrackRibbonAnalyzeOptions {
  /** Минимальный 3D-просвет по оси Z, при котором 2D-пересечение кромок моста считается валидным. */
  minVerticalClearance?: number;
}

/**
 * Анализирует геометрию ленты трассы с учётом толщины отбойника:
 * проверяет сжатие/заломы кромок, локальный радиус кривизны и самопересечения контуров.
 */
export function analyzeTrackRibbonGeometry(
  centerline: TrackPoint[],
  barrierOffset = TRACK_BARRIER_OFFSET,
  options?: TrackRibbonAnalyzeOptions,
): TrackRibbonMetrics {
  const ribbon = buildTrackRibbon(centerline);
  const n = ribbon.length;
  if (n < 3) {
    return {
      minEdgeProj: 1,
      minEdgeProjNode: 0,
      minEdgeProjSide: 'left',
      foldCount: 0,
      minCurvatureRatio: Number.POSITIVE_INFINITY,
      minCurvatureNode: 0,
      leftSelfIntersections: 0,
      rightSelfIntersections: 0,
      firstLeftIntersection: null,
      firstRightIntersection: null,
    };
  }

  const leftContour: Vec2[] = new Array(n);
  const rightContour: Vec2[] = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const node = ribbon[i];
    const offset = node.halfWidth + barrierOffset;
    leftContour[i] = {
      x: node.center.x - node.rightNormal.x * offset,
      y: node.center.y - node.rightNormal.y * offset,
    };
    rightContour[i] = {
      x: node.center.x + node.rightNormal.x * offset,
      y: node.center.y + node.rightNormal.y * offset,
    };
  }

  let minEdgeProj = Number.POSITIVE_INFINITY;
  let minEdgeProjNode = 0;
  let minEdgeProjSide: 'left' | 'right' = 'left';
  let foldCount = 0;

  let minCurvatureRatio = Number.POSITIVE_INFINITY;
  let minCurvatureNode = 0;

  for (let i = 0; i < n; i += 1) {
    const nextIdx = (i + 1) % n;
    const prevIdx = (i - 1 + n) % n;

    // 1. Проверка проекции сегментов левой и правой кромок (с учётом борта) на осевой сегмент
    const cDx = ribbon[nextIdx].center.x - ribbon[i].center.x;
    const cDy = ribbon[nextIdx].center.y - ribbon[i].center.y;
    const cLenSq = cDx * cDx + cDy * cDy;

    if (cLenSq > EPSILON) {
      const lDx = leftContour[nextIdx].x - leftContour[i].x;
      const lDy = leftContour[nextIdx].y - leftContour[i].y;
      const lProj = (lDx * cDx + lDy * cDy) / cLenSq;

      const rDx = rightContour[nextIdx].x - rightContour[i].x;
      const rDy = rightContour[nextIdx].y - rightContour[i].y;
      const rProj = (rDx * cDx + rDy * cDy) / cLenSq;

      if (lProj < minEdgeProj) {
        minEdgeProj = lProj;
        minEdgeProjNode = i;
        minEdgeProjSide = 'left';
      }
      if (rProj < minEdgeProj) {
        minEdgeProj = rProj;
        minEdgeProjNode = i;
        minEdgeProjSide = 'right';
      }
      if (lProj <= 0) {
        foldCount += 1;
      }
      if (rProj <= 0) {
        foldCount += 1;
      }
    }

    // 2. Оценка локального радиуса кривизны R = ds / dTheta и отношения R / halfWidth
    const pPrev = centerline[prevIdx];
    const pCurr = centerline[i];
    const pNext = centerline[nextIdx];

    const v1x = pCurr.x - pPrev.x;
    const v1y = pCurr.y - pPrev.y;
    const v2x = pNext.x - pCurr.x;
    const v2y = pNext.y - pCurr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    if (len1 > EPSILON && len2 > EPSILON) {
      const cosTheta = clamp((v1x * v2x + v1y * v2y) / (len1 * len2), -1, 1);
      const dTheta = Math.acos(cosTheta);
      if (dTheta > 1e-4) {
        const ds = 0.5 * (len1 + len2);
        const radius = ds / dTheta;
        const halfWidth = Math.max(EPSILON, pCurr.width * 0.5);
        const ratio = radius / halfWidth;
        if (ratio < minCurvatureRatio) {
          minCurvatureRatio = ratio;
          minCurvatureNode = i;
        }
      }
    }
  }

  // 3. Проверка самопересечений внешнего контура левой и правой кромок (с учётом 3D-клиренса моста)
  const minVerticalClearance = options?.minVerticalClearance ?? 0;
  const elevations =
    minVerticalClearance > 0 ? ribbon.map((node) => node.elevation) : undefined;
  const leftX = countClosedContourSelfIntersections(leftContour, elevations, minVerticalClearance);
  const rightX = countClosedContourSelfIntersections(rightContour, elevations, minVerticalClearance);

  return {
    minEdgeProj,
    minEdgeProjNode,
    minEdgeProjSide,
    foldCount,
    minCurvatureRatio,
    minCurvatureNode,
    leftSelfIntersections: leftX.count,
    rightSelfIntersections: rightX.count,
    firstLeftIntersection: leftX.firstPair,
    firstRightIntersection: rightX.firstPair,
  };
}

export type RampLateralZone = 'left' | 'center' | 'right';

export interface TrackDiversityMetrics {
  totalLength: number;
  startAngleDeg: number;
  cumulativeRightTurnDeg: number;
  cumulativeLeftTurnDeg: number;
  aspectRatio: number;
  rampZones: RampLateralZone[];
  rampMinCornerEdgeMargin: number;
  rampMinLandingEdgeMargin: number;
  rampMaxStraightTurnDeg: number;
  overlappingRampPairs: number;
}

const RAMP_LATERAL_ZONE_THRESHOLD = 18;
const RAMP_LANDING_CHECK_DISTANCES = [120, 180, 240] as const;
const RAMP_STRAIGHT_SEGMENTS_BEFORE = 4;
const RAMP_STRAIGHT_SEGMENTS_AFTER = 10;
const RAMP_OVERLAP_PADDING = 16;

/**
 * Проверяет пересечение двух ориентированных прямоугольников (OBB) в 2D
 * методом разделяющих осей (SAT).
 */
export function orientedBoxesOverlap2D(
  centerA: Vec2,
  angleA: number,
  halfLengthA: number,
  halfWidthA: number,
  centerB: Vec2,
  angleB: number,
  halfLengthB: number,
  halfWidthB: number,
): boolean {
  const cosA = Math.cos(angleA);
  const sinA = Math.sin(angleA);
  const cosB = Math.cos(angleB);
  const sinB = Math.sin(angleB);

  const ax1: Vec2 = { x: cosA, y: sinA };
  const ax2: Vec2 = { x: -sinA, y: cosA };
  const bx1: Vec2 = { x: cosB, y: sinB };
  const bx2: Vec2 = { x: -sinB, y: cosB };

  const dx = centerB.x - centerA.x;
  const dy = centerB.y - centerA.y;

  const axes: readonly Vec2[] = [ax1, ax2, bx1, bx2];
  for (const axis of axes) {
    const centerDist = Math.abs(dx * axis.x + dy * axis.y);
    const radiusA =
      halfLengthA * Math.abs(ax1.x * axis.x + ax1.y * axis.y) +
      halfWidthA * Math.abs(ax2.x * axis.x + ax2.y * axis.y);
    const radiusB =
      halfLengthB * Math.abs(bx1.x * axis.x + bx1.y * axis.y) +
      halfWidthB * Math.abs(bx2.x * axis.x + bx2.y * axis.y);

    if (centerDist > radiusA + radiusB + EPSILON) {
      return false;
    }
  }

  return true;
}

/**
 * Вычисляет метрики разнообразия и геометрической безопасности трамплинов трассы:
 * длину круга, направление старта, суммарные правые/левые повороты, соотношение сторон,
 * поперечные зоны трамплинов (left/center/right), запас 4 углов и зоны приземления до борта.
 */
export function analyzeTrackDiversityMetrics(track: Track): TrackDiversityMetrics {
  const pts = track.centerline;
  const n = pts.length;

  if (n < 3) {
    return {
      totalLength: 0,
      startAngleDeg: 0,
      cumulativeRightTurnDeg: 0,
      cumulativeLeftTurnDeg: 0,
      aspectRatio: 1,
      rampZones: [],
      rampMinCornerEdgeMargin: 0,
      rampMinLandingEdgeMargin: 0,
      rampMaxStraightTurnDeg: 0,
      overlappingRampPairs: 0,
    };
  }

  let totalLength = 0;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const segTangents: Vec2[] = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];

    if (curr.x < minX) minX = curr.x;
    if (curr.x > maxX) maxX = curr.x;
    if (curr.y < minY) minY = curr.y;
    if (curr.y > maxY) maxY = curr.y;

    const dx = next.x - curr.x;
    const dy = next.y - curr.y;
    totalLength += Math.hypot(dx, dy);
    segTangents[i] = normalize2D(dx, dy);
  }

  // Направление старта в узле 0 по сглаженной касательной ленты
  const ribbon = buildTrackRibbon(pts);
  const startTangent = ribbon[0]?.tangent ?? segTangents[0];
  const startAngleDeg = Math.atan2(startTangent.y, startTangent.x) * (180 / Math.PI);

  // Суммируем правые (cross > 0 в системе Y вниз) и левые (cross < 0) повороты
  let cumulativeRightTurnDeg = 0;
  let cumulativeLeftTurnDeg = 0;
  for (let i = 0; i < n; i += 1) {
    const tPrev = segTangents[(i - 1 + n) % n];
    const tNext = segTangents[i];
    const dot = clamp(tPrev.x * tNext.x + tPrev.y * tNext.y, -1, 1);
    const cross = tPrev.x * tNext.y - tPrev.y * tNext.x;
    const turnDeg = Math.atan2(Math.abs(cross), dot) * (180 / Math.PI);
    if (cross > 0) {
      cumulativeRightTurnDeg += turnDeg;
    } else if (cross < 0) {
      cumulativeLeftTurnDeg += turnDeg;
    }
  }

  const spanX = Math.max(0, maxX - minX);
  const spanY = Math.max(0, maxY - minY);
  const aspectRatio = spanY > EPSILON ? spanX / spanY : 1;

  const rampZones: RampLateralZone[] = [];
  let rampMinCornerEdgeMargin = Number.POSITIVE_INFINITY;
  let rampMinLandingEdgeMargin = Number.POSITIVE_INFINITY;
  let rampMaxStraightTurnDeg = 0;

  for (const ramp of track.ramps) {
    const proj = projectPointOnTrack(ramp.pos, track);
    const rampSegIdx = proj.segmentIndex;
    const rampZ = proj.groundZ;
    const projOptions: TrackProjectionOptions = {
      hintSegmentIndex: rampSegIdx,
      currentZ: rampZ,
      searchWindow: 24,
    };

    const rightNormalX = -proj.tangent.y;
    const rightNormalY = proj.tangent.x;
    const signedOffset =
      (ramp.pos.x - proj.closestPoint.x) * rightNormalX +
      (ramp.pos.y - proj.closestPoint.y) * rightNormalY;

    if (signedOffset < -RAMP_LATERAL_ZONE_THRESHOLD) {
      rampZones.push('left');
    } else if (signedOffset > RAMP_LATERAL_ZONE_THRESHOLD) {
      rampZones.push('right');
    } else {
      rampZones.push('center');
    }

    // Проверка прямолинейности трассы на окне [-4 .. +10] сегментов вокруг трамплина
    let rampWindowTurnDeg = 0;
    for (
      let offset = -RAMP_STRAIGHT_SEGMENTS_BEFORE;
      offset < RAMP_STRAIGHT_SEGMENTS_AFTER;
      offset += 1
    ) {
      const idxA = ((rampSegIdx + offset) % n + n) % n;
      const idxB = (idxA + 1) % n;
      const tA = segTangents[idxA];
      const tB = segTangents[idxB];
      const dot = clamp(tA.x * tB.x + tA.y * tB.y, -1, 1);
      const cross = tA.x * tB.y - tA.y * tB.x;
      rampWindowTurnDeg += Math.atan2(Math.abs(cross), dot) * (180 / Math.PI);
    }
    if (rampWindowTurnDeg > rampMaxStraightTurnDeg) {
      rampMaxStraightTurnDeg = rampWindowTurnDeg;
    }

    const cosA = Math.cos(ramp.angle);
    const sinA = Math.sin(ramp.angle);
    const rightX = -sinA;
    const rightY = cosA;
    const halfL = ramp.length * 0.5;
    const halfW = ramp.width * 0.5;

    // 4 угла прямоугольника трамплина
    for (const sL of [-1, 1]) {
      for (const sW of [-1, 1]) {
        const corner: Vec2 = {
          x: ramp.pos.x + cosA * (sL * halfL) + rightX * (sW * halfW),
          y: ramp.pos.y + sinA * (sL * halfL) + rightY * (sW * halfW),
        };
        const cornerMargin = projectPointOnTrack(corner, track, projOptions).distanceToEdge;
        if (cornerMargin < rampMinCornerEdgeMargin) {
          rampMinCornerEdgeMargin = cornerMargin;
        }
      }
    }

    // Длинная баллистическая зона приземления вдоль луча ramp.angle: 120, 180 и 240 ед. от центра
    const landingLaterals = [-ramp.width * 0.3, 0, ramp.width * 0.3];
    for (const landingDist of RAMP_LANDING_CHECK_DISTANCES) {
      for (const lat of landingLaterals) {
        const landingPt: Vec2 = {
          x: ramp.pos.x + cosA * landingDist + rightX * lat,
          y: ramp.pos.y + sinA * landingDist + rightY * lat,
        };
        const landingMargin = projectPointOnTrack(landingPt, track, projOptions).distanceToEdge;
        if (landingMargin < rampMinLandingEdgeMargin) {
          rampMinLandingEdgeMargin = landingMargin;
        }
      }
    }
  }

  if (track.ramps.length === 0) {
    rampMinCornerEdgeMargin = 0;
    rampMinLandingEdgeMargin = 0;
    rampMaxStraightTurnDeg = 0;
  }

  // Проверка перекрытий ориентированных прямоугольников трамплинов с запасом 16 ед.
  let overlappingRampPairs = 0;
  for (let i = 0; i < track.ramps.length; i += 1) {
    const a = track.ramps[i];
    for (let j = i + 1; j < track.ramps.length; j += 1) {
      const b = track.ramps[j];
      if (
        orientedBoxesOverlap2D(
          a.pos,
          a.angle,
          a.length * 0.5 + RAMP_OVERLAP_PADDING,
          a.width * 0.5 + RAMP_OVERLAP_PADDING,
          b.pos,
          b.angle,
          b.length * 0.5 + RAMP_OVERLAP_PADDING,
          b.width * 0.5 + RAMP_OVERLAP_PADDING,
        )
      ) {
        overlappingRampPairs += 1;
      }
    }
  }

  return {
    totalLength,
    startAngleDeg,
    cumulativeRightTurnDeg,
    cumulativeLeftTurnDeg,
    aspectRatio,
    rampZones,
    rampMinCornerEdgeMargin,
    rampMinLandingEdgeMargin,
    rampMaxStraightTurnDeg,
    overlappingRampPairs,
  };
}
