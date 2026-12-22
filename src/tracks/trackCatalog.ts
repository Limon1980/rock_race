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
  analyzeTrackRibbonGeometry,
  isTrackClockwise,
  projectPointOnTrack,
  TRACK_BARRIER_OFFSET,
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
// CHEM VI — новые трассы (3 и 4)
// ============================================================================

function createChemViRefineryLoop(): Track {
  const planet = getPlanetById('chem_vi');
  // 12 узлов -> 120 сегментов сплайна. Скоростной север, узкий коридор 206-214, S-шикана.
  const waypoints: ControlWaypoint[] = [
    { x: 180, y: 600, width: 244, elevation: 0 },   // 0: старт/финиш
    { x: -420, y: 600, width: 242, elevation: 0 },  // 1: стартовая прямая (трамплин 1)
    { x: -960, y: 480, width: 248, elevation: 0 },  // 2: юго-западный вираж
    { x: -1160, y: 40, width: 214, elevation: 0 },  // 3: вход в суженный коридор
    { x: -1020, y: -440, width: 206, elevation: 0 },// 4: узкий опасный прогон
    { x: -540, y: -640, width: 236, elevation: 0 }, // 5: выход на скоростной север (трамплин 2)
    { x: 120, y: -660, width: 244, elevation: 0 },  // 6: северная прямая
    { x: 740, y: -600, width: 240, elevation: 0 },  // 7: северо-восточный поворот
    { x: 1120, y: -240, width: 236, elevation: 0 }, // 8: вход в восточную S-шикану
    { x: 1070, y: 100, width: 214, elevation: 0 },  // 9: внутренняя перекладка S-шиканы (сглаженная)
    { x: 970, y: 430, width: 244, elevation: 0 },   // 10: выход из шиканы (трамплин 3)
    { x: 610, y: 590, width: 244, elevation: 0 },   // 11: финишная прямая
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
      { id: 'chem3-ramp-1', nodeIndex: 8, length: 130, width: 124, height: 28, launchBoost: 240 },
      { id: 'chem3-ramp-2', nodeIndex: 58, length: 132, width: 122, height: 29, launchBoost: 250 },
      { id: 'chem3-ramp-3', nodeIndex: 106, length: 124, width: 118, height: 26, launchBoost: 230 },
    ],
    pickups: [
      { id: 'chem3-money-1', kind: 'money', nodeIndex: 20, lateralOffset: -26 },
      { id: 'chem3-repair-1', kind: 'repair', nodeIndex: 36, lateralOffset: 24 },
      { id: 'chem3-money-2', kind: 'money', nodeIndex: 50, lateralOffset: -22 },
      { id: 'chem3-money-3', kind: 'money', nodeIndex: 68, lateralOffset: 28 },
      { id: 'chem3-repair-2', kind: 'repair', nodeIndex: 86, lateralOffset: -24 },
      { id: 'chem3-money-4', kind: 'money', nodeIndex: 98, lateralOffset: 22 },
      { id: 'chem3-money-5', kind: 'money', nodeIndex: 113, lateralOffset: -20 },
    ],
    propPattern: planet.propPattern,
  });
}

function createChemViSmelterGauntlet(): Track {
  const planet = getPlanetById('chem_vi');
  // 13 узлов -> 130 сегментов. Вытянутый овал с техничной внутренней вставкой, ширина 210..260.
  const waypoints: ControlWaypoint[] = [
    { x: 200, y: 640, width: 248, elevation: 0 },   // 0: старт/финиш
    { x: -460, y: 640, width: 244, elevation: 0 },  // 1: стартовая прямая
    { x: -1080, y: 540, width: 260, elevation: 0 }, // 2: широкий юго-западный вираж
    { x: -1320, y: 120, width: 258, elevation: 0 }, // 3: западная дуга
    { x: -1200, y: -340, width: 248, elevation: 0 },// 4: северо-западный поворот
    { x: -720, y: -580, width: 222, elevation: 0 }, // 5: вход во внутреннюю секцию
    { x: -240, y: -340, width: 214, elevation: 0 }, // 6: техничная внутренняя шпилька (сглаженная)
    { x: 240, y: -600, width: 232, elevation: 0 },  // 7: выход на северную дугу
    { x: 820, y: -580, width: 246, elevation: 0 },  // 8: северо-восточный прогон
    { x: 1240, y: -220, width: 260, elevation: 0 }, // 9: широкая восточная дуга
    { x: 1260, y: 260, width: 254, elevation: 0 },  // 10: юго-восточный дрифт
    { x: 880, y: 580, width: 222, elevation: 0 },   // 11: суженный выход
    { x: 540, y: 640, width: 246, elevation: 0 },   // 12: финишная прямая
  ];

  return buildCircuitTrack({
    id: 'chem-vi-4',
    name: 'CHEM VI — Smelter Gauntlet',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'chem4-ramp-1', nodeIndex: 9, length: 132, width: 126, height: 29, launchBoost: 248 },
      { id: 'chem4-ramp-2', nodeIndex: 47, length: 126, width: 120, height: 27, launchBoost: 235 },
      { id: 'chem4-ramp-3', nodeIndex: 86, length: 134, width: 128, height: 30, launchBoost: 255 },
    ],
    pickups: [
      { id: 'chem4-money-1', kind: 'money', nodeIndex: 22, lateralOffset: 28 },
      { id: 'chem4-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: -26 },
      { id: 'chem4-money-2', kind: 'money', nodeIndex: 62, lateralOffset: 20 },
      { id: 'chem4-money-3', kind: 'money', nodeIndex: 76, lateralOffset: -24 },
      { id: 'chem4-repair-2', kind: 'repair', nodeIndex: 98, lateralOffset: 28 },
      { id: 'chem4-money-4', kind: 'money', nodeIndex: 112, lateralOffset: -22 },
      { id: 'chem4-money-5', kind: 'money', nodeIndex: 122, lateralOffset: 20 },
    ],
    propPattern: planet.propPattern,
  });
}

// ============================================================================
// DRAKONIS — новые трассы (3 и 4)
// ============================================================================

function createDraconisMagmaGorge(): Track {
  const planet = getPlanetById('draconis');
  // 12 узлов -> 120 сегментов. Узкий лавовый перешеек 200-212, резкие перекладки.
  const waypoints: ControlWaypoint[] = [
    { x: 160, y: 640, width: 238, elevation: 0 },   // 0: старт/финиш
    { x: -440, y: 640, width: 236, elevation: 0 },  // 1: стартовая прямая
    { x: -1020, y: 520, width: 246, elevation: 0 }, // 2: юго-западная дуга
    { x: -1180, y: 80, width: 212, elevation: 0 },  // 3: вход в ущелье
    { x: -1120, y: -260, width: 204, elevation: 0 },// 4: узкий лавовый перешеек (сглаженный)
    { x: -940, y: -610, width: 236, elevation: 0 }, // 5: выход на север
    { x: -480, y: -740, width: 242, elevation: 0 }, // 6: северный прогон
    { x: 140, y: -580, width: 212, elevation: 0 },  // 7: центральная перекладка (сглаженная)
    { x: 740, y: -680, width: 242, elevation: 0 },  // 8: северо-восточный гребень
    { x: 1160, y: -240, width: 248, elevation: 0 }, // 9: восточный вираж
    { x: 1080, y: 340, width: 212, elevation: 0 },  // 10: узкий спуск к финишу
    { x: 640, y: 620, width: 238, elevation: 0 },   // 11: финишная прямая
  ];

  return buildCircuitTrack({
    id: 'draconis-3',
    name: 'DRAKONIS — Magma Gorge',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'drak3-ramp-1', nodeIndex: 8, length: 132, width: 124, height: 30, launchBoost: 255 },
      { id: 'drak3-ramp-2', nodeIndex: 62, length: 128, width: 120, height: 28, launchBoost: 245 },
      { id: 'drak3-ramp-3', nodeIndex: 96, length: 126, width: 118, height: 28, launchBoost: 240 },
    ],
    pickups: [
      { id: 'drak3-money-1', kind: 'money', nodeIndex: 20, lateralOffset: -24 },
      { id: 'drak3-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: 18 },
      { id: 'drak3-money-2', kind: 'money', nodeIndex: 54, lateralOffset: -22 },
      { id: 'drak3-money-3', kind: 'money', nodeIndex: 72, lateralOffset: 20 },
      { id: 'drak3-repair-2', kind: 'repair', nodeIndex: 86, lateralOffset: -24 },
      { id: 'drak3-money-4', kind: 'money', nodeIndex: 102, lateralOffset: 18 },
      { id: 'drak3-money-5', kind: 'money', nodeIndex: 113, lateralOffset: -20 },
    ],
    propPattern: planet.propPattern,
  });
}

function createDraconisCalderaSprint(): Track {
  const planet = getPlanetById('draconis');
  // 14 узлов -> 140 сегментов. Крупная боевая трасса с 4 трамплинами и 8 пикапами.
  const waypoints: ControlWaypoint[] = [
    { x: 220, y: 740, width: 244, elevation: 0 },   // 0: старт/финиш
    { x: -480, y: 740, width: 244, elevation: 0 },  // 1: южная прямая (трамплин 1)
    { x: -1120, y: 660, width: 254, elevation: 0 }, // 2: юго-западный поворот
    { x: -1440, y: 220, width: 256, elevation: 0 }, // 3: западный прогон (трамплин 2)
    { x: -1400, y: -320, width: 252, elevation: 0 },// 4: северо-западная дуга
    { x: -960, y: -720, width: 246, elevation: 0 }, // 5: верхний левый вираж
    { x: -340, y: -780, width: 242, elevation: 0 }, // 6: северная прямая (трамплин 3)
    { x: 320, y: -780, width: 242, elevation: 0 },  // 7: продолжение северной прямой
    { x: 960, y: -700, width: 250, elevation: 0 },  // 8: северо-восточная дуга
    { x: 1400, y: -320, width: 256, elevation: 0 }, // 9: восточный прогон
    { x: 1420, y: 200, width: 252, elevation: 0 },  // 10: юго-восточный поворот (трамплин 4)
    { x: 1120, y: 580, width: 246, elevation: 0 },  // 11: вход на финальный отрезок
    { x: 740, y: 720, width: 244, elevation: 0 },   // 12: подход к финишу
    { x: 480, y: 740, width: 244, elevation: 0 },   // 13: финишная прямая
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
      { id: 'drak4-ramp-1', nodeIndex: 10, length: 138, width: 132, height: 31, launchBoost: 265 },
      { id: 'drak4-ramp-2', nodeIndex: 35, length: 134, width: 128, height: 29, launchBoost: 255 },
      { id: 'drak4-ramp-3', nodeIndex: 66, length: 138, width: 132, height: 31, launchBoost: 265 },
      { id: 'drak4-ramp-4', nodeIndex: 103, length: 132, width: 126, height: 29, launchBoost: 250 },
    ],
    pickups: [
      { id: 'drak4-money-1', kind: 'money', nodeIndex: 20, lateralOffset: -28 },
      { id: 'drak4-repair-1', kind: 'repair', nodeIndex: 44, lateralOffset: 28 },
      { id: 'drak4-money-2', kind: 'money', nodeIndex: 56, lateralOffset: -24 },
      { id: 'drak4-money-3', kind: 'money', nodeIndex: 76, lateralOffset: 26 },
      { id: 'drak4-repair-2', kind: 'repair', nodeIndex: 90, lateralOffset: -28 },
      { id: 'drak4-money-4', kind: 'money', nodeIndex: 112, lateralOffset: 24 },
      { id: 'drak4-repair-3', kind: 'repair', nodeIndex: 124, lateralOffset: -24 },
      { id: 'drak4-money-5', kind: 'money', nodeIndex: 132, lateralOffset: 22 },
    ],
    propPattern: planet.propPattern,
  });
}

// ============================================================================
// NHO — 4 ледяные трассы (gripMultiplier = 0.72)
// ============================================================================

function createNhoGlacierOval(): Track {
  const planet = getPlanetById('nho');
  // 10 узлов -> 100 сегментов. Широкие ледяные дуги 248-268 для адаптации к заносу.
  const waypoints: ControlWaypoint[] = [
    { x: 180, y: 560, width: 252, elevation: 0 },   // 0: старт/финиш
    { x: -420, y: 560, width: 252, elevation: 0 },  // 1: южная прямая
    { x: -960, y: 420, width: 266, elevation: 0 },  // 2: широкая юго-западная дуга
    { x: -1160, y: -20, width: 268, elevation: 0 }, // 3: западный ледяной вираж
    { x: -920, y: -460, width: 264, elevation: 0 }, // 4: северо-западный поворот
    { x: -320, y: -580, width: 250, elevation: 0 }, // 5: северная прямая
    { x: 340, y: -580, width: 250, elevation: 0 },  // 6: продолжение северной прямой
    { x: 940, y: -440, width: 264, elevation: 0 },  // 7: северо-восточная дуга
    { x: 1140, y: 40, width: 268, elevation: 0 },   // 8: восточный дрифт-вираж
    { x: 860, y: 480, width: 260, elevation: 0 },   // 9: выход на финишную прямую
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
      { id: 'nho1-ramp-1', nodeIndex: 9, length: 132, width: 132, height: 28, launchBoost: 245 },
      { id: 'nho1-ramp-2', nodeIndex: 56, length: 132, width: 132, height: 28, launchBoost: 245 },
    ],
    pickups: [
      { id: 'nho1-money-1', kind: 'money', nodeIndex: 22, lateralOffset: -30 },
      { id: 'nho1-repair-1', kind: 'repair', nodeIndex: 36, lateralOffset: 32 },
      { id: 'nho1-money-2', kind: 'money', nodeIndex: 48, lateralOffset: -26 },
      { id: 'nho1-money-3', kind: 'money', nodeIndex: 68, lateralOffset: 30 },
      { id: 'nho1-repair-2', kind: 'repair', nodeIndex: 80, lateralOffset: -30 },
      { id: 'nho1-money-4', kind: 'money', nodeIndex: 91, lateralOffset: 24 },
    ],
    propPattern: planet.propPattern,
  });
}

function createNhoCryoChicane(): Track {
  const planet = getPlanetById('nho');
  // 12 узлов -> 120 сегментов. Двойная S-перекладка, сужение на выходе 214.
  const waypoints: ControlWaypoint[] = [
    { x: 180, y: 640, width: 246, elevation: 0 },   // 0: старт/финиш
    { x: -460, y: 640, width: 244, elevation: 0 },  // 1: стартовый прогон
    { x: -1060, y: 520, width: 254, elevation: 0 }, // 2: юго-западный вираж
    { x: -1260, y: 100, width: 248, elevation: 0 }, // 3: вход в 1-ю S-перекладку
    { x: -1200, y: -260, width: 232, elevation: 0 },// 4: апекс 1-й перекладки (сглаженный)
    { x: -990, y: -600, width: 244, elevation: 0 }, // 5: выход на север
    { x: -520, y: -720, width: 246, elevation: 0 }, // 6: северная дуга
    { x: 180, y: -700, width: 242, elevation: 0 },  // 7: скоростной прогон
    { x: 860, y: -560, width: 248, elevation: 0 },  // 8: вход во 2-ю S-перекладку
    { x: 1200, y: -140, width: 238, elevation: 0 }, // 9: восточная дуга
    { x: 1050, y: 240, width: 220, elevation: 0 },  // 10: суженный выход из шиканы (сглаженный)
    { x: 840, y: 580, width: 246, elevation: 0 },   // 11: выход на финишную прямую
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
      { id: 'nho2-ramp-1', nodeIndex: 9, length: 134, width: 128, height: 29, launchBoost: 250 },
      { id: 'nho2-ramp-2', nodeIndex: 66, length: 132, width: 126, height: 28, launchBoost: 245 },
      { id: 'nho2-ramp-3', nodeIndex: 92, length: 126, width: 120, height: 26, launchBoost: 235 },
    ],
    pickups: [
      { id: 'nho2-money-1', kind: 'money', nodeIndex: 22, lateralOffset: 28 },
      { id: 'nho2-repair-1', kind: 'repair', nodeIndex: 42, lateralOffset: -24 },
      { id: 'nho2-money-2', kind: 'money', nodeIndex: 56, lateralOffset: 24 },
      { id: 'nho2-money-3', kind: 'money', nodeIndex: 76, lateralOffset: -26 },
      { id: 'nho2-repair-2', kind: 'repair', nodeIndex: 88, lateralOffset: 26 },
      { id: 'nho2-money-4', kind: 'money', nodeIndex: 102, lateralOffset: -20 },
      { id: 'nho2-money-5', kind: 'money', nodeIndex: 112, lateralOffset: 22 },
    ],
    propPattern: planet.propPattern,
  });
}

function createNhoFrostbiteRidge(): Track {
  const planet = getPlanetById('nho');
  // 12 узлов -> 120 сегментов. Асимметричный контур со скоростным прогоном и крутой западной шпилькой.
  const waypoints: ControlWaypoint[] = [
    { x: 240, y: 620, width: 246, elevation: 0 },   // 0: старт/финиш
    { x: -460, y: 620, width: 244, elevation: 0 },  // 1: длинный южный прогон
    { x: -1080, y: 580, width: 248, elevation: 0 }, // 2: подход к западной шпильке
    { x: -1380, y: 220, width: 256, elevation: 0 }, // 3: западная шпилька (расширенный радиус)
    { x: -1200, y: -180, width: 246, elevation: 0 },// 4: выход из шпильки
    { x: -640, y: -380, width: 236, elevation: 0 }, // 5: диагональный хребет
    { x: -160, y: -680, width: 240, elevation: 0 }, // 6: северный пик
    { x: 460, y: -740, width: 248, elevation: 0 },  // 7: скоростной верхний прогон
    { x: 1040, y: -540, width: 256, elevation: 0 }, // 8: широкий восточный заход
    { x: 1220, y: -20, width: 254, elevation: 0 },  // 9: восточная скоростная дуга
    { x: 1040, y: 440, width: 248, elevation: 0 },  // 10: юго-восточный дрифт
    { x: 660, y: 610, width: 246, elevation: 0 },   // 11: финишная прямая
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
      { id: 'nho3-ramp-1', nodeIndex: 11, length: 136, width: 130, height: 30, launchBoost: 255 },
      { id: 'nho3-ramp-2', nodeIndex: 52, length: 128, width: 122, height: 27, launchBoost: 240 },
      { id: 'nho3-ramp-3', nodeIndex: 94, length: 134, width: 128, height: 29, launchBoost: 250 },
    ],
    pickups: [
      { id: 'nho3-money-1', kind: 'money', nodeIndex: 24, lateralOffset: -26 },
      { id: 'nho3-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: 28 },
      { id: 'nho3-money-2', kind: 'money', nodeIndex: 62, lateralOffset: -24 },
      { id: 'nho3-money-3', kind: 'money', nodeIndex: 76, lateralOffset: 28 },
      { id: 'nho3-repair-2', kind: 'repair', nodeIndex: 88, lateralOffset: -26 },
      { id: 'nho3-money-4', kind: 'money', nodeIndex: 104, lateralOffset: 24 },
      { id: 'nho3-money-5', kind: 'money', nodeIndex: 113, lateralOffset: -22 },
    ],
    propPattern: planet.propPattern,
  });
}

function createNhoPolarVortex(): Track {
  const planet = getPlanetById('nho');
  // 14 узлов -> 140 сегментов. Извилистый ледяной трек с чередованием широких и узких 210 секций.
  const waypoints: ControlWaypoint[] = [
    { x: 200, y: 720, width: 248, elevation: 0 },   // 0: старт/финиш
    { x: -460, y: 720, width: 246, elevation: 0 },  // 1: южная прямая
    { x: -1080, y: 620, width: 258, elevation: 0 }, // 2: широкий юго-запад
    { x: -1420, y: 180, width: 244, elevation: 0 }, // 3: западный вход
    { x: -1340, y: -200, width: 214, elevation: 0 },// 4: узкая ледяная перемычка (сглаженная)
    { x: -1190, y: -590, width: 246, elevation: 0 },// 5: северо-западный вираж
    { x: -760, y: -820, width: 252, elevation: 0 }, // 6: верхняя дуга
    { x: -120, y: -670, width: 216, elevation: 0 }, // 7: центральный узкий перелом (сглаженный)
    { x: 520, y: -800, width: 250, elevation: 0 },  // 8: северо-восточный гребень
    { x: 1160, y: -580, width: 254, elevation: 0 }, // 9: широкий восточный заход
    { x: 1420, y: -120, width: 242, elevation: 0 }, // 10: восточный прогон
    { x: 1240, y: 240, width: 214, elevation: 0 },  // 11: узкая южная шпилька (сглаженная)
    { x: 1120, y: 590, width: 248, elevation: 0 },  // 12: финальный дрифт
    { x: 680, y: 720, width: 248, elevation: 0 },   // 13: финишная прямая
  ];

  return buildCircuitTrack({
    id: 'nho-4',
    name: 'NHO — Polar Vortex',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'nho4-ramp-1', nodeIndex: 10, length: 136, width: 130, height: 30, launchBoost: 255 },
      { id: 'nho4-ramp-2', nodeIndex: 60, length: 130, width: 124, height: 28, launchBoost: 245 },
      { id: 'nho4-ramp-3', nodeIndex: 98, length: 134, width: 126, height: 29, launchBoost: 250 },
    ],
    pickups: [
      { id: 'nho4-money-1', kind: 'money', nodeIndex: 22, lateralOffset: -26 },
      { id: 'nho4-repair-1', kind: 'repair', nodeIndex: 42, lateralOffset: 20 },
      { id: 'nho4-money-2', kind: 'money', nodeIndex: 55, lateralOffset: -24 },
      { id: 'nho4-money-3', kind: 'money', nodeIndex: 72, lateralOffset: 20 },
      { id: 'nho4-repair-2', kind: 'repair', nodeIndex: 88, lateralOffset: -26 },
      { id: 'nho4-money-4', kind: 'money', nodeIndex: 108, lateralOffset: 20 },
      { id: 'nho4-repair-3', kind: 'repair', nodeIndex: 122, lateralOffset: -24 },
      { id: 'nho4-money-5', kind: 'money', nodeIndex: 132, lateralOffset: 22 },
    ],
    propPattern: planet.propPattern,
  });
}

// ============================================================================
// INFERNO — 4 финальные трассы космодрома (gripMultiplier = 1.0, botSkill = 1.05)
// ============================================================================

function createInfernoStarportAlpha(): Track {
  const planet = getPlanetById('inferno');
  // 12 узлов -> 120 сегментов. Скоростной техно-трек с длинными прямыми для нитро.
  const waypoints: ControlWaypoint[] = [
    { x: 260, y: 660, width: 246, elevation: 0 },   // 0: старт/финиш
    { x: -560, y: 660, width: 246, elevation: 0 },  // 1: длинная стартовая прямая
    { x: -1240, y: 580, width: 250, elevation: 0 }, // 2: юго-западный вираж
    { x: -1440, y: 120, width: 252, elevation: 0 }, // 3: западный разворот
    { x: -1260, y: -420, width: 248, elevation: 0 },// 4: северо-западный выход
    { x: -640, y: -660, width: 242, elevation: 0 }, // 5: начало северного прогона
    { x: 160, y: -680, width: 242, elevation: 0 },  // 6: скоростной участок для нитро
    { x: 900, y: -620, width: 248, elevation: 0 },  // 7: северо-восточный поворот
    { x: 1360, y: -220, width: 254, elevation: 0 }, // 8: восточная скоростная дуга
    { x: 1380, y: 280, width: 252, elevation: 0 },  // 9: юго-восточный поворот
    { x: 1020, y: 600, width: 246, elevation: 0 },  // 10: выход на финишную
    { x: 640, y: 660, width: 246, elevation: 0 },   // 11: финишная прямая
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
      { id: 'inf1-ramp-1', nodeIndex: 10, length: 140, width: 132, height: 32, launchBoost: 270 },
      { id: 'inf1-ramp-2', nodeIndex: 58, length: 140, width: 132, height: 32, launchBoost: 270 },
      { id: 'inf1-ramp-3', nodeIndex: 92, length: 134, width: 128, height: 30, launchBoost: 255 },
    ],
    pickups: [
      { id: 'inf1-money-1', kind: 'money', nodeIndex: 22, lateralOffset: -26 },
      { id: 'inf1-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: 26 },
      { id: 'inf1-money-2', kind: 'money', nodeIndex: 50, lateralOffset: -24 },
      { id: 'inf1-money-3', kind: 'money', nodeIndex: 70, lateralOffset: 28 },
      { id: 'inf1-repair-2', kind: 'repair', nodeIndex: 84, lateralOffset: -26 },
      { id: 'inf1-money-4', kind: 'money', nodeIndex: 102, lateralOffset: 24 },
      { id: 'inf1-money-5', kind: 'money', nodeIndex: 112, lateralOffset: -22 },
    ],
    propPattern: planet.propPattern,
  });
}

function createInfernoNeonOverdrive(): Track {
  const planet = getPlanetById('inferno');
  // 12 узлов -> 120 сегментов. Быстрые перекладки и узкие шиканы 202-212.
  const waypoints: ControlWaypoint[] = [
    { x: 180, y: 640, width: 238, elevation: 0 },   // 0: старт/финиш
    { x: -460, y: 640, width: 236, elevation: 0 },  // 1: стартовая прямая
    { x: -1060, y: 520, width: 242, elevation: 0 }, // 2: вход в западную шикану
    { x: -1260, y: 100, width: 210, elevation: 0 }, // 3: узкая западная перекладка
    { x: -1180, y: -270, width: 206, elevation: 0 },// 4: внутренняя узкая шикана (сглаженная)
    { x: -970, y: -620, width: 238, elevation: 0 }, // 5: северо-западный вираж
    { x: -460, y: -740, width: 240, elevation: 0 }, // 6: верхний прогон
    { x: 160, y: -560, width: 210, elevation: 0 },  // 7: центральная неоновая перекладка (сглаженная)
    { x: 780, y: -680, width: 242, elevation: 0 },  // 8: северо-восточный пик
    { x: 1200, y: -220, width: 246, elevation: 0 }, // 9: восточная дуга
    { x: 1040, y: 260, width: 214, elevation: 0 },  // 10: узкий выход на финиш
    { x: 660, y: 620, width: 238, elevation: 0 },   // 11: финишная прямая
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
      { id: 'inf2-ramp-1', nodeIndex: 9, length: 132, width: 124, height: 30, launchBoost: 260 },
      { id: 'inf2-ramp-2', nodeIndex: 62, length: 128, width: 120, height: 28, launchBoost: 250 },
      { id: 'inf2-ramp-3', nodeIndex: 92, length: 128, width: 120, height: 29, launchBoost: 255 },
    ],
    pickups: [
      { id: 'inf2-money-1', kind: 'money', nodeIndex: 20, lateralOffset: 24 },
      { id: 'inf2-repair-1', kind: 'repair', nodeIndex: 38, lateralOffset: -18 },
      { id: 'inf2-money-2', kind: 'money', nodeIndex: 55, lateralOffset: 22 },
      { id: 'inf2-money-3', kind: 'money', nodeIndex: 72, lateralOffset: -18 },
      { id: 'inf2-repair-2', kind: 'repair', nodeIndex: 86, lateralOffset: 24 },
      { id: 'inf2-money-4', kind: 'money', nodeIndex: 102, lateralOffset: -20 },
      { id: 'inf2-money-5', kind: 'money', nodeIndex: 112, lateralOffset: 20 },
    ],
    propPattern: planet.propPattern,
  });
}

function createInfernoOrbitalReactor(): Track {
  const planet = getPlanetById('inferno');
  // 14 узлов -> 140 сегментов. Динамичная боевая арена с 4 трамплинами и 8 пикапами.
  const waypoints: ControlWaypoint[] = [
    { x: 220, y: 740, width: 246, elevation: 0 },   // 0: старт/финиш
    { x: -500, y: 740, width: 244, elevation: 0 },  // 1: южная прямая (трамплин 1)
    { x: -1160, y: 620, width: 254, elevation: 0 }, // 2: юго-западная дуга
    { x: -1460, y: 160, width: 252, elevation: 0 }, // 3: западный прогон (трамплин 2)
    { x: -1360, y: -380, width: 246, elevation: 0 },// 4: северо-западный вираж
    { x: -880, y: -740, width: 244, elevation: 0 }, // 5: верхний левый поворот
    { x: -280, y: -520, width: 224, elevation: 0 }, // 6: обход ядра реактора
    { x: 340, y: -780, width: 246, elevation: 0 },  // 7: северный вылет (трамплин 3)
    { x: 1020, y: -680, width: 252, elevation: 0 }, // 8: северо-восточный вираж
    { x: 1440, y: -240, width: 254, elevation: 0 }, // 9: восточный прогон
    { x: 1360, y: 300, width: 248, elevation: 0 },  // 10: юго-восточный поворот (трамплин 4)
    { x: 1080, y: 580, width: 230, elevation: 0 },  // 11: внутренний излом (сглаженный)
    { x: 760, y: 730, width: 246, elevation: 0 },   // 12: подход к финишу
    { x: 480, y: 740, width: 246, elevation: 0 },   // 13: финишная прямая
  ];

  return buildCircuitTrack({
    id: 'inferno-3',
    name: 'INFERNO — Orbital Reactor',
    planetId: planet.id,
    planetName: planet.name,
    gripMultiplier: planet.gripMultiplier,
    totalLaps: 4,
    waypoints,
    ramps: [
      { id: 'inf3-ramp-1', nodeIndex: 10, length: 138, width: 130, height: 31, launchBoost: 265 },
      { id: 'inf3-ramp-2', nodeIndex: 35, length: 134, width: 126, height: 30, launchBoost: 260 },
      { id: 'inf3-ramp-3', nodeIndex: 74, length: 136, width: 128, height: 31, launchBoost: 265 },
      { id: 'inf3-ramp-4', nodeIndex: 101, length: 132, width: 124, height: 29, launchBoost: 255 },
    ],
    pickups: [
      { id: 'inf3-money-1', kind: 'money', nodeIndex: 20, lateralOffset: -26 },
      { id: 'inf3-repair-1', kind: 'repair', nodeIndex: 44, lateralOffset: 26 },
      { id: 'inf3-money-2', kind: 'money', nodeIndex: 60, lateralOffset: -22 },
      { id: 'inf3-money-3', kind: 'money', nodeIndex: 82, lateralOffset: 26 },
      { id: 'inf3-repair-2', kind: 'repair', nodeIndex: 94, lateralOffset: -26 },
      { id: 'inf3-money-4', kind: 'money', nodeIndex: 112, lateralOffset: 22 },
      { id: 'inf3-repair-3', kind: 'repair', nodeIndex: 124, lateralOffset: -22 },
      { id: 'inf3-money-5', kind: 'money', nodeIndex: 132, lateralOffset: 22 },
    ],
    propPattern: planet.propPattern,
  });
}

function createInfernoFinalHorizon(): Track {
  const planet = getPlanetById('inferno');
  // 14 узлов -> 140 сегментов. Гранд-финал: длинный техничный контур, 4 трамплина, узкие секции 204, 8 пикапов.
  const waypoints: ControlWaypoint[] = [
    { x: 240, y: 780, width: 244, elevation: 0 },   // 0: старт/финиш
    { x: -520, y: 780, width: 242, elevation: 0 },  // 1: стартовая прямая (трамплин 1)
    { x: -1220, y: 680, width: 252, elevation: 0 }, // 2: юго-западная дуга
    { x: -1560, y: 200, width: 244, elevation: 0 }, // 3: западный прогон (трамплин 2)
    { x: -1470, y: -220, width: 208, elevation: 0 },// 4: узкий западный перелом (сглаженный)
    { x: -1320, y: -620, width: 246, elevation: 0 },// 5: северо-западная шпилька
    { x: -840, y: -880, width: 248, elevation: 0 }, // 6: верхняя скоростная прямая (трамплин 3)
    { x: -100, y: -840, width: 236, elevation: 0 }, // 7: северный перегон
    { x: 460, y: -620, width: 208, elevation: 0 },  // 8: узкая внутренняя перекладка (сглаженная)
    { x: 1120, y: -760, width: 248, elevation: 0 }, // 9: северо-восточный пик
    { x: 1540, y: -260, width: 254, elevation: 0 }, // 10: восточная дуга (трамплин 4)
    { x: 1460, y: 340, width: 244, elevation: 0 },  // 11: юго-восточный вираж
    { x: 1020, y: 720, width: 212, elevation: 0 },  // 12: узкий вход на финиш
    { x: 600, y: 780, width: 244, elevation: 0 },   // 13: финишная прямая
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
      { id: 'inf4-ramp-1', nodeIndex: 10, length: 140, width: 130, height: 32, launchBoost: 270 },
      { id: 'inf4-ramp-2', nodeIndex: 31, length: 134, width: 124, height: 30, launchBoost: 260 },
      { id: 'inf4-ramp-3', nodeIndex: 66, length: 138, width: 128, height: 32, launchBoost: 270 },
      { id: 'inf4-ramp-4', nodeIndex: 104, length: 136, width: 126, height: 30, launchBoost: 260 },
    ],
    pickups: [
      { id: 'inf4-money-1', kind: 'money', nodeIndex: 20, lateralOffset: -26 },
      { id: 'inf4-repair-1', kind: 'repair', nodeIndex: 42, lateralOffset: 18 },
      { id: 'inf4-money-2', kind: 'money', nodeIndex: 56, lateralOffset: -24 },
      { id: 'inf4-money-3', kind: 'money', nodeIndex: 78, lateralOffset: 18 },
      { id: 'inf4-repair-2', kind: 'repair', nodeIndex: 92, lateralOffset: -24 },
      { id: 'inf4-money-4', kind: 'money', nodeIndex: 112, lateralOffset: 24 },
      { id: 'inf4-repair-3', kind: 'repair', nodeIndex: 124, lateralOffset: -18 },
      { id: 'inf4-money-5', kind: 'money', nodeIndex: 132, lateralOffset: 22 },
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
    name: 'CHEM VI — Smelter Gauntlet',
    shortLabel: 'SMELTER GAUNTLET',
    create: createChemViSmelterGauntlet,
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
    name: 'DRAKONIS — Magma Gorge',
    shortLabel: 'MAGMA GORGE',
    create: createDraconisMagmaGorge,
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
    name: 'NHO — Polar Vortex',
    shortLabel: 'POLAR VORTEX',
    create: createNhoPolarVortex,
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
    name: 'INFERNO — Orbital Reactor',
    shortLabel: 'ORBITAL REACTOR',
    create: createInfernoOrbitalReactor,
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
 * Проверяет геометрические и игровые инварианты всех 16 трасс каталога:
 * - уникальные id и name;
 * - обход CW (isTrackClockwise === true);
 * - отсутствие самопересечений и наложений полотна (запас >= halfWidthA + halfWidthB + 40);
 * - ширина стартовой решётки >= 224 у узлов 0 и totalNodes - 2;
 * - 4 круга, 8 чекпоинтов, 4 стартовые позиции, >= 2 трамплинов (вне стартовой зоны);
 * - все пикапы внутри полотна (запас >= 40) и присутствуют оба типа (money и repair).
 */
export function validateAllCatalogTracks(): TrackValidationIssue[] {
  const issues: TrackValidationIssue[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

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

    if (!isTrackClockwise(track.centerline)) {
      issues.push({ trackId: track.id, reason: 'Нарушен инвариант CW (isTrackClockwise === false)' });
    }

    const n = track.centerline.length;
    if (n < 40) {
      issues.push({ trackId: track.id, reason: `Слишком мало узлов centerline: ${n}` });
      continue;
    }

    // Проверка ширины стартовой решётки
    const startW = track.centerline[0].width;
    const gridW = track.centerline[n - 2].width;
    if (startW < 224 || gridW < 224) {
      issues.push({
        trackId: track.id,
        reason: `Узкая стартовая решётка: node[0]=${startW.toFixed(1)}, node[n-2]=${gridW.toFixed(1)} (<224)`,
      });
    }

    // Проверка отсутствия самопересечений и наложений полотна
    const minIndexGap = 12;
    let worstMargin = Number.POSITIVE_INFINITY;
    let worstPair = '';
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

    // Проверка локальной плавности поворотов, отсутствия заломов и самопересечений кромок (с учётом отбойника)
    const ribbonMetrics = analyzeTrackRibbonGeometry(track.centerline, TRACK_BARRIER_OFFSET);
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

    // Проверка трамплинов (>= 2 и не перекрывают старт/решётку)
    if (track.ramps.length < 2) {
      issues.push({ trackId: track.id, reason: `Слишком мало трамплинов: ${track.ramps.length}` });
    }
    for (const ramp of track.ramps) {
      const proj = projectPointOnTrack(ramp.pos, track);
      if (proj.segmentIndex < 6 || proj.segmentIndex > n - 8) {
        issues.push({
          trackId: track.id,
          reason: `Трамплин ${ramp.id} слишком близко к старту (segment=${proj.segmentIndex}/${n})`,
        });
      }
    }

    // Проверка пикапов (оба типа + строго внутри полотна)
    const hasMoney = track.pickupSpawns.some((p) => p.kind === 'money');
    const hasRepair = track.pickupSpawns.some((p) => p.kind === 'repair');
    if (!hasMoney || !hasRepair) {
      issues.push({ trackId: track.id, reason: 'Отсутствует один из типов пикапов (money/repair)' });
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

  return issues;
}
