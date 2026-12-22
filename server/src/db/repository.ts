import type { LeaderboardResponse, PlayerProfile } from '../../../src/types/index.ts';

export class NicknameTakenError extends Error {
  public readonly code = 'NICKNAME_TAKEN' as const;

  constructor(message = 'Это имя уже занято') {
    super(message);
    this.name = 'NicknameTakenError';
  }
}

export interface PlayerRecord {
  id: number;
  nickname: string;
  token: string;
  profile: PlayerProfile;
  createdAt: string;
  updatedAt: string;
}

export interface OnlineRacePlayerResultInput {
  playerId: number;
  rank: 1 | 2 | 3 | 4;
  scoreEarned: number;
  moneyEarned: number;
  kills: number;
  finishTimeMs: number | null;
}

export interface OnlineRaceRecordInput {
  roomCode: string | null;
  mode: 'single' | 'online';
  trackId: string;
  planetIndex: number;
  results: OnlineRacePlayerResultInput[];
}

export interface PlayerRepository {
  init(): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;

  createPlayer(
    nickname: string,
    token: string,
    initialProfile: PlayerProfile,
  ): Promise<PlayerRecord>;

  findByToken(token: string): Promise<PlayerRecord | null>;

  findById(playerId: number): Promise<PlayerRecord | null>;

  updateProfile(
    playerId: number,
    profile: PlayerProfile,
  ): Promise<{ profile: PlayerProfile; updatedAt: string } | null>;

  getPlayerRank(playerId: number): Promise<number | null>;

  getLeaderboard(limit: number, currentPlayerId?: number): Promise<LeaderboardResponse>;

  recordOnlineRaceResults(input: OnlineRaceRecordInput): Promise<Map<number, PlayerProfile>>;
}
