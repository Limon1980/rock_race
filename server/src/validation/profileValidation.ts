import type {
  CarAmmo,
  CarClassId,
  CarColorId,
  CareerStats,
  DifficultyLevel,
  DivisionProgress,
  GarageUpgrades,
  HeroId,
  PlayerProfile,
} from '../../../src/types/index.ts';
import {
  ALL_CAR_CLASSES,
  ALL_CAR_COLORS,
  ALL_HERO_IDS,
  AMMO_MAX_LIMIT,
  BASE_RACE_AMMO,
  DIFFICULTY_ORDER,
  UPGRADE_MAX_LEVEL,
  UPGRADE_MIN_LEVEL,
} from '../../../src/core/GameData.ts';
import { getPlanetByIndex } from '../../../src/tracks/planets.ts';

export const PROFILE_VERSION = 1;
export const NICKNAME_MIN_LENGTH = 3;
export const NICKNAME_MAX_LENGTH = 16;

const NICKNAME_PATTERN = /^[A-Za-zА-Яа-яЁё0-9 _-]{3,16}$/;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/i;

export type NicknameValidationResult =
  | { ok: true; nickname: string }
  | { ok: false; message: string };

/**
 * Проверяет и нормализует никнейм игрока:
 * длина 3..16 символов, латиница/кириллица/цифры/пробел/_/-, без двойных пробелов.
 */
export function validateNickname(raw: unknown): NicknameValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Никнейм должен быть строкой' };
  }

  const trimmed = raw.trim();
  if (trimmed.length < NICKNAME_MIN_LENGTH || trimmed.length > NICKNAME_MAX_LENGTH) {
    return {
      ok: false,
      message: `Длина никнейма должна быть от ${NICKNAME_MIN_LENGTH} до ${NICKNAME_MAX_LENGTH} символов`,
    };
  }

  if (trimmed.includes('  ')) {
    return { ok: false, message: 'Никнейм не должен содержать двойные пробелы' };
  }

  if (!NICKNAME_PATTERN.test(trimmed)) {
    return {
      ok: false,
      message: 'Допустимы только латиница, кириллица, цифры, пробел, "_" и "-"',
    };
  }

  return { ok: true, nickname: trimmed };
}

/**
 * Проверяет формат токена авторизации (ровно 64 hex-символа).
 */
export function isValidToken(raw: unknown): raw is string {
  return typeof raw === 'string' && TOKEN_PATTERN.test(raw);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function isHeroId(value: unknown): value is HeroId {
  return typeof value === 'string' && (ALL_HERO_IDS as readonly string[]).includes(value);
}

export function isCarClassId(value: unknown): value is CarClassId {
  return typeof value === 'string' && (ALL_CAR_CLASSES as readonly string[]).includes(value);
}

export function isCarColorId(value: unknown): value is CarColorId {
  return typeof value === 'string' && (ALL_CAR_COLORS as readonly string[]).includes(value);
}

export function isDifficultyLevel(value: unknown): value is DifficultyLevel {
  return typeof value === 'string' && (DIFFICULTY_ORDER as readonly string[]).includes(value);
}

export function sanitizeDifficulty(raw: unknown): DifficultyLevel {
  return isDifficultyLevel(raw) ? raw : 'normal';
}

export function createDefaultUpgrades(): GarageUpgrades {
  return {
    engine: UPGRADE_MIN_LEVEL,
    tires: UPGRADE_MIN_LEVEL,
    suspension: UPGRADE_MIN_LEVEL,
    armor: UPGRADE_MIN_LEVEL,
  };
}

export function createDefaultCareerStats(): CareerStats {
  return {
    totalScore: 0,
    totalMoneyEarned: 0,
    totalKills: 0,
    totalRaces: 0,
    totalWins: 0,
  };
}

/**
 * Создаёт чистый стартовый профиль игрока на сервере (без обращений к window/DOM).
 */
export function createDefaultServerProfile(
  heroId: HeroId = 'jake',
  difficulty: DifficultyLevel = 'normal',
): PlayerProfile {
  const validHero: HeroId = isHeroId(heroId) ? heroId : 'jake';
  const validDifficulty: DifficultyLevel = sanitizeDifficulty(difficulty);
  const startPlanet = getPlanetByIndex(0);
  return {
    version: PROFILE_VERSION,
    heroId: validHero,
    money: 0,
    ownedCars: ['dirt_devil'],
    activeCar: 'dirt_devil',
    carColor: 'red',
    upgradesByCar: {
      dirt_devil: createDefaultUpgrades(),
      marauder: createDefaultUpgrades(),
      battle_trak: createDefaultUpgrades(),
      air_blade: createDefaultUpgrades(),
    },
    ammoStock: {
      missiles: BASE_RACE_AMMO.missiles,
      mines: BASE_RACE_AMMO.mines,
      nitro: BASE_RACE_AMMO.nitro,
      jumps: BASE_RACE_AMMO.jumps,
    },
    progress: {
      planetIndex: startPlanet.index,
      planetName: startPlanet.name,
      division: startPlanet.division,
      racesRun: 0,
      racesTotal: 4,
      score: 0,
      scoreNeeded: startPlanet.scoreNeeded,
    },
    careerStats: createDefaultCareerStats(),
    difficulty: validDifficulty,
    soundMuted: false,
  };
}

export function sanitizeOwnedCars(raw: unknown): CarClassId[] {
  const ownedSet = new Set<CarClassId>(['dirt_devil']);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isCarClassId(item)) {
        ownedSet.add(item);
      }
    }
  }
  return Array.from(ownedSet);
}

export function sanitizeUpgrades(raw: unknown): GarageUpgrades {
  if (!isRecord(raw)) {
    return createDefaultUpgrades();
  }
  return {
    engine: clampInt(raw.engine, UPGRADE_MIN_LEVEL, UPGRADE_MAX_LEVEL, UPGRADE_MIN_LEVEL),
    tires: clampInt(raw.tires, UPGRADE_MIN_LEVEL, UPGRADE_MAX_LEVEL, UPGRADE_MIN_LEVEL),
    suspension: clampInt(raw.suspension, UPGRADE_MIN_LEVEL, UPGRADE_MAX_LEVEL, UPGRADE_MIN_LEVEL),
    armor: clampInt(raw.armor, UPGRADE_MIN_LEVEL, UPGRADE_MAX_LEVEL, UPGRADE_MIN_LEVEL),
  };
}

export function sanitizeUpgradesByCar(raw: unknown): Record<CarClassId, GarageUpgrades> {
  const map = isRecord(raw) ? raw : {};
  return {
    dirt_devil: sanitizeUpgrades(map.dirt_devil),
    marauder: sanitizeUpgrades(map.marauder),
    battle_trak: sanitizeUpgrades(map.battle_trak),
    air_blade: sanitizeUpgrades(map.air_blade),
  };
}

export function sanitizeAmmo(raw: unknown): CarAmmo {
  if (!isRecord(raw)) {
    return { ...BASE_RACE_AMMO };
  }
  return {
    missiles: clampInt(raw.missiles, 0, AMMO_MAX_LIMIT, BASE_RACE_AMMO.missiles),
    mines: clampInt(raw.mines, 0, AMMO_MAX_LIMIT, BASE_RACE_AMMO.mines),
    nitro: clampInt(raw.nitro, 0, AMMO_MAX_LIMIT, BASE_RACE_AMMO.nitro),
    jumps: clampInt(raw.jumps, 0, AMMO_MAX_LIMIT, BASE_RACE_AMMO.jumps),
  };
}

function sanitizeProgress(raw: unknown): DivisionProgress {
  const rawRecord = isRecord(raw) ? raw : {};
  const planetIndex = clampInt(rawRecord.planetIndex, 0, 3, 0);
  const planet = getPlanetByIndex(planetIndex);

  return {
    planetIndex: planet.index,
    planetName: planet.name,
    division: planet.division,
    racesRun: clampInt(rawRecord.racesRun, 0, 4, 0),
    racesTotal: 4,
    score: clampInt(rawRecord.score, 0, 999_999, 0),
    scoreNeeded: planet.scoreNeeded,
  };
}

function sanitizeCareerStats(raw: unknown): CareerStats {
  if (!isRecord(raw)) {
    return createDefaultCareerStats();
  }
  return {
    totalScore: clampInt(raw.totalScore, 0, 99_999_999, 0),
    totalMoneyEarned: clampInt(raw.totalMoneyEarned, 0, 999_999_999, 0),
    totalKills: clampInt(raw.totalKills, 0, 999_999, 0),
    totalRaces: clampInt(raw.totalRaces, 0, 999_999, 0),
    totalWins: clampInt(raw.totalWins, 0, 999_999, 0),
  };
}

/**
 * Полная санитизация PlayerProfile, поступившего от клиента.
 * Возвращает null, если входное значение не является объектом профиля.
 */
export function sanitizePlayerProfile(raw: unknown): PlayerProfile | null {
  if (!isRecord(raw)) {
    return null;
  }

  // Минимальный признак валидного объекта профиля
  if (!isHeroId(raw.heroId) && !isCarClassId(raw.activeCar) && typeof raw.money !== 'number') {
    return null;
  }

  const heroId: HeroId = isHeroId(raw.heroId) ? raw.heroId : 'jake';
  const money = clampInt(raw.money, 0, 99_999_999, 0);
  const ownedCars = sanitizeOwnedCars(raw.ownedCars);
  const rawActiveCar = isCarClassId(raw.activeCar) ? raw.activeCar : 'dirt_devil';
  const activeCar: CarClassId = ownedCars.includes(rawActiveCar) ? rawActiveCar : 'dirt_devil';
  const carColor: CarColorId = isCarColorId(raw.carColor) ? raw.carColor : 'red';

  return {
    version: PROFILE_VERSION,
    heroId,
    money,
    ownedCars,
    activeCar,
    carColor,
    upgradesByCar: sanitizeUpgradesByCar(raw.upgradesByCar),
    ammoStock: sanitizeAmmo(raw.ammoStock),
    progress: sanitizeProgress(raw.progress),
    careerStats: sanitizeCareerStats(raw.careerStats),
    difficulty: sanitizeDifficulty(raw.difficulty),
    soundMuted: typeof raw.soundMuted === 'boolean' ? raw.soundMuted : false,
  };
}
