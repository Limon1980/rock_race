import type {
  CarClassId,
  CarColorId,
  CarStats,
  HeroId,
  OnlineRaceInit,
  PlayerProfile,
  RoomPhase,
  RoomSlotSnapshot,
  RoomSnapshot,
  WsErrorCode,
} from '../../../src/types/index.ts';
import {
  ALL_CAR_COLORS,
  ALL_HERO_IDS,
  CAR_CATALOG,
  getCarCatalogEntry,
} from '../../../src/core/GameData.ts';
import { calculatePlayerCarStats } from '../../../src/core/StatCalculator.ts';
import { getPlanetByIndex } from '../../../src/tracks/planets.ts';
import { getTracksForPlanet, TRACK_CATALOG } from '../../../src/tracks/trackCatalog.ts';
import type { RoomRaceEngine } from '../game/RoomRaceEngine.ts';

export class RoomActionError extends Error {
  public readonly code: WsErrorCode;

  constructor(code: WsErrorCode, message: string) {
    super(message);
    this.name = 'RoomActionError';
    this.code = code;
  }
}

export interface RoomMember {
  slotIndex: 0 | 1 | 2 | 3;
  playerId: number;
  nickname: string;
  heroId: HeroId;
  activeCar: CarClassId;
  carColor: CarColorId;
  profile: PlayerProfile;
  ready: boolean;
  connected: boolean;
}

export interface RoomPlayerInput {
  playerId: number;
  nickname: string;
  profile: PlayerProfile;
}

interface BotRosterEntry {
  slotIndex: 0 | 1 | 2 | 3;
  id: string;
  name: string;
  heroId: HeroId;
  classId: CarClassId;
  color: CarColorId;
  stats: CarStats;
}

const BOT_NAMES_BY_HERO: Record<HeroId, string> = {
  jake: 'BOT-JAKE',
  tarquin: 'BOT-TARQUIN',
  katarina: 'BOT-KATARINA',
  cyberhawk: 'BOT-CYBERHAWK',
};

const SLOT_INDICES: readonly [0, 1, 2, 3] = [0, 1, 2, 3];

function clampIndex03(value: number | undefined): 0 | 1 | 2 | 3 {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.max(0, Math.min(3, Math.round(value)));
  return rounded as 0 | 1 | 2 | 3;
}

function buildBotStats(classId: CarClassId, botSkill: number): CarStats {
  const base = getCarCatalogEntry(classId).baseStats;
  const clampedSkill = Math.max(0.65, Math.min(1.15, botSkill));
  // Плавное масштабирование характеристик ИИ-бота под сложность планеты
  const paceScale = 0.88 + (clampedSkill - 0.7) * 0.34;
  // Мягкая настройка подвески ботов в зависимости от планеты (от 0.08 на CHEM VI до 0.44 на INFERNO)
  const bumpDamping = Number(
    Math.max(0, Math.min(0.65, (base.bumpDamping ?? 0) + 0.08 + (clampedSkill - 0.7) * 1.0)).toFixed(3),
  );
  return {
    maxSpeed: Math.round(base.maxSpeed * paceScale),
    acceleration: Math.round(base.acceleration * paceScale),
    turnRate: Number((base.turnRate * (0.94 + (clampedSkill - 0.7) * 0.14)).toFixed(3)),
    lateralGrip: Number((base.lateralGrip * (0.95 + (clampedSkill - 0.7) * 0.12)).toFixed(3)),
    jumpImpulse: base.jumpImpulse,
    maxHp: base.maxHp,
    mass: base.mass,
    bumpDamping,
    iceGripBonus: base.iceGripBonus ?? 0,
    rampBoostMultiplier: base.rampBoostMultiplier ?? 1,
    hoverSmoothness: base.hoverSmoothness ?? 0,
    turnSpeedRetention: base.turnSpeedRetention ?? 0,
  };
}

/**
 * Модель игровой комнаты (до 4 живых игроков с автозаполнением оставшихся слотов BotAI при старте).
 */
export class Room {
  public readonly code: string;
  public readonly createdAt: number;
  public lastActivityAt: number;

  public phase: RoomPhase = 'waiting';
  public hostPlayerId: number;
  public planetIndex: 0 | 1 | 2 | 3;
  public trackIndex: 0 | 1 | 2 | 3;
  public raceEngine: RoomRaceEngine | null = null;

  private readonly slots: [
    RoomMember | null,
    RoomMember | null,
    RoomMember | null,
    RoomMember | null,
  ] = [null, null, null, null];

  private raceRoster: OnlineRaceInit['cars'] | null = null;
  private botSlotsByIndex = new Map<0 | 1 | 2 | 3, BotRosterEntry>();

  constructor(
    code: string,
    host: RoomPlayerInput,
    planetIndex?: number,
    trackIndex?: number,
  ) {
    const now = Date.now();
    this.code = code;
    this.createdAt = now;
    this.lastActivityAt = now;
    this.hostPlayerId = host.playerId;
    this.planetIndex = clampIndex03(planetIndex);
    this.trackIndex = clampIndex03(trackIndex);

    this.slots[0] = {
      slotIndex: 0,
      playerId: host.playerId,
      nickname: host.nickname,
      heroId: host.profile.heroId,
      activeCar: host.profile.activeCar,
      carColor: host.profile.carColor,
      profile: host.profile,
      ready: true,
      connected: true,
    };
  }

  public touch(): void {
    this.lastActivityAt = Date.now();
  }

  public getTrackMeta(): { trackId: string; trackName: string } {
    const planet = getPlanetByIndex(this.planetIndex);
    const planetTracks = getTracksForPlanet(planet.id);
    const entry = planetTracks[this.trackIndex] ?? TRACK_CATALOG[0];
    return {
      trackId: entry.id,
      trackName: entry.name,
    };
  }

  public getMembers(): RoomMember[] {
    const result: RoomMember[] = [];
    for (const slot of this.slots) {
      if (slot !== null) {
        result.push(slot);
      }
    }
    return result;
  }

  public getConnectedPlayerIds(): number[] {
    const ids: number[] = [];
    for (const slot of this.slots) {
      if (slot !== null && slot.connected) {
        ids.push(slot.playerId);
      }
    }
    return ids;
  }

  public getMember(playerId: number): RoomMember | null {
    for (const slot of this.slots) {
      if (slot !== null && slot.playerId === playerId) {
        return slot;
      }
    }
    return null;
  }

  public hasConnectedHumans(): boolean {
    return this.slots.some((slot) => slot !== null && slot.connected);
  }

  public getHumanCount(): number {
    let count = 0;
    for (const slot of this.slots) {
      if (slot !== null) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Добавляет игрока в первый свободный слот (или переподключает существующего).
   */
  public joinPlayer(player: RoomPlayerInput): RoomMember {
    const existing = this.getMember(player.playerId);
    if (existing) {
      existing.nickname = player.nickname;
      existing.profile = player.profile;
      existing.heroId = player.profile.heroId;
      existing.activeCar = player.profile.activeCar;
      existing.carColor = player.profile.carColor;
      existing.connected = true;
      this.touch();
      return existing;
    }

    if (this.phase !== 'waiting') {
      throw new RoomActionError('ROOM_IN_RACE', 'Race is already in progress in this room');
    }

    const freeIndex = SLOT_INDICES.find((idx) => this.slots[idx] === null);
    if (freeIndex === undefined) {
      throw new RoomActionError('ROOM_FULL', 'Room is full (4/4 players)');
    }

    const member: RoomMember = {
      slotIndex: freeIndex,
      playerId: player.playerId,
      nickname: player.nickname,
      heroId: player.profile.heroId,
      activeCar: player.profile.activeCar,
      carColor: player.profile.carColor,
      profile: player.profile,
      ready: false,
      connected: true,
    };

    this.slots[freeIndex] = member;
    this.touch();
    return member;
  }

  /**
   * Удаляет игрока из комнаты (явный выход или отключение в фазе waiting).
   * Возвращает true, если в комнате не осталось живых подключённых игроков.
   */
  public removePlayer(playerId: number): boolean {
    let removed = false;
    for (const idx of SLOT_INDICES) {
      const slot = this.slots[idx];
      if (slot !== null && slot.playerId === playerId) {
        this.slots[idx] = null;
        removed = true;
        break;
      }
    }

    if (removed) {
      this.touch();
      if (this.hostPlayerId === playerId) {
        this.reassignHost();
      }
    }

    return !this.hasConnectedHumans();
  }

  /**
   * Обработка разрыва сокета игрока:
   * - в фазе waiting: слот освобождается сразу;
   * - в фазах countdown/racing/finished: игрок помечается connected = false.
   * Возвращает true, если подключённых игроков больше нет и комнату нужно удалить.
   */
  public handleDisconnect(playerId: number): boolean {
    if (this.phase === 'waiting') {
      return this.removePlayer(playerId);
    }

    const member = this.getMember(playerId);
    if (!member) {
      return !this.hasConnectedHumans();
    }

    member.connected = false;
    this.touch();

    if (this.hostPlayerId === playerId) {
      this.reassignHost();
    }

    return !this.hasConnectedHumans();
  }

  public setReady(playerId: number, ready: boolean): void {
    if (this.phase !== 'waiting') {
      throw new RoomActionError('ROOM_IN_RACE', 'Cannot change ready state during a race');
    }
    const member = this.getMember(playerId);
    if (!member) {
      throw new RoomActionError('ROOM_NOT_FOUND', 'Player is not in this room');
    }
    // Хост всегда считается готовым
    member.ready = member.playerId === this.hostPlayerId ? true : ready;
    this.touch();
  }

  public selectTrack(playerId: number, planetIndex: number, trackIndex: number): void {
    if (this.hostPlayerId !== playerId) {
      throw new RoomActionError('NOT_HOST', 'Only the room host can select the track');
    }
    if (this.phase !== 'waiting') {
      throw new RoomActionError('ROOM_IN_RACE', 'Cannot change track while race is active');
    }
    this.planetIndex = clampIndex03(planetIndex);
    this.trackIndex = clampIndex03(trackIndex);
    this.touch();
  }

  public syncLoadout(
    playerId: number,
    heroId: HeroId,
    activeCar: CarClassId,
    carColor: CarColorId,
    freshProfile?: PlayerProfile,
  ): void {
    const member = this.getMember(playerId);
    if (!member) {
      throw new RoomActionError('ROOM_NOT_FOUND', 'Player is not in this room');
    }
    if (freshProfile) {
      member.profile = freshProfile;
    }
    member.heroId = heroId;
    member.activeCar = activeCar;
    member.carColor = carColor;
    this.touch();
  }

  /**
   * Валидирует старт заезда хостом, формирует стартовый ростер из 4 машин
   * (живые игроки + автозаполнение свободных слотов ботами) и переводит комнату в countdown.
   */
  public startRace(playerId: number): OnlineRaceInit['cars'] {
    if (this.hostPlayerId !== playerId) {
      throw new RoomActionError('NOT_HOST', 'Only the room host can start the race');
    }
    if (this.phase !== 'waiting') {
      throw new RoomActionError('ROOM_IN_RACE', 'Race is already started');
    }

    for (const slot of this.slots) {
      if (slot !== null && slot.connected && slot.playerId !== this.hostPlayerId && !slot.ready) {
        throw new RoomActionError('NOT_ALL_READY', 'All guests must be READY before starting');
      }
    }

    const planet = getPlanetByIndex(this.planetIndex);
    const usedHeroes = new Set<HeroId>();
    const usedClasses = new Set<CarClassId>();
    const usedColors = new Set<CarColorId>();

    for (const slot of this.slots) {
      if (slot !== null) {
        usedHeroes.add(slot.heroId);
        usedClasses.add(slot.activeCar);
        usedColors.add(slot.carColor);
      }
    }

    const availableHeroes = ALL_HERO_IDS.filter((h) => !usedHeroes.has(h));
    const availableClasses = CAR_CATALOG.map((c) => c.id).filter((c) => !usedClasses.has(c));
    const availableColors = ALL_CAR_COLORS.filter((c) => !usedColors.has(c));

    let botHeroCursor = 0;
    let botClassCursor = 0;
    let botColorCursor = 0;

    const roster: OnlineRaceInit['cars'] = [];
    this.botSlotsByIndex.clear();

    for (const slotIndex of SLOT_INDICES) {
      const member = this.slots[slotIndex];
      if (member !== null) {
        // Рассчитываем реальные характеристики игрока на основе его профиля из БД
        // с учётом актуального лоадаута из лобби
        const effectiveProfile: PlayerProfile = {
          ...member.profile,
          heroId: member.heroId,
          activeCar: member.activeCar,
          carColor: member.carColor,
        };
        const stats = calculatePlayerCarStats(effectiveProfile);
        roster.push({
          id: `player-${member.playerId}`,
          playerId: member.playerId,
          name: member.nickname,
          isBot: false,
          heroId: member.heroId,
          classId: member.activeCar,
          color: member.carColor,
          maxHp: stats.maxHp,
          stats,
        });
      } else {
        const heroId =
          availableHeroes[botHeroCursor] ??
          ALL_HERO_IDS[botHeroCursor % ALL_HERO_IDS.length];
        botHeroCursor += 1;

        const classId =
          availableClasses[botClassCursor] ??
          CAR_CATALOG[botClassCursor % CAR_CATALOG.length].id;
        botClassCursor += 1;

        const color =
          availableColors[botColorCursor] ??
          ALL_CAR_COLORS[botColorCursor % ALL_CAR_COLORS.length];
        botColorCursor += 1;

        const stats = buildBotStats(classId, planet.botSkill);
        const botId = `bot-${slotIndex}`;
        const botName = BOT_NAMES_BY_HERO[heroId];

        this.botSlotsByIndex.set(slotIndex, {
          slotIndex,
          id: botId,
          name: botName,
          heroId,
          classId,
          color,
          stats,
        });

        roster.push({
          id: botId,
          playerId: null,
          name: botName,
          isBot: true,
          heroId,
          classId,
          color,
          maxHp: stats.maxHp,
          stats,
        });
      }
    }

    this.raceRoster = roster;
    this.phase = 'countdown';
    this.touch();
    return roster;
  }

  /**
   * Формирует персональный пакет OnlineRaceInit для конкретного игрока комнаты.
   */
  public buildRaceInitForPlayer(playerId: number): OnlineRaceInit | null {
    if (!this.raceRoster) {
      return null;
    }
    const { trackId } = this.getTrackMeta();
    const localCarId = `player-${playerId}`;
    return {
      roomCode: this.code,
      planetIndex: this.planetIndex,
      trackIndex: this.trackIndex,
      trackId,
      localCarId,
      cars: this.raceRoster.map((car) => ({
        ...car,
        stats: { ...car.stats },
      })),
    };
  }

  /**
   * Возвращает комнату в фазу waiting (после финиша или из заглушки countdown в task-15).
   */
  public stopRaceEngine(): void {
    if (this.raceEngine) {
      this.raceEngine.stop();
      this.raceEngine = null;
    }
  }

  public returnToLobby(playerId: number): void {
    const member = this.getMember(playerId);
    if (!member) {
      throw new RoomActionError('ROOM_NOT_FOUND', 'Player is not in this room');
    }

    if (this.phase === 'waiting') {
      return;
    }

    this.stopRaceEngine();

    // Удаляем отключившихся игроков и сбрасываем ready у гостей
    for (const idx of SLOT_INDICES) {
      const slot = this.slots[idx];
      if (slot !== null && !slot.connected) {
        this.slots[idx] = null;
      }
    }

    if (!this.getMember(this.hostPlayerId)) {
      this.reassignHost();
    }

    for (const slot of this.slots) {
      if (slot !== null) {
        slot.ready = slot.playerId === this.hostPlayerId;
      }
    }

    this.phase = 'waiting';
    this.raceRoster = null;
    this.botSlotsByIndex.clear();
    this.touch();
  }

  public toSnapshot(): RoomSnapshot {
    const { trackId, trackName } = this.getTrackMeta();

    const slotSnapshots = SLOT_INDICES.map((slotIndex): RoomSlotSnapshot => {
      const member = this.slots[slotIndex];
      if (member !== null) {
        return {
          slotIndex,
          kind: 'human',
          playerId: member.playerId,
          nickname: member.nickname,
          heroId: member.heroId,
          activeCar: member.activeCar,
          carColor: member.carColor,
          isHost: member.playerId === this.hostPlayerId,
          ready: member.ready,
          connected: member.connected,
        };
      }

      const bot = this.botSlotsByIndex.get(slotIndex);
      if (bot) {
        return {
          slotIndex,
          kind: 'bot',
          playerId: null,
          nickname: bot.name,
          heroId: bot.heroId,
          activeCar: bot.classId,
          carColor: bot.color,
          isHost: false,
          ready: true,
          connected: true,
        };
      }

      return {
        slotIndex,
        kind: 'empty',
        playerId: null,
        nickname: '',
        heroId: 'jake',
        activeCar: 'dirt_devil',
        carColor: 'red',
        isHost: false,
        ready: false,
        connected: false,
      };
    }) as [RoomSlotSnapshot, RoomSlotSnapshot, RoomSlotSnapshot, RoomSlotSnapshot];

    return {
      code: this.code,
      phase: this.phase,
      hostPlayerId: this.hostPlayerId,
      planetIndex: this.planetIndex,
      trackIndex: this.trackIndex,
      trackId,
      trackName,
      slots: slotSnapshots,
    };
  }

  private reassignHost(): void {
    // Предпочитаем подключённого игрока с минимальным индексом слота
    for (const slot of this.slots) {
      if (slot !== null && slot.connected) {
        this.hostPlayerId = slot.playerId;
        slot.ready = true;
        return;
      }
    }
    // Фоллбэк: любой оставшийся слот
    for (const slot of this.slots) {
      if (slot !== null) {
        this.hostPlayerId = slot.playerId;
        slot.ready = true;
        return;
      }
    }
  }
}
