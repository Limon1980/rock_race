import type {
  PickupKind,
  PickupSpawn,
  PlanetId,
  Track,
  TrackCheckpoint,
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
  length: number;
  width: number;
  height: number;
  launchBoost: number;
}

export interface PickupBlueprint {
  id: string;
  kind: PickupKind;
  nodeIndex: number;
  lateralOffset: number;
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
  pickups: readonly PickupBlueprint[];
  propPattern?: readonly TrackPropKind[];
}

const DEFAULT_TRACK_WIDTH = 240;
const SPLINE_SUBDIVISIONS = 10;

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

      points.push({
        x: evalCentripetalCatmullRom(p0.x, p1.x, p2.x, p3.x, t0, t1, t2, t3, t),
        y: evalCentripetalCatmullRom(p0.y, p1.y, p2.y, p3.y, t0, t1, t2, t3, t),
        width: safeWidth,
        elevation: evalCentripetalCatmullRom(
          p0.elevation,
          p1.elevation,
          p2.elevation,
          p3.elevation,
          t0,
          t1,
          t2,
          t3,
          t,
        ),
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
  if (!isTrackClockwise(centerline)) {
    throw new Error(`Трасса "${spec.name}" нарушает инвариант CW (isTrackClockwise === false)`);
  }

  const ribbon = buildTrackRibbon(centerline);
  const totalNodes = centerline.length;

  const getNodeAngle = (index: number): number => {
    const node = ribbon[((index % totalNodes) + totalNodes) % totalNodes];
    return Math.atan2(node.tangent.y, node.tangent.x);
  };

  const ramps: TrackRamp[] = spec.ramps.map((cfg) => {
    const idx = ((cfg.nodeIndex % totalNodes) + totalNodes) % totalNodes;
    const node = ribbon[idx];
    return {
      id: cfg.id,
      pos: { x: node.center.x, y: node.center.y },
      angle: getNodeAngle(idx),
      length: cfg.length,
      width: cfg.width,
      height: cfg.height,
      launchBoost: cfg.launchBoost,
    };
  });

  // 8 равномерно распределённых чекпоинтов вдоль кольца
  const checkpointCount = 8;
  const checkpoints: TrackCheckpoint[] = [];
  for (let i = 0; i < checkpointCount; i += 1) {
    const idx = Math.floor((i * totalNodes) / checkpointCount);
    const node = ribbon[idx];
    checkpoints.push({
      index: i,
      pos: { x: node.center.x, y: node.center.y },
      normal: { x: node.tangent.x, y: node.tangent.y },
      width: node.halfWidth * 2,
    });
  }

  // 4 стартовые позиции в один ряд (шеренгой) непосредственно за стартовой линией (узел 0)
  const startGrid: Array<{ pos: Vec2; angle: number }> = [];
  const startBackIndex = totalNodes - 2;
  const gridSlots = [
    { backIndex: startBackIndex, lateralOffset: -75 },
    { backIndex: startBackIndex, lateralOffset: -25 },
    { backIndex: startBackIndex, lateralOffset: 25 },
    { backIndex: startBackIndex, lateralOffset: 75 },
  ];

  for (const slot of gridSlots) {
    const node = ribbon[slot.backIndex % totalNodes];
    startGrid.push({
      pos: {
        x: node.center.x + node.rightNormal.x * slot.lateralOffset,
        y: node.center.y + node.rightNormal.y * slot.lateralOffset,
      },
      angle: getNodeAngle(slot.backIndex),
    });
  }

  const pickupSpawns: PickupSpawn[] = spec.pickups.map((p) => {
    const idx = ((p.nodeIndex % totalNodes) + totalNodes) % totalNodes;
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
    checkpoints,
    pickupSpawns,
    props: [],
    startGrid,
  };

  // Тематический антураж вокруг трассы с проверкой, что ни один проп не залезет на полотно
  const props: TrackProp[] = [];
  const propPattern: readonly TrackPropKind[] = spec.propPattern ?? planet.propPattern;
  let propCounter = 0;

  for (let i = 0; i < totalNodes; i += 4) {
    const node = ribbon[i];
    const side = (i / 4) % 2 === 0 ? -1 : 1;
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
    props.push({
      id: `${spec.id}-start-${startPropKind}-${side > 0 ? 'r' : 'l'}`,
      kind: startPropKind,
      pos: { x: fx, y: fy, z: startNode.elevation },
      scale: 1.25,
    });
  }

  return {
    ...tempTrack,
    props,
  };
}

/**
 * Создаёт первую кольцевую трассу планеты CHEM VI — Circuit 1.
 * Содержит широкое полотно, скоростные прямые, затяжные повороты для дрифта,
 * 2 металлических трамплина, 8 чекпоинтов, 4 стартовые позиции и индустриальные пропсы.
 */
export function createChemViCircuit1(): Track {
  // Контрольные точки кольца: обход строго по часовой стрелке на экране (Y вниз, signedArea > 0)
  const waypoints: ControlWaypoint[] = [
    { x: 140, y: 520, width: DEFAULT_TRACK_WIDTH, elevation: 0 },  // 0: стартовая линия
    { x: -380, y: 520, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 1: стартовая прямая (трамплин 1)
    { x: -780, y: 450, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 2: вход в левую шпильку
    { x: -980, y: 120, width: 256, elevation: 0 },                 // 3: левая шпилька
    { x: -880, y: -320, width: 256, elevation: 0 },                // 4: затяжная левая дуга
    { x: -460, y: -480, width: 252, elevation: 0 },                // 5: верхний левый вираж
    { x: -80, y: -370, width: 248, elevation: 0 },                 // 6: внутренняя S-шикана (сглаженная)
    { x: 260, y: -490, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 7: выход на верхнюю прямую (трамплин 2)
    { x: 640, y: -470, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 8: верхний правый поворот
    { x: 940, y: -160, width: 252, elevation: 0 },                 // 9: правая скоростная дуга
    { x: 960, y: 260, width: 256, elevation: 0 },                  // 10: широкий правый дрифт-поворот
    { x: 620, y: 500, width: DEFAULT_TRACK_WIDTH, elevation: 0 },  // 11: выход на финишную прямую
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
      { id: 'chem1-ramp-1', nodeIndex: 8, length: 130, width: 128, height: 28, launchBoost: 240 },
      { id: 'chem1-ramp-2', nodeIndex: 75, length: 125, width: 120, height: 26, launchBoost: 225 },
    ],
    pickups: [
      { id: 'chem1-money-1', kind: 'money', nodeIndex: 22, lateralOffset: -28 },
      { id: 'chem1-repair-1', kind: 'repair', nodeIndex: 40, lateralOffset: 32 },
      { id: 'chem1-money-2', kind: 'money', nodeIndex: 58, lateralOffset: -24 },
      { id: 'chem1-money-3', kind: 'money', nodeIndex: 85, lateralOffset: 30 },
      { id: 'chem1-repair-2', kind: 'repair', nodeIndex: 97, lateralOffset: -30 },
      { id: 'chem1-money-4', kind: 'money', nodeIndex: 108, lateralOffset: 22 },
    ],
  });
}

/**
 * Создаёт вторую конфигурацию трассы планеты CHEM VI — Circuit 2:
 * длинный скоростной прогон, затяжная техничная шпилька и два высоких трамплина.
 */
export function createChemViCircuit2(): Track {
  // Обход строго по часовой стрелке на экране (Y вниз, signedArea > 0)
  const waypoints: ControlWaypoint[] = [
    { x: 180, y: 600, width: DEFAULT_TRACK_WIDTH, elevation: 0 },  // 0: старт/финиш
    { x: -340, y: 600, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 1: скоростная прямая
    { x: -860, y: 540, width: 248, elevation: 0 },                 // 2: вход в длинный левый вираж
    { x: -1120, y: 200, width: 260, elevation: 0 },                // 3: дальняя шпилька
    { x: -1020, y: -240, width: 256, elevation: 0 },               // 4: выход из шпильки
    { x: -640, y: -420, width: 244, elevation: 0 },                // 5: верхняя левая прямая (трамплин 1)
    { x: -240, y: -560, width: 244, elevation: 0 },                // 6: северный гребень
    { x: 240, y: -560, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 7: верхний скоростной прогон
    { x: 720, y: -480, width: 252, elevation: 0 },                 // 8: правый крутой спуск
    { x: 1060, y: -180, width: 254, elevation: 0 },                // 9: затяжная правая дуга
    { x: 1040, y: 140, width: 244, elevation: 0 },                 // 10: внутренняя техничная шикана (сглаженная)
    { x: 960, y: 440, width: 248, elevation: 0 },                  // 11: внешний дрифт-поворот
    { x: 600, y: 590, width: DEFAULT_TRACK_WIDTH, elevation: 0 },  // 12: выход на финишную прямую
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
      { id: 'chem2-ramp-1', nodeIndex: 10, length: 135, width: 132, height: 30, launchBoost: 255 },
      { id: 'chem2-ramp-2', nodeIndex: 66, length: 130, width: 126, height: 28, launchBoost: 245 },
    ],
    pickups: [
      { id: 'chem2-money-1', kind: 'money', nodeIndex: 25, lateralOffset: 26 },
      { id: 'chem2-repair-1', kind: 'repair', nodeIndex: 44, lateralOffset: -30 },
      { id: 'chem2-money-2', kind: 'money', nodeIndex: 60, lateralOffset: 24 },
      { id: 'chem2-money-3', kind: 'money', nodeIndex: 88, lateralOffset: -28 },
      { id: 'chem2-repair-2', kind: 'repair', nodeIndex: 104, lateralOffset: 28 },
      { id: 'chem2-money-4', kind: 'money', nodeIndex: 118, lateralOffset: -20 },
    ],
  });
}
