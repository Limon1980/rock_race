import type {
  Car,
  CarClassId,
  CarColorId,
  GameState,
  PlayerProfile,
  Vec2,
} from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import {
  ALL_CAR_COLORS,
  AMMO_ORDER,
  AMMO_SHOP_CONFIG,
  CAR_CATALOG,
  getCarCatalogEntry,
  getHeroDefinition,
  getUpgradeCost,
  UPGRADE_CONFIG,
  UPGRADE_MAX_LEVEL,
  UPGRADE_ORDER,
  type AmmoKey,
  type CarTraitIconKind,
  type UpgradeKey,
} from '../core/GameData.ts';
import { calculatePlayerCarStats } from '../core/StatCalculator.ts';
import { CAR_COLOR_PALETTES } from '../entities/CarFactory.ts';
import { renderCar } from '../entities/CarRenderer.ts';
import { getPlanetByIndex } from '../tracks/planets.ts';
import { renderHeroPortrait } from './HeroPortraitRenderer.ts';
import {
  AMMO_VISUAL_PALETTES,
  drawAmmoIcon,
  drawUpgradeIcon,
} from './AmmoIconRenderer.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface BeveledPanelOptions {
  fillTop: string;
  fillBottom: string;
  borderColor: string;
  borderWidth?: number;
  inset?: boolean;
  rivets?: boolean;
  rivetRadius?: number;
}

interface MetallicButtonOptions {
  label: string;
  subLabel?: string;
  fillTop: string;
  fillBottom: string;
  borderColor: string;
  textColor: string;
  highlighted: boolean;
  enabled?: boolean;
  fontSize?: number;
  rivets?: boolean;
  hazardTrim?: boolean;
}

export interface GarageActionResult {
  ok: boolean;
  message: string;
}

export interface GarageLobbyReturnContext {
  roomCode: string | null;
}

export interface GarageScreenCallbacks {
  onSelectOrBuyCar: (classId: CarClassId) => GarageActionResult;
  onSelectColor: (color: CarColorId) => GarageActionResult;
  onBuyUpgrade: (key: UpgradeKey) => GarageActionResult;
  onBuyAmmo: (key: AmmoKey) => GarageActionResult;
  onStartRace: () => void;
  onOpenOnlineLobby?: () => void;
  onReturnToOnlineLobby?: () => void;
  onBackToTitle: () => void;
  onOpenLeaderboard?: () => void;
  onToggleMute?: () => boolean;
  isMuted?: () => boolean;
  getNextTrackLabel?: () => string;
  onUiClick?: () => void;
  isModalOpen?: () => boolean;
}

type FocusItem =
  | { kind: 'car_prev' }
  | { kind: 'car_action' }
  | { kind: 'car_next' }
  | { kind: 'start_race' }
  | { kind: 'online_race' }
  | { kind: 'return_to_lobby' }
  | { kind: 'color'; color: CarColorId }
  | { kind: 'upgrade'; key: UpgradeKey }
  | { kind: 'ammo'; key: AmmoKey }
  | { kind: 'leaderboard' }
  | { kind: 'menu' }
  | { kind: 'mute' };

function hitTest(pt: Vec2 | null, rect: Rect): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

function formatMoney(value: number): string {
  return `$${Math.max(0, Math.round(value)).toLocaleString('en-US')}`;
}

/**
 * Экран гаража (Garage) в 16-битном индустриальном стиле Rock n' Roll Racing:
 * металлические панели с фасками, фактурой и заклёпками, верхняя консоль пилота и прогресса
 * с LED-индикаторами RACES RUN, шоурум с прожекторами и вращающимся подиумом,
 * 5 цветов окраски, 4 карточки апгрейдов и 4 карточки боеприпасов с иконками.
 */
export class GarageScreen {
  private readonly input: InputManager;
  private readonly callbacks: GarageScreenCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private showcaseIndex = 0;
  private elapsedTime = 0;
  private statusMessage = '';
  private statusIsError = false;
  private statusTimer = 0;

  // Строки фокуса для клавиатурной навигации (0: витрина+старт, 1: цвета, 2: апгрейды, 3: боезапас)
  private focusRow = 0;
  private focusCol = 3; // По умолчанию фокус на START RACE
  private hoveredKey: string | null = null;

  // Offscreen-кэши статического фона, спрайта заклёпки и вертикальных градиентов панелей
  private staticBgCanvas: HTMLCanvasElement | null = null;
  private rivetSprite: HTMLCanvasElement | null = null;
  private gradCache = new Map<string, CanvasGradient>();
  private gradCacheCtx: CanvasRenderingContext2D | null = null;
  private renderingStaticBg = false;

  // Контекст возврата в онлайн-лобби (null = обычный режим карьеры)
  private onlineLobbyContext: GarageLobbyReturnContext | null = null;

  // Фиксированные прямоугольники интерактивных элементов в логической сетке 960×540
  private readonly leaderboardBtnRect: Rect = { x: 774, y: 22, w: 76, h: 54 };
  private readonly menuBtnRect: Rect = { x: 856, y: 22, w: 78, h: 25 };
  private readonly muteBtnRect: Rect = { x: 856, y: 51, w: 78, h: 25 };
  private readonly carPrevRect: Rect = { x: 28, y: 158, w: 42, h: 72 };
  private readonly carNextRect: Rect = { x: 326, y: 158, w: 42, h: 72 };
  private readonly carActionRect: Rect = { x: 384, y: 215, w: 212, h: 38 };
  private readonly startRaceRect: Rect = { x: 626, y: 242, w: 196, h: 60 };
  private readonly onlineRaceRect: Rect = { x: 828, y: 242, w: 108, h: 60 };
  private readonly returnToLobbyRect: Rect = { x: 626, y: 242, w: 310, h: 60 };

  constructor(
    input: InputManager,
    callbacks: GarageScreenCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
  }

  public setOnlineLobbyContext(context: GarageLobbyReturnContext | null): void {
    this.onlineLobbyContext = context;
  }

  public onEnter(state: GameState): void {
    const idx = CAR_CATALOG.findIndex((c) => c.id === state.profile.activeCar);
    this.showcaseIndex = idx >= 0 ? idx : 0;
    this.focusRow = 0;
    this.focusCol = 3;
    this.hoveredKey = null;
    this.statusMessage = this.onlineLobbyContext
      ? this.onlineLobbyContext.roomCode
        ? `TUNE YOUR RIDE & RETURN TO ROOM ${this.onlineLobbyContext.roomCode}!`
        : 'TUNE YOUR RIDE & RETURN TO ONLINE LOBBY!'
      : 'UPGRADE YOUR RIDE OR HIT START RACE!';
    this.statusIsError = false;
    this.statusTimer = 3.0;
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
  }

  /**
   * Сбрасывает кэши offscreen-буферов и градиентов (например, после contextrestored).
   */
  public invalidateCache(): void {
    this.staticBgCanvas = null;
    this.rivetSprite = null;
    this.gradCache.clear();
    this.gradCacheCtx = null;
  }

  private getColorRects(): Array<{ color: CarColorId; rect: Rect }> {
    const size = 34;
    const gap = 10;
    const startX = 384;
    const y = 264;
    return ALL_CAR_COLORS.map((color, idx) => ({
      color,
      rect: { x: startX + idx * (size + gap), y, w: size, h: size },
    }));
  }

  private getUpgradeRects(): Array<{ key: UpgradeKey; rect: Rect }> {
    const cardW = 222;
    const cardH = 88;
    const gap = 10;
    const startX = 20;
    const y = 324;
    return UPGRADE_ORDER.map((key, idx) => ({
      key,
      rect: { x: startX + idx * (cardW + gap), y, w: cardW, h: cardH },
    }));
  }

  private getAmmoRects(): Array<{ key: AmmoKey; rect: Rect }> {
    const cardW = 222;
    const cardH = 84;
    const gap = 10;
    const startX = 20;
    const y = 422;
    return AMMO_ORDER.map((key, idx) => ({
      key,
      rect: { x: startX + idx * (cardW + gap), y, w: cardW, h: cardH },
    }));
  }

  private getFocusGrid(): FocusItem[][] {
    const topRow: FocusItem[] = this.onlineLobbyContext
      ? [
          { kind: 'car_prev' },
          { kind: 'car_action' },
          { kind: 'car_next' },
          { kind: 'return_to_lobby' },
          { kind: 'leaderboard' },
        ]
      : [
          { kind: 'car_prev' },
          { kind: 'car_action' },
          { kind: 'car_next' },
          { kind: 'start_race' },
          { kind: 'online_race' },
          { kind: 'leaderboard' },
        ];

    return [
      topRow,
      ALL_CAR_COLORS.map((color) => ({ kind: 'color', color })),
      UPGRADE_ORDER.map((key) => ({ kind: 'upgrade', key })),
      AMMO_ORDER.map((key) => ({ kind: 'ammo', key })),
    ];
  }

  private getCurrentFocusItem(): FocusItem {
    const grid = this.getFocusGrid();
    const row = grid[Math.max(0, Math.min(grid.length - 1, this.focusRow))];
    return row[Math.max(0, Math.min(row.length - 1, this.focusCol))];
  }

  private showStatus(result: GarageActionResult): void {
    this.statusMessage = result.message;
    this.statusIsError = !result.ok;
    this.statusTimer = 2.6;
  }

  private executeItem(item: FocusItem, state: GameState): void {
    if (item.kind === 'car_prev') {
      this.showcaseIndex = (this.showcaseIndex - 1 + CAR_CATALOG.length) % CAR_CATALOG.length;
      this.callbacks.onUiClick?.();
      return;
    }
    if (item.kind === 'car_next') {
      this.showcaseIndex = (this.showcaseIndex + 1) % CAR_CATALOG.length;
      this.callbacks.onUiClick?.();
      return;
    }
    if (item.kind === 'car_action') {
      const targetCar = CAR_CATALOG[this.showcaseIndex];
      const res = this.callbacks.onSelectOrBuyCar(targetCar.id);
      this.showStatus(res);
      return;
    }
    if (item.kind === 'color') {
      const res = this.callbacks.onSelectColor(item.color);
      this.showStatus(res);
      return;
    }
    if (item.kind === 'upgrade') {
      const res = this.callbacks.onBuyUpgrade(item.key);
      this.showStatus(res);
      return;
    }
    if (item.kind === 'ammo') {
      const res = this.callbacks.onBuyAmmo(item.key);
      this.showStatus(res);
      return;
    }
    if (item.kind === 'start_race') {
      const activeIdx = CAR_CATALOG.findIndex((c) => c.id === state.profile.activeCar);
      if (activeIdx >= 0) {
        this.showcaseIndex = activeIdx;
      }
      this.callbacks.onUiClick?.();
      this.callbacks.onStartRace();
      return;
    }
    if (item.kind === 'online_race') {
      this.callbacks.onUiClick?.();
      this.callbacks.onOpenOnlineLobby?.();
      return;
    }
    if (item.kind === 'return_to_lobby') {
      this.callbacks.onUiClick?.();
      this.callbacks.onReturnToOnlineLobby?.();
      return;
    }
    if (item.kind === 'leaderboard') {
      this.callbacks.onUiClick?.();
      this.callbacks.onOpenLeaderboard?.();
      return;
    }
    if (item.kind === 'menu') {
      this.callbacks.onUiClick?.();
      if (this.onlineLobbyContext !== null) {
        this.callbacks.onReturnToOnlineLobby?.();
      } else {
        this.callbacks.onBackToTitle();
      }
      return;
    }
    if (item.kind === 'mute') {
      const muted = this.callbacks.onToggleMute?.() ?? false;
      this.showStatus({ ok: true, message: muted ? 'SOUND MUTED' : 'SOUND ENABLED' });
    }
  }

  public update(state: GameState, dt: number): void {
    this.elapsedTime += dt;
    if (this.statusTimer > 0) {
      this.statusTimer = Math.max(0, this.statusTimer - dt);
    }

    if (this.callbacks.isModalOpen?.()) {
      this.hoveredKey = null;
      this.input.setPointerCursor(false);
      return;
    }

    if (this.input.wasJustPressed('Escape')) {
      if (this.onlineLobbyContext !== null) {
        this.callbacks.onUiClick?.();
        this.callbacks.onReturnToOnlineLobby?.();
      } else {
        this.callbacks.onBackToTitle();
      }
      return;
    }

    const grid = this.getFocusGrid();
    if (this.input.wasAnyJustPressed(['ArrowUp', 'KeyW'])) {
      this.focusRow = (this.focusRow - 1 + grid.length) % grid.length;
      this.focusCol = Math.min(this.focusCol, grid[this.focusRow].length - 1);
    } else if (this.input.wasAnyJustPressed(['ArrowDown', 'KeyS'])) {
      this.focusRow = (this.focusRow + 1) % grid.length;
      this.focusCol = Math.min(this.focusCol, grid[this.focusRow].length - 1);
    } else if (this.input.wasAnyJustPressed(['ArrowLeft', 'KeyA'])) {
      const rowLen = grid[this.focusRow].length;
      this.focusCol = (this.focusCol - 1 + rowLen) % rowLen;
    } else if (this.input.wasAnyJustPressed(['ArrowRight', 'KeyD'])) {
      const rowLen = grid[this.focusRow].length;
      this.focusCol = (this.focusCol + 1) % rowLen;
    }

    if (this.input.wasAnyJustPressed(['Enter', 'Space'])) {
      this.executeItem(this.getCurrentFocusItem(), state);
      return;
    }

    const pointer = this.input.getPointerPosition();
    const click = this.input.getPointerClick();
    this.hoveredKey = null;

    const isLobbyReturn = this.onlineLobbyContext !== null;
    const hitTargets: Array<{
      key: string;
      rect: Rect;
      item: FocusItem;
      row?: number;
      col?: number;
    }> = [
      {
        key: 'leaderboard',
        rect: this.leaderboardBtnRect,
        item: { kind: 'leaderboard' },
        row: 0,
        col: isLobbyReturn ? 4 : 5,
      },
      { key: 'menu', rect: this.menuBtnRect, item: { kind: 'menu' } },
      { key: 'mute', rect: this.muteBtnRect, item: { kind: 'mute' } },
      { key: 'car_prev', rect: this.carPrevRect, item: { kind: 'car_prev' }, row: 0, col: 0 },
      { key: 'car_action', rect: this.carActionRect, item: { kind: 'car_action' }, row: 0, col: 1 },
      { key: 'car_next', rect: this.carNextRect, item: { kind: 'car_next' }, row: 0, col: 2 },
      ...(isLobbyReturn
        ? [
            {
              key: 'return_to_lobby',
              rect: this.returnToLobbyRect,
              item: { kind: 'return_to_lobby' } as FocusItem,
              row: 0,
              col: 3,
            },
          ]
        : [
            {
              key: 'start_race',
              rect: this.startRaceRect,
              item: { kind: 'start_race' } as FocusItem,
              row: 0,
              col: 3,
            },
            {
              key: 'online_race',
              rect: this.onlineRaceRect,
              item: { kind: 'online_race' } as FocusItem,
              row: 0,
              col: 4,
            },
          ]),
    ];

    const colorRects = this.getColorRects();
    for (let i = 0; i < colorRects.length; i += 1) {
      hitTargets.push({
        key: `color:${colorRects[i].color}`,
        rect: colorRects[i].rect,
        item: { kind: 'color', color: colorRects[i].color },
        row: 1,
        col: i,
      });
    }

    const upgradeRects = this.getUpgradeRects();
    for (let i = 0; i < upgradeRects.length; i += 1) {
      hitTargets.push({
        key: `upgrade:${upgradeRects[i].key}`,
        rect: upgradeRects[i].rect,
        item: { kind: 'upgrade', key: upgradeRects[i].key },
        row: 2,
        col: i,
      });
    }

    const ammoRects = this.getAmmoRects();
    for (let i = 0; i < ammoRects.length; i += 1) {
      hitTargets.push({
        key: `ammo:${ammoRects[i].key}`,
        rect: ammoRects[i].rect,
        item: { kind: 'ammo', key: ammoRects[i].key },
        row: 3,
        col: i,
      });
    }

    for (const target of hitTargets) {
      if (hitTest(pointer, target.rect)) {
        this.hoveredKey = target.key;
        if (target.row !== undefined && target.col !== undefined) {
          this.focusRow = target.row;
          this.focusCol = target.col;
        }
        break;
      }
    }

    this.input.setPointerCursor(this.hoveredKey !== null);

    if (click) {
      for (const target of hitTargets) {
        if (hitTest(click, target.rect)) {
          this.executeItem(target.item, state);
          return;
        }
      }
    }
  }

  public render(state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;
    const profile = state.profile;
    const focus = this.getCurrentFocusItem();

    // 1. Предрендеренный статический слой (индустриальный фон, рамки, решётка, прожекторы, подиум)
    const staticBg = this.ensureStaticBgCanvas();
    if (staticBg) {
      ctx.drawImage(staticBg, 0, 0);
    } else {
      this.renderStaticLayer(ctx, w, h);
    }

    // 2. Верхняя консоль: динамические данные пилота, MONEY, PLANET/DIVISION + LEDs, SCORE
    this.renderTopBar(ctx, state, focus);

    // 3. Шоурум: вращающиеся метки подиума, 3D-машина (showcase), кнопки и 5 цветов
    this.renderShowcase(ctx, profile, focus);

    // 4. Правая панель: полосы статов активной машины и кнопка START RACE >>
    this.renderStatsAndStartPanel(ctx, profile, focus);

    // 5. Карточки апгрейдов и боеприпасов
    this.renderUpgradesRow(ctx, profile, focus);
    this.renderAmmoRow(ctx, profile, focus);

    // 6. Нижняя строка статуса
    this.renderFooterBar(ctx);
  }

  /**
   * Лениво создаёт offscreen-спрайт металлической заклёпки (24×24),
   * исключая ~60+ вызовов createRadialGradient каждый кадр.
   */
  private ensureRivetSprite(): HTMLCanvasElement | null {
    if (this.rivetSprite) {
      return this.rivetSprite;
    }
    if (typeof document === 'undefined') {
      return null;
    }

    const size = 24;
    const sprite = document.createElement('canvas');
    sprite.width = size;
    sprite.height = size;
    const sCtx = sprite.getContext('2d', { willReadFrequently: true });
    if (!sCtx) {
      return null;
    }

    const cx = size * 0.5;
    const cy = size * 0.5;
    const radius = 8.5;

    // Тёмная лунка под заклёпкой
    sCtx.beginPath();
    sCtx.arc(cx + 1.2, cy + 1.5, radius + 1.2, 0, Math.PI * 2);
    sCtx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    sCtx.fill();

    // Металлическая шляпка с радиальным градиентом (создаётся 1 раз за сессию)
    const grad = sCtx.createRadialGradient(
      cx - radius * 0.35,
      cy - radius * 0.35,
      radius * 0.15,
      cx,
      cy,
      radius,
    );
    grad.addColorStop(0, '#f1f5f9');
    grad.addColorStop(0.45, '#94a3b8');
    grad.addColorStop(1, '#334155');
    sCtx.beginPath();
    sCtx.arc(cx, cy, radius, 0, Math.PI * 2);
    sCtx.fillStyle = grad;
    sCtx.fill();

    sCtx.strokeStyle = '#0f172a';
    sCtx.lineWidth = 1.8;
    sCtx.stroke();

    this.rivetSprite = sprite;
    return sprite;
  }

  /**
   * Возвращает кэшированный вертикальный градиент для указанного контекста и диапазона Y.
   */
  private getVerticalGradient(
    ctx: CanvasRenderingContext2D,
    y: number,
    h: number,
    fillTop: string,
    fillBottom: string,
  ): CanvasGradient {
    if (this.gradCacheCtx !== ctx) {
      this.gradCache.clear();
      this.gradCacheCtx = ctx;
    }
    const key = `${y}|${h}|${fillTop}|${fillBottom}`;
    let grad = this.gradCache.get(key);
    if (!grad) {
      if (this.gradCache.size > 128) {
        this.gradCache.clear();
      }
      grad = ctx.createLinearGradient(0, y, 0, y + h);
      grad.addColorStop(0, fillTop);
      grad.addColorStop(1, fillBottom);
      this.gradCache.set(key, grad);
    }
    return grad;
  }

  /**
   * Лениво строит offscreen-кэш всего статического оформления Гаража (960×540).
   */
  private ensureStaticBgCanvas(): HTMLCanvasElement | null {
    if (this.staticBgCanvas) {
      return this.staticBgCanvas;
    }
    if (typeof document === 'undefined') {
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = this.canvasWidth;
    canvas.height = this.canvasHeight;
    const bgCtx = canvas.getContext('2d', { willReadFrequently: true });
    if (!bgCtx) {
      return null;
    }

    this.renderingStaticBg = true;
    try {
      this.renderStaticLayer(bgCtx, this.canvasWidth, this.canvasHeight);
    } finally {
      this.renderingStaticBg = false;
    }
    this.staticBgCanvas = canvas;
    return canvas;
  }

  /**
   * Отрисовывает все статические элементы Гаража (вызывается 1 раз при прогреве offscreen-кэша).
   */
  private renderStaticLayer(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // 1. Индустриальный металлический фон, швы и периметральные заклёпки
    this.renderIndustrialBackground(ctx, w, h);

    // 2. Статическая рама верхней консоли, hazard stripe и 3 вдавленных дисплея
    this.drawBeveledPanel(ctx, 20, 16, 920, 68, {
      fillTop: '#211c27',
      fillBottom: '#120f16',
      borderColor: '#b93832',
      borderWidth: 2,
      rivets: true,
      rivetRadius: 2.2,
    });
    this.drawHazardStripe(ctx, 24, 18, 912, 3, 7);

    this.drawBeveledPanel(ctx, 250, 24, 152, 52, {
      fillTop: '#16141d',
      fillBottom: '#231f2c',
      borderColor: '#4b4459',
      borderWidth: 1.5,
      inset: true,
    });
    this.drawBeveledPanel(ctx, 408, 24, 192, 52, {
      fillTop: '#16141d',
      fillBottom: '#231f2c',
      borderColor: '#4b4459',
      borderWidth: 1.5,
      inset: true,
    });
    this.drawBeveledPanel(ctx, 606, 24, 160, 52, {
      fillTop: '#16141d',
      fillBottom: '#231f2c',
      borderColor: '#4b4459',
      borderWidth: 1.5,
      inset: true,
    });

    // 3. Главная ниша шоурума, отсек подиума, решётка, 3 конуса прожекторов и статическая основа подиума
    this.drawBeveledPanel(ctx, 20, 94, 592, 214, {
      fillTop: '#1b1722',
      fillBottom: '#100d14',
      borderColor: '#b93832',
      borderWidth: 2,
      rivets: true,
      rivetRadius: 2.4,
    });

    const bayX = 74;
    const bayY = 122;
    const bayW = 248;
    const bayH = 176;
    this.drawBeveledPanel(ctx, bayX, bayY, bayW, bayH, {
      fillTop: '#11141f',
      fillBottom: '#08090f',
      borderColor: '#3a3f52',
      borderWidth: 1.5,
      inset: true,
    });

    const innerLeft = bayX + 2;
    const innerTop = bayY + 2;
    const innerRight = bayX + bayW - 2;
    const innerBottom = bayY + bayH - 2;

    // Индустриальная металлическая решётка на задней стенке (математически в пределах отсека, без клиппинга Canvas)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = bayX + 16; gx < innerRight; gx += 16) {
      ctx.moveTo(gx, bayY + 14);
      ctx.lineTo(gx, innerBottom);
    }
    for (let gy = bayY + 24; gy < innerBottom; gy += 16) {
      ctx.moveTo(innerLeft, gy);
      ctx.lineTo(innerRight, gy);
    }
    ctx.stroke();

    // Верхняя балка прожекторов и 3 направленных конуса света (геометрия строго внутри innerLeft..innerRight)
    const podiumX = 198;
    const podiumY = 216;
    const lampXs = [bayX + 52, podiumX, bayX + bayW - 52];
    const coneTopY = Math.max(innerTop, bayY + 10);
    const coneBotY = Math.min(innerBottom, podiumY + 52);

    for (let i = 0; i < lampXs.length; i += 1) {
      const lx = lampXs[i];
      const isCenter = i === 1;
      const coneGrad = ctx.createLinearGradient(lx, bayY + 8, podiumX, podiumY + 46);
      if (isCenter) {
        coneGrad.addColorStop(0, 'rgba(255, 224, 102, 0.30)');
        coneGrad.addColorStop(0.55, 'rgba(255, 196, 61, 0.13)');
        coneGrad.addColorStop(1, 'rgba(255, 196, 61, 0)');
      } else {
        coneGrad.addColorStop(0, 'rgba(186, 230, 253, 0.18)');
        coneGrad.addColorStop(0.6, 'rgba(125, 211, 252, 0.06)');
        coneGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      }

      const botRightX = Math.min(innerRight, podiumX + (isCenter ? 78 : (i === 0 ? 40 : 108)));
      const botLeftX = Math.max(innerLeft, podiumX - (isCenter ? 78 : (i === 0 ? 108 : 40)));
      ctx.fillStyle = coneGrad;
      ctx.beginPath();
      ctx.moveTo(Math.max(innerLeft, lx - 6), coneTopY);
      ctx.lineTo(Math.min(innerRight, lx + 6), coneTopY);
      ctx.lineTo(botRightX, coneBotY);
      ctx.lineTo(botLeftX, coneBotY);
      ctx.closePath();
      ctx.fill();
    }

    // Металлическая балка со светильниками сверху
    ctx.fillStyle = '#252a38';
    ctx.fillRect(innerLeft, innerTop, bayW - 4, 10);
    for (let i = 0; i < lampXs.length; i += 1) {
      const lx = lampXs[i];
      ctx.fillStyle = '#475569';
      ctx.fillRect(lx - 8, bayY + 4, 16, 6);
      ctx.fillStyle = i === 1 ? '#fef08a' : '#e0f2fe';
      ctx.fillRect(lx - 5, bayY + 9, 10, 3);
    }

    // Статическая часть подиума-турнтейбла (тень, боковина, верхний диск и внутреннее кольцо)
    const podiumCy = podiumY + 22;
    const rx = 94;
    const ry = 34;
    const skirtH = 11;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.beginPath();
    ctx.ellipse(podiumX, podiumCy + skirtH + 3, rx + 8, ry + 4, 0, 0, Math.PI * 2);
    ctx.fill();

    const skirtGrad = ctx.createLinearGradient(podiumX - rx, podiumCy, podiumX + rx, podiumCy);
    skirtGrad.addColorStop(0, '#1e2433');
    skirtGrad.addColorStop(0.35, '#475569');
    skirtGrad.addColorStop(0.7, '#1f2937');
    skirtGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = skirtGrad;
    ctx.beginPath();
    ctx.ellipse(podiumX, podiumCy + skirtH, rx, ry, 0, 0, Math.PI);
    ctx.lineTo(podiumX - rx, podiumCy);
    ctx.ellipse(podiumX, podiumCy, rx, ry, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fill();

    const deckGrad = ctx.createRadialGradient(podiumX, podiumCy - 8, 8, podiumX, podiumCy, rx);
    deckGrad.addColorStop(0, '#475569');
    deckGrad.addColorStop(0.6, '#272c3a');
    deckGrad.addColorStop(1, '#141722');
    ctx.fillStyle = deckGrad;
    ctx.beginPath();
    ctx.ellipse(podiumX, podiumCy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(podiumX, podiumCy, rx * 0.68, ry * 0.68, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 4. Статическая правая панель статов
    this.drawBeveledPanel(ctx, 626, 94, 310, 138, {
      fillTop: '#1c1824',
      fillBottom: '#100d15',
      borderColor: '#b93832',
      borderWidth: 2,
      rivets: true,
      rivetRadius: 2.2,
    });

    // 5. Статическая нижняя панель статуса
    this.drawBeveledPanel(ctx, 20, 512, 920, 21, {
      fillTop: '#14111a',
      fillBottom: '#0c0a10',
      borderColor: '#4c262a',
      borderWidth: 1.2,
      inset: true,
    });
  }

  // ===========================================================================
  // Индустриальные UI-примитивы (фаски, заклёпки, полосы безопасности, кнопки)
  // ===========================================================================

  private renderIndustrialBackground(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // Базовый лист тёмно-красной стали
    const panelGrad = ctx.createLinearGradient(0, 0, 0, h);
    panelGrad.addColorStop(0, '#6a1b1d');
    panelGrad.addColorStop(0.35, '#4b1316');
    panelGrad.addColorStop(0.75, '#340e12');
    panelGrad.addColorStop(1, '#20080b');
    ctx.fillStyle = panelGrad;
    ctx.fillRect(0, 0, w, h);

    // Лёгкая горизонтальная фактура шлифованного металла
    ctx.fillStyle = 'rgba(255, 200, 185, 0.032)';
    for (let y = 4; y < h; y += 6) {
      ctx.fillRect(0, y, w, 1);
    }

    // Диагональная металлическая штриховка на фоне
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = -h; x < w + h; x += 28) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h, h);
    }
    ctx.stroke();
    ctx.restore();

    // Швы между бронеплитами (горизонтальный шов между верхней и нижней половиной + вертикальный)
    const drawSeamH = (sy: number): void => {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.fillRect(10, sy, w - 20, 2);
      ctx.fillStyle = 'rgba(255, 180, 160, 0.14)';
      ctx.fillRect(10, sy + 2, w - 20, 1);
    };
    drawSeamH(88);
    drawSeamH(314);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fillRect(618, 90, 2, 224);
    ctx.fillStyle = 'rgba(255, 180, 160, 0.12)';
    ctx.fillRect(620, 90, 1, 224);

    // Внешняя металлическая рама с 3D-фаской и внутренней тенью
    this.drawMetalFrame(ctx, 6, 6, w - 12, h - 12, '#8b2929', 3);

    // Внутреннее виньетирование по краям листа
    const topShadow = ctx.createLinearGradient(0, 8, 0, 26);
    topShadow.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
    topShadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topShadow;
    ctx.fillRect(8, 8, w - 16, 18);

    // Крупные объёмные заклёпки по периметру корпуса
    const rivets: Array<[number, number]> = [
      [14, 14],
      [w * 0.5, 12],
      [w - 14, 14],
      [14, 88],
      [w - 14, 88],
      [14, 314],
      [w * 0.5, 314],
      [w - 14, 314],
      [14, h - 14],
      [w * 0.5, h - 12],
      [w - 14, h - 14],
    ];
    for (const [rx, ry] of rivets) {
      this.drawRivet(ctx, rx, ry, 3.8);
    }
  }

  private drawMetalFrame(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    borderColor: string,
    thickness = 2,
  ): void {
    // Светлый верхний и левый кант (фаска)
    ctx.strokeStyle = 'rgba(255, 220, 200, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 1, y + h - 1);
    ctx.lineTo(x + 1, y + 1);
    ctx.lineTo(x + w - 1, y + 1);
    ctx.stroke();

    // Тёмный нижний и правый кант
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + w - 1, y + 1);
    ctx.lineTo(x + w - 1, y + h - 1);
    ctx.lineTo(x + 1, y + h - 1);
    ctx.stroke();

    // Основной металлический контур
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = thickness;
    ctx.strokeRect(x, y, w, h);
  }

  private drawBeveledPanel(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    options: BeveledPanelOptions,
  ): void {
    ctx.fillStyle = this.getVerticalGradient(ctx, y, h, options.fillTop, options.fillBottom);
    ctx.fillRect(x, y, w, h);

    // Внутренний 3D-кант (выпуклый или вдавленный)
    const lightStroke = options.inset
      ? 'rgba(0, 0, 0, 0.68)'
      : 'rgba(255, 232, 210, 0.22)';
    const darkStroke = options.inset
      ? 'rgba(255, 232, 210, 0.14)'
      : 'rgba(0, 0, 0, 0.72)';

    ctx.lineWidth = 1.5;
    ctx.strokeStyle = lightStroke;
    ctx.beginPath();
    ctx.moveTo(x + 1.5, y + h - 1.5);
    ctx.lineTo(x + 1.5, y + 1.5);
    ctx.lineTo(x + w - 1.5, y + 1.5);
    ctx.stroke();

    ctx.strokeStyle = darkStroke;
    ctx.beginPath();
    ctx.moveTo(x + w - 1.5, y + 1.5);
    ctx.lineTo(x + w - 1.5, y + h - 1.5);
    ctx.lineTo(x + 1.5, y + h - 1.5);
    ctx.stroke();

    // Внешняя рамка
    ctx.strokeStyle = options.borderColor;
    ctx.lineWidth = options.borderWidth ?? 2;
    ctx.strokeRect(x, y, w, h);

    if (options.rivets) {
      const r = options.rivetRadius ?? 2.3;
      const pad = Math.max(5, r + 3.5);
      this.drawRivet(ctx, x + pad, y + pad, r);
      this.drawRivet(ctx, x + w - pad, y + pad, r);
      this.drawRivet(ctx, x + pad, y + h - pad, r);
      this.drawRivet(ctx, x + w - pad, y + h - pad, r);
    }
  }

  private drawRivet(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
  ): void {
    // На статическом фоне (1 раз за сессию) используем детализированный спрайт заклёпки
    if (this.renderingStaticBg) {
      const sprite = this.ensureRivetSprite();
      if (sprite) {
        const scale = radius / 8.5;
        const drawSize = sprite.width * scale;
        ctx.drawImage(sprite, cx - drawSize * 0.5, cy - drawSize * 0.5, drawSize, drawSize);
        return;
      }
    }

    // Для динамических панелей/кнопок — лёгкая 2-слойная векторная заклёпка + 1px блик
    // (0 CanvasGradient и 0 дробных drawImage на кадр)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.beginPath();
    ctx.arc(cx + 0.5, cy + 0.7, radius + 0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(cx - radius * 0.45, cy - radius * 0.45, 1.1, 1.1);
  }

  /**
   * Рисует диагональную жёлто-чёрную полосу безопасности без клиппинга Canvas,
   * аналитически обрезая каждую наклонную полосу по горизонтальным границам [x, x + w].
   */
  private drawHazardStripe(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    stripeWidth = 8,
  ): void {
    if (w <= 0 || h <= 0) {
      return;
    }

    ctx.fillStyle = '#18181b';
    ctx.fillRect(x, y, w, h);

    const xMin = x;
    const xMax = x + w;
    const yTop = y;
    const yBot = y + h;
    const step = stripeWidth * 2;

    // Отсечение выпуклого полигона по вертикальной границе (Sutherland-Hodgman)
    const clipVertical = (
      pts: Vec2[],
      bound: number,
      keepRight: boolean,
    ): Vec2[] => {
      const out: Vec2[] = [];
      const len = pts.length;
      if (len === 0) {
        return out;
      }
      for (let i = 0; i < len; i += 1) {
        const a = pts[i];
        const b = pts[(i + 1) % len];
        const aIn = keepRight ? a.x >= bound : a.x <= bound;
        const bIn = keepRight ? b.x >= bound : b.x <= bound;
        if (aIn) {
          out.push(a);
        }
        if (aIn !== bIn) {
          const dx = b.x - a.x;
          const t = Math.abs(dx) > 1e-6 ? (bound - a.x) / dx : 0;
          out.push({ x: bound, y: a.y + (b.y - a.y) * t });
        }
      }
      return out;
    };

    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    for (let sx = xMin - h; sx < xMax; sx += step) {
      const rightMost = sx + stripeWidth + h;
      if (rightMost <= xMin) {
        continue;
      }

      if (sx >= xMin && rightMost <= xMax) {
        // Полоса полностью внутри [xMin, xMax] — быстрая ветка без отсечения
        ctx.moveTo(sx, yBot);
        ctx.lineTo(sx + stripeWidth, yBot);
        ctx.lineTo(rightMost, yTop);
        ctx.lineTo(sx + h, yTop);
        ctx.closePath();
        continue;
      }

      let poly: Vec2[] = [
        { x: sx, y: yBot },
        { x: sx + stripeWidth, y: yBot },
        { x: rightMost, y: yTop },
        { x: sx + h, y: yTop },
      ];
      if (sx < xMin) {
        poly = clipVertical(poly, xMin, true);
      }
      if (rightMost > xMax) {
        poly = clipVertical(poly, xMax, false);
      }
      if (poly.length >= 3) {
        ctx.moveTo(poly[0].x, poly[0].y);
        for (let k = 1; k < poly.length; k += 1) {
          ctx.lineTo(poly[k].x, poly[k].y);
        }
        ctx.closePath();
      }
    }
    ctx.fill();
  }

  private drawMetallicButton(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    options: MetallicButtonOptions,
  ): void {
    ctx.save();
    if (options.enabled === false) {
      ctx.globalAlpha = 0.45;
    }

    this.drawBeveledPanel(ctx, rect.x, rect.y, rect.w, rect.h, {
      fillTop: options.fillTop,
      fillBottom: options.fillBottom,
      borderColor: options.highlighted ? '#fff3a1' : options.borderColor,
      borderWidth: options.highlighted ? 2.8 : 2,
      rivets: options.rivets,
      rivetRadius: 2.1,
    });

    // Верхний металлический блик
    ctx.fillStyle = options.highlighted
      ? 'rgba(255, 255, 255, 0.16)'
      : 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(rect.x + 3, rect.y + 3, rect.w - 6, Math.max(4, Math.floor(rect.h * 0.34)));

    if (options.hazardTrim) {
      this.drawHazardStripe(ctx, rect.x + 3, rect.y + 3, rect.w - 6, 4, 6);
      this.drawHazardStripe(ctx, rect.x + 3, rect.y + rect.h - 7, rect.w - 6, 4, 6);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSize = options.fontSize ?? 14;
    ctx.font = `900 ${fontSize}px "Courier New", monospace`;

    const centerX = rect.x + rect.w * 0.5;
    const mainY = options.subLabel ? rect.y + rect.h * 0.42 : rect.y + rect.h * 0.5;

    // Лёгкая тень текста для читаемости на металле
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillText(options.label, centerX + 1, mainY + 1.2);
    ctx.fillStyle = options.textColor;
    ctx.fillText(options.label, centerX, mainY);

    if (options.subLabel) {
      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#fde68a';
      ctx.fillText(options.subLabel, centerX, rect.y + rect.h * 0.74);
    }

    ctx.restore();
  }

  // ===========================================================================
  // Секции экрана Гаража
  // ===========================================================================

  private renderTopBar(ctx: CanvasRenderingContext2D, state: GameState, focus: FocusItem): void {
    const profile = state.profile;
    const hero = getHeroDefinition(profile.heroId);
    const prog = profile.progress;

    // Мини-портрет пилота в металлической оправе (рама консоли и дисплеи уже в staticBgCanvas)
    renderHeroPortrait(ctx, profile.heroId, 28, 23, 56, 56, this.elapsedTime);
    this.drawMetalFrame(ctx, 28, 23, 56, 56, hero.accentColor, 2);

    // Никнейм игрока (если авторизован), имя и планета героя
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    if (state.auth?.nickname) {
      ctx.font = 'bold 10px "Courier New", monospace';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(`PILOT: ${state.auth.nickname.toUpperCase().slice(0, 14)}`, 92, 30);

      ctx.font = 'bold 15px "Courier New", monospace';
      ctx.fillStyle = '#fff3a1';
      ctx.fillText(hero.name, 92, 48);

      ctx.font = 'bold 10px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`HOME: ${hero.homeworld}`, 92, 66);
    } else {
      ctx.font = 'bold 16px "Courier New", monospace';
      ctx.fillStyle = '#fff3a1';
      ctx.fillText(hero.name, 92, 40);

      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`HOME: ${hero.homeworld}`, 92, 61);
    }

    // Блок MONEY (текст поверх кэшированного дисплея)
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('CASH BALANCE', 259, 37);
    ctx.font = '900 20px "Courier New", monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(formatMoney(profile.money), 259, 59);

    // Блок PLANET / DIVISION / RACES RUN + LED-индикаторы серии
    const safeRacesTotal = Math.max(1, prog.racesTotal);
    const clampedRacesRun = Math.min(safeRacesTotal, Math.max(0, prog.racesRun));
    const nextTrackNum = Math.min(safeRacesTotal, clampedRacesRun + 1);
    const displayPlanetNum = Math.min(4, Math.max(1, prog.planetIndex + 1));

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(`${prog.planetName} — TRACK ${nextTrackNum}/${safeRacesTotal}`, 417, 38);

    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`PLANET ${displayPlanetNum}/4`, 417, 57);

    // Компактные LED-индикаторы пройденных гонок серии (плоская многослойная заливка без градиентов)
    const ledCount = safeRacesTotal;
    const ledGap = 4;
    const ledW = ledCount > 5 ? 8 : 11;
    const ledH = 8;
    const totalLedsW = ledCount * ledW + (ledCount - 1) * ledGap;
    const ledStartX = 592 - totalLedsW;
    const ledY = 53;

    for (let i = 0; i < ledCount; i += 1) {
      const lx = ledStartX + i * (ledW + ledGap);
      const isLit = i < clampedRacesRun;
      if (isLit) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(lx, ledY, ledW, ledH);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(lx + 1, ledY + 1, ledW - 2, 2);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(lx + 1, ledY + ledH - 2, ledW - 2, 1.5);
      } else {
        ctx.fillStyle = '#1e2433';
        ctx.fillRect(lx, ledY, ledW, ledH);
      }
      ctx.strokeStyle = isLit ? '#fde047' : '#3b4256';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, ledY, ledW, ledH);
    }

    // Блок SCORE HAVE / NEEDED с делениями и свечением при приближении к цели
    const scoreRatio = Math.max(0, Math.min(1, prog.score / Math.max(1, prog.scoreNeeded)));
    const nearTarget = scoreRatio >= 0.75;

    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('SCORE HAVE / NEEDED', 615, 36);
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = nearTarget ? '#4ade80' : '#38bdf8';
    ctx.fillText(`${prog.score} / ${prog.scoreNeeded}`, 615, 52);

    const barX = 615;
    const barY = 63;
    const barW = 142;
    const barH = 8;
    ctx.fillStyle = '#090d16';
    ctx.fillRect(barX, barY, barW, barH);

    const fillW = Math.round((barW - 2) * scoreRatio);
    if (fillW > 0) {
      ctx.fillStyle = nearTarget ? '#38bdf8' : '#0ea5e9';
      ctx.fillRect(barX + 1, barY + 1, fillW, barH - 2);
      if (nearTarget) {
        const greenW = Math.max(2, Math.round(fillW * 0.35));
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(barX + 1 + fillW - greenW, barY + 1, greenW, barH - 2);
      }

      // Верхний блик полосы очков
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fillRect(barX + 1, barY + 1, fillW, 2);
    }

    // Деления на шкале SCORE
    ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
    for (let t = 1; t < 4; t += 1) {
      const tx = barX + Math.round((barW * t) / 4);
      ctx.fillRect(tx, barY + 1, 1, barH - 2);
    }

    ctx.strokeStyle = nearTarget ? '#4ade80' : '#3b4256';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, barH);

    // Кнопка TOP RACERS (таблица рейтинга)
    const lbHovered = this.hoveredKey === 'leaderboard' || focus.kind === 'leaderboard';
    this.drawMetallicButton(ctx, this.leaderboardBtnRect, {
      label: 'TOP',
      subLabel: 'RACERS',
      fillTop: lbHovered ? '#d97706' : '#92400e',
      fillBottom: lbHovered ? '#78350f' : '#451a03',
      borderColor: lbHovered ? '#fde047' : '#f59e0b',
      textColor: '#fff3a1',
      highlighted: lbHovered,
      fontSize: 12,
    });

    // Кнопка MENU (или LOBBY в режиме возврата в онлайн-лобби)
    const menuHovered = this.hoveredKey === 'menu';
    this.drawMetallicButton(ctx, this.menuBtnRect, {
      label: this.onlineLobbyContext !== null ? 'LOBBY' : 'MENU',
      fillTop: menuHovered ? '#475569' : '#33394a',
      fillBottom: menuHovered ? '#1e293b' : '#1b1f2a',
      borderColor: this.onlineLobbyContext !== null ? '#38bdf8' : '#64748b',
      textColor: '#f8fafc',
      highlighted: menuHovered,
      fontSize: 11,
    });

    // Кнопка MUTE (SFX ON / OFF)
    const isMuted = this.callbacks.isMuted?.() ?? profile.soundMuted;
    const muteHovered = this.hoveredKey === 'mute';
    this.drawMetallicButton(ctx, this.muteBtnRect, {
      label: isMuted ? 'SFX: OFF' : 'SFX: ON',
      fillTop: isMuted
        ? muteHovered
          ? '#b91c1c'
          : '#7f1d1d'
        : muteHovered
          ? '#2563eb'
          : '#1e3a5f',
      fillBottom: isMuted ? '#450a0a' : '#0f172a',
      borderColor: isMuted ? '#f87171' : '#38bdf8',
      textColor: isMuted ? '#fecaca' : '#ffe066',
      highlighted: muteHovered,
      fontSize: 10,
    });
  }

  private renderShowcase(
    ctx: CanvasRenderingContext2D,
    profile: PlayerProfile,
    focus: FocusItem,
  ): void {
    const entry = CAR_CATALOG[this.showcaseIndex];
    const isOwned = profile.ownedCars.includes(entry.id);
    const isActive = profile.activeCar === entry.id;
    const canAfford = profile.money >= entry.price;

    // Заголовок секции (ниша, отсек, решётка, 3 конуса прожекторов и статический подиум уже в staticBgCanvas)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#fca5a5';
    ctx.fillText(`VEHICLE SHOWROOM (${this.showcaseIndex + 1}/${CAR_CATALOG.length})`, 34, 111);

    const bayX = 74;
    const bayY = 122;
    const bayW = 248;
    const bayH = 176;
    const podiumX = 198;
    const podiumY = 216;
    const podiumCy = podiumY + 22;
    const rx = 94;
    const ry = 34;
    const statusRingColor = isActive ? '#ffd633' : isOwned ? '#38bdf8' : '#94a3b8';

    // Вращающиеся радиальные сегментные метки, кольцо и 3D-машина полностью помещаются
    // внутри ниши 248×176 — рисуем напрямую без аппаратного клиппинга на 60 Гц
    const turntableAngle = this.elapsedTime * 0.75 + 0.55;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let s = 0; s < 8; s += 1) {
      const a = turntableAngle + (s * Math.PI) / 4;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.moveTo(podiumX + cos * (rx * 0.42), podiumCy + sin * (ry * 0.42));
      ctx.lineTo(podiumX + cos * (rx * 0.92), podiumCy + sin * (ry * 0.92));
    }
    ctx.stroke();

    // Светящееся кольцо подсветки края подиума по статусу машины
    ctx.strokeStyle = statusRingColor;
    ctx.lineWidth = isActive ? 2.6 : 2;
    ctx.beginPath();
    ctx.ellipse(podiumX, podiumCy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Крупный детализированный 3D-рендер выбранной машины строго по центру верхней площадки подиума
    const previewCar = this.buildPreviewCar(entry.id, profile.carColor, profile.heroId);
    ctx.save();
    ctx.translate(podiumX, podiumCy - 4);
    ctx.scale(1.94, 1.94);
    renderCar(ctx, previewCar, { x: 0, y: 0 }, { x: 0, y: 0 }, this.elapsedTime, {
      detail: 'showcase',
    });
    ctx.restore();

    // Чёткая рамка отсека поверх без клиппинга
    ctx.strokeStyle = '#3a3f52';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bayX, bayY, bayW, bayH);

    // Стрелки переключения машин < и >
    this.drawMetallicButton(ctx, this.carPrevRect, {
      label: '<',
      fillTop: focus.kind === 'car_prev' || this.hoveredKey === 'car_prev' ? '#b91c1c' : '#352536',
      fillBottom: focus.kind === 'car_prev' || this.hoveredKey === 'car_prev' ? '#7f1d1d' : '#1b141f',
      borderColor: '#7f2d2d',
      textColor: '#fff3a1',
      highlighted: focus.kind === 'car_prev' || this.hoveredKey === 'car_prev',
      fontSize: 26,
      rivets: true,
    });
    this.drawMetallicButton(ctx, this.carNextRect, {
      label: '>',
      fillTop: focus.kind === 'car_next' || this.hoveredKey === 'car_next' ? '#b91c1c' : '#352536',
      fillBottom: focus.kind === 'car_next' || this.hoveredKey === 'car_next' ? '#7f1d1d' : '#1b141f',
      borderColor: '#7f2d2d',
      textColor: '#fff3a1',
      highlighted: focus.kind === 'car_next' || this.hoveredKey === 'car_next',
      fontSize: 26,
      rivets: true,
    });

    // Правая половина шоурума: бейдж рекомендации для текущей планеты, название, теглайн, специализация, цена и 5 цветов
    const infoX = 384;
    const infoW = 212;
    const currentPlanet = getPlanetByIndex(profile.progress.planetIndex);
    const isRecommended = entry.idealPlanetId === currentPlanet.id;

    if (isRecommended) {
      const recW = 122;
      const recH = 15;
      const recX = infoX + infoW - recW;
      const recY = 102;
      ctx.fillStyle = '#78350f';
      ctx.fillRect(recX, recY, recW, recH);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
      ctx.fillRect(recX + 1, recY + 1, recW - 2, 6);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(recX, recY, recW, recH);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 10px "Courier New", monospace';
      ctx.fillStyle = '#fef08a';
      ctx.fillText('★ RECOMMENDED', recX + recW * 0.5, recY + recH * 0.5 + 0.5);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '900 21px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(entry.name, infoX, 127, infoW);

    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(entry.tagline, infoX, 143, infoW);

    // Плашка специализации машины: мини-иконка 16×16 + планета + краткий перк
    this.renderTraitBadge(ctx, infoX, 152, infoW, 30, entry.traitIcon, entry.idealPlanetBadge, entry.traitShortText, isRecommended);

    // Статус или цена в компактной утопленной плашке
    this.drawBeveledPanel(ctx, infoX, 186, infoW, 24, {
      fillTop: '#121018',
      fillBottom: '#1c1824',
      borderColor: isActive ? '#22c55e' : isOwned ? '#38bdf8' : canAfford ? '#d97706' : '#7f1d1d',
      borderWidth: 1.4,
      inset: true,
    });

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px "Courier New", monospace';
    if (isActive) {
      ctx.fillStyle = '#4ade80';
      ctx.fillText('STATUS: EQUIPPED', infoX + 10, 198);
    } else if (isOwned) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('STATUS: OWNED', infoX + 10, 198);
    } else {
      ctx.fillStyle = canAfford ? '#fbbf24' : '#f87171';
      ctx.fillText(`PRICE: ${formatMoney(entry.price)}`, infoX + 10, 198);
    }

    // Кнопка BUY / SELECT / EQUIPPED
    const actionSelected = focus.kind === 'car_action' || this.hoveredKey === 'car_action';
    const actionEnabled = isActive || isOwned || canAfford;
    const actionLabel = isActive
      ? 'EQUIPPED'
      : isOwned
        ? 'SELECT CAR'
        : `BUY ${formatMoney(entry.price)}`;

    this.drawMetallicButton(ctx, this.carActionRect, {
      label: actionLabel,
      fillTop: isActive ? '#166534' : actionSelected ? '#dc2626' : '#3a2433',
      fillBottom: isActive ? '#14532d' : actionSelected ? '#7f1d1d' : '#20151f',
      borderColor: isActive ? '#4ade80' : '#b91c1c',
      textColor: isActive ? '#bbf7d0' : '#fff3a1',
      highlighted: actionSelected,
      enabled: actionEnabled,
      fontSize: 15,
      rivets: true,
    });

    // 5 кнопок выбора цвета окраски с металлической фаской
    const colorRects = this.getColorRects();
    for (const item of colorRects) {
      const palette = CAR_COLOR_PALETTES[item.color];
      const isCurrentColor = profile.carColor === item.color;
      const isFocused =
        (focus.kind === 'color' && focus.color === item.color) ||
        this.hoveredKey === `color:${item.color}`;

      ctx.fillStyle = this.getVerticalGradient(
        ctx,
        item.rect.y,
        item.rect.h,
        palette.bodyTop,
        palette.bodySide,
      );
      ctx.fillRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);

      // Диагональный акцентный уголок
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.moveTo(item.rect.x + item.rect.w, item.rect.y);
      ctx.lineTo(item.rect.x + item.rect.w, item.rect.y + 12);
      ctx.lineTo(item.rect.x + item.rect.w - 12, item.rect.y);
      ctx.closePath();
      ctx.fill();

      // Блик краски сверху
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.fillRect(item.rect.x + 2, item.rect.y + 2, item.rect.w - 4, 4);

      ctx.strokeStyle = isFocused ? '#ffffff' : isCurrentColor ? '#ffd633' : '#1f2937';
      ctx.lineWidth = isFocused || isCurrentColor ? 2.8 : 1.5;
      ctx.strokeRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);
    }
  }

  private renderStatsAndStartPanel(
    ctx: CanvasRenderingContext2D,
    profile: PlayerProfile,
    focus: FocusItem,
  ): void {
    const px = 626;
    const py = 94;
    const pw = 310;

    // Рама панели статов уже в staticBgCanvas
    const activeEntry = getCarCatalogEntry(profile.activeCar);
    const computedStats = calculatePlayerCarStats(profile);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(`ACTIVE: ${activeEntry.name}`, px + 14, py + 17);

    const rows: Array<{
      label: string;
      value: number;
      min: number;
      max: number;
      colorStart: string;
      colorEnd: string;
    }> = [
      {
        label: 'SPEED',
        value: computedStats.maxSpeed,
        min: 390,
        max: 560,
        colorStart: '#c2410c',
        colorEnd: '#fb923c',
      },
      {
        label: 'ACCEL',
        value: computedStats.acceleration,
        min: 480,
        max: 820,
        colorStart: '#ca8a04',
        colorEnd: '#facc15',
      },
      {
        label: 'GRIP',
        value: computedStats.lateralGrip,
        min: 2.8,
        max: 6.5,
        colorStart: '#15803d',
        colorEnd: '#4ade80',
      },
      {
        label: 'JUMP',
        value: computedStats.jumpImpulse,
        min: 250,
        max: 470,
        colorStart: '#0369a1',
        colorEnd: '#38bdf8',
      },
      {
        label: 'ARMOR',
        value: computedStats.maxHp,
        min: 80,
        max: 260,
        colorStart: '#7e22ce',
        colorEnd: '#c084fc',
      },
    ];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const ry = py + 37 + i * 20;
      const ratio = Math.max(0.08, Math.min(1, (row.value - row.min) / (row.max - row.min)));

      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'left';
      ctx.fillText(row.label, px + 14, ry);

      const barX = px + 68;
      const barW = 176;
      const barH = 11;
      const barY = ry - barH * 0.5;

      // Утопленный канал полосы
      ctx.fillStyle = '#0c101a';
      ctx.fillRect(barX, barY, barW, barH);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(barX, barY, barW, barH);

      // Двухслойное заполнение с верхним бликом и нижней тенью (0 аллокаций CanvasGradient)
      const fillW = Math.round((barW - 2) * ratio);
      ctx.fillStyle = row.colorEnd;
      ctx.fillRect(barX + 1, barY + 1, fillW, barH - 2);
      ctx.fillStyle = row.colorStart;
      ctx.fillRect(barX + 1, barY + barH - 4, fillW, 3);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(barX + 1, barY + 1, fillW, 2.5);

      // Мелкие риски шкалы
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      for (let t = 1; t < 5; t += 1) {
        ctx.fillRect(barX + Math.round((barW * t) / 5), barY + 1, 1, barH - 2);
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = '#f1f5f9';
      const displayVal = row.label === 'GRIP' ? row.value.toFixed(1) : String(Math.round(row.value));
      ctx.fillText(displayVal, px + pw - 14, ry);
    }

    // Главная зона действий: возврат в онлайн-лобби/комнату или START RACE + ONLINE
    const pulse = 0.5 + Math.sin(this.elapsedTime * 5) * 0.5;
    if (this.onlineLobbyContext !== null) {
      const returnSelected =
        focus.kind === 'return_to_lobby' || this.hoveredKey === 'return_to_lobby';
      const roomCode = this.onlineLobbyContext.roomCode;
      this.drawMetallicButton(ctx, this.returnToLobbyRect, {
        label: roomCode ? `RETURN TO ROOM ${roomCode}` : 'BACK TO LOBBY',
        subLabel: roomCode ? 'SYNC RIDE & GO BACK' : 'ONLINE RACE LOBBY',
        fillTop: returnSelected ? '#0284c7' : '#0369a1',
        fillBottom: returnSelected ? '#0c4a6e' : '#082f49',
        borderColor: `rgba(255, 209, 59, ${(0.75 + pulse * 0.25).toFixed(2)})`,
        textColor: '#fff3a1',
        highlighted: returnSelected,
        fontSize: 18,
        rivets: true,
        hazardTrim: true,
      });
    } else {
      const startSelected = focus.kind === 'start_race' || this.hoveredKey === 'start_race';
      const onlineSelected = focus.kind === 'online_race' || this.hoveredKey === 'online_race';
      const nextTrackLabel =
        this.callbacks.getNextTrackLabel?.() ?? `${profile.progress.planetName} CIRCUIT`;

      this.drawMetallicButton(ctx, this.startRaceRect, {
        label: 'START RACE >>',
        subLabel: nextTrackLabel,
        fillTop: startSelected ? '#ea580c' : '#c2410c',
        fillBottom: startSelected ? '#991b1b' : '#7f1d1d',
        borderColor: `rgba(255, 209, 59, ${(0.75 + pulse * 0.25).toFixed(2)})`,
        textColor: '#fff3a1',
        highlighted: startSelected,
        fontSize: 18,
        rivets: true,
        hazardTrim: true,
      });

      this.drawMetallicButton(ctx, this.onlineRaceRect, {
        label: 'ONLINE',
        subLabel: 'RACE LOBBY',
        fillTop: onlineSelected ? '#0284c7' : '#0369a1',
        fillBottom: onlineSelected ? '#0c4a6e' : '#082f49',
        borderColor: onlineSelected ? '#ffd633' : '#38bdf8',
        textColor: '#e0f2fe',
        highlighted: onlineSelected,
        fontSize: 16,
        rivets: true,
      });
    }
  }

  private renderUpgradesRow(
    ctx: CanvasRenderingContext2D,
    profile: PlayerProfile,
    focus: FocusItem,
  ): void {
    const upgrades = profile.upgradesByCar[profile.activeCar];
    const rects = this.getUpgradeRects();

    for (const item of rects) {
      const cfg = UPGRADE_CONFIG[item.key];
      const level = upgrades[item.key];
      const cost = getUpgradeCost(item.key, level);
      const isMax = cost === null;
      const canAfford = cost !== null && profile.money >= cost;
      const isSelected =
        (focus.kind === 'upgrade' && focus.key === item.key) ||
        this.hoveredKey === `upgrade:${item.key}`;

      ctx.save();
      if (!isMax && !canAfford) {
        ctx.globalAlpha = 0.62;
      }

      this.drawBeveledPanel(ctx, item.rect.x, item.rect.y, item.rect.w, item.rect.h, {
        fillTop: isSelected ? '#361c24' : '#201926',
        fillBottom: isSelected ? '#1f1016' : '#120f17',
        borderColor: isSelected
          ? '#ffd633'
          : isMax
            ? '#22c55e'
            : canAfford
              ? '#b93832'
              : '#475569',
        borderWidth: isSelected ? 2.6 : 1.8,
        rivets: true,
        rivetRadius: 2.0,
      });

      // Утопленный металлический слот с иконкой узла апгрейда
      const iconBoxX = item.rect.x + 11;
      const iconBoxY = item.rect.y + 8;
      const iconBoxSize = 22;
      this.drawBeveledPanel(ctx, iconBoxX, iconBoxY, iconBoxSize, iconBoxSize, {
        fillTop: '#0d1018',
        fillBottom: '#1c2233',
        borderColor: isMax ? '#22c55e' : '#64748b',
        borderWidth: 1.2,
        inset: true,
      });
      drawUpgradeIcon(
        ctx,
        item.key,
        iconBoxX + iconBoxSize * 0.5,
        iconBoxY + iconBoxSize * 0.5,
        0.82,
      );

      // Заголовок и уровень
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = '#fff3a1';
      ctx.fillText(cfg.label, item.rect.x + 39, item.rect.y + 19);

      ctx.textAlign = 'right';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = isMax ? '#4ade80' : '#cbd5e1';
      ctx.fillText(
        `LV ${level}/${UPGRADE_MAX_LEVEL}`,
        item.rect.x + item.rect.w - 11,
        item.rect.y + 19,
      );

      // 5 глубоко утопленных слотов с высококонтрастными объёмными сегментами
      const segCount = UPGRADE_MAX_LEVEL;
      const segGap = 5;
      const barPad = 11;
      const segW = Math.floor((item.rect.w - barPad * 2 - segGap * (segCount - 1)) / segCount);
      const segY = item.rect.y + 35;
      const segH = 18;

      for (let s = 0; s < segCount; s += 1) {
        const sx = item.rect.x + barPad + s * (segW + segGap);
        const filled = s < level;

        // Глубокая тень слота
        ctx.fillStyle = '#0a0d14';
        ctx.fillRect(sx, segY, segW, segH);

        if (filled) {
          // Многослойная объёмная заливка (основной тон + нижняя тень + верхний блик, 0 градиентов)
          const ratio = s / Math.max(1, segCount - 1);
          const baseColor = isMax
            ? '#16a34a'
            : ratio > 0.5
              ? '#f59e0b'
              : '#f97316';
          const topColor = isMax
            ? '#4ade80'
            : ratio > 0.5
              ? '#fef08a'
              : '#fdba74';
          const bottomColor = isMax ? '#14532d' : '#9a3412';

          ctx.fillStyle = baseColor;
          ctx.fillRect(sx + 1, segY + 1, segW - 2, segH - 2);
          ctx.fillStyle = topColor;
          ctx.fillRect(sx + 1, segY + 1, segW - 2, 5);
          ctx.fillStyle = bottomColor;
          ctx.fillRect(sx + 1, segY + segH - 5, segW - 2, 4);

          // Объёмный верхний блик сегмента
          ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
          ctx.fillRect(sx + 2, segY + 2, segW - 4, 2.5);
        } else {
          // Внутренняя фаска пустого слота
          ctx.fillStyle = '#191e2b';
          ctx.fillRect(sx + 1, segY + 2, segW - 2, segH - 3);
        }

        ctx.strokeStyle = filled ? (isMax ? '#86efac' : '#fde047') : '#334155';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(sx, segY, segW, segH);
      }

      // Нижняя плашка цены / MAXED OUT
      const priceX = item.rect.x + 11;
      const priceY = item.rect.y + 59;
      const priceW = item.rect.w - 22;
      const priceH = 21;
      this.drawBeveledPanel(ctx, priceX, priceY, priceW, priceH, {
        fillTop: isMax ? '#14532d' : canAfford ? '#1c2433' : '#18141d',
        fillBottom: isMax ? '#0b2e19' : '#0f131c',
        borderColor: isMax ? '#22c55e' : canAfford ? '#475569' : '#3f2a30',
        borderWidth: 1.1,
        inset: true,
      });

      ctx.textAlign = 'center';
      ctx.font = 'bold 13px "Courier New", monospace';
      if (isMax) {
        ctx.fillStyle = '#86efac';
        ctx.fillText('MAXED OUT', item.rect.x + item.rect.w * 0.5, priceY + priceH * 0.5 + 0.5);
      } else {
        ctx.fillStyle = canAfford ? '#4ade80' : '#f87171';
        ctx.fillText(
          `UPGRADE  ${formatMoney(cost)}`,
          item.rect.x + item.rect.w * 0.5,
          priceY + priceH * 0.5 + 0.5,
        );
      }

      ctx.restore();
    }
  }

  private renderAmmoRow(
    ctx: CanvasRenderingContext2D,
    profile: PlayerProfile,
    focus: FocusItem,
  ): void {
    const rects = this.getAmmoRects();

    for (const item of rects) {
      const cfg = AMMO_SHOP_CONFIG[item.key];
      const palette = AMMO_VISUAL_PALETTES[item.key];
      const count = profile.ammoStock[item.key];
      const isFull = count >= cfg.maxLimit;
      const canAfford = !isFull && profile.money >= cfg.cost;
      const isSelected =
        (focus.kind === 'ammo' && focus.key === item.key) ||
        this.hoveredKey === `ammo:${item.key}`;

      ctx.save();
      if (!isFull && !canAfford) {
        ctx.globalAlpha = 0.62;
      }

      this.drawBeveledPanel(ctx, item.rect.x, item.rect.y, item.rect.w, item.rect.h, {
        fillTop: isSelected ? '#23283d' : '#1a1b26',
        fillBottom: isSelected ? '#131724' : '#101118',
        borderColor: isSelected
          ? '#ffd633'
          : isFull
            ? palette.border
            : canAfford
              ? '#ca8a04'
              : '#475569',
        borderWidth: isSelected ? 2.6 : 1.8,
        rivets: true,
        rivetRadius: 1.9,
      });

      // Металлический медальон с процедурной иконкой боеприпаса слева
      const medalX = item.rect.x + 10;
      const medalY = item.rect.y + 11;
      const medalW = 36;
      const medalH = 38;
      this.drawBeveledPanel(ctx, medalX, medalY, medalW, medalH, {
        fillTop: '#0d1018',
        fillBottom: '#1e2436',
        borderColor: palette.border,
        borderWidth: 1.4,
        inset: true,
      });
      drawAmmoIcon(
        ctx,
        item.key,
        medalX + medalW * 0.5,
        medalY + medalH * 0.5,
        1.05,
      );

      // Правая область карточки (заголовок + 7 ячеек зарядов)
      const contentX = medalX + medalW + 9;
      const contentRight = item.rect.x + item.rect.w - 10;
      const contentW = contentRight - contentX;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#f1f5f9';
      ctx.fillText(cfg.label, contentX, item.rect.y + 18);

      ctx.textAlign = 'right';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = palette.highlight;
      ctx.fillText(`${count}/${cfg.maxLimit}`, contentRight, item.rect.y + 18);

      // 7 объёмных контрастных ячеек зарядов в уникальном цвете типа боеприпаса
      const segCount = cfg.maxLimit;
      const segGap = 3;
      const segW = Math.floor((contentW - segGap * (segCount - 1)) / segCount);
      const segY = item.rect.y + 30;
      const segH = 18;

      for (let s = 0; s < segCount; s += 1) {
        const sx = contentX + s * (segW + segGap);
        const filled = s < count;

        ctx.fillStyle = '#090d16';
        ctx.fillRect(sx, segY, segW, segH);

        if (filled) {
          // Многослойная объёмная заливка (основной цвет + нижняя тень + верхний блик, 0 градиентов)
          ctx.fillStyle = palette.fillEnd;
          ctx.fillRect(sx + 1, segY + 1, segW - 2, segH - 2);
          ctx.fillStyle = palette.fillStart;
          ctx.fillRect(sx + 1, segY + segH - 6, segW - 2, 5);

          // Верхний блик заряда
          ctx.fillStyle = palette.highlight;
          ctx.fillRect(sx + 2, segY + 2, segW - 4, 2.5);
        } else {
          ctx.fillStyle = '#181e2c';
          ctx.fillRect(sx + 1, segY + 2, segW - 2, segH - 3);
        }

        ctx.strokeStyle = filled ? palette.border : '#2d3748';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx, segY, segW, segH);
      }

      // Нижняя плашка пополнения
      const btnX = item.rect.x + 10;
      const btnY = item.rect.y + 56;
      const btnW = item.rect.w - 20;
      const btnH = 20;
      this.drawBeveledPanel(ctx, btnX, btnY, btnW, btnH, {
        fillTop: isFull ? '#12263a' : canAfford ? '#1c2433' : '#18141d',
        fillBottom: '#0d111a',
        borderColor: isFull ? palette.border : canAfford ? '#475569' : '#3f2a30',
        borderWidth: 1.1,
        inset: true,
      });

      ctx.textAlign = 'center';
      ctx.font = 'bold 12px "Courier New", monospace';
      if (isFull) {
        ctx.fillStyle = palette.highlight;
        ctx.fillText('STOCK FULL', item.rect.x + item.rect.w * 0.5, btnY + btnH * 0.5 + 0.5);
      } else {
        ctx.fillStyle = canAfford ? '#4ade80' : '#f87171';
        ctx.fillText(
          `BUY +${cfg.packSize}  ${formatMoney(cfg.cost)}`,
          item.rect.x + item.rect.w * 0.5,
          btnY + btnH * 0.5 + 0.5,
        );
      }

      ctx.restore();
    }
  }

  private renderFooterBar(ctx: CanvasRenderingContext2D): void {
    // Нижняя панель уже предрендерена в staticBgCanvas
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px "Courier New", monospace';
    if (this.statusTimer > 0 && this.statusMessage) {
      ctx.fillStyle = this.statusIsError ? '#fca5a5' : '#fde047';
      ctx.fillText(`> ${this.statusMessage}`, 30, 523);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('> GARAGE: CLICK ITEMS OR USE ARROWS + ENTER', 30, 523);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(
      this.onlineLobbyContext !== null ? 'ESC: BACK TO LOBBY' : 'ESC: MAIN MENU',
      this.canvasWidth - 30,
      523,
    );
  }

  /**
   * Отрисовывает компактную плашку специализации машины: процедурную иконку 16×16,
   * идеальную планету и краткое описание уникального перка.
   */
  private renderTraitBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    iconKind: CarTraitIconKind,
    planetBadge: string,
    traitShortText: string,
    isRecommended: boolean,
  ): void {
    let accent = '#f59e0b';
    let bgTop = '#241a10';
    let bgBottom = '#140f0a';

    switch (iconKind) {
      case 'turbo_ramp':
        accent = '#fb923c';
        bgTop = '#291710';
        bgBottom = '#170d09';
        break;
      case 'tracks_ice':
        accent = '#38bdf8';
        bgTop = '#102230';
        bgBottom = '#0a141d';
        break;
      case 'hover_antigrav':
        accent = '#c084fc';
        bgTop = '#221433';
        bgBottom = '#130b1d';
        break;
      case 'allround':
      default:
        accent = '#f59e0b';
        bgTop = '#241a10';
        bgBottom = '#140f0a';
        break;
    }

    const borderColor = isRecommended ? '#fde047' : accent;

    this.drawBeveledPanel(ctx, x, y, w, h, {
      fillTop: bgTop,
      fillBottom: bgBottom,
      borderColor,
      borderWidth: isRecommended ? 1.8 : 1.3,
      inset: true,
    });

    if (isRecommended) {
      const pulse = 0.16 + 0.1 * Math.sin(this.elapsedTime * 5.2);
      ctx.strokeStyle = `rgba(253, 224, 71, ${pulse.toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
    }

    // Слева — процедурная мини-иконка 16×16
    this.drawTraitIcon(ctx, iconKind, x + 15, y + h * 0.5);

    // Справа — две чёткие строки с защитой от переполнения ширины
    const textX = x + 28;
    const maxTextW = w - 34;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = '900 10px "Courier New", monospace';
    ctx.fillStyle = isRecommended ? '#fef08a' : accent;
    ctx.fillText(planetBadge, textX, y + 10, maxTextW);

    ctx.font = 'bold 9.5px "Courier New", monospace';
    ctx.fillStyle = iconKind === 'hover_antigrav' ? '#2dd4bf' : '#e2e8f0';
    ctx.fillText(traitShortText, textX, y + 21, maxTextW);
  }

  /**
   * Рисует процедурную мини-иконку 16×16 для классового перка машины.
   */
  private drawTraitIcon(
    ctx: CanvasRenderingContext2D,
    kind: CarTraitIconKind,
    cx: number,
    cy: number,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);

    if (kind === 'allround') {
      // Шестерня / колесо (янтарный #f59e0b)
      ctx.fillStyle = '#f59e0b';
      for (let i = 0; i < 8; i += 1) {
        const a = (i * Math.PI) / 4;
        ctx.save();
        ctx.rotate(a);
        ctx.fillRect(-1.4, -7.5, 2.8, 3.2);
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(0, 0, 5.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#18120c';
      ctx.beginPath();
      ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'turbo_ramp') {
      // Наклонный трамплин со стрелкой взлёта (огненно-оранжевый #fb923c)
      ctx.fillStyle = '#ea580c';
      ctx.beginPath();
      ctx.moveTo(-7, 6);
      ctx.lineTo(6, 6);
      ctx.lineTo(6, -1);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#fdba74';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-6, 2);
      ctx.lineTo(4, -5);
      ctx.stroke();

      // Наконечник стрелки взлёта
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(7, -7);
      ctx.lineTo(1.5, -6.8);
      ctx.lineTo(4.8, -2);
      ctx.closePath();
      ctx.fill();
    } else if (kind === 'tracks_ice') {
      // Гусеничный трак + ледяной ромб/кристалл (ледяной голубой #38bdf8)
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-7, 1, 14, 5.5, 2.7);
      ctx.stroke();

      // Катки гусеницы
      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.arc(-4, 3.75, 1.3, 0, Math.PI * 2);
      ctx.arc(0, 3.75, 1.3, 0, Math.PI * 2);
      ctx.arc(4, 3.75, 1.3, 0, Math.PI * 2);
      ctx.fill();

      // Ледяной ромб сверху
      ctx.fillStyle = '#e0f2fe';
      ctx.beginPath();
      ctx.moveTo(0, -7.5);
      ctx.lineTo(4.2, -3.5);
      ctx.lineTo(0, 0.2);
      ctx.lineTo(-4.2, -3.5);
      ctx.closePath();
      ctx.fill();
    } else {
      // Крыло + антиграв-волны (неоново-фиолетовый #c084fc / бирюзовый #2dd4bf)
      ctx.fillStyle = '#c084fc';
      ctx.beginPath();
      ctx.moveTo(0, -6.5);
      ctx.lineTo(7, -1);
      ctx.lineTo(4.5, 0.5);
      ctx.lineTo(0, -2.2);
      ctx.lineTo(-4.5, 0.5);
      ctx.lineTo(-7, -1);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#2dd4bf';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 1.5, 4.6, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 4.2, 6.2, 0.22 * Math.PI, 0.78 * Math.PI);
      ctx.stroke();
    }

    ctx.restore();
  }

  private buildPreviewCar(
    classId: CarClassId,
    color: CarColorId,
    heroId: PlayerProfile['heroId'],
  ): Car {
    const entry = getCarCatalogEntry(classId);
    return {
      id: 'garage-preview',
      name: entry.name,
      isPlayer: true,
      heroId,
      classId,
      color,
      pos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      angle: this.elapsedTime * 0.75 + 0.55,
      pitch: 0,
      groundZ: 0,
      isAirborne: false,
      stats: entry.baseStats,
      ammo: { missiles: 3, mines: 2, nitro: 2, jumps: 2 },
      hp: entry.baseStats.maxHp,
      maxHp: entry.baseStats.maxHp,
      nitroTimer: 0,
      fireCooldown: 0,
      mineCooldown: 0,
      invulnerableTimer: 0,
      respawnTimer: 0,
      isDestroyed: false,
      lap: 1,
      nextCheckpointIndex: 1,
      raceProgress: 0,
      rank: 1,
      finished: false,
      finishTime: null,
      moneyCollected: 0,
      kills: 0,
    };
  }
}
