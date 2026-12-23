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
} from '../types/index.ts';
import {
  ALL_CAR_CLASSES,
  ALL_CAR_COLORS,
  ALL_HERO_IDS,
  AMMO_MAX_LIMIT,
  BASE_RACE_AMMO,
  DIFFICULTY_ORDER,
  UPGRADE_MAX_LEVEL,
  UPGRADE_MIN_LEVEL,
} from './GameData.ts';

export const PROFILE_STORAGE_KEY = 'rrr_web_profile_v1';
export const PROFILE_VERSION = 1;

function createDefaultUpgrades(): GarageUpgrades {
  return {
    engine: UPGRADE_MIN_LEVEL,
    tires: UPGRADE_MIN_LEVEL,
    suspension: UPGRADE_MIN_LEVEL,
    armor: UPGRADE_MIN_LEVEL,
  };
}

function createDefaultCareerStats(): CareerStats {
  return {
    totalScore: 0,
    totalMoneyEarned: 0,
    totalKills: 0,
    totalRaces: 0,
    totalWins: 0,
  };
}

export function isDifficultyLevel(value: unknown): value is DifficultyLevel {
  return typeof value === 'string' && (DIFFICULTY_ORDER as readonly string[]).includes(value);
}

/**
 * Создаёт чистый стартовый профиль игрока для новой карьеры.
 */
export function createDefaultProfile(
  heroId: HeroId = 'jake',
  difficulty: DifficultyLevel = 'normal',
): PlayerProfile {
  const validHero: HeroId = ALL_HERO_IDS.includes(heroId) ? heroId : 'jake';
  const validDifficulty: DifficultyLevel = isDifficultyLevel(difficulty) ? difficulty : 'normal';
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
      planetIndex: 0,
      planetName: 'CHEM VI',
      division: 'B',
      racesRun: 0,
      racesTotal: 4,
      score: 0,
      scoreNeeded: 800,
    },
    careerStats: createDefaultCareerStats(),
    difficulty: validDifficulty,
    soundMuted: false,
  };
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

function isHeroId(value: unknown): value is HeroId {
  return typeof value === 'string' && (ALL_HERO_IDS as readonly string[]).includes(value);
}

function isCarClassId(value: unknown): value is CarClassId {
  return typeof value === 'string' && (ALL_CAR_CLASSES as readonly string[]).includes(value);
}

function isCarColorId(value: unknown): value is CarColorId {
  return typeof value === 'string' && (ALL_CAR_COLORS as readonly string[]).includes(value);
}

function sanitizeUpgrades(raw: unknown): GarageUpgrades {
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

function sanitizeAmmo(raw: unknown): CarAmmo {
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
  const fallback = createDefaultProfile().progress;
  if (!isRecord(raw)) {
    return fallback;
  }
  const division = raw.division === 'A' || raw.division === 'B' ? raw.division : fallback.division;
  const planetName =
    typeof raw.planetName === 'string' && raw.planetName.trim().length > 0
      ? raw.planetName.trim().slice(0, 24)
      : fallback.planetName;

  const racesTotal = 4;
  const racesRun = clampInt(raw.racesRun, 0, racesTotal, fallback.racesRun);

  return {
    planetIndex: clampInt(raw.planetIndex, 0, 3, fallback.planetIndex),
    planetName,
    division,
    racesRun,
    racesTotal,
    score: clampInt(raw.score, 0, 999999, fallback.score),
    scoreNeeded: clampInt(raw.scoreNeeded, 100, 999999, fallback.scoreNeeded),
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
 * Валидирует произвольный распарсенный JSON и приводит его к безопасному PlayerProfile.
 * Возвращает null, если входные данные не являются объектом профиля.
 */
export function validateProfileData(raw: unknown): PlayerProfile | null {
  if (!isRecord(raw)) {
    return null;
  }

  // Минимальная проверка, что это действительно объект профиля (а не случайный JSON)
  if (!isHeroId(raw.heroId) && !isCarClassId(raw.activeCar) && typeof raw.money !== 'number') {
    return null;
  }

  const heroId: HeroId = isHeroId(raw.heroId) ? raw.heroId : 'jake';
  const money = clampInt(raw.money, 0, 99_999_999, 0);

  const ownedSet = new Set<CarClassId>(['dirt_devil']);
  if (Array.isArray(raw.ownedCars)) {
    for (const item of raw.ownedCars) {
      if (isCarClassId(item)) {
        ownedSet.add(item);
      }
    }
  }
  const ownedCars = Array.from(ownedSet);

  const rawActiveCar = isCarClassId(raw.activeCar) ? raw.activeCar : 'dirt_devil';
  const activeCar: CarClassId = ownedSet.has(rawActiveCar) ? rawActiveCar : 'dirt_devil';
  const carColor: CarColorId = isCarColorId(raw.carColor) ? raw.carColor : 'red';

  const rawUpgradesMap = isRecord(raw.upgradesByCar) ? raw.upgradesByCar : {};
  const upgradesByCar: Record<CarClassId, GarageUpgrades> = {
    dirt_devil: sanitizeUpgrades(rawUpgradesMap.dirt_devil),
    marauder: sanitizeUpgrades(rawUpgradesMap.marauder),
    battle_trak: sanitizeUpgrades(rawUpgradesMap.battle_trak),
    air_blade: sanitizeUpgrades(rawUpgradesMap.air_blade),
  };

  return {
    version: PROFILE_VERSION,
    heroId,
    money,
    ownedCars,
    activeCar,
    carColor,
    upgradesByCar,
    ammoStock: sanitizeAmmo(raw.ammoStock),
    progress: sanitizeProgress(raw.progress),
    careerStats: sanitizeCareerStats(raw.careerStats),
    difficulty: isDifficultyLevel(raw.difficulty) ? raw.difficulty : 'normal',
    soundMuted: typeof raw.soundMuted === 'boolean' ? raw.soundMuted : false,
  };
}

/**
 * Загружает и валидирует профиль из localStorage.
 * При отсутствии записи, повреждённом JSON или недоступном localStorage возвращает null.
 */
export function loadProfile(): PlayerProfile | null {
  try {
    const rawText = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!rawText) {
      return null;
    }
    const parsed: unknown = JSON.parse(rawText);
    return validateProfileData(parsed);
  } catch {
    return null;
  }
}

/**
 * Проверяет наличие валидного сохранённого профиля в localStorage.
 */
export function hasSavedProfile(): boolean {
  return loadProfile() !== null;
}

/**
 * Сохраняет профиль игрока в localStorage с защитой от исключений квоты / приватного режима.
 */
export function saveProfile(profile: PlayerProfile): boolean {
  try {
    const sanitized =
      validateProfileData(profile) ?? createDefaultProfile(profile.heroId, profile.difficulty);
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

/**
 * Удаляет сохранённый профиль из localStorage.
 */
export function resetProfile(): void {
  try {
    window.localStorage.removeItem(PROFILE_STORAGE_KEY);
  } catch {
    // Игнорируем ограничения браузера на доступ к хранилищу
  }
}
