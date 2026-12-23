import type { Track } from '../types/index.ts';
import { buildCircuitTrack, type ControlWaypoint } from './chemViTracks.ts';

/**
 * Первая трасса планеты DRAKONIS — Lava Foundry.
 * Архетип: двойная лавовая клешня (вертикальная «гантель» с двумя глубокими левыми перехватами),
 * старт с востока вниз (~+90°), 3 трамплина (лево / право / центр).
 */
export function createDraconisLavaFoundry(): Track {
  // 17 контрольных точек -> 170 сегментов сплайна. Обход строго по часовой стрелке (CW).
  const waypoints: ControlWaypoint[] = [
    { x: 960, y: 240, width: 246, elevation: 0 },    // 0: старт/финиш (вниз, +90°)
    { x: 960, y: 640, width: 250, elevation: 0 },    // 1: восточная стартовая прямая
    { x: 720, y: 1000, width: 262, elevation: 12 },  // 2: юго-восточная дуга
    { x: 180, y: 1060, width: 256, elevation: 26 },  // 3: южная дуга (трамплин 1 влево)
    { x: -420, y: 1020, width: 258, elevation: 34 }, // 4: южный прогон (вулканический гребень)
    { x: -940, y: 840, width: 260, elevation: 24 },  // 5: юго-западная клешня
    { x: -1040, y: 400, width: 248, elevation: 10 }, // 6: западный подъём (трамплин 2 вправо)
    { x: -760, y: 20, width: 226, elevation: 0 },    // 7: 1-й глубокий левый перехват с запада
    { x: -760, y: -340, width: 226, elevation: 12 }, // 8: талия гантели
    { x: -950, y: -700, width: 256, elevation: 26 }, // 9: северо-западная клешня
    { x: -820, y: -1060, width: 262, elevation: 32 },// 10: северо-западный вираж (пик)
    { x: -260, y: -1120, width: 252, elevation: 20 },// 11: северный прогон (трамплин 3 центр, высокий)
    { x: 340, y: -1080, width: 252, elevation: 8 },  // 12: продолжение северного прогона
    { x: 850, y: -950, width: 260, elevation: 18 },  // 13: вход в северо-восточную клешню
    { x: 950, y: -630, width: 254, elevation: 28 },  // 14: внешняя дуга клешни
    { x: 860, y: -330, width: 228, elevation: 14 },  // 15: 2-й левый перехват с востока
    { x: 960, y: -40, width: 246, elevation: 0 },    // 16: выход на стартовую прямую сверху
  ];

  return buildCircuitTrack({
    id: 'draconis-1',
    name: 'DRAKONIS — Lava Foundry',
    planetId: 'draconis',
    planetName: 'DRAKONIS',
    gripMultiplier: 0.95,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'drak1-ramp-1', nodeIndex: 34, lateralOffset: -42, length: 124, width: 96, height: 27, launchBoost: 240 },
      { id: 'drak1-ramp-2', nodeIndex: 62, lateralOffset: 42, length: 122, width: 96, height: 27, launchBoost: 240 },
      { id: 'drak1-ramp-3', nodeIndex: 114, lateralOffset: 0, length: 136, width: 132, height: 32, launchBoost: 275 },
    ],
    bumps: [
      { id: 'drak1-bump-1', kind: 'bump', nodeIndex: 48, length: 78, width: 160, amplitude: 9 },
      { id: 'drak1-dip-1', kind: 'dip', nodeIndex: 82, length: 74, width: 140, amplitude: 8.5 },
      { id: 'drak1-wash-1', kind: 'washboard', nodeIndex: 132, length: 180, width: 156, amplitude: 5.5, cycles: 6 },
    ],
    pickups: [
      { id: 'drak1-money-1', kind: 'money', nodeIndex: 34, lateralOffset: 54 },
      { id: 'drak1-repair-1', kind: 'repair', nodeIndex: 52, lateralOffset: -30 },
      { id: 'drak1-money-2', kind: 'money', nodeIndex: 62, lateralOffset: -52 },
      { id: 'drak1-money-3', kind: 'money', nodeIndex: 82, lateralOffset: 24 },
      { id: 'drak1-repair-2', kind: 'repair', nodeIndex: 102, lateralOffset: -32 },
      { id: 'drak1-money-4', kind: 'money', nodeIndex: 120, lateralOffset: 0 },
      { id: 'drak1-money-5', kind: 'money', nodeIndex: 148, lateralOffset: -26 },
    ],
    propPattern: ['torch', 'turret', 'torch', 'pipe', 'torch', 'barrel'],
  });
}

/**
 * Вторая трасса планеты DRAKONIS — Obsidian Ring.
 * Архетип: скоростная рогатка (длинная северная прямая для нитро + связка правый→левый→правый),
 * старт с юга влево (~180°), 3 трамплина (ранний левый + двойной каскад центр→право).
 */
export function createDraconisObsidianRing(): Track {
  // 15 контрольных точек -> 150 сегментов сплайна. Обход строго по часовой стрелке (CW).
  const waypoints: ControlWaypoint[] = [
    { x: 240, y: 800, width: 248, elevation: 0 },    // 0: старт/финиш (влево, 180°)
    { x: -340, y: 800, width: 248, elevation: 0 },   // 1: стартовая прямая (ранний трамплин 1 влево)
    { x: -920, y: 700, width: 264, elevation: 14 },  // 2: юго-западный вираж
    { x: -1260, y: 260, width: 268, elevation: 30 }, // 3: широкая западная дуга
    { x: -1180, y: -280, width: 260, elevation: 34 },// 4: северо-западный подъём (вершина)
    { x: -820, y: -700, width: 256, elevation: 20 }, // 5: выход на скоростную прямую
    { x: -220, y: -740, width: 246, elevation: 6 },  // 6: северная прямая (каскад 1: центр, скоростной)
    { x: 400, y: -740, width: 246, elevation: 4 },   // 7: северная прямая (каскад 2: вправо, высокий)
    { x: 730, y: -710, width: 260, elevation: 18 },  // 8: северо-восточный вираж (правый)
    { x: 910, y: -460, width: 254, elevation: 32 },  // 9: вход в рогатку (вулканическая горка)
    { x: 860, y: -160, width: 232, elevation: 22 },  // 10: левый перегиб рогатки
    { x: 790, y: 120, width: 234, elevation: 8 },    // 11: перекладка в правый
    { x: 890, y: 390, width: 258, elevation: 18 },   // 12: юго-восточный вираж
    { x: 840, y: 660, width: 252, elevation: 10 },   // 13: выход из виража
    { x: 600, y: 800, width: 248, elevation: 0 },    // 14: подход к финишной прямой
  ];

  return buildCircuitTrack({
    id: 'draconis-2',
    name: 'DRAKONIS — Obsidian Ring',
    planetId: 'draconis',
    planetName: 'DRAKONIS',
    gripMultiplier: 0.95,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'drak2-ramp-1', nodeIndex: 8, lateralOffset: -44, length: 122, width: 96, height: 27, launchBoost: 245 },
      { id: 'drak2-ramp-2', nodeIndex: 62, lateralOffset: 0, length: 124, width: 120, height: 22, launchBoost: 215 },
      { id: 'drak2-ramp-3', nodeIndex: 72, lateralOffset: 44, length: 132, width: 96, height: 33, launchBoost: 280 },
    ],
    bumps: [
      { id: 'drak2-wash-1', kind: 'washboard', nodeIndex: 36, length: 185, width: 166, amplitude: 5.5, cycles: 6 },
      { id: 'drak2-bump-1', kind: 'bump', nodeIndex: 96, length: 76, width: 146, amplitude: 9 },
      { id: 'drak2-dip-1', kind: 'dip', nodeIndex: 128, length: 76, width: 154, amplitude: 8.5 },
    ],
    pickups: [
      { id: 'drak2-money-1', kind: 'money', nodeIndex: 8, lateralOffset: 54 },
      { id: 'drak2-repair-1', kind: 'repair', nodeIndex: 32, lateralOffset: -32 },
      { id: 'drak2-money-2', kind: 'money', nodeIndex: 52, lateralOffset: 30 },
      { id: 'drak2-money-3', kind: 'money', nodeIndex: 72, lateralOffset: -52 },
      { id: 'drak2-repair-2', kind: 'repair', nodeIndex: 98, lateralOffset: 28 },
      { id: 'drak2-money-4', kind: 'money', nodeIndex: 114, lateralOffset: -26 },
      { id: 'drak2-money-5', kind: 'money', nodeIndex: 136, lateralOffset: 28 },
    ],
    propPattern: ['torch', 'turret', 'pipe', 'torch', 'barrel', 'torch'],
  });
}
