import type { Track } from '../types/index.ts';
import { buildCircuitTrack, type ControlWaypoint } from './chemViTracks.ts';

const DRAKONIS_WIDTH = 236;

/**
 * Первая трасса планеты DRAKONIS — Lava Foundry:
 * скоростной вулканический контур с 3 трамплинами, широкими дрифт-дугами и лавовым антуражем.
 */
export function createDraconisLavaFoundry(): Track {
  // Обход строго по часовой стрелке на экране (Y вниз, signedArea > 0)
  const waypoints: ControlWaypoint[] = [
    { x: 160, y: 620, width: DRAKONIS_WIDTH, elevation: 0 },  // 0: старт/финиш
    { x: -420, y: 620, width: DRAKONIS_WIDTH, elevation: 0 }, // 1: длинный стартовый прогон (трамплин 1)
    { x: -940, y: 500, width: 252, elevation: 0 },            // 2: юго-западный вираж
    { x: -1160, y: 120, width: 252, elevation: 0 },           // 3: западная дуга
    { x: -1090, y: -220, width: 242, elevation: 0 },          // 4: внутренняя лавовая шикана (сглаженная)
    { x: -900, y: -530, width: 248, elevation: 0 },           // 5: северо-западный поворот
    { x: -440, y: -640, width: DRAKONIS_WIDTH, elevation: 0 }, // 6: верхняя прямая (трамплин 2)
    { x: 180, y: -620, width: DRAKONIS_WIDTH, elevation: 0 }, // 7: верхний скоростной участок
    { x: 760, y: -500, width: 250, elevation: 0 },            // 8: северо-восточная дуга
    { x: 1100, y: -120, width: 256, elevation: 0 },           // 9: правый дрифт-поворот
    { x: 1020, y: 340, width: 252, elevation: 0 },            // 10: юго-восточный поворот (трамплин 3)
    { x: 640, y: 600, width: DRAKONIS_WIDTH, elevation: 0 },  // 11: выход на финишную прямую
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
      { id: 'drak1-ramp-1', nodeIndex: 9, length: 135, width: 130, height: 30, launchBoost: 260 },
      { id: 'drak1-ramp-2', nodeIndex: 65, length: 132, width: 126, height: 28, launchBoost: 250 },
      { id: 'drak1-ramp-3', nodeIndex: 105, length: 128, width: 124, height: 26, launchBoost: 235 },
    ],
    pickups: [
      { id: 'drak1-money-1', kind: 'money', nodeIndex: 23, lateralOffset: -26 },
      { id: 'drak1-repair-1', kind: 'repair', nodeIndex: 42, lateralOffset: 30 },
      { id: 'drak1-money-2', kind: 'money', nodeIndex: 56, lateralOffset: -22 },
      { id: 'drak1-money-3', kind: 'money', nodeIndex: 82, lateralOffset: 28 },
      { id: 'drak1-repair-2', kind: 'repair', nodeIndex: 94, lateralOffset: -28 },
      { id: 'drak1-money-4', kind: 'money', nodeIndex: 112, lateralOffset: 20 },
    ],
    propPattern: ['torch', 'turret', 'torch', 'pipe', 'torch', 'barrel'],
  });
}

/**
 * Вторая трасса планеты DRAKONIS — Obsidian Ring:
 * высокоскоростная боевая арена с резкими перекладками и двумя трамплинами.
 */
export function createDraconisObsidianRing(): Track {
  // Обход строго по часовой стрелке на экране (Y вниз, signedArea > 0)
  const waypoints: ControlWaypoint[] = [
    { x: 180, y: 560, width: DRAKONIS_WIDTH, elevation: 0 },  // 0: старт/финиш
    { x: -380, y: 560, width: DRAKONIS_WIDTH, elevation: 0 }, // 1: стартовая прямая
    { x: -860, y: 420, width: 248, elevation: 0 },            // 2: левый вход
    { x: -1080, y: -40, width: 256, elevation: 0 },           // 3: затяжная западная дуга
    { x: -780, y: -480, width: 252, elevation: 0 },           // 4: верхний левый угол
    { x: -260, y: -580, width: DRAKONIS_WIDTH, elevation: 0 }, // 5: верхняя прямая (трамплин 1)
    { x: 260, y: -440, width: 244, elevation: 0 },            // 6: центральный перелом (сглаженный)
    { x: 760, y: -500, width: 248, elevation: 0 },            // 7: восточный пик
    { x: 1080, y: -120, width: 256, elevation: 0 },           // 8: правый вираж
    { x: 960, y: 360, width: 252, elevation: 0 },             // 9: финальный дрифт
    { x: 600, y: 550, width: DRAKONIS_WIDTH, elevation: 0 },  // 10: финишная прямая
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
      { id: 'drak2-ramp-1', nodeIndex: 8, length: 132, width: 128, height: 29, launchBoost: 255 },
      { id: 'drak2-ramp-2', nodeIndex: 52, length: 130, width: 124, height: 28, launchBoost: 245 },
    ],
    pickups: [
      { id: 'drak2-money-1', kind: 'money', nodeIndex: 20, lateralOffset: 24 },
      { id: 'drak2-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: -26 },
      { id: 'drak2-money-2', kind: 'money', nodeIndex: 62, lateralOffset: 24 },
      { id: 'drak2-money-3', kind: 'money', nodeIndex: 78, lateralOffset: -24 },
      { id: 'drak2-repair-2', kind: 'repair', nodeIndex: 92, lateralOffset: 26 },
      { id: 'drak2-money-4', kind: 'money', nodeIndex: 101, lateralOffset: -20 },
    ],
    propPattern: ['torch', 'turret', 'pipe', 'torch', 'barrel', 'torch'],
  });
}
