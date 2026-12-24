import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type {
  CarClassId,
  CarColorId,
  ClientWsMessage,
  ControlState,
  HeroId,
  ServerWsMessage,
  WsErrorCode,
} from '../../../src/types/index.ts';
import type { PlayerRepository } from '../db/repository.ts';
import { RoomRaceEngine } from '../game/RoomRaceEngine.ts';
import { Room, RoomActionError } from '../rooms/Room.ts';
import type { RoomManager } from '../rooms/RoomManager.ts';

const WS_PATH = '/ws';
const MAX_PAYLOAD_BYTES = 16 * 1024;
const AUTH_TIMEOUT_MS = 10_000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const RATE_LIMIT_MAX_MSG_PER_SEC = 120;
const RATE_LIMIT_WINDOW_MS = 1_000;

const VALID_HERO_IDS = new Set<HeroId>(['jake', 'tarquin', 'katarina', 'cyberhawk']);
const VALID_CAR_CLASSES = new Set<CarClassId>([
  'dirt_devil',
  'marauder',
  'battle_trak',
  'air_blade',
]);
const VALID_CAR_COLORS = new Set<CarColorId>(['red', 'blue', 'yellow', 'green', 'dark']);

interface ClientConnection {
  ws: WebSocket;
  isAlive: boolean;
  playerId: number | null;
  nickname: string | null;
  authTimer: NodeJS.Timeout | null;
  msgWindowStart: number;
  msgCountInWindow: number;
}

export interface WsServerOptions {
  server: HttpServer;
  repo: PlayerRepository;
  roomManager: RoomManager;
  onRaceStartRequested?: (room: Room) => void;
  onPlayerInput?: (playerId: number, room: Room, seq: number, controls: ControlState) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseControlState(raw: unknown): ControlState | null {
  if (!isRecord(raw)) {
    return null;
  }
  const fields: Array<keyof ControlState> = [
    'accelerate',
    'brake',
    'turnLeft',
    'turnRight',
    'fireMissile',
    'dropMine',
    'useNitro',
    'jump',
  ];
  for (const field of fields) {
    if (typeof raw[field] !== 'boolean') {
      return null;
    }
  }
  return {
    accelerate: raw.accelerate as boolean,
    brake: raw.brake as boolean,
    turnLeft: raw.turnLeft as boolean,
    turnRight: raw.turnRight as boolean,
    fireMissile: raw.fireMissile as boolean,
    dropMine: raw.dropMine as boolean,
    useNitro: raw.useNitro as boolean,
    jump: raw.jump as boolean,
  };
}

/**
 * Строгий парсер входящих WS-сообщений клиента без использования any.
 */
function parseClientWsMessage(raw: string): ClientWsMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  switch (parsed.type) {
    case 'auth': {
      if (typeof parsed.token !== 'string' || parsed.token.length === 0 || parsed.token.length > 128) {
        return null;
      }
      return { type: 'auth', token: parsed.token };
    }
    case 'create_room': {
      const planetIndex =
        typeof parsed.planetIndex === 'number' && Number.isFinite(parsed.planetIndex)
          ? parsed.planetIndex
          : undefined;
      const trackIndex =
        typeof parsed.trackIndex === 'number' && Number.isFinite(parsed.trackIndex)
          ? parsed.trackIndex
          : undefined;
      return { type: 'create_room', planetIndex, trackIndex };
    }
    case 'join_room': {
      if (typeof parsed.roomCode !== 'string' || parsed.roomCode.trim().length === 0 || parsed.roomCode.length > 16) {
        return null;
      }
      return { type: 'join_room', roomCode: parsed.roomCode };
    }
    case 'leave_room':
      return { type: 'leave_room' };
    case 'set_ready': {
      if (typeof parsed.ready !== 'boolean') {
        return null;
      }
      return { type: 'set_ready', ready: parsed.ready };
    }
    case 'select_track': {
      if (
        typeof parsed.planetIndex !== 'number' ||
        !Number.isFinite(parsed.planetIndex) ||
        typeof parsed.trackIndex !== 'number' ||
        !Number.isFinite(parsed.trackIndex)
      ) {
        return null;
      }
      return {
        type: 'select_track',
        planetIndex: parsed.planetIndex,
        trackIndex: parsed.trackIndex,
      };
    }
    case 'sync_loadout': {
      if (
        typeof parsed.heroId !== 'string' ||
        !VALID_HERO_IDS.has(parsed.heroId as HeroId) ||
        typeof parsed.activeCar !== 'string' ||
        !VALID_CAR_CLASSES.has(parsed.activeCar as CarClassId) ||
        typeof parsed.carColor !== 'string' ||
        !VALID_CAR_COLORS.has(parsed.carColor as CarColorId)
      ) {
        return null;
      }
      return {
        type: 'sync_loadout',
        heroId: parsed.heroId as HeroId,
        activeCar: parsed.activeCar as CarClassId,
        carColor: parsed.carColor as CarColorId,
      };
    }
    case 'start_race':
      return { type: 'start_race' };
    case 'return_to_lobby':
      return { type: 'return_to_lobby' };
    case 'input': {
      if (typeof parsed.seq !== 'number' || !Number.isFinite(parsed.seq)) {
        return null;
      }
      const controls = parseControlState(parsed.controls);
      if (!controls) {
        return null;
      }
      return { type: 'input', seq: parsed.seq, controls };
    }
    case 'ping': {
      if (typeof parsed.clientTime !== 'number' || !Number.isFinite(parsed.clientTime)) {
        return null;
      }
      return { type: 'ping', clientTime: parsed.clientTime };
    }
    default:
      return null;
  }
}

/**
 * WebSocket-сервер комнат и онлайн-лобби Rock n' Roll Racing (`/ws`).
 * Реализует авторизацию по токену, heartbeat ping/pong (25 с), rate limit (120 msg/s)
 * и маршрутизацию всех команд лобби.
 */
export class WsServer {
  private readonly wss: WebSocketServer;
  private readonly repo: PlayerRepository;
  private readonly roomManager: RoomManager;
  private readonly onRaceStartRequested?: (room: Room) => void;
  private readonly onPlayerInput?: (
    playerId: number,
    room: Room,
    seq: number,
    controls: ControlState,
  ) => void;

  private readonly connections = new Map<WebSocket, ClientConnection>();
  private readonly playerSockets = new Map<number, ClientConnection>();
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(options: WsServerOptions) {
    this.repo = options.repo;
    this.roomManager = options.roomManager;
    this.onRaceStartRequested = options.onRaceStartRequested;
    this.onPlayerInput = options.onPlayerInput;

    this.wss = new WebSocketServer({
      server: options.server,
      path: WS_PATH,
      maxPayload: MAX_PAYLOAD_BYTES,
    });

    this.wss.on('connection', (ws: WebSocket) => {
      this.handleConnection(ws);
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  /**
   * Отправляет типизированное сообщение конкретному игроку (если его сокет открыт).
   */
  public sendToPlayer(playerId: number, msg: ServerWsMessage): void {
    const conn = this.playerSockets.get(playerId);
    if (!conn) {
      return;
    }
    this.sendRaw(conn.ws, msg);
  }

  /**
   * Рассылает сообщение всем подключённым участникам указанной комнаты.
   */
  public broadcastToRoom(room: Room, msg: ServerWsMessage): void {
    const payload = JSON.stringify(msg);
    for (const playerId of room.getConnectedPlayerIds()) {
      const conn = this.playerSockets.get(playerId);
      if (conn && conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.send(payload);
      }
    }
  }

  /**
   * Рассылает актуальный RoomSnapshot всем участникам комнаты.
   */
  public broadcastRoomState(room: Room): void {
    this.broadcastToRoom(room, {
      type: 'room_state',
      room: room.toSnapshot(),
    });
  }

  /**
   * Корректная остановка WebSocket-сервера при SIGINT/SIGTERM.
   */
  public async shutdown(): Promise<void> {
    clearInterval(this.heartbeatTimer);

    for (const conn of this.connections.values()) {
      if (conn.authTimer) {
        clearTimeout(conn.authTimer);
        conn.authTimer = null;
      }
      if (
        conn.ws.readyState === WebSocket.OPEN ||
        conn.ws.readyState === WebSocket.CONNECTING
      ) {
        conn.ws.close(1001, 'Server shutting down');
      }
    }

    this.connections.clear();
    this.playerSockets.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private handleConnection(ws: WebSocket): void {
    const conn: ClientConnection = {
      ws,
      isAlive: true,
      playerId: null,
      nickname: null,
      authTimer: null,
      msgWindowStart: Date.now(),
      msgCountInWindow: 0,
    };

    conn.authTimer = setTimeout(() => {
      if (conn.playerId === null && ws.readyState === WebSocket.OPEN) {
        this.sendError(ws, 'UNAUTHORIZED', 'Authentication timeout');
        ws.close(4001, 'Authentication timeout');
      }
    }, AUTH_TIMEOUT_MS);
    conn.authTimer.unref();

    this.connections.set(ws, conn);

    ws.on('pong', () => {
      conn.isAlive = true;
    });

    ws.on('message', (data: RawData) => {
      conn.isAlive = true;
      void this.handleMessage(conn, data);
    });

    ws.on('close', () => {
      this.handleClose(conn);
    });

    ws.on('error', () => {
      this.handleClose(conn);
    });
  }

  private runHeartbeat(): void {
    for (const conn of this.connections.values()) {
      if (!conn.isAlive) {
        conn.ws.terminate();
        continue;
      }
      conn.isAlive = false;
      if (conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.ping();
      }
    }
  }

  private checkRateLimit(conn: ClientConnection): boolean {
    const now = Date.now();
    if (now - conn.msgWindowStart >= RATE_LIMIT_WINDOW_MS) {
      conn.msgWindowStart = now;
      conn.msgCountInWindow = 1;
      return true;
    }
    conn.msgCountInWindow += 1;
    return conn.msgCountInWindow <= RATE_LIMIT_MAX_MSG_PER_SEC;
  }

  private async handleMessage(conn: ClientConnection, data: RawData): Promise<void> {
    if (!this.checkRateLimit(conn)) {
      this.sendError(conn.ws, 'RATE_LIMITED', 'Too many WebSocket messages');
      return;
    }

    const rawText = typeof data === 'string' ? data : data.toString('utf8');
    const msg = parseClientWsMessage(rawText);
    if (!msg) {
      this.sendError(conn.ws, 'INVALID_MESSAGE', 'Malformed WebSocket message');
      return;
    }

    // Ping разрешён даже до завершения auth
    if (msg.type === 'ping') {
      this.sendRaw(conn.ws, {
        type: 'pong',
        clientTime: msg.clientTime,
        serverTime: Date.now(),
      });
      return;
    }

    if (msg.type === 'auth') {
      await this.handleAuth(conn, msg.token);
      return;
    }

    if (conn.playerId === null || conn.nickname === null) {
      this.sendError(conn.ws, 'UNAUTHORIZED', 'Authenticate first using auth message');
      return;
    }

    try {
      await this.handleAuthenticatedMessage(conn, msg);
    } catch (err: unknown) {
      if (err instanceof RoomActionError) {
        this.sendError(conn.ws, err.code, err.message);
        return;
      }
      console.error('[ws] Error handling message:', err);
      this.sendError(conn.ws, 'INVALID_MESSAGE', 'Internal room action error');
    }
  }

  private async handleAuth(conn: ClientConnection, token: string): Promise<void> {
    const player = await this.repo.findByToken(token);
    if (!player) {
      this.sendError(conn.ws, 'UNAUTHORIZED', 'Invalid authentication token');
      conn.ws.close(4001, 'Invalid authentication token');
      return;
    }

    // Сокет мог уже закрыться пока шёл запрос в БД
    if (conn.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }

    // Если игрок уже подключён с другого сокета — аккуратно заменяем старый сокет
    const existingConn = this.playerSockets.get(player.id);
    if (existingConn && existingConn !== conn) {
      // Отвязываем playerId перед закрытием, чтобы handleClose не удалил игрока из комнаты
      existingConn.playerId = null;
      existingConn.nickname = null;
      if (existingConn.ws.readyState === WebSocket.OPEN) {
        existingConn.ws.close(4000, 'Replaced by new session');
      }
    }

    conn.playerId = player.id;
    conn.nickname = player.nickname;
    this.playerSockets.set(player.id, conn);

    this.sendRaw(conn.ws, {
      type: 'auth_ok',
      playerId: player.id,
      nickname: player.nickname,
    });

    // Если игрок уже числится в активной комнате (reconnect) — восстанавливаем его состояние
    const existingRoom = this.roomManager.getRoomByPlayer(player.id);
    if (existingRoom) {
      const member = existingRoom.getMember(player.id);
      if (member) {
        member.connected = true;
        member.profile = player.profile;
        member.heroId = player.profile.heroId;
        member.activeCar = player.profile.activeCar;
        member.carColor = player.profile.carColor;
        this.broadcastRoomState(existingRoom);
      }
    }
  }

  private async handleAuthenticatedMessage(
    conn: ClientConnection,
    msg: Exclude<ClientWsMessage, { type: 'auth' } | { type: 'ping' }>,
  ): Promise<void> {
    const playerId = conn.playerId as number;

    switch (msg.type) {
      case 'create_room': {
        const record = await this.repo.findById(playerId);
        if (!record) {
          this.sendError(conn.ws, 'UNAUTHORIZED', 'Player profile not found');
          return;
        }
        const { room, previousRoom } = this.roomManager.createRoom(
          {
            playerId: record.id,
            nickname: record.nickname,
            profile: record.profile,
          },
          msg.planetIndex,
          msg.trackIndex,
        );
        if (previousRoom) {
          this.broadcastRoomState(previousRoom);
        }
        this.broadcastRoomState(room);
        return;
      }

      case 'join_room': {
        const record = await this.repo.findById(playerId);
        if (!record) {
          this.sendError(conn.ws, 'UNAUTHORIZED', 'Player profile not found');
          return;
        }
        const { room, previousRoom } = this.roomManager.joinRoom(
          {
            playerId: record.id,
            nickname: record.nickname,
            profile: record.profile,
          },
          msg.roomCode,
        );
        if (previousRoom) {
          this.broadcastRoomState(previousRoom);
        }
        this.broadcastRoomState(room);
        return;
      }

      case 'leave_room': {
        const result = this.roomManager.leaveRoom(playerId);
        if (result.room && !result.roomDeleted) {
          this.broadcastRoomState(result.room);
        }
        return;
      }

      case 'set_ready': {
        const room = this.roomManager.getRoomByPlayer(playerId);
        if (!room) {
          this.sendError(conn.ws, 'ROOM_NOT_FOUND', 'You are not in a room');
          return;
        }
        room.setReady(playerId, msg.ready);
        this.broadcastRoomState(room);
        return;
      }

      case 'select_track': {
        const room = this.roomManager.getRoomByPlayer(playerId);
        if (!room) {
          this.sendError(conn.ws, 'ROOM_NOT_FOUND', 'You are not in a room');
          return;
        }
        room.selectTrack(playerId, msg.planetIndex, msg.trackIndex);
        this.broadcastRoomState(room);
        return;
      }

      case 'sync_loadout': {
        const room = this.roomManager.getRoomByPlayer(playerId);
        if (!room) {
          // Если игрок ещё не в комнате, просто игнорируем без ошибки
          return;
        }
        const record = await this.repo.findById(playerId);
        room.syncLoadout(playerId, msg.heroId, msg.activeCar, msg.carColor, record?.profile);
        this.broadcastRoomState(room);
        return;
      }

      case 'start_race': {
        const room = this.roomManager.getRoomByPlayer(playerId);
        if (!room) {
          this.sendError(conn.ws, 'ROOM_NOT_FOUND', 'You are not in a room');
          return;
        }

        // Обновляем профили всех участников комнаты из БД для точных статов
        for (const member of room.getMembers()) {
          const fresh = await this.repo.findById(member.playerId);
          if (fresh) {
            member.profile = fresh.profile;
          }
        }

        const roster = room.startRace(playerId);
        this.broadcastRoomState(room);

        for (const memberId of room.getConnectedPlayerIds()) {
          const init = room.buildRaceInitForPlayer(memberId);
          if (init) {
            this.sendToPlayer(memberId, {
              type: 'race_start',
              init,
            });
          }
        }

        // Запускаем авторитетный серверный цикл гонки 60 Гц
        room.stopRaceEngine();
        const engine = new RoomRaceEngine({
          room,
          roster,
          repo: this.repo,
          broadcast: (outgoing) => this.broadcastToRoom(room, outgoing),
          sendToPlayer: (targetId, outgoing) => this.sendToPlayer(targetId, outgoing),
          onPhaseChanged: () => this.broadcastRoomState(room),
        });
        room.raceEngine = engine;
        engine.start();

        this.onRaceStartRequested?.(room);
        return;
      }

      case 'return_to_lobby': {
        const room = this.roomManager.getRoomByPlayer(playerId);
        if (!room) {
          this.sendError(conn.ws, 'ROOM_NOT_FOUND', 'You are not in a room');
          return;
        }
        room.returnToLobby(playerId);
        this.broadcastRoomState(room);
        return;
      }

      case 'input': {
        const room = this.roomManager.getRoomByPlayer(playerId);
        if (room) {
          room.raceEngine?.applyPlayerInput(playerId, msg.seq, msg.controls);
          this.onPlayerInput?.(playerId, room, msg.seq, msg.controls);
        }
        return;
      }
    }
  }

  private handleClose(conn: ClientConnection): void {
    if (!this.connections.has(conn.ws)) {
      return;
    }
    this.connections.delete(conn.ws);

    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }

    if (conn.playerId !== null) {
      const playerId = conn.playerId;
      conn.playerId = null;

      if (this.playerSockets.get(playerId) === conn) {
        this.playerSockets.delete(playerId);
        const result = this.roomManager.handleDisconnect(playerId);
        if (result.room && !result.roomDeleted) {
          this.broadcastRoomState(result.room);
        }
      }
    }
  }

  private sendError(ws: WebSocket, code: WsErrorCode, message: string): void {
    this.sendRaw(ws, { type: 'error', code, message });
  }

  private sendRaw(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}
