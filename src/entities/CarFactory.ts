import type {
  Car,
  CarAmmo,
  CarClassId,
  CarColorId,
  CarStats,
  DifficultyLevel,
  GarageUpgrades,
  HeroId,
  PlayerProfile,
  Track,
} from '../types/index.ts';
import {
  getCarCatalogEntry,
  getDifficultyPreset,
  PLANET_CAR_ORDER,
  UPGRADE_MAX_LEVEL,
  UPGRADE_MIN_LEVEL,
} from '../core/GameData.ts';
import { calculateCarStats } from '../core/StatCalculator.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';

export interface CarColorPalette {
  bodyTop: string;
  bodySide: string;
  bodyDark: string;
  accent: string;
  cabinGlass: string;
  minimapDot: string;
}

/**
 * Цветовые схемы кузова для 5 доступных вариантов окраски из GDD.
 */
export const CAR_COLOR_PALETTES: Record<CarColorId, CarColorPalette> = {
  red: {
    bodyTop: '#e63946',
    bodySide: '#b5232e',
    bodyDark: '#7a151d',
    accent: '#ffb703',
    cabinGlass: '#64d2ff',
    minimapDot: '#ff4d5a',
  },
  blue: {
    bodyTop: '#2a7fff',
    bodySide: '#1c56b8',
    bodyDark: '#123675',
    accent: '#ffd166',
    cabinGlass: '#9ef0ff',
    minimapDot: '#4ea1ff',
  },
  yellow: {
    bodyTop: '#f4c430',
    bodySide: '#c99714',
    bodyDark: '#876207',
    accent: '#ef476f',
    cabinGlass: '#72efdd',
    minimapDot: '#ffd94a',
  },
  green: {
    bodyTop: '#38b000',
    bodySide: '#277d00',
    bodyDark: '#174f00',
    accent: '#ffbe0b',
    cabinGlass: '#90e0ef',
    minimapDot: '#4ee635',
  },
  dark: {
    bodyTop: '#6c5ce7',
    bodySide: '#4a3da8',
    bodyDark: '#2e266b',
    accent: '#00f5d4',
    cabinGlass: '#ff70a6',
    minimapDot: '#a78bfa',
  },
};

/**
 * Базовые характеристики для всех 4 классов машин — единый источник правды из CAR_CATALOG (GameData.ts).
 */
export const CAR_CLASS_STATS: Record<CarClassId, CarStats> = {
  dirt_devil: { ...getCarCatalogEntry('dirt_devil').baseStats },
  marauder: { ...getCarCatalogEntry('marauder').baseStats },
  battle_trak: { ...getCarCatalogEntry('battle_trak').baseStats },
  air_blade: { ...getCarCatalogEntry('air_blade').baseStats },
};

/**
 * Базовые характеристики стартовой машины Dirt Devil (совместимость с предыдущими модулями).
 */
export const DIRT_DEVIL_BASE_STATS: CarStats = CAR_CLASS_STATS.dirt_devil;

export const BASE_RACE_AMMO: CarAmmo = {
  missiles: 3,
  mines: 2,
  nitro: 2,
  jumps: 2,
};

const HERO_DISPLAY_NAMES: Record<HeroId, string> = {
  jake: 'JAKE',
  tarquin: 'TARQUIN',
  katarina: 'KATARINA',
  cyberhawk: 'CYBERHAWK',
};

const ALL_CAR_COLORS: readonly CarColorId[] = [
  'red',
  'blue',
  'yellow',
  'green',
  'dark',
];

const ALL_HERO_IDS: readonly HeroId[] = [
  'jake',
  'tarquin',
  'katarina',
  'cyberhawk',
];

const BOT_SLOT_SPEED_OFFSETS: readonly [number, number, number] = [0.02, 0, -0.02];

type UpgradeTuple = readonly [number, number, number, number];

/**
 * Таблицы карьерной прокачки узлов [engine, tires, suspension, armor]
 * по сложности, номеру гонки на планете (0..3) и роли бота (0 = лидер, 1 = середняк, 2 = аутсайдер).
 */
const BOT_UPGRADE_TABLES: Record<
  DifficultyLevel,
  readonly [
    readonly [UpgradeTuple, UpgradeTuple, UpgradeTuple],
    readonly [UpgradeTuple, UpgradeTuple, UpgradeTuple],
    readonly [UpgradeTuple, UpgradeTuple, UpgradeTuple],
    readonly [UpgradeTuple, UpgradeTuple, UpgradeTuple],
  ]
> = {
  easy: [
    [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]],
    [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]],
    [[2, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]],
    [[2, 2, 1, 1], [2, 1, 1, 1], [1, 1, 1, 1]],
  ],
  normal: [
    [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]],
    [[2, 2, 1, 1], [2, 1, 1, 1], [1, 1, 1, 1]],
    [[2, 2, 2, 2], [2, 2, 1, 1], [2, 1, 1, 1]],
    [[3, 3, 2, 2], [3, 2, 2, 1], [2, 2, 1, 1]],
  ],
  hard: [
    [[2, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]],
    [[2, 2, 2, 2], [2, 2, 1, 1], [2, 1, 1, 1]],
    [[3, 3, 2, 2], [3, 2, 2, 2], [2, 2, 2, 1]],
    [[4, 4, 3, 3], [3, 3, 3, 2], [3, 3, 2, 2]],
  ],
};

export interface BotCareerLoadout {
  classId: CarClassId;
  upgrades: GarageUpgrades;
}

function clampCareerIndex(value: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(3, Math.round(value))) as 0 | 1 | 2 | 3;
}

function clampUpgradeLevel(level: number): number {
  return Math.max(UPGRADE_MIN_LEVEL, Math.min(UPGRADE_MAX_LEVEL, Math.round(level)));
}

/**
 * Детерминированно подбирает класс машины и уровни апгрейдов (1..5) для ИИ-бота
 * в соответствии с текущей планетой (0..3), номером гонки на планете (0..3),
 * сложностью карьеры и ролью бота (0 = лидер/ас, 1 = середняк, 2 = аутсайдер).
 */
export function buildBotCareerLoadout(
  botSlot: 0 | 1 | 2,
  planetIndex: number,
  raceIndex: number,
  difficulty: DifficultyLevel,
): BotCareerLoadout {
  const planet = clampCareerIndex(planetIndex);
  const race = clampCareerIndex(raceIndex);

  let classId: CarClassId = PLANET_CAR_ORDER[planet] ?? 'dirt_devil';
  let isEarlyNextPlanetCar = false;
  let isPreviousPlanetCar = false;

  if (planet === 1) {
    // DRAKONIS: в 1-й гонке на EASY аутсайдер ещё доезжает на прокачанном Dirt Devil;
    // в финале планеты на HARD лидер может досрочно пересесть на стоковый Battle Trak
    if (race === 0 && difficulty === 'easy' && botSlot === 2) {
      classId = 'dirt_devil';
      isPreviousPlanetCar = true;
    } else if (race === 3 && difficulty === 'hard' && botSlot === 0) {
      classId = 'battle_trak';
      isEarlyNextPlanetCar = true;
    }
  } else if (planet === 2) {
    // NHO (лёд): в 1-й гонке на EASY аутсайдер ещё на Marauder;
    // к концу планеты на NORMAL (гонка 4) и HARD (гонки 3-4) лидер пересаживается на стоковый Air Blade
    if (race === 0 && difficulty === 'easy' && botSlot === 2) {
      classId = 'marauder';
      isPreviousPlanetCar = true;
    } else if (
      botSlot === 0 &&
      ((difficulty === 'normal' && race === 3) || (difficulty === 'hard' && race >= 2))
    ) {
      classId = 'air_blade';
      isEarlyNextPlanetCar = true;
    }
  } else if (planet === 3) {
    // INFERNO: в 1-й гонке на EASY/NORMAL аутсайдер ещё на прокачанном Battle Trak
    if (race === 0 && (difficulty === 'easy' || difficulty === 'normal') && botSlot === 2) {
      classId = 'battle_trak';
      isPreviousPlanetCar = true;
    }
  }

  // Если бот только что досрочно купил машину следующей планеты — её узлы стоковые (1/1/1/1)
  if (isEarlyNextPlanetCar) {
    return {
      classId,
      upgrades: { engine: 1, tires: 1, suspension: 1, armor: 1 },
    };
  }

  // Если аутсайдер остался на машине предыдущей планеты — она уже хорошо прокачана (3/3/2/2)
  if (isPreviousPlanetCar) {
    return {
      classId,
      upgrades: { engine: 3, tires: 3, suspension: 2, armor: 2 },
    };
  }

  const baseTuple = BOT_UPGRADE_TABLES[difficulty][race][botSlot];
  let [engine, tires, suspension, armor] = baseTuple;

  // На EASY в гонке 2 на планетах 3-4 лидер получает +1 к двигателю (2/1/1/1)
  if (difficulty === 'easy' && race === 1 && botSlot === 0 && planet >= 2) {
    engine = 2;
  }

  // На финальной планете INFERNO в гонках 2..4 добавляем +1 к апгрейдам (clamp <= 5)
  const infernoBonus = planet === 3 && race >= 1 ? 1 : 0;

  return {
    classId,
    upgrades: {
      engine: clampUpgradeLevel(engine + infernoBonus),
      tires: clampUpgradeLevel(tires + infernoBonus),
      suspension: clampUpgradeLevel(suspension + infernoBonus),
      armor: clampUpgradeLevel(armor + infernoBonus),
    },
  };
}

export interface CreateCarOptions {
  id?: string;
  name?: string;
  isPlayer?: boolean;
  heroId?: HeroId;
  classId?: CarClassId;
  color?: CarColorId;
  gridIndex?: number;
  ammo?: Partial<CarAmmo>;
  statScale?: number;
  gripScale?: number;
  statsOverride?: CarStats;
}

/**
 * Создаёт машину любого из 4 классов и 5 цветов на заданной позиции стартовой решётки.
 */
export function createCar(track: Track, options: CreateCarOptions = {}): Car {
  const gridIndex = options.gridIndex ?? 0;
  const spawn = track.startGrid[gridIndex % track.startGrid.length] ?? {
    pos: { x: 0, y: 0 },
    angle: 0,
  };

  const heroId: HeroId = options.heroId ?? 'jake';
  const classId: CarClassId = options.classId ?? 'dirt_devil';
  const color: CarColorId = options.color ?? 'red';
  const scale = options.statScale ?? 1;
  const gripScale = options.gripScale ?? 1;

  const baseStats = options.statsOverride ?? CAR_CLASS_STATS[classId];
  const hasScale = scale !== 1 || gripScale !== 1;
  const stats: CarStats = hasScale
    ? {
        maxSpeed: Math.round(baseStats.maxSpeed * scale),
        acceleration: Math.round(baseStats.acceleration * scale),
        turnRate: Number((baseStats.turnRate * gripScale).toFixed(3)),
        lateralGrip: Number((baseStats.lateralGrip * gripScale).toFixed(3)),
        jumpImpulse: baseStats.jumpImpulse,
        maxHp: baseStats.maxHp,
        mass: baseStats.mass,
        bumpDamping: baseStats.bumpDamping ?? 0,
        iceGripBonus: baseStats.iceGripBonus ?? 0,
        rampBoostMultiplier: baseStats.rampBoostMultiplier ?? 1,
        hoverSmoothness: baseStats.hoverSmoothness ?? 0,
        turnSpeedRetention: baseStats.turnSpeedRetention ?? 0,
      }
    : { ...baseStats };

  const ammo: CarAmmo = {
    missiles: Math.max(BASE_RACE_AMMO.missiles, options.ammo?.missiles ?? BASE_RACE_AMMO.missiles),
    mines: Math.max(BASE_RACE_AMMO.mines, options.ammo?.mines ?? BASE_RACE_AMMO.mines),
    nitro: Math.max(BASE_RACE_AMMO.nitro, options.ammo?.nitro ?? BASE_RACE_AMMO.nitro),
    jumps: Math.max(BASE_RACE_AMMO.jumps, options.ammo?.jumps ?? BASE_RACE_AMMO.jumps),
  };

  const startProj = projectPointOnTrack(spawn.pos, track);
  const startZ = startProj.groundZ;

  return {
    id: options.id ?? (options.isPlayer === false ? `bot-${gridIndex}` : 'player-1'),
    name: options.name ?? HERO_DISPLAY_NAMES[heroId],
    isPlayer: options.isPlayer ?? true,
    heroId,
    classId,
    color,

    pos: { x: spawn.pos.x, y: spawn.pos.y, z: startZ },
    vel: { x: 0, y: 0, z: 0 },
    angle: spawn.angle,
    pitch: 0,
    groundZ: startZ,
    isAirborne: false,

    stats,
    ammo,
    hp: stats.maxHp,
    maxHp: stats.maxHp,

    nitroTimer: 0,
    fireCooldown: 0,
    mineCooldown: 0,
    invulnerableTimer: 0,
    respawnTimer: 0,
    isDestroyed: false,

    lap: 1,
    nextCheckpointIndex: 1,
    trackSegmentIndex: startProj.segmentIndex,
    crestCooldown: 0,
    raceProgress: 0,
    rank: Math.min(4, Math.max(1, gridIndex + 1)) as 1 | 2 | 3 | 4,
    finished: false,
    finishTime: null,

    moneyCollected: 0,
    kills: 0,
  };
}

/**
 * Создаёт стартовую машину игрока (обратная совместимость с предыдущими задачами).
 */
export function createPlayerCar(track: Track, options: CreateCarOptions = {}): Car {
  return createCar(track, { ...options, isPlayer: true });
}

/**
 * Создаёт полный состав заезда из 4 машин (1 игрок + 3 ИИ-бота) на стартовой решётке.
 * Все 4 участника гарантированно имеют разные цвета окраски и имена пилотов,
 * а классы машин и апгрейды ботов следуют честной карьерной прогрессии планеты и сложности.
 */
export function createRaceCars(
  track: Track,
  profile: PlayerProfile,
  playerStatsOverride?: CarStats,
  playerAmmoOverride?: CarAmmo,
  _botSkill?: number,
  difficulty?: DifficultyLevel,
): Car[] {
  const playerClass = profile.activeCar;
  const playerColor = profile.carColor;
  const playerHero = profile.heroId;

  const botColors = ALL_CAR_COLORS.filter((clr) => clr !== playerColor);
  const botHeroes = ALL_HERO_IDS.filter((hero) => hero !== playerHero);

  // Случайно перемешиваем 4 позиции в стартовом ряду (алгоритм Фишера — Йетса),
  // чтобы игрок и боты каждый заезд начинали со случайного места в шеренге
  const shuffledGridIndices = [0, 1, 2, 3];
  for (let i = shuffledGridIndices.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffledGridIndices[i];
    shuffledGridIndices[i] = shuffledGridIndices[j];
    shuffledGridIndices[j] = tmp;
  }

  const playerCar = createCar(track, {
    id: 'player-1',
    isPlayer: true,
    heroId: playerHero,
    classId: playerClass,
    color: playerColor,
    gridIndex: shuffledGridIndices[0],
    ammo: playerAmmoOverride ?? profile.ammoStock,
    statsOverride: playerStatsOverride,
  });

  // Карьерная прогрессия классов, апгрейдов и честных множителей сложности (без лишнего planetBonus)
  const preset = getDifficultyPreset(difficulty ?? profile.difficulty);
  const planetIndex = clampCareerIndex(profile.progress.planetIndex);
  const raceIndex = clampCareerIndex(profile.progress.racesRun);

  // Стартовый боезапас ботов: на HARD расширенный (+1 ракета, +1 мина, +1 нитро, +1 прыжок)
  const botAmmo: CarAmmo =
    preset.id === 'hard'
      ? { missiles: 4, mines: 3, nitro: 3, jumps: 3 }
      : { ...BASE_RACE_AMMO };

  const botSlots: readonly (0 | 1 | 2)[] = [0, 1, 2];
  const bots: Car[] = botSlots.map((slot) => {
    const loadout = buildBotCareerLoadout(slot, planetIndex, raceIndex, preset.id);
    // Передаём heroId = undefined, чтобы сила бота прозрачно определялась классом, апгрейдами и сложностью
    const botBaseStats = calculateCarStats(loadout.classId, loadout.upgrades);
    const botSpeedScale = Math.max(
      0.75,
      Math.min(1.2, preset.botSpeedScale + BOT_SLOT_SPEED_OFFSETS[slot]),
    );

    return createCar(track, {
      id: `bot-${slot + 1}`,
      isPlayer: false,
      heroId: botHeroes[slot % botHeroes.length],
      classId: loadout.classId,
      color: botColors[slot % botColors.length],
      gridIndex: shuffledGridIndices[slot + 1],
      ammo: botAmmo,
      statsOverride: botBaseStats,
      statScale: botSpeedScale,
      gripScale: preset.botGripScale,
    });
  });

  // Игрок всегда первый в массиве для удобного доступа (cars[0])
  return [playerCar, ...bots];
}
