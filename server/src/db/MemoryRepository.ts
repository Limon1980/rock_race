import type {
  LeaderboardEntry,
  LeaderboardResponse,
  PlayerProfile,
} from '../../../src/types/index.ts';
import { getPlanetByIndex } from '../../../src/tracks/planets.ts';
import {
  NicknameTakenError,
  type OnlineRaceRecordInput,
  type PlayerRecord,
  type PlayerRepository,
} from './repository.ts';

function cloneProfile(profile: PlayerProfile): PlayerProfile {
  return {
    ...profile,
    ownedCars: [...profile.ownedCars],
    upgradesByCar: {
      dirt_devil: { ...profile.upgradesByCar.dirt_devil },
      marauder: { ...profile.upgradesByCar.marauder },
      battle_trak: { ...profile.upgradesByCar.battle_trak },
      air_blade: { ...profile.upgradesByCar.air_blade },
    },
    ammoStock: { ...profile.ammoStock },
    progress: { ...profile.progress },
    careerStats: { ...profile.careerStats },
  };
}

function comparePlayersForLeaderboard(a: PlayerRecord, b: PlayerRecord): number {
  if (b.profile.careerStats.totalScore !== a.profile.careerStats.totalScore) {
    return b.profile.careerStats.totalScore - a.profile.careerStats.totalScore;
  }
  if (b.profile.careerStats.totalWins !== a.profile.careerStats.totalWins) {
    return b.profile.careerStats.totalWins - a.profile.careerStats.totalWins;
  }
  if (b.profile.careerStats.totalKills !== a.profile.careerStats.totalKills) {
    return b.profile.careerStats.totalKills - a.profile.careerStats.totalKills;
  }
  return a.id - b.id;
}

function toLeaderboardEntry(record: PlayerRecord, rank: number): LeaderboardEntry {
  const planet = getPlanetByIndex(record.profile.progress.planetIndex);
  return {
    rank,
    playerId: record.id,
    nickname: record.nickname,
    heroId: record.profile.heroId,
    activeCar: record.profile.activeCar,
    score: record.profile.careerStats.totalScore,
    wins: record.profile.careerStats.totalWins,
    kills: record.profile.careerStats.totalKills,
    planetIndex: planet.index,
    planetName: planet.name,
  };
}

/**
 * In-memory реализация PlayerRepository для автономной локальной разработки (DB_DRIVER=memory).
 * Полностью повторяет правила уникальности и сортировки MySqlRepository.
 */
export class MemoryRepository implements PlayerRepository {
  private nextId = 1;
  private readonly playersById = new Map<number, PlayerRecord>();
  private readonly playerIdByToken = new Map<string, number>();
  private readonly playerIdByNicknameLower = new Map<string, number>();

  public async init(): Promise<void> {
    // Ничего инициализировать не требуется
  }

  public async ping(): Promise<boolean> {
    return true;
  }

  public async close(): Promise<void> {
    // Ничего закрывать не требуется
  }

  public async createPlayer(
    nickname: string,
    token: string,
    initialProfile: PlayerProfile,
  ): Promise<PlayerRecord> {
    const lowerKey = nickname.toLowerCase();
    if (this.playerIdByNicknameLower.has(lowerKey)) {
      throw new NicknameTakenError();
    }

    const nowIso = new Date().toISOString();
    const id = this.nextId++;
    const record: PlayerRecord = {
      id,
      nickname,
      token,
      profile: cloneProfile(initialProfile),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.playersById.set(id, record);
    this.playerIdByToken.set(token, id);
    this.playerIdByNicknameLower.set(lowerKey, id);

    return {
      ...record,
      profile: cloneProfile(record.profile),
    };
  }

  public async findByToken(token: string): Promise<PlayerRecord | null> {
    const id = this.playerIdByToken.get(token);
    if (id === undefined) {
      return null;
    }
    return this.findById(id);
  }

  public async findById(playerId: number): Promise<PlayerRecord | null> {
    const record = this.playersById.get(playerId);
    if (!record) {
      return null;
    }
    return {
      ...record,
      profile: cloneProfile(record.profile),
    };
  }

  public async updateProfile(
    playerId: number,
    profile: PlayerProfile,
  ): Promise<{ profile: PlayerProfile; updatedAt: string } | null> {
    const existing = this.playersById.get(playerId);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    const nextProfile = cloneProfile(profile);
    existing.profile = nextProfile;
    existing.updatedAt = updatedAt;

    return {
      profile: cloneProfile(nextProfile),
      updatedAt,
    };
  }

  public async getPlayerRank(playerId: number): Promise<number | null> {
    if (!this.playersById.has(playerId)) {
      return null;
    }
    const sorted = Array.from(this.playersById.values()).sort(comparePlayersForLeaderboard);
    const index = sorted.findIndex((item) => item.id === playerId);
    return index >= 0 ? index + 1 : null;
  }

  public async getLeaderboard(
    limit: number,
    currentPlayerId?: number,
  ): Promise<LeaderboardResponse> {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit) || 20));
    const sorted = Array.from(this.playersById.values()).sort(comparePlayersForLeaderboard);

    const entries = sorted
      .slice(0, safeLimit)
      .map((record, index) => toLeaderboardEntry(record, index + 1));

    let currentPlayer: LeaderboardEntry | null = null;
    if (currentPlayerId !== undefined) {
      const idx = sorted.findIndex((record) => record.id === currentPlayerId);
      if (idx >= 0) {
        const record = sorted[idx];
        if (record) {
          currentPlayer = toLeaderboardEntry(record, idx + 1);
        }
      }
    }

    return {
      entries,
      currentPlayer,
      totalPlayers: sorted.length,
    };
  }

  public async recordOnlineRaceResults(
    input: OnlineRaceRecordInput,
  ): Promise<Map<number, PlayerProfile>> {
    const updatedProfiles = new Map<number, PlayerProfile>();
    const nowIso = new Date().toISOString();

    for (const item of input.results) {
      const existing = this.playersById.get(item.playerId);
      if (!existing) {
        continue;
      }

      const safeMoney = Math.max(0, Math.round(item.moneyEarned));
      const safeScore = Math.max(0, Math.round(item.scoreEarned));
      const safeKills = Math.max(0, Math.round(item.kills));
      const winDelta = item.rank === 1 ? 1 : 0;

      existing.profile.money += safeMoney;
      existing.profile.careerStats.totalScore += safeScore;
      existing.profile.careerStats.totalMoneyEarned += safeMoney;
      existing.profile.careerStats.totalRaces += 1;
      existing.profile.careerStats.totalWins += winDelta;
      existing.profile.careerStats.totalKills += safeKills;
      existing.updatedAt = nowIso;

      updatedProfiles.set(item.playerId, cloneProfile(existing.profile));
    }

    return updatedProfiles;
  }
}
