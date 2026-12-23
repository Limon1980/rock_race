import type {
  CarAmmo,
  DivisionProgress,
  PlanetConfig,
  PlanetId,
  PlayerProfile,
  RaceResultEntry,
  Track,
} from '../types/index.ts';
import { getPlanetByIndex, PLANETS } from '../tracks/planets.ts';
import { getTracksForPlanet, type TrackCatalogEntry } from '../tracks/trackCatalog.ts';
import { saveProfile } from './ProfileStorage.ts';
import { applyRaceResultsToProfile } from './StatCalculator.ts';

export interface ChampionshipStage {
  id: PlanetId;
  planetIndex: 0 | 1 | 2 | 3;
  planetName: string;
  planetSubtitle: string;
  division: 'B' | 'A';
  racesTotal: number;
  scoreNeeded: number;
  botDifficulty: number;
  tracks: readonly TrackCatalogEntry[];
}

export type RaceProgressionOutcome =
  | 'continue'
  | 'division_promoted'
  | 'planet_unlocked'
  | 'championship_won'
  | 'series_failed';

export interface RaceOutcomeSummary {
  outcome: RaceProgressionOutcome;
  totalEarnedMoney: number;
  scoreEarned: number;
  completedTrackName: string;
  /** Снимок прогресса в завершённой серии (до сброса/перехода на следующую планету). */
  stageProgressSnapshot: DivisionProgress;
  /** Новый активный этап после перехода (или текущий, если перехода не было). */
  nextProgress: DivisionProgress;
  bannerTitle: string | null;
  bannerSubtitle: string | null;
}

const RACES_PER_PLANET = 4;

/**
 * Таблица этапов чемпионата из 4 планет (по 4 уникальные трассы на каждой = 16 гонок):
 * 0) CHEM VI  — Division B (4 гонки, 800 SCORE, botSkill 0.70)
 * 1) DRAKONIS — Division B (4 гонки, 950 SCORE, botSkill 0.85)
 * 2) NHO      — Division A (4 гонки, 1100 SCORE, botSkill 0.95, лёд grip 0.72)
 * 3) INFERNO  — Division A (4 гонки, 1200 SCORE, botSkill 1.05, финал)
 */
export const CHAMPIONSHIP_STAGES: readonly ChampionshipStage[] = PLANETS.map((planet) => ({
  id: planet.id,
  planetIndex: planet.index,
  planetName: planet.name,
  planetSubtitle: planet.subtitle,
  division: planet.division,
  racesTotal: RACES_PER_PLANET,
  scoreNeeded: planet.scoreNeeded,
  botDifficulty: planet.botSkill,
  tracks: getTracksForPlanet(planet.id),
}));

/**
 * Управляет прогрессом чемпионата: последовательным выбором 4 уникальных трасс на планете,
 * коэффициентом сложности ИИ, переходами между планетами по завершении 4-й гонки
 * и финальной победой после прохождения INFERNO.
 */
export class ChampionshipManager {
  /**
   * Возвращает индекс текущего этапа чемпионата (0..3) по прогрессу профиля.
   */
  public getStageIndex(progress: DivisionProgress): number {
    if (!Number.isFinite(progress.planetIndex)) {
      return 0;
    }
    return Math.max(0, Math.min(CHAMPIONSHIP_STAGES.length - 1, Math.round(progress.planetIndex)));
  }

  public getCurrentStage(profile: PlayerProfile): ChampionshipStage {
    return CHAMPIONSHIP_STAGES[this.getStageIndex(profile.progress)];
  }

  public getCurrentPlanet(profile: PlayerProfile): PlanetConfig {
    return getPlanetByIndex(this.getStageIndex(profile.progress));
  }

  /**
   * Возвращает коэффициент сложности ИИ для BotAIConfig.difficulty и CarFactory.
   */
  public getBotDifficulty(profile: PlayerProfile): number {
    return this.getCurrentStage(profile).botDifficulty;
  }

  /**
   * Возвращает строку прогресса трассы в формате "<PLANET> — TRACK X/4" (например, "CHEM VI — TRACK 2/4").
   */
  public getNextTrackProgressLabel(profile: PlayerProfile): string {
    const stage = this.getCurrentStage(profile);
    const trackNumber = Math.min(stage.racesTotal, Math.max(0, profile.progress.racesRun) + 1);
    return `${stage.planetName} — TRACK ${trackNumber}/${stage.racesTotal}`;
  }

  /**
   * Возвращает короткое название следующей трассы (например, "CIRCUIT 2", "GLACIER OVAL") для кнопки START RACE.
   */
  public getNextTrackLabel(profile: PlayerProfile): string {
    const stage = this.getCurrentStage(profile);
    const idx = Math.min(stage.tracks.length - 1, Math.max(0, profile.progress.racesRun));
    return stage.tracks[idx]?.shortLabel ?? `${stage.planetName} TRACK ${idx + 1}`;
  }

  /**
   * Создаёт очередную уникальную трассу на текущей планете (строго 1 -> 2 -> 3 -> 4).
   */
  public createTrackForNextRace(profile: PlayerProfile): Track {
    const stage = this.getCurrentStage(profile);
    const idx = Math.min(stage.tracks.length - 1, Math.max(0, profile.progress.racesRun));
    return stage.tracks[idx].create();
  }

  /**
   * Синхронизирует метаданные текущей планеты в профиле с таблицей этапов.
   * Не переводит игрока на следующую планету раньше 4-й гонки (racesRun < 4).
   */
  public syncProfileStageMetadata(profile: PlayerProfile): boolean {
    const stageIndex = this.getStageIndex(profile.progress);
    const stage = CHAMPIONSHIP_STAGES[stageIndex];
    let changed = false;

    if (
      profile.progress.planetIndex !== stage.planetIndex ||
      profile.progress.planetName !== stage.planetName ||
      profile.progress.division !== stage.division ||
      profile.progress.racesTotal !== stage.racesTotal ||
      profile.progress.scoreNeeded !== stage.scoreNeeded
    ) {
      profile.progress.planetIndex = stage.planetIndex;
      profile.progress.planetName = stage.planetName;
      profile.progress.division = stage.division;
      profile.progress.racesTotal = stage.racesTotal;
      profile.progress.scoreNeeded = stage.scoreNeeded;
      changed = true;
    }

    const safeRacesRun = Number.isFinite(profile.progress.racesRun)
      ? Math.max(0, Math.round(profile.progress.racesRun))
      : 0;
    const safeScore = Number.isFinite(profile.progress.score)
      ? Math.max(0, Math.round(profile.progress.score))
      : 0;
    if (safeRacesRun !== profile.progress.racesRun || safeScore !== profile.progress.score) {
      profile.progress.racesRun = safeRacesRun;
      profile.progress.score = safeScore;
      changed = true;
    }

    // Если загруженный профиль оказался на завершённой серии (racesRun >= 4), корректно разрешаем состояние
    if (profile.progress.racesRun >= stage.racesTotal) {
      const nextStage = CHAMPIONSHIP_STAGES[stageIndex + 1];
      if (profile.progress.score >= stage.scoreNeeded && nextStage) {
        profile.progress = {
          planetIndex: nextStage.planetIndex,
          planetName: nextStage.planetName,
          division: nextStage.division,
          racesRun: 0,
          racesTotal: nextStage.racesTotal,
          score: 0,
          scoreNeeded: nextStage.scoreNeeded,
        };
      } else {
        profile.progress.racesRun = 0;
        profile.progress.score = 0;
      }
      saveProfile(profile);
      return true;
    }

    if (changed) {
      saveProfile(profile);
    }
    return changed;
  }

  /**
   * Применяет результаты финиша к профилю и подводит итог серии строго по завершении 4-й гонки на планете.
   */
  public finalizeRace(
    profile: PlayerProfile,
    playerResult: RaceResultEntry,
    remainingAmmo: CarAmmo,
    completedTrackName: string,
  ): RaceOutcomeSummary {
    this.syncProfileStageMetadata(profile);
    const stageIndex = this.getStageIndex(profile.progress);
    const currentStage = CHAMPIONSHIP_STAGES[stageIndex];

    const totalEarnedMoney = applyRaceResultsToProfile(profile, playerResult, remainingAmmo);

    // Снимок прогресса в завершённой серии для экрана RaceResults
    const stageProgressSnapshot: DivisionProgress = {
      ...profile.progress,
      racesRun: Math.min(currentStage.racesTotal, Math.max(0, profile.progress.racesRun)),
    };

    let outcome: RaceProgressionOutcome = 'continue';
    let bannerTitle: string | null = null;
    let bannerSubtitle: string | null = null;

    // Переход на следующую планету / финал / повтор серии происходит строго по окончании 4-й гонки
    if (profile.progress.racesRun >= currentStage.racesTotal) {
      if (profile.progress.score >= currentStage.scoreNeeded) {
        const nextStage = CHAMPIONSHIP_STAGES[stageIndex + 1];
        if (nextStage) {
          profile.progress = {
            planetIndex: nextStage.planetIndex,
            planetName: nextStage.planetName,
            division: nextStage.division,
            racesRun: 0,
            racesTotal: nextStage.racesTotal,
            score: 0,
            scoreNeeded: nextStage.scoreNeeded,
          };

          outcome = 'planet_unlocked';
          bannerTitle = `PLANET CLEARED! NEXT PLANET: ${nextStage.planetName}`;
          bannerSubtitle = this.buildPlanetUnlockSubtitle(nextStage);
        } else {
          // 4-я трасса на INFERNO пройдена с нужным счётом — победа в чемпионате!
          outcome = 'championship_won';
          bannerTitle = 'GALACTIC CHAMPIONSHIP WON!';
          bannerSubtitle = 'ALL 4 PLANETS AND 16 TRACKS CONQUERED!';
          // Сбрасываем счётчик серии на случай возврата в Free Race
          profile.progress.racesRun = 0;
          profile.progress.score = 0;
        }
      } else {
        // Недобор очков после 4-й гонки — перезапускаем серию с сохранением денег, машин и апгрейдов
        outcome = 'series_failed';
        bannerTitle = 'SERIES COMPLETE — SCORE SHORT!';
        bannerSubtitle = `NEEDED ${currentStage.scoreNeeded} SCORE ON ${currentStage.planetName}. UPGRADE YOUR RIDE & RETRY THE 4-RACE SERIES!`;
        profile.progress.racesRun = 0;
        profile.progress.score = 0;
      }
    }

    saveProfile(profile);

    return {
      outcome,
      totalEarnedMoney,
      scoreEarned: playerResult.scoreEarned,
      completedTrackName,
      stageProgressSnapshot,
      nextProgress: { ...profile.progress },
      bannerTitle,
      bannerSubtitle,
    };
  }

  /**
   * Формирует подсказку-рекомендацию техники при открытии следующей планеты чемпионата.
   */
  private buildPlanetUnlockSubtitle(nextStage: ChampionshipStage): string {
    switch (nextStage.id) {
      case 'draconis':
        return `LONG STRAIGHTS & RAMPS! TRY MARAUDER IN GARAGE — TARGET ${nextStage.scoreNeeded} SCORE`;
      case 'nho':
        return `SLIPPERY ICE SURFACE! TRY BATTLE TRAK (HIGH ICE GRIP) — TARGET ${nextStage.scoreNeeded} SCORE`;
      case 'inferno':
        return `ROUGH BUMPS & ROLLERS! TRY AIR BLADE (HOVER) — TARGET ${nextStage.scoreNeeded} SCORE`;
      default:
        return `${nextStage.planetSubtitle} — 4 TRACKS, TARGET ${nextStage.scoreNeeded} SCORE`;
    }
  }
}
