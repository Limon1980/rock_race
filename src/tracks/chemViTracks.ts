import type {
  PickupKind,
  PickupSpawn,
  PlanetId,
  Track,
  TrackBumpKind,
  TrackBumpZone,
  TrackCheckpoint,
  TrackOverpassSpan,
  TrackPoint,
  TrackProp,
  TrackPropKind,
  TrackRamp,
  Vec2,
} from '../types/index.ts';
import { getPlanetById, getPlanetByName } from './planets.ts';
import { buildTrackRibbon, isTrackClockwise, projectPointOnTrack } from './trackGeometry.ts';

export interface ControlWaypoint {
  x: number;
  y: number;
  width: number;
  elevation: number;
}

export interface RampBlueprint {
  id: string;
  nodeIndex: number;
  /** Поперечное смещение центра трамплина вдоль rightNormal (< 0 влево, 0 по центру, > 0 вправо по ходу движения). По умолчанию 0. */
  lateralOffset?: number;
  length: number;
  width: number;
  height: number;
  launchBoost: number;
}

export interface BumpBlueprint {
  id: string;
  kind: TrackBumpKind;
  nodeIndex: number;
  lateralOffset?: number;
  length: number;
  width: number;
  amplitude: number;
  cycles?: number;
}

export interface PickupBlueprint {
  id: string;
  kind: PickupKind;
  nodeIndex: number;
  lateralOffset: number;
}

export type ElevationFeatureKind = 'plateau_hill' | 'crest_drop' | 'valley' | 'rollers';

export interface ElevationFeature {
  /** Позиция начала секции в долях длины круга (0.08..0.88 — строго вне зоны старта/финиша). */
  startProgress: number;
  /** Протяжённость секции в долях длины круга (например, 0.12..0.28). */
  lengthProgress: number;
  /** Тип 3D-рельефа. */
  kind: ElevationFeatureKind;
  /** Высота подъёма (положительная) или глубина лощины (положительная величина для valley), в ед. Z. */
  height: number;
  /** Число волн (только для kind === 'rollers', обычно 2..3). */
  waves?: number;
}

export interface OverpassProgressSpan {
  /** Начало верхнего моста в долях длины круга (0..1). */
  startProgress: number;
  /** Конец верхнего моста в долях длины круга (0..1). */
  endProgress: number;
  /** Базовая высота полотна моста (опционально; по умолчанию вычисляется по centerline). */
  deckZ?: number;
}

export interface CircuitTrackSpec {
  id: string;
  name: string;
  planetId?: PlanetId;
  planetName: string;
  gripMultiplier?: number;
  totalLaps: number;
  waypoints: readonly ControlWaypoint[];
  ramps: readonly RampBlueprint[];
  bumps?: readonly BumpBlueprint[];
  elevationFeatures?: readonly ElevationFeature[];
  pickups: readonly PickupBlueprint[];
  propPattern?: readonly TrackPropKind[];
  hasOverpass?: boolean;
  overpassProgressSpans?: readonly OverpassProgressSpan[];
}

const BASE_SPEC_SUBDIVISIONS = 10;
const SPLINE_SUBDIVISIONS = 14;
const START_GRID_BACK_DISTANCE = 96;
const START_FLAT_HARD_MARGIN = 0.068;
const START_FLAT_SOFT_MARGIN = 0.082;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * Вычисляет локальную высоту 3D-профиля ElevationFeature в точке u ∈ [0, 1]
 * с гладкими стыками на краях секции и выразительным переломом на гребне crest_drop.
 */
function evalElevationFeature(feature: ElevationFeature, u: number): number {
  const h = feature.height;
  if (!Number.isFinite(h) || h === 0) {
    return 0;
  }

  if (feature.kind === 'plateau_hill') {
    if (u <= 0.28) {
      return h * smoothstep01(u / 0.28);
    }
    if (u <= 0.68) {
      const plateauU = (u - 0.28) / 0.4;
      const crown = 3.5 * (0.5 - 0.5 * Math.cos(2 * Math.PI * plateauU));
      return h + crown;
    }
    return h * (1 - smoothstep01((u - 0.68) / 0.32));
  }

  if (feature.kind === 'crest_drop') {
    if (u <= 0.42) {
      // Крутой заезд к гребню с сохранением сильного положительного уклона прямо на вершине (f'(1) = 1.0)
      const t = clamp01(u / 0.42);
      return h * (t * t * (2.0 - t));
    }
    if (u <= 0.72) {
      // Резкий перелом на вершине (h'(1) = 1.0) и быстрый нырок вниз до -0.28 * height
      const s = clamp01((u - 0.42) / 0.3);
      const q = 1 - s;
      const dropCurve = q * q * (2.0 - q);
      return -h * 0.28 + h * 1.28 * dropCurve;
    }
    // Плавный выход из лощины обратно на нулевой уровень
    const w = clamp01((u - 0.72) / 0.28);
    return -h * 0.28 * (1 - smoothstep01(w));
  }

  if (feature.kind === 'valley') {
    if (u <= 0.32) {
      return -h * smoothstep01(u / 0.32);
    }
    if (u <= 0.64) {
      return -h;
    }
    return -h * (1 - smoothstep01((u - 0.64) / 0.36));
  }

  // 'rollers': каскад реальных геометрических волн полотна и бортов
  const waves = Math.max(1, Math.round(feature.waves ?? 2));
  const edgeRatio = Math.min(u, 1 - u) / 0.14;
  const envelope = smoothstep01(edgeRatio);
  return h * envelope * (0.5 - 0.5 * Math.cos(2 * Math.PI * waves * u));
}

/**
 * Применяет декларативные 3D-профили рельефа напрямую к плотной сетке centerline
 * по нормализованной длине дуги (0..1), оставляя стартово-финишную зону строго на elevation = 0.
 */
function applyElevationFeatures(
  centerline: TrackPoint[],
  arcLengths: readonly number[],
  totalLength: number,
  features: readonly ElevationFeature[],
): void {
  if (totalLength <= 1e-6 || features.length === 0) {
    return;
  }

  const count = centerline.length;
  for (let i = 0; i < count; i += 1) {
    const progress = arcLengths[i] / totalLength;

    // Защитная маска стартово-финишной зоны: первые и последние ~7% круга строго ровные (elevation = 0)
    let startFlatMask = 1;
    if (progress <= START_FLAT_HARD_MARGIN || progress >= 1 - START_FLAT_HARD_MARGIN) {
      startFlatMask = 0;
    } else if (progress < START_FLAT_SOFT_MARGIN) {
      startFlatMask = smoothstep01(
        (progress - START_FLAT_HARD_MARGIN) / (START_FLAT_SOFT_MARGIN - START_FLAT_HARD_MARGIN),
      );
    } else if (progress > 1 - START_FLAT_SOFT_MARGIN) {
      startFlatMask = smoothstep01(
        (1 - START_FLAT_HARD_MARGIN - progress) / (START_FLAT_SOFT_MARGIN - START_FLAT_HARD_MARGIN),
      );
    }

    let z = 0;
    if (startFlatMask > 0) {
      for (let f = 0; f < features.length; f += 1) {
        const feat = features[f];
        if (!Number.isFinite(feat.lengthProgress) || feat.lengthProgress <= 1e-4) {
          continue;
        }
        const rel = progress - feat.startProgress;
        if (rel >= 0 && rel <= feat.lengthProgress) {
          z += evalElevationFeature(feat, rel / feat.lengthProgress);
        }
      }
    }

    centerline[i].elevation = Number.isFinite(z) ? z * startFlatMask : 0;
  }
}

/**
 * Линейная интерполяция значения на узловом интервале [ta, tb] с защитой от деления на ноль.
 */
function lerpKnot(va: number, vb: number, ta: number, tb: number, t: number): number {
  const denom = tb - ta;
  if (Math.abs(denom) < 1e-6) {
    return va;
  }
  return ((tb - t) * va + (t - ta) * vb) / denom;
}

/**
 * Вычисляет значение центрипетального сплайна Catmull-Rom (алгоритм Barry-Goldman)
 * по узловым параметрам [t0, t1, t2, t3] в точке t ∈ [t1, t2].
 */
function evalCentripetalCatmullRom(
  v0: number,
  v1: number,
  v2: number,
  v3: number,
  t0: number,
  t1: number,
  t2: number,
  t3: number,
  t: number,
): number {
  const a1 = lerpKnot(v0, v1, t0, t1, t);
  const a2 = lerpKnot(v1, v2, t1, t2, t);
  const a3 = lerpKnot(v2, v3, t2, t3, t);
  const b1 = lerpKnot(a1, a2, t0, t2, t);
  const b2 = lerpKnot(a2, a3, t1, t3, t);
  return lerpKnot(b1, b2, t1, t2, t);
}

/**
 * Генерирует замкнутую осевую линию трассы по контрольным точкам с помощью
 * центрипетального Catmull-Rom сплайна (alpha = 0.5), исключающего петли на неравных шагах.
 */
function sampleClosedSpline(
  waypoints: readonly ControlWaypoint[],
  subdivisions: number,
): TrackPoint[] {
  const points: TrackPoint[] = [];
  const n = waypoints.length;

  for (let i = 0; i < n; i += 1) {
    const p0 = waypoints[(i - 1 + n) % n];
    const p1 = waypoints[i];
    const p2 = waypoints[(i + 1) % n];
    const p3 = waypoints[(i + 2) % n];

    // Центрипетальная параметризация узлов: t_{k+1} = t_k + ||P_{k+1} - P_k||^0.5
    const d01 = Math.max(1e-4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
    const d12 = Math.max(1e-4, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const d23 = Math.max(1e-4, Math.hypot(p3.x - p2.x, p3.y - p2.y));

    const t0 = 0;
    const t1 = t0 + Math.sqrt(d01);
    const t2 = t1 + Math.sqrt(d12);
    const t3 = t2 + Math.sqrt(d23);

    const minW = Math.min(p0.width, p1.width, p2.width, p3.width);
    const maxW = Math.max(p0.width, p1.width, p2.width, p3.width);

    for (let step = 0; step < subdivisions; step += 1) {
      const u = step / subdivisions;
      const t = t1 + u * (t2 - t1);

      const rawWidth = evalCentripetalCatmullRom(
        p0.width,
        p1.width,
        p2.width,
        p3.width,
        t0,
        t1,
        t2,
        t3,
        t,
      );
      const safeWidth = Math.max(160, Math.min(maxW, Math.max(minW, rawWidth)));

      const rawElevation = evalCentripetalCatmullRom(
        p0.elevation,
        p1.elevation,
        p2.elevation,
        p3.elevation,
        t0,
        t1,
        t2,
        t3,
        t,
      );
      const minE = Math.min(p0.elevation, p1.elevation, p2.elevation, p3.elevation);
      const safeElevation = Math.max(minE, rawElevation);

      points.push({
        x: evalCentripetalCatmullRom(p0.x, p1.x, p2.x, p3.x, t0, t1, t2, t3, t),
        y: evalCentripetalCatmullRom(p0.y, p1.y, p2.y, p3.y, t0, t1, t2, t3, t),
        width: safeWidth,
        elevation: safeElevation,
      });
    }
  }

  return points;
}

/**
 * Собирает полноценную кольцевую трассу из спецификации:
 * проверяет инвариант обхода строго по часовой стрелке (isTrackClockwise === true),
 * строит трамплины, 8 чекпоинтов, 4 стартовые позиции в ряд, пикапы и безопасные пропсы.
 */
export function buildCircuitTrack(spec: CircuitTrackSpec): Track {
  const centerline = sampleClosedSpline(spec.waypoints, SPLINE_SUBDIVISIONS);
  const isOverpassTrack = spec.hasOverpass === true;
  if (!isOverpassTrack && !isTrackClockwise(centerline)) {
    throw new Error(`Трасса "${spec.name}" нарушает инвариант CW (isTrackClockwise === false)`);
  }

  const totalNodes = centerline.length;

  // Предвычисление накопленной длины дуги вдоль замкнутого кольца centerline
  const arcLengths: number[] = new Array(totalNodes + 1);
  arcLengths[0] = 0;
  for (let i = 0; i < totalNodes; i += 1) {
    const curr = centerline[i];
    const next = centerline[(i + 1) % totalNodes];
    arcLengths[i + 1] = arcLengths[i] + Math.hypot(next.x - curr.x, next.y - curr.y);
  }
  const totalLength = arcLengths[totalNodes];

  // Применяем декларативный 3D-рельеф непосредственно к плотной сетке centerline до построения ленты
  if (spec.elevationFeatures && spec.elevationFeatures.length > 0) {
    applyElevationFeatures(centerline, arcLengths, totalLength, spec.elevationFeatures);
  }

  // Преобразуем диапазоны верхнего моста-эстакады в индексы сегментов для трасс-восьмёрок
  let overpassSpans: TrackOverpassSpan[] | undefined;
  if (isOverpassTrack && totalLength > 1e-6) {
    const spans: TrackOverpassSpan[] = [];
    const progressSpans = spec.overpassProgressSpans ?? [];

    for (const ps of progressSpans) {
      const startP = clamp01(Math.min(ps.startProgress, ps.endProgress));
      const endP = clamp01(Math.max(ps.startProgress, ps.endProgress));
      let startIndex = -1;
      let endIndex = -1;
      let sumElev = 0;
      let elevSamples = 0;

      for (let i = 0; i < totalNodes; i += 1) {
        const progress = arcLengths[i] / totalLength;
        if (progress >= startP && progress <= endP) {
          if (startIndex < 0) {
            startIndex = i;
          }
          endIndex = i;
          sumElev += centerline[i].elevation;
          elevSamples += 1;
        }
      }

      if (startIndex >= 0 && endIndex >= startIndex) {
        const computedDeckZ =
          elevSamples > 0 ? Math.round(sumElev / elevSamples) : 90;
        const deckZ =
          typeof ps.deckZ === 'number' && Number.isFinite(ps.deckZ)
            ? ps.deckZ
            : computedDeckZ;
        spans.push({ startIndex, endIndex, deckZ });
      }
    }

    overpassSpans = spans;
  }

  const ribbon = buildTrackRibbon(centerline);

  // Масштабирование индексов из базовой сетки (10 сегментов/waypoint) на текущую плотность сплайна
  const scaleSpecIndex = (specNodeIndex: number): number => {
    const scaled = Math.round(specNodeIndex * (SPLINE_SUBDIVISIONS / BASE_SPEC_SUBDIVISIONS));
    return ((scaled % totalNodes) + totalNodes) % totalNodes;
  };

  const getNodeAngle = (index: number): number => {
    const node = ribbon[((index % totalNodes) + totalNodes) % totalNodes];
    return Math.atan2(node.tangent.y, node.tangent.x);
  };

  const ramps: TrackRamp[] = spec.ramps.map((cfg) => {
    const idx = scaleSpecIndex(cfg.nodeIndex);
    const node = ribbon[idx];
    const rawOffset =
      typeof cfg.lateralOffset === 'number' && Number.isFinite(cfg.lateralOffset)
        ? cfg.lateralOffset
        : 0;
    return {
      id: cfg.id,
      pos: {
        x: node.center.x + node.rightNormal.x * rawOffset,
        y: node.center.y + node.rightNormal.y * rawOffset,
      },
      angle: getNodeAngle(idx),
      length: cfg.length,
      width: cfg.width,
      height: cfg.height,
      launchBoost: cfg.launchBoost,
    };
  });

  const bumps: TrackBumpZone[] = (spec.bumps ?? []).map((cfg) => {
    const idx = scaleSpecIndex(cfg.nodeIndex);
    const node = ribbon[idx];
    const rawOffset =
      typeof cfg.lateralOffset === 'number' && Number.isFinite(cfg.lateralOffset)
        ? cfg.lateralOffset
        : 0;
    const defaultCycles = cfg.kind === 'washboard' ? 6 : 1;
    const cycles =
      typeof cfg.cycles === 'number' && Number.isFinite(cfg.cycles) && cfg.cycles >= 1
        ? Math.round(cfg.cycles)
        : defaultCycles;
    return {
      id: cfg.id,
      kind: cfg.kind,
      pos: {
        x: node.center.x + node.rightNormal.x * rawOffset,
        y: node.center.y + node.rightNormal.y * rawOffset,
      },
      angle: getNodeAngle(idx),
      length: cfg.length,
      width: cfg.width,
      amplitude: cfg.amplitude,
      cycles,
    };
  });

  // 8 равномерно распределённых по длине дуги чекпоинтов вдоль кольца
  const checkpointCount = 8;
  const checkpoints: TrackCheckpoint[] = [];
  for (let i = 0; i < checkpointCount; i += 1) {
    let idx = 0;
    if (i > 0 && totalLength > 1e-6) {
      const targetArc = (i / checkpointCount) * totalLength;
      let bestIdx = 1;
      let bestDiff = Number.POSITIVE_INFINITY;
      for (let k = 1; k < totalNodes; k += 1) {
        const diff = Math.abs(arcLengths[k] - targetArc);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = k;
        }
      }
      idx = bestIdx;
    }
    const node = ribbon[idx];
    checkpoints.push({
      index: i,
      pos: { x: node.center.x, y: node.center.y },
      normal: { x: node.tangent.x, y: node.tangent.y },
      width: node.halfWidth * 2,
    });
  }

  // 4 стартовые позиции в один ряд (шеренгой) на расстоянии START_GRID_BACK_DISTANCE позади узла 0 по длине дуги
  const startGrid: Array<{ pos: Vec2; angle: number }> = [];
  const gridOffsets = [-75, -25, 25, 75];
  let gridCenter: Vec2 = ribbon[totalNodes - 1].center;
  let gridTangent: Vec2 = ribbon[totalNodes - 1].tangent;
  let gridRightNormal: Vec2 = ribbon[totalNodes - 1].rightNormal;

  if (totalLength > START_GRID_BACK_DISTANCE + 1e-6) {
    const targetBackArc = totalLength - START_GRID_BACK_DISTANCE;
    let segIdx = totalNodes - 1;
    while (segIdx > 0 && arcLengths[segIdx] > targetBackArc) {
      segIdx -= 1;
    }
    const nextIdx = (segIdx + 1) % totalNodes;
    const segLen = Math.max(1e-6, arcLengths[segIdx + 1] - arcLengths[segIdx]);
    const localT = Math.max(0, Math.min(1, (targetBackArc - arcLengths[segIdx]) / segLen));

    const n0 = ribbon[segIdx];
    const n1 = ribbon[nextIdx];
    gridCenter = {
      x: n0.center.x + (n1.center.x - n0.center.x) * localT,
      y: n0.center.y + (n1.center.y - n0.center.y) * localT,
    };
    const tx = n0.tangent.x + (n1.tangent.x - n0.tangent.x) * localT;
    const ty = n0.tangent.y + (n1.tangent.y - n0.tangent.y) * localT;
    const tLen = Math.hypot(tx, ty);
    gridTangent = tLen > 1e-6 ? { x: tx / tLen, y: ty / tLen } : n0.tangent;
    gridRightNormal = { x: -gridTangent.y, y: gridTangent.x };
  }

  const gridAngle = Math.atan2(gridTangent.y, gridTangent.x);
  for (const lateralOffset of gridOffsets) {
    startGrid.push({
      pos: {
        x: gridCenter.x + gridRightNormal.x * lateralOffset,
        y: gridCenter.y + gridRightNormal.y * lateralOffset,
      },
      angle: gridAngle,
    });
  }

  const pickupSpawns: PickupSpawn[] = spec.pickups.map((p) => {
    const idx = scaleSpecIndex(p.nodeIndex);
    const node = ribbon[idx];
    return {
      id: p.id,
      kind: p.kind,
      pos: {
        x: node.center.x + node.rightNormal.x * p.lateralOffset,
        y: node.center.y + node.rightNormal.y * p.lateralOffset,
      },
    };
  });

  const planet = spec.planetId ? getPlanetById(spec.planetId) : getPlanetByName(spec.planetName);
  const planetId: PlanetId = spec.planetId ?? planet.id;
  const gripMultiplier =
    typeof spec.gripMultiplier === 'number' && Number.isFinite(spec.gripMultiplier) && spec.gripMultiplier > 0
      ? spec.gripMultiplier
      : planet.gripMultiplier;

  const tempTrack: Track = {
    id: spec.id,
    name: spec.name,
    planetId,
    planetName: spec.planetName,
    gripMultiplier,
    totalLaps: spec.totalLaps,
    centerline,
    ramps,
    bumps,
    checkpoints,
    pickupSpawns,
    props: [],
    startGrid,
    ...(isOverpassTrack ? { hasOverpass: true, overpassSpans: overpassSpans ?? [] } : {}),
  };

  // Тематический антураж вокруг трассы с проверкой, что ни один проп не залезет на полотно
  const props: TrackProp[] = [];
  const propPattern: readonly TrackPropKind[] = spec.propPattern ?? planet.propPattern;
  let propCounter = 0;

  for (let i = 0; i < totalNodes; i += 6) {
    const node = ribbon[i];
    const side = (i / 6) % 2 === 0 ? -1 : 1;
    const extraOffset = 58 + ((i * 17) % 34);
    const worldX = node.center.x + node.rightNormal.x * side * (node.halfWidth + extraOffset);
    const worldY = node.center.y + node.rightNormal.y * side * (node.halfWidth + extraOffset);

    const projection = projectPointOnTrack({ x: worldX, y: worldY }, tempTrack);
    if (projection.distanceToEdge < -42) {
      const kind = propPattern[propCounter % propPattern.length];
      props.push({
        id: `${spec.id}-prop-${propCounter}`,
        kind,
        pos: { x: worldX, y: worldY, z: node.elevation },
        scale:
          kind === 'torch' || kind === 'crystal' || kind === 'spotlight'
            ? 1.05
            : 0.9 + (propCounter % 3) * 0.1,
      });
      propCounter += 1;
    }
  }

  // Пара знаковых декораций по обе стороны от стартовой линии согласно теме планеты
  const startPropKind: TrackPropKind =
    planetId === 'nho' ? 'crystal' : planetId === 'inferno' ? 'spotlight' : 'torch';
  const startNode = ribbon[0];
  for (const side of [-1, 1]) {
    const fx = startNode.center.x + startNode.rightNormal.x * side * (startNode.halfWidth + 48);
    const fy = startNode.center.y + startNode.rightNormal.y * side * (startNode.halfWidth + 48);
    // Полный 2D-проход без hintSegmentIndex защищает от попадания на другую ветку восьмёрки
    const startPropProj = projectPointOnTrack({ x: fx, y: fy }, tempTrack);
    if (startPropProj.distanceToEdge < -24) {
      props.push({
        id: `${spec.id}-start-${startPropKind}-${side > 0 ? 'r' : 'l'}`,
        kind: startPropKind,
        pos: { x: fx, y: fy, z: startNode.elevation },
        scale: 1.25,
      });
    }
  }

  return {
    ...tempTrack,
    props,
  };
}

/**
 * Создаёт первую кольцевую трассу планеты CHEM VI — Circuit 1.
 * Архетип: L-петля с северо-восточным карманом (выраженный левый поворот внутри L),
 * старт с юга влево (~180°), 2 трамплина (центр + правое смещение) и тактические пикапы.
 */
export function createChemViCircuit1(): Track {
  // 14 контрольных точек -> 140 сегментов сплайна. Обход строго по часовой стрелке (CW).
  const waypoints: ControlWaypoint[] = [
    { x: 140, y: 660, width: 248, elevation: 0 },    // 0: старт/финиш (влево, 180°)
    { x: -380, y: 660, width: 244, elevation: 0 },   // 1: южная стартовая прямая
    { x: -880, y: 600, width: 256, elevation: 8 },   // 2: юго-западный вираж
    { x: -1120, y: 200, width: 260, elevation: 18 }, // 3: западный подъём
    { x: -1100, y: -300, width: 252, elevation: 22 },// 4: вертикальный прогон L (вершина)
    { x: -900, y: -760, width: 264, elevation: 16 }, // 5: северо-западный пик L
    { x: -420, y: -840, width: 248, elevation: 6 },  // 6: северная прямая (трамплин 1 центр)
    { x: -20, y: -650, width: 244, elevation: 0 },   // 7: вход в северо-восточный карман
    { x: 70, y: -250, width: 236, elevation: 8 },    // 8: выраженный левый поворот внутри L
    { x: 380, y: -40, width: 240, elevation: 18 },   // 9: выход из кармана вправо
    { x: 820, y: 20, width: 252, elevation: 24 },    // 10: восточный выступ (пологий холм)
    { x: 1020, y: 280, width: 258, elevation: 16 },  // 11: восточный спуск (трамплин 2 вправо)
    { x: 930, y: 560, width: 254, elevation: 6 },    // 12: юго-восточная дуга
    { x: 600, y: 660, width: 248, elevation: 0 },    // 13: подход к финишной прямой
  ];

  return buildCircuitTrack({
    id: 'chem-vi-1',
    name: 'CHEM VI — Circuit 1',
    planetId: 'chem_vi',
    planetName: 'CHEM VI',
    gripMultiplier: 1.0,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'chem1-ramp-1', nodeIndex: 62, lateralOffset: 0, length: 130, width: 132, height: 28, launchBoost: 245 },
      { id: 'chem1-ramp-2', nodeIndex: 112, lateralOffset: 42, length: 122, width: 96, height: 26, launchBoost: 230 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.11, lengthProgress: 0.27, kind: 'plateau_hill', height: 78 },
      { startProgress: 0.48, lengthProgress: 0.23, kind: 'crest_drop', height: 72 },
      { startProgress: 0.74, lengthProgress: 0.18, kind: 'plateau_hill', height: 66 },
    ],
    pickups: [
      { id: 'chem1-money-1', kind: 'money', nodeIndex: 16, lateralOffset: -36 },
      { id: 'chem1-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: 34 },
      { id: 'chem1-money-2', kind: 'money', nodeIndex: 67, lateralOffset: 0 },
      { id: 'chem1-money-3', kind: 'money', nodeIndex: 86, lateralOffset: -30 },
      { id: 'chem1-repair-2', kind: 'repair', nodeIndex: 98, lateralOffset: 34 },
      { id: 'chem1-money-4', kind: 'money', nodeIndex: 112, lateralOffset: -52 },
    ],
  });
}

/**
 * Создаёт вторую конфигурацию трассы планеты CHEM VI — Circuit 2.
 * Архетип: глубокая C-подкова с долгим внутренним левым заливом и скоростной внешней дугой,
 * старт с запада вверх (~-90°), 3 трамплина (лево / центр / право).
 */
export function createChemViCircuit2(): Track {
  // 19 контрольных точек -> 190 сегментов сплайна. Обход строго по часовой стрелке (CW).
  const waypoints: ControlWaypoint[] = [
    { x: -1020, y: -40, width: 248, elevation: 0 },  // 0: старт/финиш (вверх, -90°)
    { x: -1020, y: -480, width: 246, elevation: 0 }, // 1: западная стартовая прямая
    { x: -740, y: -860, width: 262, elevation: 10 }, // 2: северо-западная дуга
    { x: -260, y: -900, width: 256, elevation: 20 }, // 3: выход из 1-й дуги (трамплин 1 влево)
    { x: 40, y: -1030, width: 254, elevation: 24 },  // 4: верхнее крыло подковы (холм)
    { x: 350, y: -970, width: 264, elevation: 18 },  // 5: вход в верхний наконечник C
    { x: 470, y: -690, width: 260, elevation: 8 },   // 6: верхний наконечник C
    { x: 330, y: -430, width: 242, elevation: 0 },   // 7: разворот во внутренний залив
    { x: 40, y: -330, width: 234, elevation: 6 },    // 8: прогон в залив
    { x: -200, y: -130, width: 228, elevation: 14 }, // 9: дно залива (левый поворот)
    { x: -180, y: 190, width: 232, elevation: 18 },  // 10: апекс левого разворота
    { x: 20, y: 440, width: 240, elevation: 12 },    // 11: выход из залива
    { x: 320, y: 530, width: 252, elevation: 4 },    // 12: обратная прямая (трамплин 2 центр, высокий)
    { x: 510, y: 770, width: 262, elevation: 14 },   // 13: вход в нижний наконечник C
    { x: 430, y: 1070, width: 264, elevation: 22 },  // 14: нижний наконечник C
    { x: 120, y: 1170, width: 254, elevation: 16 },  // 15: нижний прогон (трамплин 3 вправо)
    { x: -260, y: 940, width: 252, elevation: 8 },   // 16: перед финальным виражом
    { x: -820, y: 760, width: 258, elevation: 2 },   // 17: юго-западный вираж
    { x: -1020, y: 360, width: 248, elevation: 0 },  // 18: подход к старту снизу
  ];

  return buildCircuitTrack({
    id: 'chem-vi-2',
    name: 'CHEM VI — Circuit 2',
    planetId: 'chem_vi',
    planetName: 'CHEM VI',
    gripMultiplier: 1.0,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'chem2-ramp-1', nodeIndex: 34, lateralOffset: -44, length: 122, width: 94, height: 26, launchBoost: 235 },
      { id: 'chem2-ramp-2', nodeIndex: 120, lateralOffset: 0, length: 136, width: 136, height: 32, launchBoost: 270 },
      { id: 'chem2-ramp-3', nodeIndex: 156, lateralOffset: 40, length: 122, width: 96, height: 27, launchBoost: 240 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.10, lengthProgress: 0.26, kind: 'plateau_hill', height: 84 },
      { startProgress: 0.38, lengthProgress: 0.19, kind: 'valley', height: 52 },
      { startProgress: 0.59, lengthProgress: 0.20, kind: 'crest_drop', height: 74 },
    ],
    pickups: [
      { id: 'chem2-money-1', kind: 'money', nodeIndex: 34, lateralOffset: 54 },
      { id: 'chem2-repair-1', kind: 'repair', nodeIndex: 76, lateralOffset: -30 },
      { id: 'chem2-money-2', kind: 'money', nodeIndex: 98, lateralOffset: 28 },
      { id: 'chem2-money-3', kind: 'money', nodeIndex: 126, lateralOffset: 0 },
      { id: 'chem2-repair-2', kind: 'repair', nodeIndex: 144, lateralOffset: -32 },
      { id: 'chem2-money-4', kind: 'money', nodeIndex: 156, lateralOffset: -52 },
      { id: 'chem2-money-5', kind: 'money', nodeIndex: 174, lateralOffset: 30 },
    ],
  });
}
