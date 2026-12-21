import type {
  PickupSpawn,
  Track,
  TrackCheckpoint,
  TrackPoint,
  TrackProp,
  TrackPropKind,
  TrackRamp,
  Vec2,
} from '../types/index.ts';
import { buildTrackRibbon, projectPointOnTrack } from './trackGeometry.ts';

interface ControlWaypoint {
  x: number;
  y: number;
  width: number;
  elevation: number;
}

const DEFAULT_TRACK_WIDTH = 240;
const SPLINE_SUBDIVISIONS = 10;

/**
 * Вычисляет точку на замкнутом сплайне Catmull-Rom для плавной кольцевой трассы.
 */
function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Генерирует замкнутую осевую линию трассы по набору контрольных точек.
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

    for (let step = 0; step < subdivisions; step += 1) {
      const t = step / subdivisions;
      points.push({
        x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
        y: catmullRom(p0.y, p1.y, p2.y, p3.y, t),
        width: catmullRom(p0.width, p1.width, p2.width, p3.width, t),
        elevation: catmullRom(p0.elevation, p1.elevation, p2.elevation, p3.elevation, t),
      });
    }
  }

  return points;
}

/**
 * Создаёт первую кольцевую трассу планеты CHEM VI — Circuit 1.
 * Содержит широкое полотно, скоростные прямые, затяжные повороты для дрифта,
 * 2 металлических трамплина, 8 чекпоинтов, 4 стартовые позиции и индустриальные пропсы.
 */
export function createChemViCircuit1(): Track {
  // Контрольные точки кольца: обход строго по часовой стрелке на экране (Y вниз, signedArea > 0)
  const waypoints: ControlWaypoint[] = [
    { x: 140, y: 520, width: DEFAULT_TRACK_WIDTH, elevation: 0 },  // 0: стартовая линия (середина нижней прямой)
    { x: -380, y: 520, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 1: продолжение стартовой прямой (под трамплин 1)
    { x: -780, y: 450, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 2: вход в левую шпильку
    { x: -980, y: 120, width: 256, elevation: 0 },                 // 3: левая шпилька
    { x: -880, y: -320, width: 256, elevation: 0 },                // 4: затяжная левая дуга
    { x: -460, y: -480, width: 252, elevation: 0 },                // 5: верхний левый вираж
    { x: -80, y: -270, width: 252, elevation: 0 },                 // 6: внутренняя S-шикана
    { x: 240, y: -490, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 7: выход на верхнюю прямую (под трамплин 2)
    { x: 640, y: -470, width: DEFAULT_TRACK_WIDTH, elevation: 0 }, // 8: верхний правый поворот
    { x: 940, y: -160, width: 252, elevation: 0 },                 // 9: правая скоростная дуга
    { x: 960, y: 260, width: 256, elevation: 0 },                  // 10: широкий правый дрифт-поворот
    { x: 620, y: 500, width: DEFAULT_TRACK_WIDTH, elevation: 0 },  // 11: выход на финишную прямую (зона решётки)
  ];

  const centerline = sampleClosedSpline(waypoints, SPLINE_SUBDIVISIONS);
  const ribbon = buildTrackRibbon(centerline);
  const totalNodes = centerline.length;

  const getNodeAngle = (index: number): number => {
    const node = ribbon[((index % totalNodes) + totalNodes) % totalNodes];
    return Math.atan2(node.tangent.y, node.tangent.x);
  };

  // Два металлических трамплина на скоростных прямых участках (по ходу движения CW)
  const ramp1Index = 8;  // на стартовой прямой перед входом в левую шпильку
  const ramp2Index = 75; // на верхней скоростной прямой после S-шиканы
  const rampNodes = [
    { id: 'chem1-ramp-1', index: ramp1Index, length: 130, width: 128, height: 28, launchBoost: 240 },
    { id: 'chem1-ramp-2', index: ramp2Index, length: 125, width: 120, height: 26, launchBoost: 225 },
  ];

  const ramps: TrackRamp[] = rampNodes.map((cfg) => {
    const node = ribbon[cfg.index % totalNodes];
    return {
      id: cfg.id,
      pos: { x: node.center.x, y: node.center.y },
      angle: getNodeAngle(cfg.index),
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
  // Ширина полотна 240 (halfWidth = 120), диаметр машины 40 -> шаг 50 даёт равный старт без касаний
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

  // Точки пикапов: 4 мешка денег ($) и 2 ремкомплекта вдоль кольца
  const makePickupPos = (nodeIndex: number, lateralOffset: number): Vec2 => {
    const node = ribbon[((nodeIndex % totalNodes) + totalNodes) % totalNodes];
    return {
      x: node.center.x + node.rightNormal.x * lateralOffset,
      y: node.center.y + node.rightNormal.y * lateralOffset,
    };
  };

  const pickupSpawns: PickupSpawn[] = [
    { id: 'chem1-money-1', kind: 'money', pos: makePickupPos(22, -28) },
    { id: 'chem1-repair-1', kind: 'repair', pos: makePickupPos(40, 32) },
    { id: 'chem1-money-2', kind: 'money', pos: makePickupPos(58, -24) },
    { id: 'chem1-money-3', kind: 'money', pos: makePickupPos(85, 30) },
    { id: 'chem1-repair-2', kind: 'repair', pos: makePickupPos(97, -30) },
    { id: 'chem1-money-4', kind: 'money', pos: makePickupPos(108, 22) },
  ];

  // Предварительный объект трассы для фильтрации пропсов (чтобы ни один проп не залез на полотно)
  const tempTrack: Track = {
    id: 'chem-vi-circuit-1',
    name: 'CHEM VI — Circuit 1',
    planetName: 'CHEM VI',
    totalLaps: 4,
    centerline,
    ramps,
    checkpoints,
    pickupSpawns,
    props: [],
    startGrid,
  };

  // Индустриальный антураж вокруг трассы: факелы, бочки, стальные трубы, турели
  const props: TrackProp[] = [];
  const propPattern: TrackPropKind[] = ['torch', 'barrel', 'pipe', 'torch', 'barrel', 'turret'];
  let propCounter = 0;

  for (let i = 0; i < totalNodes; i += 4) {
    const node = ribbon[i];
    const side = (i / 4) % 2 === 0 ? -1 : 1;
    const extraOffset = 58 + ((i * 17) % 34);
    const worldX = node.center.x + node.rightNormal.x * side * (node.halfWidth + extraOffset);
    const worldY = node.center.y + node.rightNormal.y * side * (node.halfWidth + extraOffset);

    const projection = projectPointOnTrack({ x: worldX, y: worldY }, tempTrack);
    // Устанавливаем проп только если он гарантированно находится за отбойником
    if (projection.distanceToEdge < -42) {
      const kind = propPattern[propCounter % propPattern.length];
      props.push({
        id: `chem1-prop-${propCounter}`,
        kind,
        pos: { x: worldX, y: worldY, z: node.elevation },
        scale: kind === 'torch' ? 1.05 : 0.9 + ((propCounter % 3) * 0.1),
      });
      propCounter += 1;
    }
  }

  // Пара знаковых факелов по обе стороны от стартовой линии
  const startNode = ribbon[0];
  for (const side of [-1, 1]) {
    const fx = startNode.center.x + startNode.rightNormal.x * side * (startNode.halfWidth + 48);
    const fy = startNode.center.y + startNode.rightNormal.y * side * (startNode.halfWidth + 48);
    props.push({
      id: `chem1-start-torch-${side > 0 ? 'r' : 'l'}`,
      kind: 'torch',
      pos: { x: fx, y: fy, z: startNode.elevation },
      scale: 1.25,
    });
  }

  return {
    ...tempTrack,
    props,
  };
}
