import type {
  Car,
  CarAmmo,
  CarClassId,
  CarColorId,
  CarStats,
  DifficultyLevel,
  HeroId,
  PlayerProfile,
  Track,
} from '../types/index.ts';
import { getCarCatalogEntry, getDifficultyPreset } from '../core/GameData.ts';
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

const ALL_CAR_CLASSES: readonly CarClassId[] = [
  'dirt_devil',
  'marauder',
  'battle_trak',
  'air_blade',
];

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
  const stats: CarStats = options.statsOverride
    ? { ...options.statsOverride }
    : {
        maxSpeed: Math.round(baseStats.maxSpeed * scale),
        acceleration: Math.round(baseStats.acceleration * scale),
        turnRate: baseStats.turnRate * gripScale,
        lateralGrip: baseStats.lateralGrip * gripScale,
        jumpImpulse: baseStats.jumpImpulse,
        maxHp: baseStats.maxHp,
        mass: baseStats.mass,
        bumpDamping: baseStats.bumpDamping ?? 0,
        iceGripBonus: baseStats.iceGripBonus ?? 0,
        rampBoostMultiplier: baseStats.rampBoostMultiplier ?? 1,
        hoverSmoothness: baseStats.hoverSmoothness ?? 0,
        turnSpeedRetention: baseStats.turnSpeedRetention ?? 0,
      };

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
 * Все 4 участника имеют разные силуэты (классы машин), цвета и имена пилотов.
 */
export function createRaceCars(
  track: Track,
  profile: PlayerProfile,
  playerStatsOverride?: CarStats,
  playerAmmoOverride?: CarAmmo,
  botSkill?: number,
  difficulty?: DifficultyLevel,
): Car[] {
  const playerClass = profile.activeCar;
  const playerColor = profile.carColor;
  const playerHero = profile.heroId;

  const botClasses = ALL_CAR_CLASSES.filter((cls) => cls !== playerClass);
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

  // Честное масштабирование темпа и сцепления ботов с 1-й планеты по выбранному пресету сложности
  const preset = getDifficultyPreset(difficulty ?? profile.difficulty);
  const effectiveSkill =
    typeof botSkill === 'number' && Number.isFinite(botSkill)
      ? botSkill
      : profile.progress.division === 'A'
        ? 0.95
        : 0.7;
  // Прогресс планеты: 0.0 на CHEM VI (effectiveSkill = 0.70) → 1.0 на INFERNO (effectiveSkill = 1.05)
  const planetProgress = Math.max(0, Math.min(1, (effectiveSkill - 0.7) / 0.35));
  const planetBonus =
    preset.id === 'hard' ? 0.1 : preset.id === 'easy' ? 0.08 : 0.09;
  const baseBotSpeedScale = Math.max(
    0.8,
    Math.min(1.18, preset.botSpeedScale + planetProgress * planetBonus),
  );
  const botScales = [
    Math.min(1.18, baseBotSpeedScale + 0.025),
    baseBotSpeedScale,
    Math.max(0.8, baseBotSpeedScale - 0.025),
  ];

  // Стартовый боезапас ботов: на HARD расширенный (+1 ракета, +1 мина, +1 нитро, +1 прыжок)
  const botAmmo: CarAmmo =
    preset.id === 'hard'
      ? { missiles: 4, mines: 3, nitro: 3, jumps: 3 }
      : { ...BASE_RACE_AMMO };

  const bots: Car[] = [0, 1, 2].map((idx) =>
    createCar(track, {
      id: `bot-${idx + 1}`,
      isPlayer: false,
      heroId: botHeroes[idx % botHeroes.length],
      classId: botClasses[idx % botClasses.length],
      color: botColors[idx % botColors.length],
      gridIndex: shuffledGridIndices[idx + 1],
      ammo: botAmmo,
      statScale: botScales[idx],
      gripScale: preset.botGripScale,
    }),
  );

  // Игрок всегда первый в массиве для удобного доступа (cars[0])
  return [playerCar, ...bots];
}
