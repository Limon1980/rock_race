import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import type {
  CarClassId,
  CarColorId,
  HeroId,
  LeaderboardEntry,
  LeaderboardResponse,
  PlayerProfile,
} from '../../../src/types/index.ts';
import { getPlanetByIndex } from '../../../src/tracks/planets.ts';
import {
  PROFILE_VERSION,
  isCarClassId,
  isCarColorId,
  isHeroId,
  sanitizeAmmo,
  sanitizeDifficulty,
  sanitizeOwnedCars,
  sanitizeUpgradesByCar,
} from '../validation/profileValidation.ts';
import {
  NicknameTakenError,
  type OnlineRaceRecordInput,
  type PlayerRecord,
  type PlayerRepository,
} from './repository.ts';

export interface MySqlRepositoryOptions {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  allowPublicKeyRetrieval?: boolean;
}

interface PlayerRow extends RowDataPacket {
  id: number;
  nickname: string;
  token: string;
  hero_id: string;
  money: number;
  active_car: string;
  car_color: string;
  owned_cars_json: unknown;
  upgrades_json: unknown;
  ammo_json: unknown;
  planet_index: number;
  division: string;
  races_run: number;
  score: number;
  total_score: number;
  total_money_earned: number;
  total_races: number;
  total_wins: number;
  total_kills: number;
  sound_muted: number;
  difficulty?: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface LeaderboardRow extends RowDataPacket {
  id: number;
  nickname: string;
  hero_id: string;
  active_car: string;
  total_score: number;
  total_wins: number;
  total_kills: number;
  planet_index: number;
}

interface CountRow extends RowDataPacket {
  cnt: number;
}

interface MysqlErrorLike {
  code?: string;
}

const CREATE_PLAYERS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS players (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nickname           VARCHAR(16) NOT NULL,
  token              CHAR(64) NOT NULL,
  hero_id            VARCHAR(24) NOT NULL DEFAULT 'jake',
  money              INT UNSIGNED NOT NULL DEFAULT 0,
  active_car         VARCHAR(24) NOT NULL DEFAULT 'dirt_devil',
  car_color          VARCHAR(16) NOT NULL DEFAULT 'red',
  owned_cars_json    JSON NOT NULL,
  upgrades_json      JSON NOT NULL,
  ammo_json          JSON NOT NULL,
  planet_index       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  division           CHAR(1) NOT NULL DEFAULT 'B',
  races_run          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  score              INT UNSIGNED NOT NULL DEFAULT 0,
  total_score        INT UNSIGNED NOT NULL DEFAULT 0,
  total_money_earned INT UNSIGNED NOT NULL DEFAULT 0,
  total_races        INT UNSIGNED NOT NULL DEFAULT 0,
  total_wins         INT UNSIGNED NOT NULL DEFAULT 0,
  total_kills        INT UNSIGNED NOT NULL DEFAULT 0,
  sound_muted        TINYINT(1) NOT NULL DEFAULT 0,
  difficulty         VARCHAR(12) NOT NULL DEFAULT 'normal',
  created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_players_nickname (nickname),
  UNIQUE KEY uq_players_token (token),
  INDEX idx_players_leaderboard (total_score DESC, total_wins DESC, total_kills DESC, id ASC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

const CREATE_RACE_HISTORY_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS race_history (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_code      VARCHAR(8) NULL,
  mode           ENUM('single', 'online') NOT NULL DEFAULT 'online',
  track_id       VARCHAR(32) NOT NULL,
  planet_index   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  player_id      INT UNSIGNED NOT NULL,
  rank_pos       TINYINT UNSIGNED NOT NULL,
  score_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  money_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  kills          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  finish_time_ms INT UNSIGNED NULL,
  finished_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_race_history_player
    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  INDEX idx_race_history_player (player_id, finished_at DESC),
  INDEX idx_race_history_finished (finished_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

function parseJsonColumn(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return value;
}

function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function rowToPlayerRecord(row: PlayerRow): PlayerRecord {
  const heroId: HeroId = isHeroId(row.hero_id) ? row.hero_id : 'jake';
  const ownedCars = sanitizeOwnedCars(parseJsonColumn(row.owned_cars_json));
  const rawActiveCar = isCarClassId(row.active_car) ? row.active_car : 'dirt_devil';
  const activeCar: CarClassId = ownedCars.includes(rawActiveCar) ? rawActiveCar : 'dirt_devil';
  const carColor: CarColorId = isCarColorId(row.car_color) ? row.car_color : 'red';
  const planet = getPlanetByIndex(Number(row.planet_index));

  const profile: PlayerProfile = {
    version: PROFILE_VERSION,
    heroId,
    money: Math.max(0, Math.round(Number(row.money) || 0)),
    ownedCars,
    activeCar,
    carColor,
    upgradesByCar: sanitizeUpgradesByCar(parseJsonColumn(row.upgrades_json)),
    ammoStock: sanitizeAmmo(parseJsonColumn(row.ammo_json)),
    progress: {
      planetIndex: planet.index,
      planetName: planet.name,
      division: row.division === 'A' || row.division === 'B' ? row.division : planet.division,
      racesRun: Math.max(0, Math.min(4, Math.round(Number(row.races_run) || 0))),
      racesTotal: 4,
      score: Math.max(0, Math.round(Number(row.score) || 0)),
      scoreNeeded: planet.scoreNeeded,
    },
    careerStats: {
      totalScore: Math.max(0, Math.round(Number(row.total_score) || 0)),
      totalMoneyEarned: Math.max(0, Math.round(Number(row.total_money_earned) || 0)),
      totalKills: Math.max(0, Math.round(Number(row.total_kills) || 0)),
      totalRaces: Math.max(0, Math.round(Number(row.total_races) || 0)),
      totalWins: Math.max(0, Math.round(Number(row.total_wins) || 0)),
    },
    difficulty: sanitizeDifficulty(row.difficulty),
    soundMuted: Boolean(row.sound_muted),
  };

  return {
    id: Number(row.id),
    nickname: row.nickname,
    token: row.token,
    profile,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function rowToLeaderboardEntry(row: LeaderboardRow, rank: number): LeaderboardEntry {
  const planet = getPlanetByIndex(Number(row.planet_index));
  return {
    rank,
    playerId: Number(row.id),
    nickname: row.nickname,
    heroId: isHeroId(row.hero_id) ? row.hero_id : 'jake',
    activeCar: isCarClassId(row.active_car) ? row.active_car : 'dirt_devil',
    score: Math.max(0, Math.round(Number(row.total_score) || 0)),
    wins: Math.max(0, Math.round(Number(row.total_wins) || 0)),
    kills: Math.max(0, Math.round(Number(row.total_kills) || 0)),
    planetIndex: planet.index,
    planetName: planet.name,
  };
}

function isDuplicateEntryError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as MysqlErrorLike).code === 'ER_DUP_ENTRY'
  );
}

/**
 * Реализация PlayerRepository поверх MySQL 8.0 (mysql2/promise).
 */
export class MySqlRepository implements PlayerRepository {
  private readonly pool: Pool;

  constructor(options: MySqlRepositoryOptions) {
    this.pool = mysql.createPool({
      host: options.host,
      port: options.port,
      user: options.user,
      password: options.password,
      database: options.database,
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
      // Требуется для MySQL 8.0 (caching_sha2_password) по локальному loopback без TLS
      allowPublicKeyRetrieval: options.allowPublicKeyRetrieval ?? false,
    });
  }

  public async init(): Promise<void> {
    await this.pool.query('SELECT 1');
    await this.pool.query(CREATE_PLAYERS_TABLE_SQL);
    await this.pool.query(CREATE_RACE_HISTORY_TABLE_SQL);

    // Идемпотентная миграция колонки difficulty для существующих таблиц players
    const [colRows] = await this.pool.query<CountRow[]>(
      `SELECT COUNT(*) AS cnt
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'players'
         AND COLUMN_NAME = 'difficulty'`,
    );
    if (Number(colRows[0]?.cnt ?? 0) === 0) {
      await this.pool.query(
        `ALTER TABLE players ADD COLUMN difficulty VARCHAR(12) NOT NULL DEFAULT 'normal' AFTER sound_muted`,
      );
    }
  }

  public async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }

  public async createPlayer(
    nickname: string,
    token: string,
    initialProfile: PlayerProfile,
  ): Promise<PlayerRecord> {
    try {
      const [result] = await this.pool.query<ResultSetHeader>(
        `INSERT INTO players (
          nickname, token, hero_id, money, active_car, car_color,
          owned_cars_json, upgrades_json, ammo_json,
          planet_index, division, races_run, score,
          total_score, total_money_earned, total_races, total_wins, total_kills, sound_muted, difficulty
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          nickname,
          token,
          initialProfile.heroId,
          initialProfile.money,
          initialProfile.activeCar,
          initialProfile.carColor,
          JSON.stringify(initialProfile.ownedCars),
          JSON.stringify(initialProfile.upgradesByCar),
          JSON.stringify(initialProfile.ammoStock),
          initialProfile.progress.planetIndex,
          initialProfile.progress.division,
          initialProfile.progress.racesRun,
          initialProfile.progress.score,
          initialProfile.careerStats.totalScore,
          initialProfile.careerStats.totalMoneyEarned,
          initialProfile.careerStats.totalRaces,
          initialProfile.careerStats.totalWins,
          initialProfile.careerStats.totalKills,
          initialProfile.soundMuted ? 1 : 0,
          sanitizeDifficulty(initialProfile.difficulty),
        ],
      );

      const created = await this.findById(result.insertId);
      if (!created) {
        throw new Error('Failed to load newly created player');
      }
      return created;
    } catch (err: unknown) {
      if (isDuplicateEntryError(err)) {
        throw new NicknameTakenError();
      }
      throw err;
    }
  }

  public async findByToken(token: string): Promise<PlayerRecord | null> {
    const [rows] = await this.pool.query<PlayerRow[]>(
      'SELECT * FROM players WHERE token = ? LIMIT 1',
      [token],
    );
    const row = rows[0];
    return row ? rowToPlayerRecord(row) : null;
  }

  public async findById(playerId: number): Promise<PlayerRecord | null> {
    const [rows] = await this.pool.query<PlayerRow[]>(
      'SELECT * FROM players WHERE id = ? LIMIT 1',
      [playerId],
    );
    const row = rows[0];
    return row ? rowToPlayerRecord(row) : null;
  }

  public async updateProfile(
    playerId: number,
    profile: PlayerProfile,
  ): Promise<{ profile: PlayerProfile; updatedAt: string } | null> {
    const [result] = await this.pool.query<ResultSetHeader>(
      `UPDATE players SET
        hero_id = ?,
        money = ?,
        active_car = ?,
        car_color = ?,
        owned_cars_json = ?,
        upgrades_json = ?,
        ammo_json = ?,
        planet_index = ?,
        division = ?,
        races_run = ?,
        score = ?,
        total_score = ?,
        total_money_earned = ?,
        total_races = ?,
        total_wins = ?,
        total_kills = ?,
        sound_muted = ?,
        difficulty = ?
      WHERE id = ?`,
      [
        profile.heroId,
        profile.money,
        profile.activeCar,
        profile.carColor,
        JSON.stringify(profile.ownedCars),
        JSON.stringify(profile.upgradesByCar),
        JSON.stringify(profile.ammoStock),
        profile.progress.planetIndex,
        profile.progress.division,
        profile.progress.racesRun,
        profile.progress.score,
        profile.careerStats.totalScore,
        profile.careerStats.totalMoneyEarned,
        profile.careerStats.totalRaces,
        profile.careerStats.totalWins,
        profile.careerStats.totalKills,
        profile.soundMuted ? 1 : 0,
        sanitizeDifficulty(profile.difficulty),
        playerId,
      ],
    );

    if (result.affectedRows === 0) {
      return null;
    }

    const updated = await this.findById(playerId);
    if (!updated) {
      return null;
    }

    return {
      profile: updated.profile,
      updatedAt: updated.updatedAt,
    };
  }

  public async getPlayerRank(playerId: number): Promise<number | null> {
    const player = await this.findById(playerId);
    if (!player) {
      return null;
    }

    const { totalScore, totalWins, totalKills } = player.profile.careerStats;
    const [rows] = await this.pool.query<CountRow[]>(
      `SELECT COUNT(*) AS cnt
       FROM players
       WHERE total_score > ?
          OR (total_score = ? AND total_wins > ?)
          OR (total_score = ? AND total_wins = ? AND total_kills > ?)
          OR (total_score = ? AND total_wins = ? AND total_kills = ? AND id < ?)`,
      [
        totalScore,
        totalScore,
        totalWins,
        totalScore,
        totalWins,
        totalKills,
        totalScore,
        totalWins,
        totalKills,
        playerId,
      ],
    );

    return Number(rows[0]?.cnt ?? 0) + 1;
  }

  public async getLeaderboard(
    limit: number,
    currentPlayerId?: number,
  ): Promise<LeaderboardResponse> {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit) || 20));

    const [topRows] = await this.pool.query<LeaderboardRow[]>(
      `SELECT id, nickname, hero_id, active_car, total_score, total_wins, total_kills, planet_index
       FROM players
       ORDER BY total_score DESC, total_wins DESC, total_kills DESC, id ASC
       LIMIT ?`,
      [safeLimit],
    );

    const [countRows] = await this.pool.query<CountRow[]>(
      'SELECT COUNT(*) AS cnt FROM players',
    );
    const totalPlayers = Number(countRows[0]?.cnt ?? 0);

    const entries: LeaderboardEntry[] = topRows.map((row, idx) =>
      rowToLeaderboardEntry(row, idx + 1),
    );

    let currentPlayer: LeaderboardEntry | null = null;
    if (currentPlayerId !== undefined) {
      const existing = entries.find((entry) => entry.playerId === currentPlayerId);
      if (existing) {
        currentPlayer = existing;
      } else {
        const [playerRows] = await this.pool.query<LeaderboardRow[]>(
          `SELECT id, nickname, hero_id, active_car, total_score, total_wins, total_kills, planet_index
           FROM players
           WHERE id = ?
           LIMIT 1`,
          [currentPlayerId],
        );
        const targetRow = playerRows[0];
        if (targetRow) {
          const rank = (await this.getPlayerRank(currentPlayerId)) ?? totalPlayers;
          currentPlayer = rowToLeaderboardEntry(targetRow, rank);
        }
      }
    }

    return {
      entries,
      currentPlayer,
      totalPlayers,
    };
  }

  public async recordOnlineRaceResults(
    input: OnlineRaceRecordInput,
  ): Promise<Map<number, PlayerProfile>> {
    const updatedProfiles = new Map<number, PlayerProfile>();
    if (input.results.length === 0) {
      return updatedProfiles;
    }

    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();

      const safePlanetIndex = Math.max(0, Math.min(3, Math.round(input.planetIndex)));

      for (const item of input.results) {
        const safeMoney = Math.max(0, Math.round(item.moneyEarned));
        const safeScore = Math.max(0, Math.round(item.scoreEarned));
        const safeKills = Math.max(0, Math.min(255, Math.round(item.kills)));
        const winDelta = item.rank === 1 ? 1 : 0;
        const finishTimeMs =
          item.finishTimeMs !== null && Number.isFinite(item.finishTimeMs)
            ? Math.max(0, Math.round(item.finishTimeMs))
            : null;

        await connection.query<ResultSetHeader>(
          `UPDATE players SET
            money = money + ?,
            total_score = total_score + ?,
            total_money_earned = total_money_earned + ?,
            total_races = total_races + 1,
            total_wins = total_wins + ?,
            total_kills = total_kills + ?
          WHERE id = ?`,
          [safeMoney, safeScore, safeMoney, winDelta, safeKills, item.playerId],
        );

        await connection.query<ResultSetHeader>(
          `INSERT INTO race_history (
            room_code, mode, track_id, planet_index, player_id,
            rank_pos, score_earned, money_earned, kills, finish_time_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.roomCode,
            input.mode,
            input.trackId.slice(0, 32),
            safePlanetIndex,
            item.playerId,
            item.rank,
            safeScore,
            safeMoney,
            safeKills,
            finishTimeMs,
          ],
        );

        const [rows] = await connection.query<PlayerRow[]>(
          'SELECT * FROM players WHERE id = ? LIMIT 1',
          [item.playerId],
        );
        const updatedRow = rows[0];
        if (updatedRow) {
          updatedProfiles.set(item.playerId, rowToPlayerRecord(updatedRow).profile);
        }
      }

      await connection.commit();
      return updatedProfiles;
    } catch (err: unknown) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }
}
