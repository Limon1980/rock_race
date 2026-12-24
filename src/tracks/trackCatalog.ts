import type { PlanetId, Track } from '../types/index.ts';
import {
  buildCircuitTrack,
  createChemViCircuit1,
  createChemViCircuit2,
  type ControlWaypoint,
} from './chemViTracks.ts';
import {
  createDraconisLavaFoundry,
  createDraconisObsidianRing,
} from './draconisTracks.ts';
import { getPlanetById, getPlanetByIndex, PLANETS } from './planets.ts';
import {
  analyzeTrackDiversityMetrics,
  analyzeTrackRibbonGeometry,
  isTrackClockwise,
  orientedBoxesOverlap2D,
  projectPointOnTrack,
  TRACK_BARRIER_OFFSET,
  type RampLateralZone,
} from './trackGeometry.ts';

export interface TrackCatalogEntry {
  id: string;
  planetId: PlanetId;
  trackIndex: 0 | 1 | 2 | 3;
  name: string;
  shortLabel: string;
  create: () => Track;
}

export interface TrackValidationIssue {
  trackId: string;
  reason: string;
}

// ============================================================================
// CHEM VI — трассы 3 и 4
// ============================================================================

/**
 * CHEM VI — Refinery Loop.
 * Архетип: заводской сапог / S-змейка (две плавные S-перекладки + узкий коридор 204),
 * старт с севера вправо (~0°), 3 трамплина (правый + шахматная пара левый→правый).
 */
function createChemViRefineryLoop(): Track {
  const planet = getPlanetById('chem_vi');
  // 15 узлов -> 150 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: -60, y: -740, width: 248, elevation: 0 },   // 0: старт/финиш (вправо, 0°)
    { x: 420, y: -740, width: 246, elevation: 0 },   // 1: северная стартовая прямая
    { x: 900, y: -630, width: 256, elevation: 10 },  // 2: северо-восточный поворот
    { x: 1010, y: -320, width: 248, elevation: 20 }, // 3: вход в 1-ю S-змейку
    { x: 880, y: -20, width: 212, elevation: 24 },   // 4: внутренний левый вираж (узкий коридор)
    { x: 840, y: 300, width: 204, elevation: 18 },   // 5: апекс узкой змейки
    { x: 920, y: 580, width: 240, elevation: 8 },    // 6: выход из 1-й змейки (трамплин 1 вправо)
    { x: 800, y: 850, width: 258, elevation: 0 },    // 7: юго-восточный разворот
    { x: 360, y: 940, width: 254, elevation: 6 },    // 8: южная прямая (шахматная пара: левый)
    { x: -260, y: 940, width: 254, elevation: 14 },  // 9: продолжение южной прямой (правый)
    { x: -820, y: 840, width: 258, elevation: 20 },  // 10: юго-западный вираж
    { x: -1100, y: 460, width: 250, elevation: 16 }, // 11: западный подъём (2-я S-перекладка)
    { x: -960, y: 40, width: 226, elevation: 10 },   // 12: левый перегиб на западе
    { x: -1020, y: -390, width: 246, elevation: 4 }, // 13: северо-западный вираж
    { x: -640, y: -740, width: 248, elevation: 0 },  // 14: подход к старту сзади
  ];

  return buildCircuitTrack({
    id: 'chem-vi-3',
    name: 'CHEM VI — Refinery Loop',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'chem3-ramp-1', nodeIndex: 64, lateralOffset: 38, length: 120, width: 92, height: 26, launchBoost: 235 },
      { id: 'chem3-ramp-2', nodeIndex: 82, lateralOffset: -46, length: 118, width: 88, height: 25, launchBoost: 230 },
      { id: 'chem3-ramp-3', nodeIndex: 94, lateralOffset: 46, length: 118, width: 88, height: 28, launchBoost: 250 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.10, lengthProgress: 0.25, kind: 'crest_drop', height: 76 },
      { startProgress: 0.39, lengthProgress: 0.28, kind: 'plateau_hill', height: 82 },
      { startProgress: 0.71, lengthProgress: 0.20, kind: 'rollers', height: 28, waves: 2 },
    ],
    pickups: [
      { id: 'chem3-money-1', kind: 'money', nodeIndex: 22, lateralOffset: -30 },
      { id: 'chem3-repair-1', kind: 'repair', nodeIndex: 48, lateralOffset: 20 },
      { id: 'chem3-money-2', kind: 'money', nodeIndex: 64, lateralOffset: -48 },
      { id: 'chem3-money-3', kind: 'money', nodeIndex: 82, lateralOffset: 52 },
      { id: 'chem3-money-4', kind: 'money', nodeIndex: 94, lateralOffset: -52 },
      { id: 'chem3-repair-2', kind: 'repair', nodeIndex: 118, lateralOffset: 26 },
      { id: 'chem3-money-5', kind: 'money', nodeIndex: 136, lateralOffset: -28 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * CHEM VI — Figure-8 Foundry.
 * Архетип: классическая «восьмёрка» (Figure-8) с двумя широкими петлями (250..275),
 * ортогональным пересечением ~90° в центре и мостом-эстакадой на высоте +90.
 * Старт с востока вниз (~+90°), 2 трамплина (центр + левое смещение) на петлях.
 */
function createChemViFigure8Foundry(): Track {
  const planet = getPlanetById('chem_vi');
  // 16 узлов -> 224 сегмента сплайна. Правая петля CW + левая петля CCW + мост +90 над (0, 0).
  const waypoints: ControlWaypoint[] = [
    { x: 1080, y: 0, width: 254, elevation: 0 },     // 0: старт/финиш (вниз, +90°)
    { x: 1060, y: 340, width: 258, elevation: 0 },   // 1: восточная стартовая прямая
    { x: 820, y: 620, width: 272, elevation: 0 },    // 2: юго-восточная дуга
    { x: 400, y: 560, width: 264, elevation: 0 },    // 3: подход к нижнему проезду (трамплин 1 центр)
    { x: 180, y: 180, width: 256, elevation: 0 },    // 4: въезд под мост (SE -> NW)
    { x: -180, y: -180, width: 256, elevation: 0 },  // 5: выезд из-под моста
    { x: -460, y: -540, width: 268, elevation: 0 },  // 6: вход в северо-западную петлю (CCW)
    { x: -860, y: -580, width: 274, elevation: 0 },  // 7: северо-западный вираж
    { x: -1080, y: -220, width: 272, elevation: 0 }, // 8: западная скоростная дуга (трамплин 2 влево)
    { x: -1020, y: 200, width: 272, elevation: 0 },  // 9: юго-западная дуга
    { x: -740, y: 470, width: 268, elevation: 0 },   // 10: плавный разворот на подъём к мосту
    { x: -380, y: 380, width: 256, elevation: 0 },   // 11: подъезд к верхнему мосту (SW -> NE)
    { x: 0, y: 0, width: 254, elevation: 0 },        // 12: центр верхнего моста (+90 над нижней дорогой)
    { x: 360, y: -360, width: 256, elevation: 0 },   // 13: съезд с верхнего моста
    { x: 770, y: -540, width: 262, elevation: 0 },   // 14: северо-восточный вираж
    { x: 1060, y: -330, width: 254, elevation: 0 },  // 15: плавный выход на стартовую прямую сверху
  ];

  return buildCircuitTrack({
    id: 'chem-vi-4',
    name: 'CHEM VI — Figure-8 Foundry',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    hasOverpass: true,
    overpassProgressSpans: [{ startProgress: 0.72, endProgress: 0.83, deckZ: 90 }],
    waypoints,
    ramps: [
      { id: 'chem4-ramp-1', nodeIndex: 30, lateralOffset: 0, length: 126, width: 132, height: 28, launchBoost: 245 },
      { id: 'chem4-ramp-2', nodeIndex: 82, lateralOffset: -44, length: 124, width: 96, height: 27, launchBoost: 240 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.62, lengthProgress: 0.30, kind: 'plateau_hill', height: 90 },
    ],
    pickups: [
      { id: 'chem4-money-1', kind: 'money', nodeIndex: 18, lateralOffset: -36 },
      { id: 'chem4-money-2', kind: 'money', nodeIndex: 66, lateralOffset: 34 },
      { id: 'chem4-repair-1', kind: 'repair', nodeIndex: 82, lateralOffset: 54 },
      { id: 'chem4-money-3', kind: 'money', nodeIndex: 96, lateralOffset: -32 },
      { id: 'chem4-repair-2', kind: 'repair', nodeIndex: 138, lateralOffset: 30 },
      { id: 'chem4-money-4', kind: 'money', nodeIndex: 146, lateralOffset: -34 },
    ],
    propPattern: planet.propPattern,
  });
}

// ============================================================================
// DRAKONIS — трассы 3 и 4
// ============================================================================

/**
 * DRAKONIS — Magma Overpass 8.
 * Архетип: вытянутая асимметричная вулканическая восьмёрка (большая скоростная северная петля +
 * компактная техничная южная петля) с мостом +95 над лавовым проездом.
 * Старт с запада вверх (~-90°), 3 смещённых трамплина (право / центр / лево).
 */
function createDraconisMagmaOverpass8(): Track {
  const planet = getPlanetById('draconis');
  // 16 узлов -> 224 сегмента сплайна. Пересечение в (0, 0) под 90°: нижний проезд по оси X, мост по оси Y.
  const waypoints: ControlWaypoint[] = [
    { x: -1200, y: -440, width: 250, elevation: 0 }, // 0: старт/финиш (вверх, -90°)
    { x: -1180, y: -800, width: 254, elevation: 0 }, // 1: западная стартовая прямая
    { x: -840, y: -1080, width: 266, elevation: 0 }, // 2: северо-западная скоростная дуга
    { x: -320, y: -980, width: 258, elevation: 0 },  // 3: северный скоростной прогон (трамплин 1 вправо)
    { x: -20, y: -720, width: 252, elevation: 0 },   // 4: плавный заход на верхний мост сверху
    { x: 0, y: -360, width: 248, elevation: 0 },     // 5: подъезд к мосту (вниз по оси Y)
    { x: 0, y: 0, width: 246, elevation: 0 },        // 6: центр верхнего моста (+95 над лавовым проездом)
    { x: 0, y: 380, width: 248, elevation: 0 },      // 7: съезд с моста в южную петлю
    { x: 200, y: 760, width: 256, elevation: 0 },    // 8: вход в компактную техничную петлю (CCW)
    { x: 680, y: 820, width: 264, elevation: 0 },    // 9: юго-восточный вираж (трамплин 2 центр)
    { x: 960, y: 460, width: 260, elevation: 0 },    // 10: восточная дуга
    { x: 820, y: 80, width: 252, elevation: 0 },     // 11: поворот в нижний проезд под мостом
    { x: 360, y: 0, width: 246, elevation: 0 },      // 12: вход под мост (справа налево по оси X)
    { x: -380, y: 0, width: 246, elevation: 0 },     // 13: выход из-под моста
    { x: -860, y: 20, width: 258, elevation: 0 },    // 14: юго-западный вираж (трамплин 3 влево)
    { x: -1160, y: -160, width: 250, elevation: 0 }, // 15: плавный выход на стартовую прямую снизу
  ];

  return buildCircuitTrack({
    id: 'draconis-3',
    name: 'DRAKONIS — Magma Overpass 8',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    hasOverpass: true,
    overpassProgressSpans: [{ startProgress: 0.325, endProgress: 0.425, deckZ: 95 }],
    waypoints,
    ramps: [
      { id: 'drak3-ramp-1', nodeIndex: 28, lateralOffset: 42, length: 122, width: 94, height: 27, launchBoost: 245 },
      { id: 'drak3-ramp-2', nodeIndex: 96, lateralOffset: 0, length: 128, width: 124, height: 29, launchBoost: 258 },
      { id: 'drak3-ramp-3', nodeIndex: 138, lateralOffset: -40, length: 120, width: 92, height: 27, launchBoost: 242 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.25, lengthProgress: 0.30, kind: 'plateau_hill', height: 95 },
      { startProgress: 0.57, lengthProgress: 0.14, kind: 'rollers', height: 22, waves: 2 },
    ],
    pickups: [
      { id: 'drak3-money-1', kind: 'money', nodeIndex: 20, lateralOffset: -34 },
      { id: 'drak3-money-2', kind: 'money', nodeIndex: 28, lateralOffset: -52 },
      { id: 'drak3-repair-1', kind: 'repair', nodeIndex: 82, lateralOffset: 30 },
      { id: 'drak3-money-3', kind: 'money', nodeIndex: 102, lateralOffset: -30 },
      { id: 'drak3-repair-2', kind: 'repair', nodeIndex: 138, lateralOffset: 50 },
      { id: 'drak3-money-4', kind: 'money', nodeIndex: 150, lateralOffset: -26 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * DRAKONIS — Caldera Sprint.
 * Архетип: кальдера-бумеранг (широченная внешняя дрифт-дуга 280+ и глубокий внутренний левый апекс),
 * старт с севера вправо (~0°), 4 трамплина (лево / право / лево / центр высокий).
 */
function createDraconisCalderaSprint(): Track {
  const planet = getPlanetById('draconis');
  // 15 узлов -> 150 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: 140, y: -880, width: 256, elevation: 0 },   // 0: старт/финиш (вправо, 0°)
    { x: 660, y: -840, width: 272, elevation: 0 },   // 1: выход на мега-дугу
    { x: 1160, y: -520, width: 282, elevation: 14 }, // 2: широченная дрифт-дуга
    { x: 1320, y: 20, width: 284, elevation: 28 },   // 3: восточная дуга (трамплин 1 влево)
    { x: 1140, y: 560, width: 278, elevation: 34 },  // 4: юго-восточная дуга (гребень)
    { x: 680, y: 920, width: 266, elevation: 24 },   // 5: нижний прогон (трамплин 2 вправо)
    { x: 60, y: 980, width: 258, elevation: 12 },    // 6: южная прямая
    { x: -500, y: 940, width: 262, elevation: 22 },  // 7: вход в нижний кончик бумеранга
    { x: -780, y: 680, width: 264, elevation: 32 },  // 8: нижний кончик бумеранга (пик)
    { x: -730, y: 360, width: 252, elevation: 18 },  // 9: выход к внутреннему апексу
    { x: -500, y: 140, width: 224, elevation: 6 },   // 10: вход в левый апекс
    { x: -480, y: -160, width: 232, elevation: 16 }, // 11: глубокий внутренний левый апекс
    { x: -640, y: -410, width: 242, elevation: 28 }, // 12: выход от апекса (трамплин 3 влево)
    { x: -650, y: -700, width: 258, elevation: 14 }, // 13: верхний кончик бумеранга
    { x: -420, y: -880, width: 256, elevation: 0 },  // 14: финишный спурт (трамплин 4 центр, высокий)
  ];

  return buildCircuitTrack({
    id: 'draconis-4',
    name: 'DRAKONIS — Caldera Sprint',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'drak4-ramp-1', nodeIndex: 31, lateralOffset: -50, length: 126, width: 100, height: 28, launchBoost: 255 },
      { id: 'drak4-ramp-2', nodeIndex: 58, lateralOffset: 46, length: 124, width: 96, height: 28, launchBoost: 250 },
      { id: 'drak4-ramp-3', nodeIndex: 122, lateralOffset: -44, length: 122, width: 94, height: 27, launchBoost: 245 },
      { id: 'drak4-ramp-4', nodeIndex: 141, lateralOffset: 0, length: 140, width: 146, height: 34, launchBoost: 285 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.09, lengthProgress: 0.24, kind: 'plateau_hill', height: 104 },
      { startProgress: 0.43, lengthProgress: 0.20, kind: 'crest_drop', height: 92 },
      { startProgress: 0.64, lengthProgress: 0.15, kind: 'valley', height: 62 },
      { startProgress: 0.80, lengthProgress: 0.12, kind: 'plateau_hill', height: 70 },
    ],
    pickups: [
      { id: 'drak4-money-1', kind: 'money', nodeIndex: 31, lateralOffset: 60 },
      { id: 'drak4-repair-1', kind: 'repair', nodeIndex: 46, lateralOffset: -36 },
      { id: 'drak4-money-2', kind: 'money', nodeIndex: 58, lateralOffset: -54 },
      { id: 'drak4-money-3', kind: 'money', nodeIndex: 86, lateralOffset: 30 },
      { id: 'drak4-repair-2', kind: 'repair', nodeIndex: 106, lateralOffset: -26 },
      { id: 'drak4-money-4', kind: 'money', nodeIndex: 122, lateralOffset: 50 },
      { id: 'drak4-repair-3', kind: 'repair', nodeIndex: 130, lateralOffset: -30 },
      { id: 'drak4-money-5', kind: 'money', nodeIndex: 146, lateralOffset: 0 },
    ],
    propPattern: planet.propPattern,
  });
}

// ============================================================================
// NHO — 4 ледяные трассы (gripMultiplier = 0.72)
// ============================================================================

/**
 * NHO — Glacier Oval.
 * Архетип: асимметричная ледяная фасоль (Kidney Sweeper) — суперширокое полотно 252..292,
 * разные радиусы дуг и плавный левый излом на юге, старт с севера вправо (~0°),
 * 2 смещённых трамплина (вправо + влево).
 */
function createNhoGlacierOval(): Track {
  const planet = getPlanetById('nho');
  // 12 узлов -> 120 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: -160, y: -680, width: 264, elevation: 0 },  // 0: старт/финиш (вправо, 0°)
    { x: 380, y: -680, width: 268, elevation: 0 },   // 1: северная прямая
    { x: 940, y: -520, width: 288, elevation: 14 },  // 2: широкая восточная дуга
    { x: 1220, y: -20, width: 292, elevation: 28 },  // 3: максимальная ширина 292
    { x: 1040, y: 500, width: 284, elevation: 32 },  // 4: восточный выход (трамплин 1 вправо)
    { x: 560, y: 740, width: 270, elevation: 20 },   // 5: подход к левому излому фасоли
    { x: 80, y: 460, width: 254, elevation: 8 },     // 6: левый излом на юге (фасоль)
    { x: -420, y: 680, width: 266, elevation: 18 },  // 7: выход из фасоли
    { x: -920, y: 580, width: 276, elevation: 28 },  // 8: юго-западный вираж
    { x: -1080, y: 120, width: 274, elevation: 18 }, // 9: западный подъём (трамплин 2 влево)
    { x: -960, y: -420, width: 270, elevation: 8 },  // 10: северо-западная дуга
    { x: -580, y: -680, width: 264, elevation: 0 },  // 11: подход к старту сзади
  ];

  return buildCircuitTrack({
    id: 'nho-1',
    name: 'NHO — Glacier Oval',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'nho1-ramp-1', nodeIndex: 42, lateralOffset: 54, length: 128, width: 104, height: 28, launchBoost: 245 },
      { id: 'nho1-ramp-2', nodeIndex: 92, lateralOffset: -52, length: 128, width: 104, height: 28, launchBoost: 245 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.10, lengthProgress: 0.21, kind: 'rollers', height: 32, waves: 2 },
      { startProgress: 0.32, lengthProgress: 0.26, kind: 'plateau_hill', height: 94 },
      { startProgress: 0.59, lengthProgress: 0.15, kind: 'valley', height: 56 },
      { startProgress: 0.75, lengthProgress: 0.17, kind: 'crest_drop', height: 76 },
    ],
    pickups: [
      { id: 'nho1-money-1', kind: 'money', nodeIndex: 18, lateralOffset: -36 },
      { id: 'nho1-money-2', kind: 'money', nodeIndex: 42, lateralOffset: -64 },
      { id: 'nho1-repair-1', kind: 'repair', nodeIndex: 62, lateralOffset: 30 },
      { id: 'nho1-money-3', kind: 'money', nodeIndex: 78, lateralOffset: -34 },
      { id: 'nho1-money-4', kind: 'money', nodeIndex: 92, lateralOffset: 62 },
      { id: 'nho1-repair-2', kind: 'repair', nodeIndex: 108, lateralOffset: -34 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * NHO — Cryo Chicane.
 * Архетип: ледяной Т-молот (T-Hammer) — длинная вертикальная ось и широкая «голова»
 * с двумя левыми переходами, старт с востока вниз (~+90°), 3 трамплина (центр / право / лево).
 */
function createNhoCryoChicane(): Track {
  const planet = getPlanetById('nho');
  // 16 узлов -> 160 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: 460, y: 380, width: 248, elevation: 0 },    // 0: старт/финиш (вниз, +90°)
    { x: 460, y: 800, width: 254, elevation: 0 },    // 1: спуск по рукоятке Т-молота
    { x: 240, y: 1140, width: 266, elevation: 12 },  // 2: южная дуга рукоятки
    { x: -240, y: 1140, width: 266, elevation: 26 }, // 3: южный пролёт (трамплин 1 центр)
    { x: -460, y: 780, width: 252, elevation: 32 },  // 4: западный подъём (трамплин 2 вправо)
    { x: -460, y: 240, width: 234, elevation: 18 },  // 5: подход к 1-му левому переходу
    { x: -680, y: -120, width: 228, elevation: 6 },  // 6: 1-й левый поворот в голову молота
    { x: -1070, y: -330, width: 254, elevation: 14 },// 7: западный торец головы
    { x: -1130, y: -700, width: 268, elevation: 28 },// 8: северо-западный вираж
    { x: -720, y: -980, width: 256, elevation: 30 }, // 9: верхняя перекладина (трамплин 3 влево)
    { x: 0, y: -980, width: 252, elevation: 18 },    // 10: центр перекладины
    { x: 720, y: -960, width: 256, elevation: 10 },  // 11: восточное крыло головы
    { x: 1130, y: -670, width: 268, elevation: 22 }, // 12: северо-восточный торец
    { x: 1060, y: -290, width: 250, elevation: 26 }, // 13: возврат к оси молота
    { x: 660, y: -100, width: 228, elevation: 12 },  // 14: 2-й левый переход вниз в рукоятку
    { x: 460, y: 100, width: 248, elevation: 0 },    // 15: ровный подход к старту сверху
  ];

  return buildCircuitTrack({
    id: 'nho-2',
    name: 'NHO — Cryo Chicane',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'nho2-ramp-1', nodeIndex: 25, lateralOffset: 0, length: 130, width: 130, height: 28, launchBoost: 248 },
      { id: 'nho2-ramp-2', nodeIndex: 44, lateralOffset: 42, length: 122, width: 96, height: 27, launchBoost: 240 },
      { id: 'nho2-ramp-3', nodeIndex: 96, lateralOffset: -42, length: 124, width: 96, height: 28, launchBoost: 248 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.10, lengthProgress: 0.25, kind: 'plateau_hill', height: 92 },
      { startProgress: 0.36, lengthProgress: 0.21, kind: 'rollers', height: 34, waves: 3 },
      { startProgress: 0.58, lengthProgress: 0.19, kind: 'crest_drop', height: 84 },
      { startProgress: 0.78, lengthProgress: 0.14, kind: 'valley', height: 54 },
    ],
    pickups: [
      { id: 'nho2-money-1', kind: 'money', nodeIndex: 31, lateralOffset: 0 },
      { id: 'nho2-money-2', kind: 'money', nodeIndex: 44, lateralOffset: -52 },
      { id: 'nho2-repair-1', kind: 'repair', nodeIndex: 68, lateralOffset: 26 },
      { id: 'nho2-money-3', kind: 'money', nodeIndex: 96, lateralOffset: 54 },
      { id: 'nho2-repair-2', kind: 'repair', nodeIndex: 118, lateralOffset: -34 },
      { id: 'nho2-money-4', kind: 'money', nodeIndex: 138, lateralOffset: 26 },
      { id: 'nho2-money-5', kind: 'money', nodeIndex: 150, lateralOffset: -28 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * NHO — Frostbite Ridge.
 * Архетип: диагональный ледяной хребет (SW↔NE с левым перегибом в середине обратной диагонали),
 * старт по диагонали вверх-вправо (~-40°), 3 трамплина (лево / право / центр).
 */
function createNhoFrostbiteRidge(): Track {
  const planet = getPlanetById('nho');
  // 13 узлов -> 130 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: -300, y: -160, width: 252, elevation: 0 },  // 0: старт/финиш (~-40° вверх-вправо)
    { x: 100, y: -496, width: 252, elevation: 0 },   // 1: 1-я диагональ (трамплин 1 влево)
    { x: 560, y: -860, width: 264, elevation: 16 },  // 2: подход к NE-шпильке
    { x: 1060, y: -870, width: 278, elevation: 30 }, // 3: северо-восточная шпилька (хребет)
    { x: 1280, y: -400, width: 274, elevation: 22 }, // 4: выход на обратную диагональ
    { x: 920, y: 20, width: 252, elevation: 8 },     // 5: верхняя часть обратной диагонали
    { x: 520, y: 200, width: 238, elevation: 16 },   // 6: левый перегиб в середине обратной диагонали
    { x: 360, y: 600, width: 248, elevation: 32 },   // 7: нижняя обратная диагональ (трамплин 2 вправо)
    { x: -60, y: 920, width: 260, elevation: 20 },   // 8: спуск к SW-шпильке
    { x: -640, y: 1080, width: 276, elevation: 10 }, // 9: юго-западная шпилька
    { x: -1110, y: 790, width: 274, elevation: 22 }, // 10: выход из нижней шпильки (трамплин 3 центр)
    { x: -1060, y: 380, width: 256, elevation: 12 }, // 11: подъём к стартовой диагонали
    { x: -680, y: 160, width: 252, elevation: 0 },   // 12: подход к старту сзади (~-40°)
  ];

  return buildCircuitTrack({
    id: 'nho-3',
    name: 'NHO — Frostbite Ridge',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'nho3-ramp-1', nodeIndex: 15, lateralOffset: -46, length: 124, width: 98, height: 28, launchBoost: 248 },
      { id: 'nho3-ramp-2', nodeIndex: 74, lateralOffset: 46, length: 124, width: 98, height: 28, launchBoost: 248 },
      { id: 'nho3-ramp-3', nodeIndex: 112, lateralOffset: 0, length: 138, width: 146, height: 31, launchBoost: 265 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.09, lengthProgress: 0.27, kind: 'plateau_hill', height: 98 },
      { startProgress: 0.37, lengthProgress: 0.19, kind: 'rollers', height: 34, waves: 2 },
      { startProgress: 0.57, lengthProgress: 0.22, kind: 'crest_drop', height: 84 },
      { startProgress: 0.80, lengthProgress: 0.13, kind: 'valley', height: 48 },
    ],
    pickups: [
      { id: 'nho3-money-1', kind: 'money', nodeIndex: 15, lateralOffset: 54 },
      { id: 'nho3-repair-1', kind: 'repair', nodeIndex: 36, lateralOffset: -36 },
      { id: 'nho3-money-2', kind: 'money', nodeIndex: 58, lateralOffset: 28 },
      { id: 'nho3-money-3', kind: 'money', nodeIndex: 74, lateralOffset: -54 },
      { id: 'nho3-repair-2', kind: 'repair', nodeIndex: 96, lateralOffset: 36 },
      { id: 'nho3-money-4', kind: 'money', nodeIndex: 118, lateralOffset: 0 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * NHO — Glacier Bridge 8.
 * Архетип: суперширокая ледяная восьмёрка (265..295) с длинными дрифт-дугами и ледяным мостом +90.
 * Старт с юга влево (~180°), 3 трамплина (право / лево / центр).
 */
function createNhoGlacierBridge8(): Track {
  const planet = getPlanetById('nho');
  // 15 узлов -> 210 сегментов сплайна. Суперширокая ледяная восьмёрка (266..294), старт влево (~180°).
  // Верхний мост +90 проходит слева направо по оси X над нижним проездом по оси Y.
  const waypoints: ControlWaypoint[] = [
    { x: -520, y: 1020, width: 270, elevation: 0 },  // 0: старт/финиш (влево, 180°)
    { x: -940, y: 980, width: 278, elevation: 0 },   // 1: южная стартовая прямая
    { x: -1240, y: 620, width: 294, elevation: 0 },  // 2: юго-западная дрифт-дуга
    { x: -1120, y: 140, width: 288, elevation: 0 },  // 3: западный вираж (трамплин 1 вправо)
    { x: -560, y: 0, width: 270, elevation: 0 },     // 4: подъём на верхний ледяной мост (по оси X)
    { x: 560, y: 0, width: 270, elevation: 0 },      // 5: съезд с ледяного моста на восток
    { x: 1080, y: -180, width: 288, elevation: 0 },  // 6: вход в северо-восточную петлю (CCW)
    { x: 1120, y: -660, width: 294, elevation: 0 },  // 7: северо-восточная дрифт-дуга
    { x: 680, y: -980, width: 292, elevation: 0 },   // 8: северная прямая (трамплин 2 влево)
    { x: 160, y: -880, width: 280, elevation: 0 },   // 9: разворот к нижнему проезду
    { x: 0, y: -440, width: 268, elevation: 0 },     // 10: вход под ледяной мост (сверху вниз по оси Y)
    { x: 0, y: 0, width: 266, elevation: 0 },        // 11: проезд ПОД ледяным мостом (z = 0)
    { x: 0, y: 460, width: 268, elevation: 0 },      // 12: выезд из-под моста на юг
    { x: -40, y: 800, width: 278, elevation: 0 },    // 13: плавный выход на финишную прямую (трамплин 3 центр)
    { x: -240, y: 1000, width: 270, elevation: 0 },  // 14: выравнивание к старту
  ];

  return buildCircuitTrack({
    id: 'nho-4',
    name: 'NHO — Glacier Bridge 8',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    hasOverpass: true,
    overpassProgressSpans: [{ startProgress: 0.28, endProgress: 0.40, deckZ: 90 }],
    waypoints,
    ramps: [
      { id: 'nho4-ramp-1', nodeIndex: 25, lateralOffset: 48, length: 124, width: 98, height: 27, launchBoost: 245 },
      { id: 'nho4-ramp-2', nodeIndex: 80, lateralOffset: -48, length: 126, width: 100, height: 28, launchBoost: 248 },
      { id: 'nho4-ramp-3', nodeIndex: 132, lateralOffset: 0, length: 132, width: 132, height: 29, launchBoost: 255 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.19, lengthProgress: 0.30, kind: 'plateau_hill', height: 90 },
      { startProgress: 0.55, lengthProgress: 0.18, kind: 'rollers', height: 28, waves: 2 },
    ],
    pickups: [
      { id: 'nho4-money-1', kind: 'money', nodeIndex: 28, lateralOffset: -58 },
      { id: 'nho4-repair-1', kind: 'repair', nodeIndex: 66, lateralOffset: 36 },
      { id: 'nho4-money-2', kind: 'money', nodeIndex: 80, lateralOffset: 58 },
      { id: 'nho4-money-3', kind: 'money', nodeIndex: 92, lateralOffset: -30 },
      { id: 'nho4-repair-2', kind: 'repair', nodeIndex: 126, lateralOffset: 34 },
      { id: 'nho4-money-4', kind: 'money', nodeIndex: 138, lateralOffset: -36 },
    ],
    propPattern: planet.propPattern,
  });
}

// ============================================================================
// INFERNO — 4 финальные трассы космодрома (gripMultiplier = 1.0, botSkill = 1.05)
// ============================================================================

/**
 * INFERNO — Starport Alpha.
 * Архетип: взлётная полоса и ангарный крюк (сверхдлинная прямая для двойного нитро +
 * техничный крюк с левым поворотом), старт с запада вверх (~-90°),
 * 3 трамплина (шахматная пара левый→правый на взлётке + широкий центральный на юге).
 */
function createInfernoStarportAlpha(): Track {
  const planet = getPlanetById('inferno');
  // 14 узлов -> 140 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: -1160, y: 140, width: 248, elevation: 0 },  // 0: старт/финиш (вверх, -90°)
    { x: -1160, y: -360, width: 248, elevation: 0 }, // 1: разгон вверх
    { x: -940, y: -800, width: 266, elevation: 4 },  // 2: выход на взлётную полосу
    { x: -380, y: -860, width: 262, elevation: 42 }, // 3: взлётная полоса (крутой гребень для отрыва)
    { x: 260, y: -860, width: 262, elevation: 8 },   // 4: спуск по взлётке (шахматный правый)
    { x: 880, y: -820, width: 268, elevation: 4 },   // 5: конец взлётной полосы
    { x: 1280, y: -420, width: 272, elevation: 12 }, // 6: широкий ангарный вираж
    { x: 1150, y: 60, width: 256, elevation: 42 },   // 7: вход в ангарный крюк (вершина для отрыва)
    { x: 720, y: 220, width: 238, elevation: 10 },   // 8: левый поворот крюка
    { x: 520, y: 560, width: 244, elevation: 4 },    // 9: выход из крюка
    { x: 160, y: 900, width: 260, elevation: 38 },   // 10: южный разворот (гребень)
    { x: -380, y: 940, width: 262, elevation: 14 },  // 11: южный возврат (трамплин 3 центр)
    { x: -900, y: 820, width: 258, elevation: 6 },   // 12: подход к западной прямой
    { x: -1160, y: 520, width: 248, elevation: 0 },  // 13: выход на старт снизу
  ];

  return buildCircuitTrack({
    id: 'inferno-1',
    name: 'INFERNO — Starport Alpha',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'inf1-ramp-1', nodeIndex: 32, lateralOffset: -48, length: 124, width: 96, height: 24, launchBoost: 225 },
      { id: 'inf1-ramp-2', nodeIndex: 44, lateralOffset: 48, length: 132, width: 96, height: 34, launchBoost: 285 },
      { id: 'inf1-ramp-3', nodeIndex: 109, lateralOffset: 0, length: 140, width: 150, height: 32, launchBoost: 275 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.09, lengthProgress: 0.35, kind: 'plateau_hill', height: 110 },
      { startProgress: 0.45, lengthProgress: 0.17, kind: 'crest_drop', height: 90 },
      { startProgress: 0.63, lengthProgress: 0.13, kind: 'rollers', height: 34, waves: 2 },
      { startProgress: 0.78, lengthProgress: 0.14, kind: 'plateau_hill', height: 74 },
    ],
    pickups: [
      { id: 'inf1-money-1', kind: 'money', nodeIndex: 32, lateralOffset: 56 },
      { id: 'inf1-money-2', kind: 'money', nodeIndex: 44, lateralOffset: -56 },
      { id: 'inf1-repair-1', kind: 'repair', nodeIndex: 66, lateralOffset: 34 },
      { id: 'inf1-money-3', kind: 'money', nodeIndex: 86, lateralOffset: -28 },
      { id: 'inf1-repair-2', kind: 'repair', nodeIndex: 100, lateralOffset: 32 },
      { id: 'inf1-money-4', kind: 'money', nodeIndex: 115, lateralOffset: 0 },
      { id: 'inf1-money-5', kind: 'money', nodeIndex: 126, lateralOffset: -30 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * INFERNO — Neon Overdrive.
 * Архетип: неоновая S-пила (каскад правый→левый→правый→левый + узкие техно-коридоры 204..216),
 * старт с севера вправо (~0°), 3 трамплина (право / лево / центр высокий).
 */
function createInfernoNeonOverdrive(): Track {
  const planet = getPlanetById('inferno');
  // 16 узлов -> 160 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: -140, y: -780, width: 246, elevation: 0 },  // 0: старт/финиш (вправо, 0°)
    { x: 420, y: -780, width: 246, elevation: 0 },   // 1: северная стартовая прямая
    { x: 940, y: -680, width: 254, elevation: 6 },   // 2: северо-восточный вираж (правый)
    { x: 1050, y: -350, width: 242, elevation: 42 }, // 3: вход в 1-й зуб пилы (крутой гребень)
    { x: 900, y: -40, width: 210, elevation: 8 },    // 4: 1-й левый перегиб
    { x: 850, y: 300, width: 206, elevation: 6 },    // 5: между перекладками (трамплин 1 вправо)
    { x: 920, y: 600, width: 240, elevation: 42 },   // 6: 2-й правый зуб пилы (пик для отрыва)
    { x: 790, y: 850, width: 252, elevation: 14 },   // 7: юго-восточный вираж
    { x: 360, y: 880, width: 234, elevation: 4 },    // 8: вход во 2-й левый перегиб
    { x: -60, y: 650, width: 210, elevation: 38 },   // 9: 2-й левый перегиб на юге (гребень)
    { x: -500, y: 860, width: 236, elevation: 10 },  // 10: выход из пилы (трамплин 2 влево)
    { x: -980, y: 760, width: 252, elevation: 40 },  // 11: юго-западный вираж (пик)
    { x: -1180, y: 260, width: 248, elevation: 10 }, // 12: западная скоростная прямая (трамплин 3 центр)
    { x: -1140, y: -320, width: 248, elevation: 4 }, // 13: продолжение скоростной прямой
    { x: -880, y: -740, width: 252, elevation: 18 }, // 14: выход на северную прямую
    { x: -560, y: -780, width: 246, elevation: 0 },  // 15: подход к старту сзади
  ];

  return buildCircuitTrack({
    id: 'inferno-2',
    name: 'INFERNO — Neon Overdrive',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'inf2-ramp-1', nodeIndex: 52, lateralOffset: 36, length: 118, width: 86, height: 27, launchBoost: 245 },
      { id: 'inf2-ramp-2', nodeIndex: 104, lateralOffset: -36, length: 118, width: 86, height: 27, launchBoost: 245 },
      { id: 'inf2-ramp-3', nodeIndex: 126, lateralOffset: 0, length: 136, width: 126, height: 33, launchBoost: 280 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.09, lengthProgress: 0.22, kind: 'rollers', height: 38, waves: 3 },
      { startProgress: 0.32, lengthProgress: 0.24, kind: 'crest_drop', height: 100 },
      { startProgress: 0.59, lengthProgress: 0.28, kind: 'plateau_hill', height: 112 },
    ],
    pickups: [
      { id: 'inf2-money-1', kind: 'money', nodeIndex: 22, lateralOffset: -28 },
      { id: 'inf2-repair-1', kind: 'repair', nodeIndex: 42, lateralOffset: 20 },
      { id: 'inf2-money-2', kind: 'money', nodeIndex: 52, lateralOffset: -44 },
      { id: 'inf2-money-3', kind: 'money', nodeIndex: 82, lateralOffset: 24 },
      { id: 'inf2-money-4', kind: 'money', nodeIndex: 104, lateralOffset: 46 },
      { id: 'inf2-repair-2', kind: 'repair', nodeIndex: 116, lateralOffset: -28 },
      { id: 'inf2-money-5', kind: 'money', nodeIndex: 132, lateralOffset: 0 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * INFERNO — Orbital Overpass 8.
 * Архетип: скоростная финальная восьмёрка космодрома с высоким мостом +100,
 * волнами на обеих петлях и широкими скоростными апексами.
 * Старт с востока вниз (~+90°), 3 трамплина (лево / право / центр высокий).
 */
function createInfernoOrbitalOverpass8(): Track {
  const planet = getPlanetById('inferno');
  // 16 узлов -> 224 сегмента сплайна. Пересечение в (0, 0) под 90°: нижний проезд NE->SW, мост NW->SE.
  const waypoints: ControlWaypoint[] = [
    { x: 1180, y: -80, width: 252, elevation: 0 },   // 0: старт/финиш (вниз, +90°)
    { x: 1180, y: 380, width: 256, elevation: 0 },   // 1: скоростная восточная прямая
    { x: 940, y: 760, width: 268, elevation: 0 },    // 2: юго-восточный скоростной вираж
    { x: 520, y: 720, width: 264, elevation: 0 },    // 3: подход к верхнему мосту
    { x: 260, y: 260, width: 252, elevation: 0 },    // 4: подъезд к орбитальному мосту (SE -> NW)
    { x: 0, y: 0, width: 250, elevation: 0 },        // 5: центр верхнего моста (+100)
    { x: -240, y: -240, width: 252, elevation: 0 },  // 6: съезд с моста в западную петлю (CCW)
    { x: -580, y: -640, width: 266, elevation: 0 },  // 7: северо-западный вираж
    { x: -1080, y: -620, width: 274, elevation: 0 }, // 8: дальняя орбитальная дуга (трамплин 1 влево)
    { x: -1240, y: -140, width: 270, elevation: 0 }, // 9: западная скоростная дуга (трамплин 2 вправо)
    { x: -1060, y: 340, width: 268, elevation: 0 },  // 10: юго-западный разворот
    { x: -660, y: 530, width: 262, elevation: 0 },   // 11: плавный выход к нижнему проезду (SW -> NE)
    { x: -240, y: 240, width: 252, elevation: 0 },   // 12: вход под орбитальный мост
    { x: 220, y: -220, width: 252, elevation: 0 },   // 13: выход из-под моста
    { x: 760, y: -680, width: 266, elevation: 0 },   // 14: северо-восточный вираж (трамплин 3 центр, высокий)
    { x: 1170, y: -480, width: 252, elevation: 0 },  // 15: плавный выход на финишный спурт сверху
  ];

  return buildCircuitTrack({
    id: 'inferno-3',
    name: 'INFERNO — Orbital Overpass 8',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    hasOverpass: true,
    overpassProgressSpans: [{ startProgress: 0.25, endProgress: 0.36, deckZ: 100 }],
    waypoints,
    ramps: [
      { id: 'inf3-ramp-1', nodeIndex: 82, lateralOffset: -38, length: 120, width: 92, height: 28, launchBoost: 255 },
      { id: 'inf3-ramp-2', nodeIndex: 104, lateralOffset: 38, length: 120, width: 92, height: 28, launchBoost: 255 },
      { id: 'inf3-ramp-3', nodeIndex: 138, lateralOffset: 0, length: 134, width: 132, height: 34, launchBoost: 285 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.19, lengthProgress: 0.29, kind: 'plateau_hill', height: 100 },
      { startProgress: 0.51, lengthProgress: 0.15, kind: 'rollers', height: 24, waves: 2 },
      { startProgress: 0.82, lengthProgress: 0.10, kind: 'rollers', height: 22, waves: 2 },
    ],
    pickups: [
      { id: 'inf3-money-1', kind: 'money', nodeIndex: 18, lateralOffset: 34 },
      { id: 'inf3-repair-1', kind: 'repair', nodeIndex: 74, lateralOffset: -34 },
      { id: 'inf3-money-2', kind: 'money', nodeIndex: 82, lateralOffset: -54 },
      { id: 'inf3-money-3', kind: 'money', nodeIndex: 98, lateralOffset: 32 },
      { id: 'inf3-repair-2', kind: 'repair', nodeIndex: 108, lateralOffset: -30 },
      { id: 'inf3-money-4', kind: 'money', nodeIndex: 146, lateralOffset: 0 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * INFERNO — Final Horizon.
 * Архетип: Гранд-финал Мега-комплекс — диагональный старт вверх-влево (~-145°),
 * скоростная северная прямая, глубокая внутренняя петля с узким коридором 208 и широким выходом 272,
 * 4 трамплина (право / лево / катапультный центр / право).
 */
function createInfernoFinalHorizon(): Track {
  const planet = getPlanetById('inferno');
  // 16 узлов -> 160 сегментов сплайна. Обход CW.
  const waypoints: ControlWaypoint[] = [
    { x: -560, y: 440, width: 250, elevation: 0 },   // 0: старт/финиш (~-145° вверх-влево)
    { x: -920, y: 188, width: 254, elevation: 0 },   // 1: западный разгон (трамплин 1 вправо)
    { x: -1240, y: -220, width: 268, elevation: 8 }, // 2: западный вираж
    { x: -1060, y: -740, width: 264, elevation: 42 },// 3: северо-западная дуга (крутой гребень)
    { x: -500, y: -960, width: 254, elevation: 10 }, // 4: северная прямая (трамплин 2 влево)
    { x: 260, y: -960, width: 254, elevation: 6 },   // 5: продолжение скоростной прямой
    { x: 960, y: -840, width: 268, elevation: 42 },  // 6: северо-восточный вираж (пик для отрыва)
    { x: 1320, y: -380, width: 266, elevation: 12 }, // 7: восточный спуск (катапультный центр)
    { x: 1330, y: 20, width: 254, elevation: 4 },    // 8: вход во внутреннюю петлю
    { x: 1080, y: 200, width: 232, elevation: 38 },  // 9: плавный вход в узкую секцию (гребень)
    { x: 780, y: 190, width: 208, elevation: 8 },    // 10: узкий коридор 208 (глубокий левый поворот)
    { x: 560, y: 370, width: 218, elevation: 36 },   // 11: поворот в нижнее крыло петли (гребень)
    { x: 510, y: 650, width: 256, elevation: 8 },    // 12: расширение полотна
    { x: 310, y: 870, width: 272, elevation: 26 },   // 13: широкий юго-восточный вираж (272)
    { x: 20, y: 880, width: 262, elevation: 8 },     // 14: перед финишем (трамплин 4 вправо)
    { x: -200, y: 690, width: 250, elevation: 0 },   // 15: подход к старту сзади (~-145°)
  ];

  return buildCircuitTrack({
    id: 'inferno-4',
    name: 'INFERNO — Final Horizon',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'inf4-ramp-1', nodeIndex: 14, lateralOffset: 46, length: 124, width: 96, height: 28, launchBoost: 255 },
      { id: 'inf4-ramp-2', nodeIndex: 45, lateralOffset: -48, length: 126, width: 96, height: 29, launchBoost: 260 },
      { id: 'inf4-ramp-3', nodeIndex: 74, lateralOffset: 0, length: 144, width: 154, height: 36, launchBoost: 295 },
      { id: 'inf4-ramp-4', nodeIndex: 144, lateralOffset: 44, length: 122, width: 94, height: 28, launchBoost: 255 },
    ],
    bumps: [],
    elevationFeatures: [
      { startProgress: 0.11, lengthProgress: 0.25, kind: 'plateau_hill', height: 114 },
      { startProgress: 0.39, lengthProgress: 0.25, kind: 'crest_drop', height: 104 },
      { startProgress: 0.66, lengthProgress: 0.22, kind: 'rollers', height: 42, waves: 3 },
    ],
    pickups: [
      { id: 'inf4-money-1', kind: 'money', nodeIndex: 14, lateralOffset: -54 },
      { id: 'inf4-repair-1', kind: 'repair', nodeIndex: 32, lateralOffset: 34 },
      { id: 'inf4-money-2', kind: 'money', nodeIndex: 45, lateralOffset: 56 },
      { id: 'inf4-money-3', kind: 'money', nodeIndex: 79, lateralOffset: 0 },
      { id: 'inf4-repair-2', kind: 'repair', nodeIndex: 98, lateralOffset: -20 },
      { id: 'inf4-money-4', kind: 'money', nodeIndex: 118, lateralOffset: 24 },
      { id: 'inf4-repair-3', kind: 'repair', nodeIndex: 132, lateralOffset: -34 },
      { id: 'inf4-money-5', kind: 'money', nodeIndex: 144, lateralOffset: -56 },
    ],
    propPattern: planet.propPattern,
  });
}

/**
 * Полный каталог из 16 уникальных кольцевых трасс чемпионата (4 планеты × 4 трассы).
 */
export const TRACK_CATALOG: readonly TrackCatalogEntry[] = [
  // CHEM VI
  {
    id: 'chem-vi-1',
    planetId: 'chem_vi',
    trackIndex: 0,
    name: 'CHEM VI — Circuit 1',
    shortLabel: 'CIRCUIT 1',
    create: createChemViCircuit1,
  },
  {
    id: 'chem-vi-2',
    planetId: 'chem_vi',
    trackIndex: 1,
    name: 'CHEM VI — Circuit 2',
    shortLabel: 'CIRCUIT 2',
    create: createChemViCircuit2,
  },
  {
    id: 'chem-vi-3',
    planetId: 'chem_vi',
    trackIndex: 2,
    name: 'CHEM VI — Refinery Loop',
    shortLabel: 'REFINERY LOOP',
    create: createChemViRefineryLoop,
  },
  {
    id: 'chem-vi-4',
    planetId: 'chem_vi',
    trackIndex: 3,
    name: 'CHEM VI — Figure-8 Foundry',
    shortLabel: 'FIGURE-8 FOUNDRY',
    create: createChemViFigure8Foundry,
  },
  // DRAKONIS
  {
    id: 'draconis-1',
    planetId: 'draconis',
    trackIndex: 0,
    name: 'DRAKONIS — Lava Foundry',
    shortLabel: 'LAVA FOUNDRY',
    create: createDraconisLavaFoundry,
  },
  {
    id: 'draconis-2',
    planetId: 'draconis',
    trackIndex: 1,
    name: 'DRAKONIS — Obsidian Ring',
    shortLabel: 'OBSIDIAN RING',
    create: createDraconisObsidianRing,
  },
  {
    id: 'draconis-3',
    planetId: 'draconis',
    trackIndex: 2,
    name: 'DRAKONIS — Magma Overpass 8',
    shortLabel: 'MAGMA OVERPASS 8',
    create: createDraconisMagmaOverpass8,
  },
  {
    id: 'draconis-4',
    planetId: 'draconis',
    trackIndex: 3,
    name: 'DRAKONIS — Caldera Sprint',
    shortLabel: 'CALDERA SPRINT',
    create: createDraconisCalderaSprint,
  },
  // NHO
  {
    id: 'nho-1',
    planetId: 'nho',
    trackIndex: 0,
    name: 'NHO — Glacier Oval',
    shortLabel: 'GLACIER OVAL',
    create: createNhoGlacierOval,
  },
  {
    id: 'nho-2',
    planetId: 'nho',
    trackIndex: 1,
    name: 'NHO — Cryo Chicane',
    shortLabel: 'CRYO CHICANE',
    create: createNhoCryoChicane,
  },
  {
    id: 'nho-3',
    planetId: 'nho',
    trackIndex: 2,
    name: 'NHO — Frostbite Ridge',
    shortLabel: 'FROSTBITE RIDGE',
    create: createNhoFrostbiteRidge,
  },
  {
    id: 'nho-4',
    planetId: 'nho',
    trackIndex: 3,
    name: 'NHO — Glacier Bridge 8',
    shortLabel: 'GLACIER BRIDGE 8',
    create: createNhoGlacierBridge8,
  },
  // INFERNO
  {
    id: 'inferno-1',
    planetId: 'inferno',
    trackIndex: 0,
    name: 'INFERNO — Starport Alpha',
    shortLabel: 'STARPORT ALPHA',
    create: createInfernoStarportAlpha,
  },
  {
    id: 'inferno-2',
    planetId: 'inferno',
    trackIndex: 1,
    name: 'INFERNO — Neon Overdrive',
    shortLabel: 'NEON OVERDRIVE',
    create: createInfernoNeonOverdrive,
  },
  {
    id: 'inferno-3',
    planetId: 'inferno',
    trackIndex: 2,
    name: 'INFERNO — Orbital Overpass 8',
    shortLabel: 'ORBITAL OVERPASS 8',
    create: createInfernoOrbitalOverpass8,
  },
  {
    id: 'inferno-4',
    planetId: 'inferno',
    trackIndex: 3,
    name: 'INFERNO — Final Horizon',
    shortLabel: 'FINAL HORIZON',
    create: createInfernoFinalHorizon,
  },
];

/**
 * Возвращает список из 4 трасс для заданной планеты.
 */
export function getTracksForPlanet(planetId: PlanetId): readonly TrackCatalogEntry[] {
  return TRACK_CATALOG.filter((entry) => entry.planetId === planetId);
}

/**
 * Создаёт трассу по индексу планеты (0..3) и индексу трассы на планете (0..3).
 */
export function createTrackForPlanet(planetIndex: number, trackIndex: number): Track {
  const planet = getPlanetByIndex(planetIndex);
  const planetTracks = getTracksForPlanet(planet.id);
  const safeTrackIndex = Number.isFinite(trackIndex)
    ? Math.max(0, Math.min(planetTracks.length - 1, Math.round(trackIndex)))
    : 0;
  return (planetTracks[safeTrackIndex] ?? TRACK_CATALOG[0]).create();
}

/**
 * Вычисляет минимальную угловую разницу между двумя направлениями в градусах [0..180].
 */
function angularDiffDeg(a: number, b: number): number {
  let diff = Math.abs(a - b) % 360;
  if (diff > 180) {
    diff = 360 - diff;
  }
  return diff;
}

/**
 * Проверяет, содержит ли набор стартовых углов как минимум 3 попарно различных направления
 * (угловая разница между любой парой из тройки >= minDiffDeg).
 */
function hasAtLeastThreeDistinctAngles(angles: readonly number[], minDiffDeg: number): boolean {
  const count = angles.length;
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      if (angularDiffDeg(angles[i], angles[j]) < minDiffDeg) {
        continue;
      }
      for (let k = j + 1; k < count; k += 1) {
        if (
          angularDiffDeg(angles[i], angles[k]) >= minDiffDeg &&
          angularDiffDeg(angles[j], angles[k]) >= minDiffDeg
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

interface PlanetDiversityAccumulator {
  rampZones: Set<RampLateralZone>;
  leftTurnTracksCount: number;
  startAnglesDeg: number[];
  trackCount: number;
}

/**
 * Проверяет геометрические, игровые и дизайнерские инварианты всех 16 трасс каталога:
 * - уникальные id и name, обход CW, 4 круга, 8 чекпоинтов, 4 стартовые позиции;
 * - длина круга 4600..9600, стартовая решётка строго позади линии старта с запасом >= 28;
 * - отсутствие наложений ветвей, заломов/самопересечений отбойника, R / halfWidth >= 1.35;
 * - 4 угла каждого трамплина >= 14 от края, зона приземления >= 22, 0 перекрытий рамп;
 * - разнообразие по планетам (все 3 зоны трамплинов, >= 3 трасс с левыми поворотами >= 65°,
 *   >= 3 разных стартовых направления) и ограничение ранних стартовых трамплинов по каталогу.
 */
export function validateAllCatalogTracks(): TrackValidationIssue[] {
  const issues: TrackValidationIssue[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const planetStats = new Map<PlanetId, PlanetDiversityAccumulator>();

  for (const planet of PLANETS) {
    planetStats.set(planet.id, {
      rampZones: new Set<RampLateralZone>(),
      leftTurnTracksCount: 0,
      startAnglesDeg: [],
      trackCount: 0,
    });
  }

  let tracksWithEarlyRamp = 0;

  if (TRACK_CATALOG.length !== PLANETS.length * 4) {
    issues.push({
      trackId: 'catalog',
      reason: `Ожидалось ${PLANETS.length * 4} трасс, найдено ${TRACK_CATALOG.length}`,
    });
  }

  for (const entry of TRACK_CATALOG) {
    let track: Track;
    try {
      track = entry.create();
    } catch (error: unknown) {
      issues.push({
        trackId: entry.id,
        reason: `Ошибка построения: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }

    if (seenIds.has(track.id)) {
      issues.push({ trackId: track.id, reason: 'Дублирующийся track.id' });
    }
    seenIds.add(track.id);

    if (seenNames.has(track.name)) {
      issues.push({ trackId: track.id, reason: 'Дублирующееся track.name' });
    }
    seenNames.add(track.name);

    if (track.planetId !== entry.planetId) {
      issues.push({
        trackId: track.id,
        reason: `Несовпадение planetId: ${track.planetId} !== ${entry.planetId}`,
      });
    }

    if (track.totalLaps !== 4) {
      issues.push({ trackId: track.id, reason: `totalLaps=${track.totalLaps}, ожидалось 4` });
    }

    if (track.checkpoints.length !== 8) {
      issues.push({
        trackId: track.id,
        reason: `checkpoints.length=${track.checkpoints.length}, ожидалось 8`,
      });
    }

    if (track.startGrid.length !== 4) {
      issues.push({
        trackId: track.id,
        reason: `startGrid.length=${track.startGrid.length}, ожидалось 4`,
      });
    }

    const isOverpassTrack = track.hasOverpass === true;

    if (!isOverpassTrack && !isTrackClockwise(track.centerline)) {
      issues.push({ trackId: track.id, reason: 'Нарушен инвариант CW (isTrackClockwise === false)' });
    }

    if (isOverpassTrack && (!track.overpassSpans || track.overpassSpans.length === 0)) {
      issues.push({
        trackId: track.id,
        reason: 'У трассы-восьмёрки (hasOverpass) отсутствует overpassSpans',
      });
    } else if (isOverpassTrack && track.overpassSpans) {
      for (const span of track.overpassSpans) {
        for (let idx = span.startIndex; idx <= span.endIndex; idx += 1) {
          const z = track.centerline[idx]?.elevation ?? 0;
          if (z < 84) {
            issues.push({
              trackId: track.id,
              reason: `Узел ${idx} внутри overpassSpan имеет высоту ${z.toFixed(1)} (< 84)`,
            });
            break;
          }
        }
      }
    }

    const n = track.centerline.length;
    if (n < 40) {
      issues.push({ trackId: track.id, reason: `Слишком мало узлов centerline: ${n}` });
      continue;
    }

    // Проверка ширины стартовой линии и позиций стартовой решётки
    const startW = track.centerline[0].width;
    const gridW = track.centerline[n - 2].width;
    if (startW < 224 || gridW < 224) {
      issues.push({
        trackId: track.id,
        reason: `Узкая стартовая решётка: node[0]=${startW.toFixed(1)}, node[n-2]=${gridW.toFixed(1)} (<224)`,
      });
    }

    const cp0 = track.checkpoints[0];
    if (cp0) {
      for (let slotIdx = 0; slotIdx < track.startGrid.length; slotIdx += 1) {
        const slot = track.startGrid[slotIdx];
        const slotProj = projectPointOnTrack(slot.pos, track);
        if (slotProj.distanceToEdge < 28) {
          issues.push({
            trackId: track.id,
            reason: `Стартовый слот #${slotIdx} слишком близко к краю (margin=${slotProj.distanceToEdge.toFixed(1)} < 28)`,
          });
        }
        const aheadDot =
          (slot.pos.x - cp0.pos.x) * cp0.normal.x + (slot.pos.y - cp0.pos.y) * cp0.normal.y;
        if (aheadDot > -35) {
          issues.push({
            trackId: track.id,
            reason: `Стартовый слот #${slotIdx} недостаточно позади линии старта (dot=${aheadDot.toFixed(1)} > -35)`,
          });
        }
      }
    }

    // Проверка отсутствия самопересечений и наложений полотна (окно масштабировано под 14 subdivisions).
    // Для трасс-восьмёрок (hasOverpass) 2D-перекрытие разрешено только при 3D-просвете >= 72 ед.
    const minIndexGap = Math.max(12, Math.ceil(12 * 1.4));
    const MIN_OVERPASS_CLEARANCE_Z = 72;
    let worstMargin = Number.POSITIVE_INFINITY;
    let worstPair = '';
    let overpassClearancePairs = 0;
    const crossingZoneCenters: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < n; i += 1) {
      const a = track.centerline[i];
      for (let j = i + 1; j < n; j += 1) {
        const ringDiff = Math.min(j - i, n - (j - i));
        if (ringDiff <= minIndexGap) {
          continue;
        }
        const b = track.centerline[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const required = a.width * 0.5 + b.width * 0.5 + 40;
        const margin = dist - required;

        if (margin < 0 && isOverpassTrack) {
          const clearanceZ = Math.abs(a.elevation - b.elevation);
          if (clearanceZ >= MIN_OVERPASS_CLEARANCE_Z) {
            overpassClearancePairs += 1;
            if (dist < (a.width + b.width) * 0.5) {
              crossingZoneCenters.push({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });
            }
            continue;
          }
        }

        if (margin < worstMargin) {
          worstMargin = margin;
          worstPair = `${i}-${j}`;
        }
      }
    }
    if (worstMargin < 0) {
      issues.push({
        trackId: track.id,
        reason: `Наложение/слишком близкие ветви полотна (узлы ${worstPair}, запас ${worstMargin.toFixed(1)})`,
      });
    }
    if (isOverpassTrack && overpassClearancePairs === 0) {
      issues.push({
        trackId: track.id,
        reason: 'У трассы-восьмёрки не обнаружено разноуровневого пересечения ветвей с просветом >= 72 ед.',
      });
    }

    // Проверка безопасного удаления стартовой решётки, трамплинов и пикапов от квадрата пересечения моста (>= 180)
    if (isOverpassTrack && crossingZoneCenters.length > 0) {
      const OVERPASS_SAFE_DIST = 180;
      const minCrossingDist = (pt: { x: number; y: number }): number => {
        let best = Number.POSITIVE_INFINITY;
        for (const c of crossingZoneCenters) {
          const d = Math.hypot(pt.x - c.x, pt.y - c.y);
          if (d < best) {
            best = d;
          }
        }
        return best;
      };

      for (let slotIdx = 0; slotIdx < track.startGrid.length; slotIdx += 1) {
        const d = minCrossingDist(track.startGrid[slotIdx].pos);
        if (d < OVERPASS_SAFE_DIST) {
          issues.push({
            trackId: track.id,
            reason: `Стартовый слот #${slotIdx} слишком близко к зоне перекрёстка моста (${d.toFixed(1)} < ${OVERPASS_SAFE_DIST})`,
          });
        }
      }
      for (const ramp of track.ramps) {
        const d = minCrossingDist(ramp.pos);
        if (d < OVERPASS_SAFE_DIST) {
          issues.push({
            trackId: track.id,
            reason: `Трамплин ${ramp.id} слишком близко к зоне перекрёстка моста (${d.toFixed(1)} < ${OVERPASS_SAFE_DIST})`,
          });
        }
      }
      for (const pickup of track.pickupSpawns) {
        const d = minCrossingDist(pickup.pos);
        if (d < OVERPASS_SAFE_DIST) {
          issues.push({
            trackId: track.id,
            reason: `Пикап ${pickup.id} слишком близко к зоне перекрёстка моста (${d.toFixed(1)} < ${OVERPASS_SAFE_DIST})`,
          });
        }
      }
    }

    // Проверка локальной плавности поворотов, отсутствия заломов и самопересечений кромок (с учётом отбойника и 3D-клиренса моста)
    const ribbonMetrics = analyzeTrackRibbonGeometry(
      track.centerline,
      TRACK_BARRIER_OFFSET,
      isOverpassTrack ? { minVerticalClearance: MIN_OVERPASS_CLEARANCE_Z } : undefined,
    );
    if (ribbonMetrics.minEdgeProj < 0.2) {
      issues.push({
        trackId: track.id,
        reason: `Залом/сжатие кромки (${ribbonMetrics.minEdgeProjSide}, узел ${ribbonMetrics.minEdgeProjNode}, edgeProj=${ribbonMetrics.minEdgeProj.toFixed(3)} < 0.20, folds=${ribbonMetrics.foldCount})`,
      });
    }
    if (ribbonMetrics.minCurvatureRatio < 1.35) {
      issues.push({
        trackId: track.id,
        reason: `Слишком малый радиус кривизны (узел ${ribbonMetrics.minCurvatureNode}, R/halfWidth=${ribbonMetrics.minCurvatureRatio.toFixed(2)} < 1.35)`,
      });
    }
    if (ribbonMetrics.leftSelfIntersections > 0) {
      const pair = ribbonMetrics.firstLeftIntersection?.join('-') ?? '?';
      issues.push({
        trackId: track.id,
        reason: `Самопересечение левой кромки/отбойника (${ribbonMetrics.leftSelfIntersections} шт., первая пара сегментов ${pair})`,
      });
    }
    if (ribbonMetrics.rightSelfIntersections > 0) {
      const pair = ribbonMetrics.firstRightIntersection?.join('-') ?? '?';
      issues.push({
        trackId: track.id,
        reason: `Самопересечение правой кромки/отбойника (${ribbonMetrics.rightSelfIntersections} шт., первая пара сегментов ${pair})`,
      });
    }

    // Метрики разнообразия и геометрии смещённых трамплинов
    const diversity = analyzeTrackDiversityMetrics(track);
    if (diversity.totalLength < 4600 || diversity.totalLength > 9600) {
      issues.push({
        trackId: track.id,
        reason: `Длина круга вне диапазона 4600..9600 (totalLength=${diversity.totalLength.toFixed(0)})`,
      });
    }

    // Проверка трамплинов (>= 2, вне стартовой зоны, 4 угла, приземление и отсутствие перекрытий)
    if (track.ramps.length < 2) {
      issues.push({ trackId: track.id, reason: `Слишком мало трамплинов: ${track.ramps.length}` });
    }
    let hasEarlyRamp = false;
    for (const ramp of track.ramps) {
      const proj = projectPointOnTrack(ramp.pos, track);
      if (proj.segmentIndex < 6 || proj.segmentIndex > n - 8) {
        issues.push({
          trackId: track.id,
          reason: `Трамплин ${ramp.id} слишком близко к старту (segment=${proj.segmentIndex}/${n})`,
        });
      }
      if (proj.normalizedProgress < 0.12) {
        hasEarlyRamp = true;
      }
    }
    if (hasEarlyRamp) {
      tracksWithEarlyRamp += 1;
    }

    if (diversity.rampMinCornerEdgeMargin < 14) {
      issues.push({
        trackId: track.id,
        reason: `Угол трамплина слишком близко к краю полотна (minCornerMargin=${diversity.rampMinCornerEdgeMargin.toFixed(1)} < 14)`,
      });
    }
    if (diversity.rampMinLandingEdgeMargin < 22) {
      issues.push({
        trackId: track.id,
        reason: `Зона приземления трамплина слишком близко к борту (minLandingMargin=${diversity.rampMinLandingEdgeMargin.toFixed(1)} < 22)`,
      });
    }
    if (diversity.overlappingRampPairs > 0) {
      issues.push({
        trackId: track.id,
        reason: `Обнаружено пересечение трамплинов (${diversity.overlappingRampPairs} пар)`,
      });
    }

    // Проверка 3D-рельефа elevation (перепад >= 55, макс. |groundSlope| <= 0.48, ровная стартовая зона)
    let minElev = Number.POSITIVE_INFINITY;
    let maxElev = Number.NEGATIVE_INFINITY;
    let maxAbsSlope = 0;
    let maxSlopeNode = 0;
    let maxStartZoneElev = 0;
    for (let i = 0; i < n; i += 1) {
      const pt = track.centerline[i];
      if (pt.elevation < minElev) minElev = pt.elevation;
      if (pt.elevation > maxElev) maxElev = pt.elevation;
      const projNode = projectPointOnTrack({ x: pt.x, y: pt.y }, track, {
        hintSegmentIndex: i,
        currentZ: pt.elevation,
      });
      const absSlope = Math.abs(projNode.groundSlope);
      if (absSlope > maxAbsSlope) {
        maxAbsSlope = absSlope;
        maxSlopeNode = i;
      }
      if (projNode.normalizedProgress <= 0.055 || projNode.normalizedProgress >= 0.945) {
        const absStartElev = Math.abs(pt.elevation);
        if (absStartElev > maxStartZoneElev) {
          maxStartZoneElev = absStartElev;
        }
      }
    }
    const elevRange = maxElev - minElev;
    if (elevRange < 55) {
      issues.push({
        trackId: track.id,
        reason: `Слишком плоский 3D-рельеф: maxElevation-minElevation=${elevRange.toFixed(1)} (< 55)`,
      });
    }
    if (maxAbsSlope > 0.48) {
      issues.push({
        trackId: track.id,
        reason: `Слишком крутой уклон полотна в узле ${maxSlopeNode}: |groundSlope|=${maxAbsSlope.toFixed(3)} (> 0.48)`,
      });
    }
    if (maxStartZoneElev > 2) {
      issues.push({
        trackId: track.id,
        reason: `Стартово-финишная зона не горизонтальна: max|elevation|=${maxStartZoneElev.toFixed(2)} (> 2)`,
      });
    }

    // Проверка, что трамплины не стоят на крутом спуске
    for (const ramp of track.ramps) {
      const rampProj = projectPointOnTrack(ramp.pos, track);
      if (rampProj.groundSlope < -0.15) {
        issues.push({
          trackId: track.id,
          reason: `Трамплин ${ramp.id} расположен на крутом спуске (groundSlope=${rampProj.groundSlope.toFixed(3)} < -0.15)`,
        });
      }
    }

    // При наличии legacy-зон bumps проверяем их геометрическую корректность
    for (const bump of track.bumps) {
      const proj = projectPointOnTrack(bump.pos, track);
      if (proj.segmentIndex < 6 || proj.segmentIndex > n - 8) {
        issues.push({
          trackId: track.id,
          reason: `Зона неровности ${bump.id} слишком близко к старту (segment=${proj.segmentIndex}/${n})`,
        });
      }

      // Проверка 4 углов зоны bumps внутри полотна (distanceToEdge >= 10)
      const cosA = Math.cos(bump.angle);
      const sinA = Math.sin(bump.angle);
      const rightX = -sinA;
      const rightY = cosA;
      const halfL = bump.length * 0.5;
      const halfW = bump.width * 0.5;
      for (const sL of [-1, 1]) {
        for (const sW of [-1, 1]) {
          const corner = {
            x: bump.pos.x + cosA * (sL * halfL) + rightX * (sW * halfW),
            y: bump.pos.y + sinA * (sL * halfL) + rightY * (sW * halfW),
          };
          const cornerMargin = projectPointOnTrack(corner, track).distanceToEdge;
          if (cornerMargin < 10) {
            issues.push({
              trackId: track.id,
              reason: `Угол зоны неровности ${bump.id} выходит к краю полотна (margin=${cornerMargin.toFixed(1)} < 10)`,
            });
          }
        }
      }

      // Проверка отсутствия перекрытия зоны bumps с любым трамплином
      for (const ramp of track.ramps) {
        if (
          orientedBoxesOverlap2D(
            bump.pos,
            bump.angle,
            halfL + 8,
            halfW + 8,
            ramp.pos,
            ramp.angle,
            ramp.length * 0.5 + 8,
            ramp.width * 0.5 + 8,
          )
        ) {
          issues.push({
            trackId: track.id,
            reason: `Зона неровности ${bump.id} перекрывается с трамплином ${ramp.id}`,
          });
        }
      }
    }

    // Накопление статистики разнообразия по планете
    const planetAcc = planetStats.get(track.planetId);
    if (planetAcc) {
      for (const zone of diversity.rampZones) {
        planetAcc.rampZones.add(zone);
      }
      if (diversity.cumulativeLeftTurnDeg >= 65) {
        planetAcc.leftTurnTracksCount += 1;
      }
      planetAcc.startAnglesDeg.push(diversity.startAngleDeg);
      planetAcc.trackCount += 1;
    }

    // Проверка пикапов (оба типа + строго внутри полотна с запасом >= 40)
    const moneyCount = track.pickupSpawns.filter((p) => p.kind === 'money').length;
    const repairCount = track.pickupSpawns.filter((p) => p.kind === 'repair').length;
    if (moneyCount < 4 || repairCount < 2) {
      issues.push({
        trackId: track.id,
        reason: `Недостаточно пикапов: money=${moneyCount} (<4), repair=${repairCount} (<2)`,
      });
    }
    for (const pickup of track.pickupSpawns) {
      const proj = projectPointOnTrack(pickup.pos, track);
      if (proj.distanceFromCenter > proj.halfWidth - 40) {
        issues.push({
          trackId: track.id,
          reason: `Пикап ${pickup.id} слишком близко к краю полотна (dist=${proj.distanceFromCenter.toFixed(1)}, max=${(proj.halfWidth - 40).toFixed(1)})`,
        });
      }
    }
  }

  // Инварианты разнообразия по каждой планете
  for (const planet of PLANETS) {
    const acc = planetStats.get(planet.id);
    if (!acc) {
      continue;
    }

    for (const requiredZone of ['left', 'center', 'right'] as const) {
      if (!acc.rampZones.has(requiredZone)) {
        issues.push({
          trackId: `planet:${planet.id}`,
          reason: `На планете ${planet.name} отсутствует трамплин зоны "${requiredZone}"`,
        });
      }
    }

    if (acc.leftTurnTracksCount < 3) {
      issues.push({
        trackId: `planet:${planet.id}`,
        reason: `На планете ${planet.name} только ${acc.leftTurnTracksCount}/4 трасс с выраженными левыми поворотами (>= 65°), требуется >= 3`,
      });
    }

    if (!hasAtLeastThreeDistinctAngles(acc.startAnglesDeg, 35)) {
      issues.push({
        trackId: `planet:${planet.id}`,
        reason: `На планете ${planet.name} меньше 3 существенно разных стартовых направлений (>= 35°): [${acc.startAnglesDeg.map((a) => Math.round(a)).join(', ')}]`,
      });
    }
  }

  // Ограничение однообразных стартовых трамплинов по всему каталогу
  if (tracksWithEarlyRamp > 4) {
    issues.push({
      trackId: 'catalog',
      reason: `Слишком много трасс с ранним трамплином (<12% круга): ${tracksWithEarlyRamp} > 4`,
    });
  }

  return issues;
}
