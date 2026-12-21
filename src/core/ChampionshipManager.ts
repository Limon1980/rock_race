import type {
  CarAmmo,
  DivisionProgress,
  PlayerProfile,
  RaceResultEntry,
  Track,
} from '../types/index.ts';
import { createChemViCircuit1, createChemViCircuit2 } from '../tracks/chemViTracks.ts';
import {
  createDraconisLavaFoundry,
  createDraconisObsidianRing,
} from '../tracks/draconisTracks.ts';
import { saveProfile } from './ProfileStorage.ts';
import { applyRaceResultsToProfile } from './StatCalculator.ts';

export interface ChampionshipStage {
  id: string;
  planetIndex: number;
  planetName: string;
  division: 'B' | 'A';
  racesTotal: number;
  scoreNeeded: number;
  botDifficulty: number;
  tracks: ReadonlyArray<{
    label: string;
    create: () => Track;
  }>;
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
  /** Снимок прогресса в завершённом дивизионе (до сброса/перехода на следующий этап). */
  stageProgressSnapshot: DivisionProgress;
  /** Новый активный этап после перехода (или текущий, если перехода не было). */
  nextProgress: DivisionProgress;
  bannerTitle: string | null;
  bannerSubtitle: string | null;
}

/**
 * Таблица этапов чемпионата:
 * 1) CHEM VI — Division B (4 гонки, 1200 SCORE)
 * 2) CHEM VI — Division A (4 гонки, 1500 SCORE, усиленный ИИ)
 * 3) DRAKONIS — Division A (6 гонок, 2200 SCORE, вулканические трассы)
 */
export const CHAMPIONSHIP_STAGES: readonly ChampionshipStage[] = [
  {
    id: 'chem-vi-b',
    planetIndex: 0,
    planetName: 'CHEM VI',
    division: 'B',
    racesTotal: 4,
    scoreNeeded: 1200,
    botDifficulty: 0.94,
    tracks: [
      { label: 'CHEM VI — CIRCUIT 1', create: createChemViCircuit1 },
      { label: 'CHEM VI — CIRCUIT 2', create: createChemViCircuit2 },
    ],
  },
  {
    id: 'chem-vi-a',
    planetIndex: 0,
    planetName: 'CHEM VI',
    division: 'A',
    racesTotal: 4,
    scoreNeeded: 1500,
    botDifficulty: 1.08,
    tracks: [
      { label: 'CHEM VI — CIRCUIT 2', create: createChemViCircuit2 },
      { label: 'CHEM VI — CIRCUIT 1', create: createChemViCircuit1 },
    ],
  },
  {
    id: 'draconis-a',
    planetIndex: 1,
    planetName: 'DRAKONIS',
    division: 'A',
    racesTotal: 6,
    scoreNeeded: 2200,
    botDifficulty: 1.2,
    tracks: [
      { label: 'DRAKONIS — LAVA FOUNDRY', create: createDraconisLavaFoundry },
      { label: 'DRAKONIS — OBSIDIAN RING', create: createDraconisObsidianRing },
    ],
  },
];

/**
 * Управляет прогрессом чемпионата: выбором трасс с чередованием внутри дивизиона,
 * расчётом коэффициента сложности ИИ и переходами между дивизионами/планетами.
 */
export class ChampionshipManager {
  /**
   * Находит индекс текущего этапа чемпионата по прогрессу профиля.
   */
  public getStageIndex(progress: DivisionProgress): number {
    const exact = CHAMPIONSHIP_STAGES.findIndex(
      (s) => s.planetIndex === progress.planetIndex && s.division === progress.division,
    );
    if (exact >= 0) {
      return exact;
    }
    const byPlanet = CHAMPIONSHIP_STAGES.findIndex(
      (s) => s.planetIndex === progress.planetIndex,
    );
    return byPlanet >= 0 ? byPlanet : 0;
  }

  public getCurrentStage(profile: PlayerProfile): ChampionshipStage {
    return CHAMPIONSHIP_STAGES[this.getStageIndex(profile.progress)];
  }

  /**
   * Возвращает коэффициент сложности ИИ для BotAIConfig.difficulty.
   */
  public getBotDifficulty(profile: PlayerProfile): number {
    return this.getCurrentStage(profile).botDifficulty;
  }

  /**
   * Возвращает название следующей трассы для отображения в гараже.
   */
  public getNextTrackLabel(profile: PlayerProfile): string {
    const stage = this.getCurrentStage(profile);
    const idx = Math.max(0, profile.progress.racesRun) % stage.tracks.length;
    return stage.tracks[idx].label;
  }

  /**
   * Создаёт трассу для очередного заезда (чередует трассы внутри дивизиона).
   */
  public createTrackForNextRace(profile: PlayerProfile): Track {
    const stage = this.getCurrentStage(profile);
    const idx = Math.max(0, profile.progress.racesRun) % stage.tracks.length;
    return stage.tracks[idx].create();
  }

  /**
   * Синхронизирует параметры дивизиона в профиле с таблицей этапов
   * и сверяет лимит серии (переход дивизиона при наборе очков или сброс завершённой серии).
   * Возвращает true, если профиль был скорректирован или переведён на новый этап.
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

    // Проверка перехода дивизиона или сброса завершённой серии (защита от зависания на 4/4 или 6/4)
    if (profile.progress.score >= stage.scoreNeeded) {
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
      } else {
        profile.progress.racesRun = 0;
        profile.progress.score = 0;
      }
      saveProfile(profile);
      return true;
    }

    if (profile.progress.racesRun >= stage.racesTotal) {
      profile.progress.racesRun = 0;
      profile.progress.score = 0;
      saveProfile(profile);
      return true;
    }

    if (changed) {
      saveProfile(profile);
    }
    return changed;
  }

  /**
   * Применяет результаты финиша к профилю, проверяет повышение дивизиона / открытие планеты /
   * победу в чемпионате / повтор серии при недоборе очков и сохраняет профиль в localStorage.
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

    // Фиксируем снимок прогресса в текущем дивизионе для отображения на экране RaceResults
    const stageProgressSnapshot: DivisionProgress = {
      ...profile.progress,
      racesRun: Math.min(currentStage.racesTotal, Math.max(0, profile.progress.racesRun)),
    };

    let outcome: RaceProgressionOutcome = 'continue';
    let bannerTitle: string | null = null;
    let bannerSubtitle: string | null = null;

    if (profile.progress.score >= currentStage.scoreNeeded) {
      const nextStage = CHAMPIONSHIP_STAGES[stageIndex + 1];
      if (nextStage) {
        const isNewPlanet = nextStage.planetIndex !== currentStage.planetIndex;
        profile.progress = {
          planetIndex: nextStage.planetIndex,
          planetName: nextStage.planetName,
          division: nextStage.division,
          racesRun: 0,
          racesTotal: nextStage.racesTotal,
          score: 0,
          scoreNeeded: nextStage.scoreNeeded,
        };

        if (isNewPlanet) {
          outcome = 'planet_unlocked';
          bannerTitle = `NEW PLANET UNLOCKED: ${nextStage.planetName}!`;
          bannerSubtitle = `ENTER ${nextStage.planetName} — DIVISION ${nextStage.division} (${nextStage.racesTotal} RACES, TARGET ${nextStage.scoreNeeded} SCORE)`;
        } else {
          outcome = 'division_promoted';
          bannerTitle = `DIVISION PROMOTED! WELCOME TO DIVISION ${nextStage.division}`;
          bannerSubtitle = `${nextStage.planetName} — FASTER RIVALS & NEW TARGET: ${nextStage.scoreNeeded} SCORE`;
        }
      } else {
        // Финальный этап (DRAKONIS — Division A) пройден — победа в чемпионате!
        outcome = 'championship_won';
        bannerTitle = 'GALACTIC CHAMPIONSHIP WON!';
        bannerSubtitle = 'YOU CONQUERED CHEM VI & DRAKONIS! CONTINUE FREE RACES OR START A NEW CAREER';
        // Сбрасываем счётчик серии финальной планеты для свободных повторных заездов
        profile.progress.racesRun = 0;
        profile.progress.score = 0;
      }
    } else if (profile.progress.racesRun >= currentStage.racesTotal) {
      // Серия завершена без набора нужных очков — разрешаем переиграть дивизион с сохранением денег/машины
      outcome = 'series_failed';
      bannerTitle = 'SERIES COMPLETE — SCORE SHORT!';
      bannerSubtitle = `NEEDED ${currentStage.scoreNeeded} SCORE. KEEP YOUR RIDE & MONEY AND RETRY ${currentStage.planetName} DIV ${currentStage.division}`;
      profile.progress.racesRun = 0;
      profile.progress.score = 0;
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
}
