import { randomInt } from 'node:crypto';
import { Room, RoomActionError, type RoomPlayerInput } from './Room.ts';

/**
 * Алфавит кодов комнат без неоднозначных символов (исключены 0/O и 1/I).
 */
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 4;
export const MAX_ROOMS = 50;
const JANITOR_INTERVAL_MS = 30_000;
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;

export interface LeaveRoomResult {
  room: Room | null;
  roomDeleted: boolean;
}

/**
 * Реестр активных онлайн-комнат (Map<code, Room>) с генерацией 4-символьных кодов,
 * жёстким лимитом MAX_ROOMS = 50, маппингом playerId -> roomCode и сборщиком мусора.
 */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly playerToRoom = new Map<number, string>();
  private readonly janitorTimer: NodeJS.Timeout;
  private readonly onRoomExpired?: (room: Room) => void;

  constructor(options?: { onRoomExpired?: (room: Room) => void }) {
    this.onRoomExpired = options?.onRoomExpired;
    this.janitorTimer = setInterval(() => {
      this.cleanupStaleRooms();
    }, JANITOR_INTERVAL_MS);
    this.janitorTimer.unref();
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }

  public getRoomByCode(rawCode: string): Room | null {
    const code = rawCode.trim().toUpperCase();
    return this.rooms.get(code) ?? null;
  }

  public getRoomByPlayer(playerId: number): Room | null {
    const code = this.playerToRoom.get(playerId);
    if (!code) {
      return null;
    }
    const room = this.rooms.get(code) ?? null;
    if (!room) {
      this.playerToRoom.delete(playerId);
    }
    return room;
  }

  /**
   * Создаёт новую комнату. Если игрок уже находился в другой комнате, выводит его из неё.
   */
  public createRoom(
    player: RoomPlayerInput,
    planetIndex?: number,
    trackIndex?: number,
  ): { room: Room; previousRoom: Room | null } {
    const prev = this.leaveRoom(player.playerId);

    if (this.rooms.size >= MAX_ROOMS) {
      throw new RoomActionError(
        'MAX_ROOMS_REACHED',
        `Server room limit reached (${MAX_ROOMS} active rooms)`,
      );
    }

    const code = this.generateUniqueCode();
    const room = new Room(code, player, planetIndex, trackIndex);
    this.rooms.set(code, room);
    this.playerToRoom.set(player.playerId, code);

    return {
      room,
      previousRoom: prev.roomDeleted ? null : prev.room,
    };
  }

  /**
   * Подключает игрока к существующей комнате по 4-символьному коду.
   */
  public joinRoom(
    player: RoomPlayerInput,
    rawCode: string,
  ): { room: Room; previousRoom: Room | null } {
    const code = rawCode.trim().toUpperCase();
    const targetRoom = this.rooms.get(code);
    if (!targetRoom) {
      throw new RoomActionError('ROOM_NOT_FOUND', `Room "${code}" not found`);
    }

    // Если игрок уже в этой комнате — просто обновляем его слот
    const currentCode = this.playerToRoom.get(player.playerId);
    let previousRoom: Room | null = null;
    if (currentCode && currentCode !== code) {
      const prev = this.leaveRoom(player.playerId);
      previousRoom = prev.roomDeleted ? null : prev.room;
    }

    targetRoom.joinPlayer(player);
    this.playerToRoom.set(player.playerId, code);

    return { room: targetRoom, previousRoom };
  }

  /**
   * Явный выход игрока из комнаты (leave_room).
   * Пустая комната немедленно удаляется.
   */
  public leaveRoom(playerId: number): LeaveRoomResult {
    const code = this.playerToRoom.get(playerId);
    if (!code) {
      return { room: null, roomDeleted: false };
    }

    this.playerToRoom.delete(playerId);
    const room = this.rooms.get(code);
    if (!room) {
      return { room: null, roomDeleted: false };
    }

    const isEmpty = room.removePlayer(playerId);
    if (isEmpty) {
      this.deleteRoom(room);
      return { room, roomDeleted: true };
    }

    return { room, roomDeleted: false };
  }

  /**
   * Обработка отключения сокета игрока.
   */
  public handleDisconnect(playerId: number): LeaveRoomResult {
    const code = this.playerToRoom.get(playerId);
    if (!code) {
      return { room: null, roomDeleted: false };
    }

    const room = this.rooms.get(code);
    if (!room) {
      this.playerToRoom.delete(playerId);
      return { room: null, roomDeleted: false };
    }

    const isEmpty = room.handleDisconnect(playerId);
    if (room.phase === 'waiting') {
      this.playerToRoom.delete(playerId);
    }

    if (isEmpty) {
      this.deleteRoom(room);
      return { room, roomDeleted: true };
    }

    return { room, roomDeleted: false };
  }

  /**
   * Очищает пустые комнаты и комнаты, простаивающие более 30 минут.
   */
  public cleanupStaleRooms(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      const idleTooLong = now - room.lastActivityAt > ROOM_IDLE_TTL_MS;
      const noConnectedHumans = !room.hasConnectedHumans();
      if (idleTooLong || noConnectedHumans) {
        this.deleteRoom(room);
        this.onRoomExpired?.(room);
      }
    }
  }

  public shutdown(): void {
    clearInterval(this.janitorTimer);
    for (const room of this.rooms.values()) {
      room.stopRaceEngine();
    }
    this.rooms.clear();
    this.playerToRoom.clear();
  }

  private deleteRoom(room: Room): void {
    room.stopRaceEngine();
    this.rooms.delete(room.code);
    for (const member of room.getMembers()) {
      if (this.playerToRoom.get(member.playerId) === room.code) {
        this.playerToRoom.delete(member.playerId);
      }
    }
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new RoomActionError('MAX_ROOMS_REACHED', 'Unable to allocate unique room code');
  }
}
