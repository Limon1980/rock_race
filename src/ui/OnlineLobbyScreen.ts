import type {
  GameState,
  OnlineRaceInit,
  RoomSlotSnapshot,
  RoomSnapshot,
  ServerWsMessage,
  Vec2,
} from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import { getCarCatalogEntry, getHeroDefinition } from '../core/GameData.ts';
import { CAR_COLOR_PALETTES } from '../entities/CarFactory.ts';
import { getPlanetByIndex, PLANETS } from '../tracks/planets.ts';
import { getTracksForPlanet } from '../tracks/trackCatalog.ts';
import type { WsClient, WsConnectionStatus } from '../net/WsClient.ts';

export type OnlineLobbyReturnScreen = 'Title' | 'Garage';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OnlineLobbyCallbacks {
  onBack: (returnScreen: OnlineLobbyReturnScreen) => void;
  onUiClick?: () => void;
  onRaceStart?: (init: OnlineRaceInit) => void;
  onOpenGarage?: (roomCode: string | null) => void;
}

function hitTest(pt: Vec2 | null, rect: Rect): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

function clearRoomParamFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      window.history.replaceState(null, '', url.toString());
    }
  } catch {
    // Безопасный fallback в окружениях без history API
  }
}

function buildInviteLink(roomCode: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomCode);
  return url.toString();
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Переходим к fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Экран онлайн-лобби (ONLINE RACE):
 * - Режим входа (вне комнаты): CREATE ROOM, JOIN BY CODE (DOM-инпут), BACK;
 * - Режим внутри комнаты: ROOM CODE + COPY INVITE LINK, выбор планеты/трассы хостом,
 *   4 карточки слотов (живые игроки + AI BOT AUTO-FILL), READY / START RACE / LEAVE ROOM.
 */
export class OnlineLobbyScreen {
  private readonly input: InputManager;
  private readonly wsClient: WsClient;
  private readonly callbacks: OnlineLobbyCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private returnScreen: OnlineLobbyReturnScreen = 'Title';
  private active = false;
  private currentState: GameState | null = null;
  private room: RoomSnapshot | null = null;
  private raceInitStub: OnlineRaceInit | null = null;
  private pendingJoinCode: string | null = null;

  private statusBanner = '';
  private statusIsError = false;
  private statusTimer = 0;
  private copyFeedbackTimer = 0;
  private hoveredId: string | null = null;
  private elapsedTime = 0;
  private loadoutSyncedForRoom: string | null = null;

  // Минимальный DOM-оверлей для ввода 4-символьного кода комнаты (только вне комнаты)
  private readonly joinOverlay: HTMLDivElement;
  private readonly codeInput: HTMLInputElement;
  private readonly joinForm: HTMLFormElement;
  private readonly joinSubmitBtn: HTMLButtonElement;
  private joinOverlayVisible = false;

  private readonly unsubMessage: () => void;
  private readonly unsubStatus: () => void;

  // Прямоугольники кнопок в логической сетке 960×540
  private readonly backBtnRect: Rect = { x: 34, y: 24, w: 112, h: 36 };
  private readonly retryBtnRect: Rect = { x: 794, y: 24, w: 132, h: 36 };
  private readonly entryGarageBtnRect: Rect = { x: 674, y: 96, w: 162, h: 40 };
  private readonly createRoomBtnRect: Rect = { x: 108, y: 176, w: 320, h: 176 };

  // Кнопки внутри комнаты
  private readonly copyLinkBtnRect: Rect = { x: 344, y: 80, w: 220, h: 42 };
  private readonly planetPrevRect: Rect = { x: 584, y: 80, w: 34, h: 34 };
  private readonly planetNextRect: Rect = { x: 892, y: 80, w: 34, h: 34 };
  private readonly trackPrevRect: Rect = { x: 584, y: 120, w: 34, h: 34 };
  private readonly trackNextRect: Rect = { x: 892, y: 120, w: 34, h: 34 };

  private readonly roomGarageBtnRect: Rect = { x: 135, y: 454, w: 190, h: 52 };
  private readonly primaryActionBtnRect: Rect = { x: 345, y: 454, w: 270, h: 52 };
  private readonly leaveRoomBtnRect: Rect = { x: 635, y: 454, w: 190, h: 52 };

  constructor(
    input: InputManager,
    wsClient: WsClient,
    callbacks: OnlineLobbyCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.wsClient = wsClient;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;

    // Создаём минимальный DOM-оверлей для поля JOIN BY CODE
    const mountRoot = document.getElementById('app') ?? document.body;
    this.joinOverlay = document.createElement('div');
    this.joinOverlay.id = 'rrr-lobby-join-overlay';
    this.joinOverlay.className = 'rrr-lobby-join-overlay rrr-hidden';

    this.joinForm = document.createElement('form');
    this.joinForm.className = 'rrr-lobby-join-form';
    this.joinForm.noValidate = true;

    this.codeInput = document.createElement('input');
    this.codeInput.type = 'text';
    this.codeInput.maxLength = 4;
    this.codeInput.autocomplete = 'off';
    this.codeInput.spellcheck = false;
    this.codeInput.placeholder = 'R7K2';
    this.codeInput.className = 'rrr-lobby-code-input';
    this.codeInput.setAttribute('aria-label', 'Room code');

    this.joinSubmitBtn = document.createElement('button');
    this.joinSubmitBtn.type = 'submit';
    this.joinSubmitBtn.className = 'rrr-btn rrr-btn-primary rrr-lobby-join-btn';
    this.joinSubmitBtn.textContent = 'JOIN';

    this.joinForm.appendChild(this.codeInput);
    this.joinForm.appendChild(this.joinSubmitBtn);
    this.joinOverlay.appendChild(this.joinForm);
    mountRoot.appendChild(this.joinOverlay);

    this.codeInput.addEventListener('input', this.handleCodeInput);
    this.joinForm.addEventListener('submit', this.handleJoinSubmit);
    window.addEventListener('resize', this.handleWindowResize);

    this.unsubMessage = this.wsClient.onMessage(this.handleServerMessage);
    this.unsubStatus = this.wsClient.onStatusChange(this.handleWsStatusChange);
  }

  public setReturnScreen(screen: OnlineLobbyReturnScreen): void {
    this.returnScreen = screen;
  }

  public setPendingJoinCode(code: string | null): void {
    this.pendingJoinCode = code ? code.trim().toUpperCase() : null;
  }

  public showBanner(message: string, isError = false, ttlSec = 4.0): void {
    this.setBanner(message, isError, ttlSec);
  }

  public clearRoomState(): void {
    this.room = null;
    this.raceInitStub = null;
    this.loadoutSyncedForRoom = null;
    if (this.active) {
      this.syncJoinOverlayVisibility();
    }
  }

  /**
   * Немедленно отправляет на сервер актуальные данные пилота и машины (после возврата из Гаража).
   */
  public syncCurrentLoadout(state: GameState): void {
    this.currentState = state;
    if (this.room === null || !this.wsClient.isAuthenticated()) {
      return;
    }
    this.loadoutSyncedForRoom = this.room.code;
    const { heroId, activeCar, carColor } = state.profile;
    this.wsClient.send({
      type: 'sync_loadout',
      heroId,
      activeCar,
      carColor,
    });
  }

  public onEnter(state: GameState): void {
    this.active = true;
    this.currentState = state;
    this.hoveredId = null;
    this.elapsedTime = 0;
    this.copyFeedbackTimer = 0;

    if (state.auth?.token) {
      this.wsClient.connect(state.auth.token);
      if (this.wsClient.isAuthenticated()) {
        this.tryProcessPendingJoin();
      }
    } else {
      this.setBanner('SIGN IN FIRST TO PLAY ONLINE', true, 4.0);
    }

    this.syncJoinOverlayVisibility();
    if (this.joinOverlayVisible) {
      this.positionJoinOverlay();
    }
  }

  public onExit(): void {
    this.active = false;
    this.input.setPointerCursor(false);
    this.hideJoinOverlay();
  }

  public destroy(): void {
    this.unsubMessage();
    this.unsubStatus();
    window.removeEventListener('resize', this.handleWindowResize);
    this.codeInput.removeEventListener('input', this.handleCodeInput);
    this.joinForm.removeEventListener('submit', this.handleJoinSubmit);
    this.joinOverlay.remove();
  }

  public update(state: GameState, dt: number): void {
    this.currentState = state;
    this.elapsedTime += dt;

    if (this.statusTimer > 0) {
      this.statusTimer = Math.max(0, this.statusTimer - dt);
      if (this.statusTimer <= 0) {
        this.statusBanner = '';
      }
    }
    if (this.copyFeedbackTimer > 0) {
      this.copyFeedbackTimer = Math.max(0, this.copyFeedbackTimer - dt);
    }

    // Если фокус в поле ввода кода — не обрабатываем клавиатурные хоткеи Canvas
    const inputFocused = document.activeElement === this.codeInput;

    if (!inputFocused && this.input.wasJustPressed('Escape')) {
      this.callbacks.onUiClick?.();
      if (this.room) {
        this.leaveCurrentRoom();
      } else {
        this.exitToReturnScreen();
      }
      return;
    }

    const pointer = this.input.getPointerPosition();
    const click = this.input.getPointerClick();
    this.hoveredId = null;
    let interactive = false;

    const wsStatus = this.wsClient.getStatus();
    const canRetry = wsStatus === 'error' || wsStatus === 'disconnected';

    if (hitTest(pointer, this.backBtnRect)) {
      this.hoveredId = 'back';
      interactive = true;
    } else if (canRetry && hitTest(pointer, this.retryBtnRect)) {
      this.hoveredId = 'retry';
      interactive = true;
    }

    if (!this.room) {
      const canCreate = wsStatus === 'authenticated';
      if (!interactive && hitTest(pointer, this.entryGarageBtnRect)) {
        this.hoveredId = 'entry_garage';
        interactive = true;
      } else if (!interactive && canCreate && hitTest(pointer, this.createRoomBtnRect)) {
        this.hoveredId = 'create_room';
        interactive = true;
      }

      this.input.setPointerCursor(interactive);

      if (click) {
        if (hitTest(click, this.backBtnRect)) {
          this.callbacks.onUiClick?.();
          this.exitToReturnScreen();
          return;
        }
        if (canRetry && hitTest(click, this.retryBtnRect)) {
          this.callbacks.onUiClick?.();
          if (state.auth?.token) {
            this.wsClient.connect(state.auth.token);
          }
          return;
        }
        if (hitTest(click, this.entryGarageBtnRect)) {
          this.callbacks.onUiClick?.();
          this.callbacks.onOpenGarage?.(null);
          return;
        }
        if (canCreate && hitTest(click, this.createRoomBtnRect)) {
          this.callbacks.onUiClick?.();
          this.createRoom(state);
        }
      }
      return;
    }

    // Режим внутри комнаты
    const isHost = state.auth?.playerId === this.room.hostPlayerId;
    const isWaiting = this.room.phase === 'waiting';
    const canStart = isHost && isWaiting && this.areAllGuestsReady(this.room);

    if (!interactive && hitTest(pointer, this.copyLinkBtnRect)) {
      this.hoveredId = 'copy_link';
      interactive = true;
    } else if (!interactive && isHost && isWaiting && hitTest(pointer, this.planetPrevRect)) {
      this.hoveredId = 'planet_prev';
      interactive = true;
    } else if (!interactive && isHost && isWaiting && hitTest(pointer, this.planetNextRect)) {
      this.hoveredId = 'planet_next';
      interactive = true;
    } else if (!interactive && isHost && isWaiting && hitTest(pointer, this.trackPrevRect)) {
      this.hoveredId = 'track_prev';
      interactive = true;
    } else if (!interactive && isHost && isWaiting && hitTest(pointer, this.trackNextRect)) {
      this.hoveredId = 'track_next';
      interactive = true;
    } else if (!interactive && isWaiting && hitTest(pointer, this.roomGarageBtnRect)) {
      this.hoveredId = 'room_garage';
      interactive = true;
    } else if (!interactive && hitTest(pointer, this.leaveRoomBtnRect)) {
      this.hoveredId = 'leave_room';
      interactive = true;
    } else if (!interactive && hitTest(pointer, this.primaryActionBtnRect)) {
      const primaryEnabled =
        this.room.phase === 'countdown' ||
        this.room.phase === 'finished' ||
        (isWaiting && (!isHost || canStart));
      if (primaryEnabled) {
        this.hoveredId = 'primary_action';
        interactive = true;
      }
    }

    this.input.setPointerCursor(interactive);

    if (click) {
      if (hitTest(click, this.backBtnRect) || hitTest(click, this.leaveRoomBtnRect)) {
        this.callbacks.onUiClick?.();
        this.leaveCurrentRoom();
        return;
      }
      if (canRetry && hitTest(click, this.retryBtnRect)) {
        this.callbacks.onUiClick?.();
        if (state.auth?.token) {
          this.wsClient.connect(state.auth.token);
        }
        return;
      }
      if (hitTest(click, this.copyLinkBtnRect)) {
        this.callbacks.onUiClick?.();
        this.copyInviteLink();
        return;
      }
      if (isHost && isWaiting) {
        if (hitTest(click, this.planetPrevRect)) {
          this.callbacks.onUiClick?.();
          const nextPlanet = (this.room.planetIndex + 3) % 4;
          this.wsClient.send({
            type: 'select_track',
            planetIndex: nextPlanet,
            trackIndex: this.room.trackIndex,
          });
          return;
        }
        if (hitTest(click, this.planetNextRect)) {
          this.callbacks.onUiClick?.();
          const nextPlanet = (this.room.planetIndex + 1) % 4;
          this.wsClient.send({
            type: 'select_track',
            planetIndex: nextPlanet,
            trackIndex: this.room.trackIndex,
          });
          return;
        }
        if (hitTest(click, this.trackPrevRect)) {
          this.callbacks.onUiClick?.();
          const nextTrack = (this.room.trackIndex + 3) % 4;
          this.wsClient.send({
            type: 'select_track',
            planetIndex: this.room.planetIndex,
            trackIndex: nextTrack,
          });
          return;
        }
        if (hitTest(click, this.trackNextRect)) {
          this.callbacks.onUiClick?.();
          const nextTrack = (this.room.trackIndex + 1) % 4;
          this.wsClient.send({
            type: 'select_track',
            planetIndex: this.room.planetIndex,
            trackIndex: nextTrack,
          });
          return;
        }
      }
      if (isWaiting && hitTest(click, this.roomGarageBtnRect)) {
        this.openGarageFromRoom(state);
        return;
      }
      if (hitTest(click, this.primaryActionBtnRect)) {
        this.handlePrimaryAction(state);
      }
    }
  }

  public render(state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;

    // Индустриальный фон
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0f0c18');
    bg.addColorStop(0.55, '#191220');
    bg.addColorStop(1, '#0a0910');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Внешняя рамка и заклёпки
    ctx.strokeStyle = '#5c2620';
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#9ca3af';
    for (const [rx, ry] of [
      [26, 26],
      [w - 26, 26],
      [26, h - 26],
      [w - 26, h - 26],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Верхняя панель: BACK, заголовок, статус WS/пинг
    this.renderButton(ctx, this.backBtnRect, '< BACK', this.hoveredId === 'back', 'secondary');

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 28px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText('ONLINE RACE LOBBY', w * 0.5, 42);

    this.renderWsStatusBadge(ctx);

    // Полоса ошибок / уведомлений
    if (this.statusBanner) {
      ctx.fillStyle = this.statusIsError ? 'rgba(127, 29, 29, 0.85)' : 'rgba(20, 83, 45, 0.85)';
      ctx.fillRect(180, 514, w - 360, 22);
      ctx.strokeStyle = this.statusIsError ? '#f87171' : '#4ade80';
      ctx.lineWidth = 1;
      ctx.strokeRect(180, 514, w - 360, 22);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#fef2f2';
      ctx.fillText(this.statusBanner, w * 0.5, 525);
    }

    if (!this.room) {
      this.renderEntryMode(state, ctx);
    } else {
      this.renderRoomMode(state, ctx, this.room);
    }
  }

  private renderWsStatusBadge(ctx: CanvasRenderingContext2D): void {
    const status = this.wsClient.getStatus();
    const ping = this.wsClient.getPingMs();

    if (status === 'error' || status === 'disconnected') {
      this.renderButton(ctx, this.retryBtnRect, 'RECONNECT', this.hoveredId === 'retry', 'warn');
      return;
    }

    const bx = 744;
    const by = 26;
    const bw = 182;
    const bh = 32;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = status === 'authenticated' ? '#22c55e' : '#eab308';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.beginPath();
    ctx.arc(bx + 14, by + bh * 0.5, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = status === 'authenticated' ? '#4ade80' : '#facc15';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    const label =
      status === 'authenticated'
        ? ping !== null
          ? `ONLINE  ${ping}ms`
          : 'ONLINE'
        : 'CONNECTING...';
    ctx.fillText(label, bx + 26, by + bh * 0.5);
  }

  private renderEntryMode(state: GameState, ctx: CanvasRenderingContext2D): void {
    const wsReady = this.wsClient.getStatus() === 'authenticated';

    // Информационная панель текущего болида, баланса и входа в Гараж
    const carEntry = getCarCatalogEntry(state.profile.activeCar);
    const hero = getHeroDefinition(state.profile.heroId);
    const palette = CAR_COLOR_PALETTES[state.profile.carColor];
    const infoPanel: Rect = { x: 108, y: 84, w: 744, h: 64 };

    ctx.fillStyle = '#151221';
    ctx.fillRect(infoPanel.x, infoPanel.y, infoPanel.w, infoPanel.h);
    ctx.strokeStyle = '#524364';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(infoPanel.x, infoPanel.y, infoPanel.w, infoPanel.h);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(
      `PILOT: ${(state.auth?.nickname ?? hero.name).toUpperCase()}`,
      infoPanel.x + 18,
      infoPanel.y + 20,
    );

    // Цветовой квадрат палитры машины
    ctx.fillStyle = palette.bodyTop;
    ctx.fillRect(infoPanel.x + 18, infoPanel.y + 36, 16, 16);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1;
    ctx.strokeRect(infoPanel.x + 18, infoPanel.y + 36, 16, 16);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      `RIDE: ${carEntry.name} (${state.profile.carColor.toUpperCase()})`,
      infoPanel.x + 42,
      infoPanel.y + 44,
    );

    // Текущий баланс денег
    const formattedCash = `$${Math.max(0, Math.round(state.profile.money)).toLocaleString('en-US')}`;
    ctx.textAlign = 'right';
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('CASH BALANCE', this.entryGarageBtnRect.x - 18, infoPanel.y + 20);
    ctx.font = '900 18px "Courier New", monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(formattedCash, this.entryGarageBtnRect.x - 18, infoPanel.y + 42);

    // Кнопка входа в Гараж (доступна при любом статусе WebSocket)
    this.renderButton(
      ctx,
      this.entryGarageBtnRect,
      'GARAGE',
      this.hoveredId === 'entry_garage',
      'accent',
    );

    // Левая карточка: CREATE ROOM
    const createRect = this.createRoomBtnRect;
    const createHovered = this.hoveredId === 'create_room' && wsReady;
    ctx.save();
    if (!wsReady) {
      ctx.globalAlpha = 0.5;
    }
    const gradL = ctx.createLinearGradient(createRect.x, createRect.y, createRect.x, createRect.y + createRect.h);
    gradL.addColorStop(0, createHovered ? '#9a3412' : '#2a1c26');
    gradL.addColorStop(1, createHovered ? '#431407' : '#15101a');
    ctx.fillStyle = gradL;
    ctx.fillRect(createRect.x, createRect.y, createRect.w, createRect.h);
    ctx.strokeStyle = createHovered ? '#ffd633' : '#ff7b1a';
    ctx.lineWidth = createHovered ? 3 : 2;
    ctx.strokeRect(createRect.x, createRect.y, createRect.w, createRect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 24px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText('CREATE ROOM', createRect.x + createRect.w * 0.5, createRect.y + 62);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('HOST A 4-CAR ONLINE RACE', createRect.x + createRect.w * 0.5, createRect.y + 102);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('EMPTY SLOTS AUTO-FILL WITH AI BOTS', createRect.x + createRect.w * 0.5, createRect.y + 126);
    ctx.restore();

    // Правая карточка: JOIN BY CODE (DOM-оверлей позиционируется поверх нижней части карточки)
    const joinRect: Rect = { x: 532, y: 176, w: 320, h: 176 };
    const gradR = ctx.createLinearGradient(joinRect.x, joinRect.y, joinRect.x, joinRect.y + joinRect.h);
    gradR.addColorStop(0, '#1c2434');
    gradR.addColorStop(1, '#101521');
    ctx.fillStyle = gradR;
    ctx.fillRect(joinRect.x, joinRect.y, joinRect.w, joinRect.h);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(joinRect.x, joinRect.y, joinRect.w, joinRect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 24px "Courier New", monospace';
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText('JOIN BY CODE', joinRect.x + joinRect.w * 0.5, joinRect.y + 44);

    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('ENTER 4-CHAR ROOM CODE BELOW', joinRect.x + joinRect.w * 0.5, joinRect.y + 74);

    // Подсказка внизу
    ctx.fillStyle = 'rgba(12, 12, 20, 0.78)';
    ctx.fillRect(108, 396, 744, 68);
    ctx.strokeStyle = 'rgba(255, 174, 25, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(108, 396, 744, 68);

    ctx.textAlign = 'center';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('SHARE AN INVITE LINK (?room=XXXX) TO JUMP STRAIGHT INTO A FRIEND\'S ROOM', this.canvasWidth * 0.5, 420);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('UPGRADE YOUR CAR IN GARAGE BEFORE JOINING — YOUR REAL STATS CARRY OVER!', this.canvasWidth * 0.5, 444);
  }

  private renderRoomMode(
    state: GameState,
    ctx: CanvasRenderingContext2D,
    room: RoomSnapshot,
  ): void {
    const localPlayerId = state.auth?.playerId ?? null;
    const isHost = localPlayerId === room.hostPlayerId;
    const isWaiting = room.phase === 'waiting';

    // Бейдж ROOM CODE
    const codeBox: Rect = { x: 34, y: 76, w: 296, h: 78 };
    ctx.fillStyle = '#14111d';
    ctx.fillRect(codeBox.x, codeBox.y, codeBox.w, codeBox.h);
    ctx.strokeStyle = '#ff7b1a';
    ctx.lineWidth = 2;
    ctx.strokeRect(codeBox.x, codeBox.y, codeBox.w, codeBox.h);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('ROOM CODE', codeBox.x + 16, codeBox.y + 20);

    ctx.font = '900 34px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(room.code, codeBox.x + 16, codeBox.y + 52);

    ctx.textAlign = 'right';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = room.phase === 'waiting' ? '#4ade80' : '#f97316';
    ctx.fillText(room.phase.toUpperCase(), codeBox.x + codeBox.w - 14, codeBox.y + 20);

    // Кнопка COPY INVITE LINK
    const copyLabel = this.copyFeedbackTimer > 0 ? 'LINK COPIED!' : 'COPY INVITE LINK';
    this.renderButton(
      ctx,
      this.copyLinkBtnRect,
      copyLabel,
      this.hoveredId === 'copy_link',
      this.copyFeedbackTimer > 0 ? 'success' : 'accent',
    );

    ctx.textAlign = 'center';
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(
      `?room=${room.code}`,
      this.copyLinkBtnRect.x + this.copyLinkBtnRect.w * 0.5,
      this.copyLinkBtnRect.y + this.copyLinkBtnRect.h + 14,
    );

    // Панель выбора планеты и трассы
    const planet = getPlanetByIndex(room.planetIndex);
    const planetTracks = getTracksForPlanet(planet.id);
    const trackEntry = planetTracks[room.trackIndex] ?? planetTracks[0];

    ctx.fillStyle = '#141824';
    ctx.fillRect(580, 76, 350, 82);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(580, 76, 350, 82);

    if (isHost && isWaiting) {
      this.renderButton(ctx, this.planetPrevRect, '<', this.hoveredId === 'planet_prev', 'secondary');
      this.renderButton(ctx, this.planetNextRect, '>', this.hoveredId === 'planet_next', 'secondary');
      this.renderButton(ctx, this.trackPrevRect, '<', this.hoveredId === 'track_prev', 'secondary');
      this.renderButton(ctx, this.trackNextRect, '>', this.hoveredId === 'track_next', 'secondary');
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 14px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(
      `PLANET: ${planet.name} (${room.planetIndex + 1}/${PLANETS.length})`,
      755,
      97,
    );

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(
      `TRACK ${room.trackIndex + 1}/4: ${trackEntry ? trackEntry.shortLabel : room.trackName}`,
      755,
      137,
    );

    // 4 карточки слотов (2×2 сетка)
    const slotW = 434;
    const slotH = 112;
    const gapX = 24;
    const gapY = 16;
    const startX = 34;
    const startY = 176;

    for (let i = 0; i < 4; i += 1) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const sx = startX + col * (slotW + gapX);
      const sy = startY + row * (slotH + gapY);
      this.renderSlotCard(ctx, room.slots[i], { x: sx, y: sy, w: slotW, h: slotH }, localPlayerId);
    }

    // Если фаза countdown — показываем статус-баннер заглушки task-15 поверх центральной зоны
    if (room.phase === 'countdown') {
      ctx.fillStyle = 'rgba(10, 12, 22, 0.92)';
      ctx.fillRect(110, 220, 740, 160);
      ctx.strokeStyle = '#ffd13b';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(110, 220, 740, 160);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 20px "Courier New", monospace';
      ctx.fillStyle = '#ffd13b';
      ctx.fillText('RACE READY — WAITING FOR SYNC ENGINE (TASK 16)', this.canvasWidth * 0.5, 254);

      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(`TRACK: ${room.trackName}`, this.canvasWidth * 0.5, 286);

      if (this.raceInitStub) {
        const humans = this.raceInitStub.cars.filter((c) => !c.isBot).length;
        const bots = this.raceInitStub.cars.length - humans;
        const names = this.raceInitStub.cars
          .map((c) => `${c.name}${c.isBot ? ' [BOT]' : ''}`)
          .join('  •  ');
        ctx.fillStyle = '#4ade80';
        ctx.fillText(
          `ROSTER LOCKED: ${humans} HUMAN${humans === 1 ? '' : 'S'} + ${bots} AI BOT${bots === 1 ? '' : 'S'}`,
          this.canvasWidth * 0.5,
          316,
        );
        ctx.font = 'bold 11px "Courier New", monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(names, this.canvasWidth * 0.5, 346);
      }
    }

    // Нижние кнопки действий: GARAGE | PRIMARY | LEAVE ROOM
    this.renderButton(
      ctx,
      this.roomGarageBtnRect,
      'GARAGE',
      this.hoveredId === 'room_garage' && isWaiting,
      isWaiting ? 'accent' : 'disabled',
    );

    if (room.phase === 'countdown' || room.phase === 'finished') {
      this.renderButton(
        ctx,
        this.primaryActionBtnRect,
        'RETURN TO LOBBY',
        this.hoveredId === 'primary_action',
        'accent',
      );
    } else if (isHost) {
      const canStart = this.areAllGuestsReady(room);
      this.renderButton(
        ctx,
        this.primaryActionBtnRect,
        canStart ? 'START RACE >>' : 'WAITING FOR READY...',
        this.hoveredId === 'primary_action' && canStart,
        canStart ? 'primary' : 'disabled',
      );
    } else {
      const mySlot = room.slots.find((s) => s.playerId === localPlayerId);
      const isReady = mySlot?.ready ?? false;
      this.renderButton(
        ctx,
        this.primaryActionBtnRect,
        isReady ? 'CANCEL READY' : 'READY!',
        this.hoveredId === 'primary_action',
        isReady ? 'warn' : 'success',
      );
    }

    this.renderButton(
      ctx,
      this.leaveRoomBtnRect,
      'LEAVE ROOM',
      this.hoveredId === 'leave_room',
      'secondary',
    );
  }

  private renderSlotCard(
    ctx: CanvasRenderingContext2D,
    slot: RoomSlotSnapshot,
    rect: Rect,
    localPlayerId: number | null,
  ): void {
    const isMe = slot.kind === 'human' && slot.playerId === localPlayerId;
    const isHuman = slot.kind === 'human';
    const isBot = slot.kind === 'bot';

    ctx.fillStyle = isHuman ? '#1c1828' : '#12151f';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    ctx.strokeStyle = isMe
      ? '#ffd13b'
      : isHuman
        ? slot.ready
          ? '#22c55e'
          : '#64748b'
        : '#334155';
    ctx.lineWidth = isMe ? 2.5 : 1.5;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    // Номер слота
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`SLOT ${slot.slotIndex + 1}`, rect.x + 14, rect.y + 18);

    if (slot.kind === 'empty') {
      ctx.font = '900 18px "Courier New", monospace';
      ctx.fillStyle = '#64748b';
      ctx.fillText('AI BOT (AUTO-FILL)', rect.x + 14, rect.y + 54);

      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#475569';
      ctx.fillText('OPEN SLOT — SHARE LINK OR START WITH BOT', rect.x + 14, rect.y + 84);
      return;
    }

    // Никнейм и бейджи HOST / YOU / AI BOT
    ctx.font = '900 20px "Courier New", monospace';
    ctx.fillStyle = isMe ? '#fff3a1' : isBot ? '#cbd5e1' : '#f8fafc';
    ctx.fillText(slot.nickname.toUpperCase(), rect.x + 14, rect.y + 46);

    const carEntry = getCarCatalogEntry(slot.activeCar);
    const hero = getHeroDefinition(slot.heroId);
    const palette = CAR_COLOR_PALETTES[slot.carColor];

    // Цветовой индикатор машины
    ctx.fillStyle = palette.bodyTop;
    ctx.fillRect(rect.x + 14, rect.y + 72, 16, 16);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x + 14, rect.y + 72, 16, 16);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      `${carEntry.name}  •  ${hero.name}`,
      rect.x + 38,
      rect.y + 80,
    );

    // Правые бейджи: HOST / YOU / AI BOT
    let badgeRightX = rect.x + rect.w - 14;
    ctx.textAlign = 'right';
    ctx.font = 'bold 11px "Courier New", monospace';

    if (slot.isHost) {
      ctx.fillStyle = '#f59e0b';
      ctx.fillText('[HOST]', badgeRightX, rect.y + 18);
      badgeRightX -= 54;
    }
    if (isMe) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('[YOU]', badgeRightX, rect.y + 18);
    } else if (isBot) {
      ctx.fillStyle = '#a855f7';
      ctx.fillText('[AI BOT]', badgeRightX, rect.y + 18);
    }

    // Статус готовности
    const statusText = !slot.connected
      ? 'OFFLINE'
      : slot.ready
        ? 'READY'
        : 'NOT READY';
    const statusColor = !slot.connected
      ? '#f87171'
      : slot.ready
        ? '#4ade80'
        : '#facc15';

    ctx.font = '900 14px "Courier New", monospace';
    ctx.fillStyle = statusColor;
    ctx.fillText(statusText, rect.x + rect.w - 14, rect.y + 52);
  }

  private renderButton(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    label: string,
    highlighted: boolean,
    variant: 'primary' | 'secondary' | 'accent' | 'success' | 'warn' | 'disabled',
  ): void {
    ctx.save();
    if (variant === 'disabled') {
      ctx.globalAlpha = 0.48;
    }

    const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
    if (variant === 'primary') {
      grad.addColorStop(0, highlighted ? '#ea580c' : '#c2410c');
      grad.addColorStop(1, highlighted ? '#991b1b' : '#7f1d1d');
    } else if (variant === 'success') {
      grad.addColorStop(0, highlighted ? '#16a34a' : '#15803d');
      grad.addColorStop(1, highlighted ? '#14532d' : '#052e16');
    } else if (variant === 'accent') {
      grad.addColorStop(0, highlighted ? '#0284c7' : '#0369a1');
      grad.addColorStop(1, highlighted ? '#0c4a6e' : '#082f49');
    } else if (variant === 'warn') {
      grad.addColorStop(0, highlighted ? '#d97706' : '#b45309');
      grad.addColorStop(1, highlighted ? '#78350f' : '#451a03');
    } else {
      grad.addColorStop(0, highlighted ? '#334155' : '#1e2433');
      grad.addColorStop(1, highlighted ? '#1e293b' : '#10141f');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    ctx.strokeStyle = highlighted ? '#ffd633' : variant === 'primary' ? '#ff7b1a' : '#64748b';
    ctx.lineWidth = highlighted ? 2.5 : 1.8;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${rect.h >= 46 ? 17 : 13}px "Courier New", monospace`;
    ctx.fillStyle = highlighted ? '#fff3a1' : '#f1f5f9';
    ctx.fillText(label, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  private areAllGuestsReady(room: RoomSnapshot): boolean {
    for (const slot of room.slots) {
      if (slot.kind === 'human' && slot.connected && !slot.isHost && !slot.ready) {
        return false;
      }
    }
    return true;
  }

  private createRoom(state: GameState): void {
    const planetIndex = Math.max(0, Math.min(3, state.profile.progress.planetIndex));
    this.wsClient.send({
      type: 'create_room',
      planetIndex,
      trackIndex: 0,
    });
  }

  private joinRoomByCode(code: string): void {
    const normalized = code.trim().toUpperCase();
    if (normalized.length !== 4) {
      this.setBanner('ENTER A 4-CHARACTER ROOM CODE', true, 2.5);
      return;
    }
    if (!this.wsClient.isAuthenticated()) {
      this.pendingJoinCode = normalized;
      if (this.currentState?.auth?.token) {
        this.wsClient.connect(this.currentState.auth.token);
      }
      this.setBanner('CONNECTING TO SERVER...', false, 2.5);
      return;
    }
    this.wsClient.send({ type: 'join_room', roomCode: normalized });
  }

  private leaveCurrentRoom(): void {
    this.wsClient.send({ type: 'leave_room' });
    this.room = null;
    this.raceInitStub = null;
    this.loadoutSyncedForRoom = null;
    clearRoomParamFromUrl();
    this.syncJoinOverlayVisibility();
  }

  private exitToReturnScreen(): void {
    clearRoomParamFromUrl();
    this.hideJoinOverlay();
    this.callbacks.onBack(this.returnScreen);
  }

  private copyInviteLink(): void {
    if (!this.room) {
      return;
    }
    const link = buildInviteLink(this.room.code);
    void copyTextToClipboard(link).then((ok) => {
      if (ok) {
        this.copyFeedbackTimer = 2.2;
        this.setBanner(`COPIED: ${link}`, false, 2.6);
      } else {
        this.setBanner(`SHARE LINK: ${link}`, false, 4.0);
      }
    });
  }

  private openGarageFromRoom(state: GameState): void {
    if (!this.room || this.room.phase !== 'waiting') {
      return;
    }
    this.callbacks.onUiClick?.();
    const localPlayerId = state.auth?.playerId ?? null;
    const isHost = localPlayerId === this.room.hostPlayerId;
    // Если гость был в статусе READY, снимаем готовность на время визита в Гараж
    if (!isHost && localPlayerId !== null) {
      const mySlot = this.room.slots.find((s) => s.playerId === localPlayerId);
      if (mySlot?.ready) {
        this.wsClient.send({ type: 'set_ready', ready: false });
      }
    }
    this.callbacks.onOpenGarage?.(this.room.code);
  }

  private handlePrimaryAction(state: GameState): void {
    if (!this.room) {
      return;
    }
    if (this.room.phase === 'countdown' || this.room.phase === 'finished') {
      this.callbacks.onUiClick?.();
      this.wsClient.send({ type: 'return_to_lobby' });
      return;
    }

    const localPlayerId = state.auth?.playerId ?? null;
    const isHost = localPlayerId === this.room.hostPlayerId;
    if (isHost) {
      if (!this.areAllGuestsReady(this.room)) {
        this.setBanner('ALL GUESTS MUST BE READY BEFORE STARTING!', true, 2.5);
        return;
      }
      this.callbacks.onUiClick?.();
      this.wsClient.send({ type: 'start_race' });
    } else {
      const mySlot = this.room.slots.find((s) => s.playerId === localPlayerId);
      const nextReady = !(mySlot?.ready ?? false);
      this.callbacks.onUiClick?.();
      this.wsClient.send({ type: 'set_ready', ready: nextReady });
    }
  }

  private tryProcessPendingJoin(): void {
    if (!this.pendingJoinCode || !this.wsClient.isAuthenticated()) {
      return;
    }
    const code = this.pendingJoinCode;
    this.pendingJoinCode = null;
    this.codeInput.value = code;
    this.wsClient.send({ type: 'join_room', roomCode: code });
  }

  private syncLoadoutIfNeeded(roomCode: string): void {
    if (this.loadoutSyncedForRoom === roomCode || !this.currentState) {
      return;
    }
    this.loadoutSyncedForRoom = roomCode;
    const { heroId, activeCar, carColor } = this.currentState.profile;
    this.wsClient.send({
      type: 'sync_loadout',
      heroId,
      activeCar,
      carColor,
    });
  }

  private setBanner(message: string, isError: boolean, ttlSec = 3.0): void {
    this.statusBanner = message;
    this.statusIsError = isError;
    this.statusTimer = ttlSec;
  }

  private syncJoinOverlayVisibility(): void {
    const shouldShow = this.active && this.room === null;
    if (!shouldShow) {
      this.hideJoinOverlay();
      return;
    }

    const wsReady = this.wsClient.getStatus() === 'authenticated';
    if (this.joinSubmitBtn.disabled !== !wsReady) {
      this.joinSubmitBtn.disabled = !wsReady;
    }
    if (this.codeInput.disabled !== !wsReady) {
      this.codeInput.disabled = !wsReady;
    }
    if (!this.joinOverlayVisible) {
      this.joinOverlay.classList.remove('rrr-hidden');
      this.joinOverlayVisible = true;
      this.positionJoinOverlay();
    }
  }

  private hideJoinOverlay(): void {
    this.joinOverlayVisible = false;
    if (!this.joinOverlay.classList.contains('rrr-hidden')) {
      this.codeInput.blur();
      this.joinOverlay.classList.add('rrr-hidden');
    }
  }

  private readonly handleWindowResize = (): void => {
    if (this.joinOverlayVisible) {
      this.positionJoinOverlay();
    }
  };

  /**
   * Позиционирует DOM-строку ввода кода точно внутри правой карточки JOIN BY CODE на Canvas.
   */
  private positionJoinOverlay(): void {
    const canvas = document.getElementById('game-canvas');
    if (!(canvas instanceof HTMLCanvasElement)) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    // Логические координаты области ввода внутри карточки JOIN BY CODE: x=556..828, y=274..326
    const left = rect.left + (556 / this.canvasWidth) * rect.width;
    const top = rect.top + (274 / this.canvasHeight) * rect.height;
    const width = (272 / this.canvasWidth) * rect.width;
    const height = (52 / this.canvasHeight) * rect.height;

    this.joinOverlay.style.left = `${left}px`;
    this.joinOverlay.style.top = `${top}px`;
    this.joinOverlay.style.width = `${width}px`;
    this.joinOverlay.style.height = `${height}px`;
  }

  private readonly handleCodeInput = (): void => {
    const cleaned = this.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (this.codeInput.value !== cleaned) {
      this.codeInput.value = cleaned;
    }
  };

  private readonly handleJoinSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    this.callbacks.onUiClick?.();
    this.joinRoomByCode(this.codeInput.value);
  };

  private readonly handleWsStatusChange = (status: WsConnectionStatus, reason?: string): void => {
    if (status === 'authenticated') {
      this.tryProcessPendingJoin();
    } else if (status === 'error' && reason && this.active) {
      this.setBanner(`WS ERROR: ${reason.toUpperCase()}`, true, 4.0);
    }
    this.syncJoinOverlayVisibility();
  };

  private readonly handleServerMessage = (msg: ServerWsMessage): void => {
    if (msg.type === 'room_state') {
      this.room = msg.room;
      if (msg.room.phase === 'waiting') {
        this.raceInitStub = null;
      }
      this.syncLoadoutIfNeeded(msg.room.code);
      this.syncJoinOverlayVisibility();
      return;
    }

    if (msg.type === 'race_start') {
      this.raceInitStub = msg.init;
      if (this.callbacks.onRaceStart) {
        this.callbacks.onRaceStart(msg.init);
      } else {
        this.setBanner('RACE INIT RECEIVED — READY FOR TASK 16 ENGINE', false, 4.0);
      }
      return;
    }

    if (msg.type === 'error') {
      this.setBanner(`${msg.code}: ${msg.message.toUpperCase()}`, true, 3.8);
      if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL' || msg.code === 'ROOM_IN_RACE') {
        clearRoomParamFromUrl();
      }
    }
  };
}
