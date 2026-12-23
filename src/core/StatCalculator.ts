import type {
  CarAmmo,
  CarClassId,
  CarStats,
  GarageUpgrades,
  HeroId,
  PlayerProfile,
  RaceResultEntry,
} from '../types/index.ts';
import {
  AMMO_MAX_LIMIT,
  BASE_RACE_AMMO,
  getCarCatalogEntry,
  getHeroDefinition,
  HERO_BONUS_DELTAS,
  UPGRADE_CONFIG,
  UPGRADE_MAX_LEVEL,
  UPGRADE_MIN_LEVEL,
} from './GameData.ts';

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) {
    return UPGRADE_MIN_LEVEL;
  }
  return Math.max(UPGRADE_MIN_LEVEL, Math.min(UPGRADE_MAX_LEVEL, Math.round(level)));
}

/**
 * Универсальный расчёт физических характеристик любой машины (игрока или ИИ-бота)
 * на основе класса машины, уровней апгрейдов (1..5) и опциональных пассивных бонусов пилота.
 */
export function calculateCarStats(
  classId: CarClassId,
  upgrades: GarageUpgrades,
  heroId?: HeroId,
): CarStats {
  const carEntry = getCarCatalogEntry(classId);
  const heroBonuses = heroId ? getHeroDefinition(heroId).bonuses : null;

  const engineSteps = clampLevel(upgrades.engine) - UPGRADE_MIN_LEVEL;
  const tiresSteps = clampLevel(upgrades.tires) - UPGRADE_MIN_LEVEL;
  const suspensionSteps = clampLevel(upgrades.suspension) - UPGRADE_MIN_LEVEL;
  const armorSteps = clampLevel(upgrades.armor) - UPGRADE_MIN_LEVEL;

  const base = carEntry.baseStats;

  const maxSpeed = Math.round(
    base.maxSpeed +
      engineSteps * (UPGRADE_CONFIG.engine.bonusesPerLevel.maxSpeed ?? 0) +
      (heroBonuses ? heroBonuses.topSpeed * HERO_BONUS_DELTAS.topSpeed : 0),
  );

  const acceleration = Math.round(
    base.acceleration +
      engineSteps * (UPGRADE_CONFIG.engine.bonusesPerLevel.acceleration ?? 0) +
      (heroBonuses ? heroBonuses.acceleration * HERO_BONUS_DELTAS.acceleration : 0),
  );

  const turnRate = Number(
    (
      base.turnRate +
      tiresSteps * (UPGRADE_CONFIG.tires.bonusesPerLevel.turnRate ?? 0) +
      (heroBonuses ? heroBonuses.cornering * HERO_BONUS_DELTAS.corneringTurn : 0)
    ).toFixed(3),
  );

  const lateralGrip = Number(
    (
      base.lateralGrip +
      tiresSteps * (UPGRADE_CONFIG.tires.bonusesPerLevel.lateralGrip ?? 0) +
      (heroBonuses ? heroBonuses.cornering * HERO_BONUS_DELTAS.corneringGrip : 0)
    ).toFixed(3),
  );

  const jumpImpulse = Math.round(
    base.jumpImpulse +
      suspensionSteps * (UPGRADE_CONFIG.suspension.bonusesPerLevel.jumpImpulse ?? 0) +
      (heroBonuses ? heroBonuses.jumping * HERO_BONUS_DELTAS.jumping : 0),
  );

  // Гашение ударов кочек и гребёнки (0.00 на 1-м ур. SPRINGS -> 0.64 на 5-м + 0.08 бонус героя jumping, clamp 0..0.65)
  const rawBumpDamping =
    (base.bumpDamping ?? 0) +
    suspensionSteps * (UPGRADE_CONFIG.suspension.bonusesPerLevel.bumpDamping ?? 0) +
    (heroBonuses ? heroBonuses.jumping * HERO_BONUS_DELTAS.jumpingBumpDamping : 0);
  const bumpDamping = Number(Math.max(0, Math.min(0.65, rawBumpDamping)).toFixed(3));

  const maxHp = Math.round(
    base.maxHp +
      armorSteps * (UPGRADE_CONFIG.armor.bonusesPerLevel.maxHp ?? 0) +
      (heroBonuses ? heroBonuses.armor * HERO_BONUS_DELTAS.armorHp : 0),
  );

  return {
    maxSpeed,
    acceleration,
    turnRate,
    lateralGrip,
    jumpImpulse,
    maxHp,
    mass: base.mass,
    bumpDamping,
    iceGripBonus: base.iceGripBonus ?? 0,
    rampBoostMultiplier: base.rampBoostMultiplier ?? 1,
    hoverSmoothness: base.hoverSmoothness ?? 0,
    turnSpeedRetention: base.turnSpeedRetention ?? 0,
  };
}

/**
 * Рассчитывает итоговые физические характеристики машины игрока
 * с учётом класса машины, уровней апгрейдов в гараже (1..5) и пассивных бонусов героя.
 */
export function calculatePlayerCarStats(profile: PlayerProfile): CarStats {
  const upgrades = profile.upgradesByCar[profile.activeCar] ?? {
    engine: UPGRADE_MIN_LEVEL,
    tires: UPGRADE_MIN_LEVEL,
    suspension: UPGRADE_MIN_LEVEL,
    armor: UPGRADE_MIN_LEVEL,
  };
  return calculateCarStats(profile.activeCar, upgrades, profile.heroId);
}

/**
 * Рассчитывает стартовый боезапас на заезд:
 * гарантирует базовый минимум (3/2/2/2) и сохраняет докупленные в гараже заряды до лимита 7.
 */
export function calculateStartingAmmo(ammoStock: CarAmmo): CarAmmo {
  return {
    missiles: Math.min(AMMO_MAX_LIMIT, Math.max(BASE_RACE_AMMO.missiles, Math.round(ammoStock.missiles))),
    mines: Math.min(AMMO_MAX_LIMIT, Math.max(BASE_RACE_AMMO.mines, Math.round(ammoStock.mines))),
    nitro: Math.min(AMMO_MAX_LIMIT, Math.max(BASE_RACE_AMMO.nitro, Math.round(ammoStock.nitro))),
    jumps: Math.min(AMMO_MAX_LIMIT, Math.max(BASE_RACE_AMMO.jumps, Math.round(ammoStock.jumps))),
  };
}

/**
 * Обновляет профиль игрока после финиша заезда:
 * начисляет призовые + мешки $ + бонус за убийства, очки SCORE, счётчик гонок
 * и синхронизирует остаток боезапаса (с гарантией базового минимума к следующей гонке).
 */
export function applyRaceResultsToProfile(
  profile: PlayerProfile,
  playerResult: RaceResultEntry,
  remainingAmmo: CarAmmo,
): number {
  const totalEarned =
    Math.max(0, playerResult.prizeMoney) +
    Math.max(0, playerResult.pickupMoney) +
    Math.max(0, playerResult.killBonus);

  const scoreEarned = Math.max(0, playerResult.scoreEarned);
  const killsEarned = Math.max(0, playerResult.kills);

  profile.money = Math.max(0, profile.money + totalEarned);
  profile.progress.score = Math.max(0, profile.progress.score + scoreEarned);
  profile.progress.racesRun += 1;

  // Аккумулируем накопительную статистику карьеры для финального экрана Victory
  profile.careerStats.totalScore += scoreEarned;
  profile.careerStats.totalMoneyEarned += totalEarned;
  profile.careerStats.totalKills += killsEarned;
  profile.careerStats.totalRaces += 1;
  if (playerResult.rank === 1) {
    profile.careerStats.totalWins += 1;
  }

  // Остатки зарядов переносятся в профиль; если израсходовано ниже базового минимума,
  // к следующей гонке гарантируется базовый минимум (3/2/2/2)
  profile.ammoStock = calculateStartingAmmo({
    missiles: Math.max(0, remainingAmmo.missiles),
    mines: Math.max(0, remainingAmmo.mines),
    nitro: Math.max(0, remainingAmmo.nitro),
    jumps: Math.max(0, remainingAmmo.jumps),
  });

  return totalEarned;
}
