/**
 * Общие сетевые TypeScript-контракты (HTTP API, WebSocket, онлайн-лобби, лидерборд).
 * Строго соответствует спецификации в docs/ARCHITECTURE.md (раздел 7.4).
 * Не зависит от DOM и Node.js — используется совместно клиентом и /server.
 */

import type {
  CarAmmo,
  CarClassId,
  CarColorId,
  CarStats,
  ControlState,
  HeroId,
  PickupKind,
  PlayerProfile,
  ProjectileKind,
  RaceResultEntry,
  Vec2,
  Vec3,
} from './game.ts';

export interface AuthSession {
  playerId: number;
  nickname: string;
  token: string;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: number;
  nickname: string;
  heroId: HeroId;
  activeCar: CarClassId;
  score: number;       // total_score
  wins: number;        // total_wins
  kills: number;       // total_kills
  planetIndex: number; // 0..3
  planetName: string;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  currentPlayer: LeaderboardEntry | null;
  totalPlayers: number;
}

export type RoomPhase = 'waiting' | 'countdown' | 'racing' | 'finished';

export interface RoomSlotSnapshot {
  slotIndex: 0 | 1 | 2 | 3;
  kind: 'human' | 'bot' | 'empty';
  playerId: number | null;
  nickname: string;
  heroId: HeroId;
  activeCar: CarClassId;
  carColor: CarColorId;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
}

export interface RoomSnapshot {
  code: string;               // 4 символа, например 'R7K2'
  phase: RoomPhase;
  hostPlayerId: number;
  planetIndex: 0 | 1 | 2 | 3;
  trackIndex: 0 | 1 | 2 | 3;
  trackId: string;
  trackName: string;
  slots: [RoomSlotSnapshot, RoomSlotSnapshot, RoomSlotSnapshot, RoomSlotSnapshot];
}

export interface OnlineRaceInit {
  roomCode: string;
  planetIndex: 0 | 1 | 2 | 3;
  trackIndex: 0 | 1 | 2 | 3;
  trackId: string;
  localCarId: string;
  cars: Array<{
    id: string;
    playerId: number | null;
    name: string;
    isBot: boolean;
    heroId: HeroId;
    classId: CarClassId;
    color: CarColorId;
    maxHp: number;
    stats: CarStats;
  }>;
}

export interface CarSnapshot {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  angle: number;
  pitch: number;
  groundZ: number;
  isAirborne: boolean;
  hp: number;
  nitroTimer: number;
  fireCooldown: number;
  invulnerableTimer: number;
  respawnTimer: number;
  isDestroyed: boolean;
  lap: number;
  nextCheckpointIndex: number;
  rank: 1 | 2 | 3 | 4;
  finished: boolean;
  finishTime: number | null;
  kills: number;
  moneyCollected: number;
  ammo: CarAmmo;
  lastInputSeq?: number; // последний обработанный сервером seq ввода для Client-Side Prediction
}

export interface ProjectileSnapshot {
  id: string;
  kind: ProjectileKind;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  angle: number;
  armDelay: number;
  ttl: number;
}

export interface RaceSnapshot {
  tick: number;
  serverTime: number;
  elapsedTime: number;
  countdownTimer: number;
  finishGraceTimer: number | null;
  cars: CarSnapshot[];
  projectiles: ProjectileSnapshot[];
  pickupStates: boolean[];
}

export type OnlineRaceEvent =
  | { kind: 'countdown_tick'; digit: 3 | 2 | 1 | 0 }
  | { kind: 'car_fired_missile'; carId: string }
  | { kind: 'car_dropped_mine'; carId: string }
  | { kind: 'car_nitro'; carId: string }
  | { kind: 'car_jump'; carId: string; isRamp: boolean }
  | {
      kind: 'wall_hit';
      carId: string;
      speed: number;
      pos: Vec3;
      normal: Vec2;
      destroyed: boolean;
      damage: number;
    }
  | {
      kind: 'car_collision';
      carAId: string;
      carBId: string;
      impactSpeed: number;
      pos: Vec3;
      normal: Vec2;
    }
  | {
      kind: 'projectile_hit';
      projKind: ProjectileKind;
      attackerCarId: string;
      targetCarId?: string;
      pos: Vec3;
      targetDestroyed: boolean;
    }
  | {
      kind: 'pickup_collected';
      carId: string;
      pickupKind: PickupKind;
      pos: Vec2;
      groundZ: number;
    }
  | { kind: 'lap_completed'; carId: string; newLap: number; isFinalLap: boolean }
  | { kind: 'car_finished'; carId: string; rank: 1 | 2 | 3 | 4; finishTime: number }
  | { kind: 'car_respawned'; carId: string }
  | { kind: 'lead_changed'; carId: string; name: string };

export interface OnlineRaceResultEntry extends RaceResultEntry {
  playerId: number | null;
  isBot: boolean;
  classId: CarClassId;
}

export type WsErrorCode =
  | 'UNAUTHORIZED'
  | 'INVALID_MESSAGE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_IN_RACE'
  | 'NOT_HOST'
  | 'NOT_ALL_READY'
  | 'MAX_ROOMS_REACHED'
  | 'RATE_LIMITED';

export type ClientWsMessage =
  | { type: 'auth'; token: string }
  | { type: 'create_room'; planetIndex?: number; trackIndex?: number }
  | { type: 'join_room'; roomCode: string }
  | { type: 'leave_room' }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'select_track'; planetIndex: number; trackIndex: number }
  | { type: 'sync_loadout'; heroId: HeroId; activeCar: CarClassId; carColor: CarColorId }
  | { type: 'start_race' }
  | { type: 'return_to_lobby' }
  | { type: 'input'; seq: number; controls: ControlState }
  | { type: 'ping'; clientTime: number };

export type ServerWsMessage =
  | { type: 'auth_ok'; playerId: number; nickname: string }
  | { type: 'error'; code: WsErrorCode; message: string }
  | { type: 'room_state'; room: RoomSnapshot }
  | { type: 'race_start'; init: OnlineRaceInit }
  | { type: 'race_snapshot'; snapshot: RaceSnapshot }
  | { type: 'race_events'; events: OnlineRaceEvent[] }
  | { type: 'race_finished'; results: OnlineRaceResultEntry[]; updatedProfile?: PlayerProfile }
  | { type: 'pong'; clientTime: number; serverTime: number };
