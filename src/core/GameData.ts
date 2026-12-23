import type {
  CarAmmo,
  CarClassId,
  CarColorId,
  CarStats,
  DifficultyLevel,
  GarageUpgrades,
  HeroDefinition,
  HeroId,
  PlanetId,
} from '../types/index.ts';

/**
 * Каталог из 4 пилотов согласно GDD (раздел 7.1).
 */
export const HEROES: readonly HeroDefinition[] = [
  {
    id: 'jake',
    name: 'JAKE BADLANDS',
    homeworld: 'XENO PRIME',
    bonuses: {
      acceleration: 1,
      topSpeed: 0,
      cornering: 1,
      jumping: 0,
      armor: 0,
    },
    accentColor: '#ff7b29',
  },
  {
    id: 'tarquin',
    name: 'TARQUIN',
    homeworld: 'AURORA',
    bonuses: {
      acceleration: 0,
      topSpeed: 1,
      cornering: 0,
      jumping: 1,
      armor: 0,
    },
    accentColor: '#38bdf8',
  },
  {
    id: 'katarina',
    name: 'KATARINA LYONS',
    homeworld: 'PANIS V',
    bonuses: {
      acceleration: 0,
      topSpeed: 0,
      cornering: 1,
      jumping: 1,
      armor: 0,
    },
    accentColor: '#f43f5e',
  },
  {
    id: 'cyberhawk',
    name: 'CYBERHAWK',
    homeworld: 'SERPENTIS',
    bonuses: {
      acceleration: 1,
      topSpeed: 0,
      cornering: 0,
      jumping: 0,
      armor: 1,
    },
    accentColor: '#a855f7',
  },
];

export const ALL_HERO_IDS: readonly HeroId[] = HEROES.map((hero) => hero.id);

export function getHeroDefinition(heroId: HeroId): HeroDefinition {
  return HEROES.find((hero) => hero.id === heroId) ?? HEROES[0];
}

export type CarTraitIconKind = 'allround' | 'turbo_ramp' | 'tracks_ice' | 'hover_antigrav';

export interface CarCatalogEntry {
  id: CarClassId;
  name: string;
  price: number;
  tagline: string;
  idealPlanetId: PlanetId;
  idealPlanetBadge: string;
  traitIcon: CarTraitIconKind;
  traitShortText: string;
  /** Рейтинги для отображения в витрине гаража (шкала 1..10 из GDD 7.2). */
  ratings: {
    topSpeed: number;
    acceleration: number;
    cornering: number;
    jumping: number;
    armor: number;
  };
  baseStats: CarStats;
}

/**
 * Каталог 4 классов машин из GDD (раздел 7.2) с привязкой к планетам и уникальными перками.
 */
export const CAR_CATALOG: readonly CarCatalogEntry[] = [
  {
    id: 'dirt_devil',
    name: 'DIRT DEVIL',
    price: 0,
    tagline: 'BALANCED MONSTER PICKUP',
    idealPlanetId: 'chem_vi',
    idealPlanetBadge: 'IDEAL FOR: CHEM VI (ASPHALT)',
    traitIcon: 'allround',
    traitShortText: 'BALANCED STARTER RIG',
    ratings: { topSpeed: 5, acceleration: 5, cornering: 5, jumping: 5, armor: 5 },
    baseStats: {
      maxSpeed: 406,
      acceleration: 515,
      turnRate: 2.75,
      lateralGrip: 3.1,
      jumpImpulse: 278,
      maxHp: 100,
      mass: 1.0,
      bumpDamping: 0,
      iceGripBonus: 0,
      rampBoostMultiplier: 1.0,
      hoverSmoothness: 0,
      turnSpeedRetention: 0,
    },
  },
  {
    id: 'marauder',
    name: 'MARAUDER',
    price: 14000,
    tagline: 'FAST AGILE DUNE BUGGY',
    idealPlanetId: 'draconis',
    idealPlanetBadge: 'IDEAL FOR: DRAKONIS (RAMPS)',
    traitIcon: 'turbo_ramp',
    traitShortText: '+15% RAMP LAUNCH & ACCEL',
    ratings: { topSpeed: 7, acceleration: 7, cornering: 7, jumping: 6, armor: 6 },
    baseStats: {
      maxSpeed: 438,
      acceleration: 575,
      turnRate: 3.05,
      lateralGrip: 3.55,
      jumpImpulse: 302,
      maxHp: 115,
      mass: 0.92,
      bumpDamping: 0,
      iceGripBonus: 0,
      rampBoostMultiplier: 1.15,
      hoverSmoothness: 0,
      turnSpeedRetention: 0.12,
    },
  },
  {
    id: 'battle_trak',
    name: 'BATTLE TRAK',
    price: 26000,
    tagline: 'HEAVY ARMORED RAM TANK',
    idealPlanetId: 'nho',
    idealPlanetBadge: 'IDEAL FOR: NHO (ICE)',
    traitIcon: 'tracks_ice',
    traitShortText: 'TRACKS: HIGH ICE GRIP',
    ratings: { topSpeed: 6, acceleration: 6, cornering: 6, jumping: 5, armor: 9 },
    baseStats: {
      maxSpeed: 422,
      acceleration: 545,
      turnRate: 2.72,
      lateralGrip: 3.45,
      jumpImpulse: 278,
      maxHp: 165,
      mass: 1.6,
      bumpDamping: 0,
      iceGripBonus: 0.75,
      rampBoostMultiplier: 1.0,
      hoverSmoothness: 0.15,
      turnSpeedRetention: 0.1,
    },
  },
  {
    id: 'air_blade',
    name: 'AIR BLADE',
    price: 42000,
    tagline: 'FUTURISTIC HOVER RACER',
    idealPlanetId: 'inferno',
    idealPlanetBadge: 'IDEAL FOR: INFERNO (HOVER)',
    traitIcon: 'hover_antigrav',
    traitShortText: 'HOVER: IGNORES BUMPS',
    ratings: { topSpeed: 9, acceleration: 8, cornering: 8, jumping: 8, armor: 8 },
    baseStats: {
      maxSpeed: 462,
      acceleration: 600,
      turnRate: 3.22,
      lateralGrip: 3.95,
      jumpImpulse: 320,
      maxHp: 145,
      mass: 1.15,
      bumpDamping: 0,
      iceGripBonus: 0.25,
      rampBoostMultiplier: 1.08,
      hoverSmoothness: 1.0,
      turnSpeedRetention: 0.35,
    },
  },
];

export const ALL_CAR_CLASSES: readonly CarClassId[] = CAR_CATALOG.map((car) => car.id);

/**
 * Порядок классов машин по планетам карьеры (0: CHEM VI → 1: DRAKONIS → 2: NHO → 3: INFERNO).
 */
export const PLANET_CAR_ORDER: readonly CarClassId[] = [
  'dirt_devil',
  'marauder',
  'battle_trak',
  'air_blade',
];

export const ALL_CAR_COLORS: readonly CarColorId[] = [
  'red',
  'blue',
  'yellow',
  'green',
  'dark',
];

export function getCarCatalogEntry(classId: CarClassId): CarCatalogEntry {
  return CAR_CATALOG.find((entry) => entry.id === classId) ?? CAR_CATALOG[0];
}

export type UpgradeKey = keyof GarageUpgrades;

export interface UpgradeConfigItem {
  key: UpgradeKey;
  label: string;
  shortLabel: string;
  baseCost: number;
  stepCost: number;
  minLevel: number;
  maxLevel: number;
  /** Приросты характеристик за каждый уровень апгрейда сверх 1-го. */
  bonusesPerLevel: {
    maxSpeed?: number;
    acceleration?: number;
    turnRate?: number;
    lateralGrip?: number;
    jumpImpulse?: number;
    bumpDamping?: number;
    maxHp?: number;
  };
}

export const UPGRADE_MIN_LEVEL = 1;
export const UPGRADE_MAX_LEVEL = 5;

/**
 * Конфигурация апгрейдов гаража уровней 1..5 согласно GDD (раздел 7.3).
 */
export const UPGRADE_CONFIG: Record<UpgradeKey, UpgradeConfigItem> = {
  engine: {
    key: 'engine',
    label: 'ENGINE',
    shortLabel: 'ENG',
    baseCost: 2500,
    stepCost: 1500,
    minLevel: UPGRADE_MIN_LEVEL,
    maxLevel: UPGRADE_MAX_LEVEL,
    bonusesPerLevel: {
      maxSpeed: 22,
      acceleration: 48,
    },
  },
  tires: {
    key: 'tires',
    label: 'TIRES',
    shortLabel: 'TIRE',
    baseCost: 1500,
    stepCost: 1000,
    minLevel: UPGRADE_MIN_LEVEL,
    maxLevel: UPGRADE_MAX_LEVEL,
    bonusesPerLevel: {
      lateralGrip: 0.55,
      turnRate: 0.16,
    },
  },
  suspension: {
    key: 'suspension',
    label: 'SPRINGS',
    shortLabel: 'SPRG',
    baseCost: 1200,
    stepCost: 900,
    minLevel: UPGRADE_MIN_LEVEL,
    maxLevel: UPGRADE_MAX_LEVEL,
    bonusesPerLevel: {
      jumpImpulse: 32,
      bumpDamping: 0.16,
    },
  },
  armor: {
    key: 'armor',
    label: 'ARMOR',
    shortLabel: 'ARMR',
    baseCost: 2000,
    stepCost: 1200,
    minLevel: UPGRADE_MIN_LEVEL,
    maxLevel: UPGRADE_MAX_LEVEL,
    bonusesPerLevel: {
      maxHp: 20,
    },
  },
};

export const UPGRADE_ORDER: readonly UpgradeKey[] = [
  'engine',
  'tires',
  'suspension',
  'armor',
];

/**
 * Стоимость повышения апгрейда с currentLevel до currentLevel + 1.
 * Возвращает null, если достигнут максимальный уровень (5).
 */
export function getUpgradeCost(key: UpgradeKey, currentLevel: number): number | null {
  const cfg = UPGRADE_CONFIG[key];
  if (currentLevel >= cfg.maxLevel) {
    return null;
  }
  const stepsBought = Math.max(0, currentLevel - cfg.minLevel);
  return cfg.baseCost + stepsBought * cfg.stepCost;
}

export type AmmoKey = keyof CarAmmo;

export interface AmmoShopItem {
  key: AmmoKey;
  label: string;
  cost: number;
  packSize: number;
  baseMinimum: number;
  maxLimit: number;
}

export const AMMO_MAX_LIMIT = 7;

export const BASE_RACE_AMMO: CarAmmo = {
  missiles: 3,
  mines: 2,
  nitro: 2,
  jumps: 2,
};

/**
 * Конфигурация пополнения боезапаса в гараже (GDD, раздел 7.3).
 */
export const AMMO_SHOP_CONFIG: Record<AmmoKey, AmmoShopItem> = {
  missiles: {
    key: 'missiles',
    label: 'MISSILES',
    cost: 1000,
    packSize: 2,
    baseMinimum: BASE_RACE_AMMO.missiles,
    maxLimit: AMMO_MAX_LIMIT,
  },
  mines: {
    key: 'mines',
    label: 'MINES',
    cost: 800,
    packSize: 2,
    baseMinimum: BASE_RACE_AMMO.mines,
    maxLimit: AMMO_MAX_LIMIT,
  },
  nitro: {
    key: 'nitro',
    label: 'NITRO',
    cost: 900,
    packSize: 2,
    baseMinimum: BASE_RACE_AMMO.nitro,
    maxLimit: AMMO_MAX_LIMIT,
  },
  jumps: {
    key: 'jumps',
    label: 'JUMPS',
    cost: 700,
    packSize: 2,
    baseMinimum: BASE_RACE_AMMO.jumps,
    maxLimit: AMMO_MAX_LIMIT,
  },
};

export const AMMO_ORDER: readonly AmmoKey[] = [
  'missiles',
  'mines',
  'nitro',
  'jumps',
];

/**
 * Консолидированная таблица призовых и очков дивизиона (GDD, раздел 7.4).
 * Используется в RaceProgress.ts и экономике гаража как единый источник правды.
 */
export const RACE_PRIZE_TABLE = {
  prizeByRank: {
    1: 4000,
    2: 2500,
    3: 1500,
    4: 800,
  } as Record<1 | 2 | 3 | 4, number>,
  scoreByRank: {
    1: 400,
    2: 250,
    3: 150,
    4: 50,
  } as Record<1 | 2 | 3 | 4, number>,
  moneyPickupBonus: 500,
  killBonus: 500,
} as const;

/**
 * Прибавки к физическим статам за каждый +1 пассивный бонус пилота.
 */
export const HERO_BONUS_DELTAS = {
  topSpeed: 16,
  acceleration: 38,
  corneringGrip: 0.45,
  corneringTurn: 0.14,
  jumping: 26,
  jumpingBumpDamping: 0.08,
  armorHp: 20,
} as const;

export type BotMineReactionMode = 'low' | 'jump' | 'evade_or_jump';

export interface DifficultyPreset {
  id: DifficultyLevel;
  label: string;
  description: string;
  accentColor: string;
  botSpeedScale: number;         // множитель скорости и разгона ботов
  botGripScale: number;          // множитель сцепления/поворачиваемости ботов
  corneringPrecision: number;    // точность оценки кривизны и раннего торможения
  weaponAggression: number;      // частота стрельбы ракетами и сброса мин
  mineReaction: BotMineReactionMode;
  rubberbandMaxBoost: number;    // макс. доп. ускорение отстающих ботов (0..0.08)
  rubberbandMaxSlowdown: number; // макс. притормаживание уехавших лидеров (0..0.06)
  rewardMultiplier: number;      // множитель prizeMoney и scoreEarned
}

export const DIFFICULTY_ORDER: readonly DifficultyLevel[] = ['easy', 'normal', 'hard'];

/**
 * Единая таблица пресетов сложности (EASY / NORMAL / HARD) для одиночной карьеры.
 */
export const DIFFICULTY_CONFIG: Record<DifficultyLevel, DifficultyPreset> = {
  easy: {
    id: 'easy',
    label: 'EASY',
    description: 'RELAXED BOTS • STANDARD REWARDS',
    accentColor: '#4ade80',
    botSpeedScale: 0.86,
    botGripScale: 0.94,
    corneringPrecision: 0.78,
    weaponAggression: 0.60,
    mineReaction: 'low',
    rubberbandMaxBoost: 0.00,
    rubberbandMaxSlowdown: 0.06,
    rewardMultiplier: 1.00,
  },
  normal: {
    id: 'normal',
    label: 'NORMAL',
    description: 'BALANCED CHALLENGE • STANDARD REWARDS',
    accentColor: '#fbbf24',
    botSpeedScale: 0.96,
    botGripScale: 1.00,
    corneringPrecision: 0.96,
    weaponAggression: 1.00,
    mineReaction: 'jump',
    rubberbandMaxBoost: 0.05,
    rubberbandMaxSlowdown: 0.04,
    rewardMultiplier: 1.00,
  },
  hard: {
    id: 'hard',
    label: 'HARD',
    description: 'SMART AGGRESSIVE BOTS • +25% $ & SCORE',
    accentColor: '#f87171',
    botSpeedScale: 1.03,
    botGripScale: 1.08,
    corneringPrecision: 1.15,
    weaponAggression: 1.45,
    mineReaction: 'evade_or_jump',
    rubberbandMaxBoost: 0.08,
    rubberbandMaxSlowdown: 0.00,
    rewardMultiplier: 1.25,
  },
};

export function getDifficultyPreset(level?: DifficultyLevel): DifficultyPreset {
  if (level && level in DIFFICULTY_CONFIG) {
    return DIFFICULTY_CONFIG[level];
  }
  return DIFFICULTY_CONFIG.normal;
}
