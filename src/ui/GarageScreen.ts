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
  type UpgradeKey,
} from '../core/GameData.ts';
import { calculatePlayerCarStats } from '../core/StatCalculator.ts';
import { CAR_COLOR_PALETTES } from '../entities/CarFactory.ts';
import { renderCar } from '../entities/CarRenderer.ts';
import { renderHeroPortrait } from './HeroPortraitRenderer.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GarageActionResult {
  ok: boolean;
  message: string;
}

export interface GarageScreenCallbacks {
  onSelectOrBuyCar: (classId: CarClassId) => GarageActionResult;
  onSelectColor: (color: CarColorId) => GarageActionResult;
  onBuyUpgrade: (key: UpgradeKey) => GarageActionResult;
  onBuyAmmo: (key: AmmoKey) => GarageActionResult;
  onStartRace: () => void;
  onBackToTitle: () => void;
  onToggleMute?: () => boolean;
  isMuted?: () => boolean;
  getNextTrackLabel?: () => string;
  onUiClick?: () => void;
}

type FocusItem =
  | { kind: 'car_prev' }
  | { kind: 'car_action' }
  | { kind: 'car_next' }
  | { kind: 'start_race' }
  | { kind: 'color'; color: CarColorId }
  | { kind: 'upgrade'; key: UpgradeKey }
  | { kind: 'ammo'; key: AmmoKey }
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
 * Экран гаража (Garage) в индустриальном стиле Rock n' Roll Racing:
 * красная металлическая панель с заклёпками, верхняя плашка пилота и прогресса,
 * 3D-витрина машин на подиуме с 5 цветами окраски, 4 блока апгрейдов и 4 блока боезапаса.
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

  // Строки фокуса для удобной клавиатурной навигации (0: витрина+старт, 1: цвета, 2: апгрейды, 3: боезапас)
  private focusRow = 0;
  private focusCol = 3; // По умолчанию фокус на START RACE
  private hoveredKey: string | null = null;

  // Фиксированные прямоугольники интерактивных элементов в логической сетке 960×540
  private readonly menuBtnRect: Rect = { x: 856, y: 22, w: 78, h: 25 };
  private readonly muteBtnRect: Rect = { x: 856, y: 51, w: 78, h: 25 };
  private readonly carPrevRect: Rect = { x: 28, y: 158, w: 42, h: 72 };
  private readonly carNextRect: Rect = { x: 326, y: 158, w: 42, h: 72 };
  private readonly carActionRect: Rect = { x: 384, y: 214, w: 212, h: 40 };
  private readonly startRaceRect: Rect = { x: 626, y: 242, w: 310, h: 60 };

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

  public onEnter(state: GameState): void {
    const idx = CAR_CATALOG.findIndex((c) => c.id === state.profile.activeCar);
    this.showcaseIndex = idx >= 0 ? idx : 0;
    this.focusRow = 0;
    this.focusCol = 3;
    this.hoveredKey = null;
    this.statusMessage = 'UPGRADE YOUR RIDE OR HIT START RACE!';
    this.statusIsError = false;
    this.statusTimer = 3.0;
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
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
    return [
      [
        { kind: 'car_prev' },
        { kind: 'car_action' },
        { kind: 'car_next' },
        { kind: 'start_race' },
      ],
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
      // Синхронизируем индекс витрины с активной машиной и стартуем
      const activeIdx = CAR_CATALOG.findIndex((c) => c.id === state.profile.activeCar);
      if (activeIdx >= 0) {
        this.showcaseIndex = activeIdx;
      }
      this.callbacks.onUiClick?.();
      this.callbacks.onStartRace();
      return;
    }
    if (item.kind === 'menu') {
      this.callbacks.onUiClick?.();
      this.callbacks.onBackToTitle();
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

    if (this.input.wasJustPressed('Escape')) {
      this.callbacks.onBackToTitle();
      return;
    }

    // Клавиатурная навигация по сетке элементов гаража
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

    // Точный hit-test мыши по всем интерактивным зонам
    const pointer = this.input.getPointerPosition();
    const click = this.input.getPointerClick();
    this.hoveredKey = null;

    const hitTargets: Array<{
      key: string;
      rect: Rect;
      item: FocusItem;
      row?: number;
      col?: number;
    }> = [
      { key: 'menu', rect: this.menuBtnRect, item: { kind: 'menu' } },
      { key: 'mute', rect: this.muteBtnRect, item: { kind: 'mute' } },
      { key: 'car_prev', rect: this.carPrevRect, item: { kind: 'car_prev' }, row: 0, col: 0 },
      { key: 'car_action', rect: this.carActionRect, item: { kind: 'car_action' }, row: 0, col: 1 },
      { key: 'car_next', rect: this.carNextRect, item: { kind: 'car_next' }, row: 0, col: 2 },
      { key: 'start_race', rect: this.startRaceRect, item: { kind: 'start_race' }, row: 0, col: 3 },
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

    // 1. Индустриальная красная металлическая панель с заклёпками
    const panelGrad = ctx.createLinearGradient(0, 0, 0, h);
    panelGrad.addColorStop(0, '#6e1c1c');
    panelGrad.addColorStop(0.5, '#4c1416');
    panelGrad.addColorStop(1, '#2b0d10');
    ctx.fillStyle = panelGrad;
    ctx.fillRect(0, 0, w, h);

    // Металлическая текстура швов
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.strokeStyle = 'rgba(255, 160, 140, 0.18)';
    ctx.strokeRect(10, 10, w - 20, h - 20);

    // Заклёпки по периметру индустриальной панели
    this.drawRivets(ctx, w, h);

    // 2. Верхняя плашка: портрет, MONEY, PLANET/DIVISION, RACES RUN, SCORE
    this.renderTopBar(ctx, profile);

    // 3. Витрина машин на подиуме + 5 цветов окраски
    this.renderShowcase(ctx, profile, focus);

    // 4. Правая панель: итоговые статы активной машины и кнопка START RACE
    this.renderStatsAndStartPanel(ctx, profile, focus);

    // 5. Нижняя панель: 4 блока апгрейдов + 4 блока боезапаса
    this.renderUpgradesRow(ctx, profile, focus);
    this.renderAmmoRow(ctx, profile, focus);

    // 6. Нижняя строка статуса / подсказки
    this.renderFooterBar(ctx);
  }

  private drawRivets(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const points: Array<[number, number]> = [
      [16, 16],
      [w * 0.5, 14],
      [w - 16, 16],
      [16, 314],
      [w - 16, 314],
      [16, h - 16],
      [w * 0.5, h - 14],
      [w - 16, h - 16],
    ];
    for (const [rx, ry] of points) {
      ctx.beginPath();
      ctx.arc(rx, ry, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#9ca3af';
      ctx.fill();
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  private renderTopBar(ctx: CanvasRenderingContext2D, profile: PlayerProfile): void {
    const hero = getHeroDefinition(profile.heroId);
    const prog = profile.progress;

    // Тёмная верхняя консоль
    ctx.fillStyle = '#151218';
    ctx.fillRect(20, 16, 920, 68);
    ctx.strokeStyle = '#9f3430';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 16, 920, 68);

    // Мини-портрет пилота
    renderHeroPortrait(ctx, profile.heroId, 26, 21, 58, 58, this.elapsedTime);
    ctx.strokeStyle = hero.accentColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(26, 21, 58, 58);

    // Имя и планета героя
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 16px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(hero.name, 96, 38);

    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`HOME: ${hero.homeworld}`, 96, 60);

    // MONEY
    ctx.fillStyle = '#1f1b24';
    ctx.fillRect(270, 24, 174, 52);
    ctx.strokeStyle = '#3f3848';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(270, 24, 174, 52);

    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('MONEY', 280, 38);
    ctx.font = 'bold 21px "Courier New", monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(formatMoney(profile.money), 280, 60);

    // PLANET / DIVISION / RACES RUN
    ctx.fillStyle = '#1f1b24';
    ctx.fillRect(454, 24, 198, 52);
    ctx.strokeStyle = '#3f3848';
    ctx.strokeRect(454, 24, 198, 52);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(`${prog.planetName} — DIV ${prog.division}`, 464, 40);
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`RACES RUN: ${prog.racesRun}/${prog.racesTotal}`, 464, 60);

    // SCORE HAVE / NEEDED
    ctx.fillStyle = '#1f1b24';
    ctx.fillRect(662, 24, 184, 52);
    ctx.strokeStyle = '#3f3848';
    ctx.strokeRect(662, 24, 184, 52);

    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('SCORE HAVE / NEEDED', 672, 37);
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${prog.score} / ${prog.scoreNeeded}`, 672, 55);

    const scoreRatio = Math.max(0, Math.min(1, prog.score / Math.max(1, prog.scoreNeeded)));
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(672, 66, 164, 6);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(672, 66, Math.round(164 * scoreRatio), 6);

    // Кнопка MENU
    const menuHovered = this.hoveredKey === 'menu';
    ctx.fillStyle = menuHovered ? '#475569' : '#262936';
    ctx.fillRect(this.menuBtnRect.x, this.menuBtnRect.y, this.menuBtnRect.w, this.menuBtnRect.h);
    ctx.strokeStyle = menuHovered ? '#ffd633' : '#64748b';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(this.menuBtnRect.x, this.menuBtnRect.y, this.menuBtnRect.w, this.menuBtnRect.h);

    ctx.textAlign = 'center';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(
      'MENU',
      this.menuBtnRect.x + this.menuBtnRect.w * 0.5,
      this.menuBtnRect.y + this.menuBtnRect.h * 0.5,
    );

    // Кнопка MUTE (SFX ON / OFF)
    const isMuted = this.callbacks.isMuted?.() ?? profile.soundMuted;
    const muteHovered = this.hoveredKey === 'mute';
    ctx.fillStyle = isMuted
      ? muteHovered
        ? '#991b1b'
        : '#7f1d1d'
      : muteHovered
        ? '#1d4ed8'
        : '#1e293b';
    ctx.fillRect(this.muteBtnRect.x, this.muteBtnRect.y, this.muteBtnRect.w, this.muteBtnRect.h);
    ctx.strokeStyle = muteHovered ? '#ffd633' : isMuted ? '#f87171' : '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(this.muteBtnRect.x, this.muteBtnRect.y, this.muteBtnRect.w, this.muteBtnRect.h);

    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = isMuted ? '#fecaca' : '#ffe066';
    ctx.fillText(
      isMuted ? 'SFX: OFF' : 'SFX: ON',
      this.muteBtnRect.x + this.muteBtnRect.w * 0.5,
      this.muteBtnRect.y + this.muteBtnRect.h * 0.5,
    );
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

    // Ниша шоурума
    ctx.fillStyle = '#141219';
    ctx.fillRect(20, 94, 592, 214);
    ctx.strokeStyle = '#9f3430';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 94, 592, 214);

    // Заголовок секции
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#f87171';
    ctx.fillText(`VEHICLE SHOWROOM (${this.showcaseIndex + 1}/${CAR_CATALOG.length})`, 32, 112);

    // Подиум для вращающейся 3D-машины
    const podiumX = 198;
    const podiumY = 216;
    const spotlight = ctx.createRadialGradient(podiumX, podiumY - 12, 12, podiumX, podiumY, 128);
    spotlight.addColorStop(0, 'rgba(255, 196, 61, 0.24)');
    spotlight.addColorStop(1, 'rgba(20, 18, 25, 0)');
    ctx.fillStyle = spotlight;
    ctx.fillRect(74, 124, 248, 172);

    // Эллипс металлического подиума
    ctx.fillStyle = '#272a36';
    ctx.beginPath();
    ctx.ellipse(podiumX, podiumY + 18, 92, 36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isActive ? '#ffd633' : '#64748b';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Вращающийся 3D-превью автомобиль через реальный renderCar
    const previewCar = this.buildPreviewCar(entry.id, profile.carColor, profile.heroId);
    ctx.save();
    ctx.translate(podiumX, podiumY);
    ctx.scale(1.65, 1.65);
    renderCar(ctx, previewCar, { x: 0, y: 0 }, { x: 0, y: 0 }, this.elapsedTime);
    ctx.restore();

    // Стрелки переключения машин < и >
    this.renderSmallButton(
      ctx,
      this.carPrevRect,
      '<',
      focus.kind === 'car_prev' || this.hoveredKey === 'car_prev',
      true,
      26,
    );
    this.renderSmallButton(
      ctx,
      this.carNextRect,
      '>',
      focus.kind === 'car_next' || this.hoveredKey === 'car_next',
      true,
      26,
    );

    // Правая половина шоурума: информация о машине, кнопка покупки/выбора и 5 цветов
    const infoX = 384;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 23px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(entry.name, infoX, 134);

    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(entry.tagline, infoX, 156);

    // Статус или цена
    ctx.font = 'bold 15px "Courier New", monospace';
    if (isActive) {
      ctx.fillStyle = '#4ade80';
      ctx.fillText('STATUS: EQUIPPED', infoX, 184);
    } else if (isOwned) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('STATUS: OWNED', infoX, 184);
    } else {
      ctx.fillStyle = canAfford ? '#fbbf24' : '#f87171';
      ctx.fillText(`PRICE: ${formatMoney(entry.price)}`, infoX, 184);
    }

    // Кнопка BUY / SELECT / EQUIPPED
    const actionSelected = focus.kind === 'car_action' || this.hoveredKey === 'car_action';
    const actionEnabled = isActive || isOwned || canAfford;
    const actionLabel = isActive
      ? 'EQUIPPED'
      : isOwned
        ? 'SELECT CAR'
        : `BUY ${formatMoney(entry.price)}`;

    ctx.save();
    if (!actionEnabled) {
      ctx.globalAlpha = 0.45;
    }
    ctx.fillStyle = isActive
      ? '#14532d'
      : actionSelected
        ? '#b91c1c'
        : '#2b2230';
    ctx.fillRect(
      this.carActionRect.x,
      this.carActionRect.y,
      this.carActionRect.w,
      this.carActionRect.h,
    );
    ctx.strokeStyle = actionSelected
      ? '#ffd633'
      : isActive
        ? '#4ade80'
        : '#7f1d1d';
    ctx.lineWidth = actionSelected ? 2.8 : 2;
    ctx.strokeRect(
      this.carActionRect.x,
      this.carActionRect.y,
      this.carActionRect.w,
      this.carActionRect.h,
    );

    ctx.textAlign = 'center';
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = isActive ? '#bbf7d0' : '#fff3a1';
    ctx.fillText(
      actionLabel,
      this.carActionRect.x + this.carActionRect.w * 0.5,
      this.carActionRect.y + this.carActionRect.h * 0.5,
    );
    ctx.restore();

    // 5 кнопок выбора цвета окраски
    const colorRects = this.getColorRects();
    for (const item of colorRects) {
      const palette = CAR_COLOR_PALETTES[item.color];
      const isCurrentColor = profile.carColor === item.color;
      const isFocused =
        (focus.kind === 'color' && focus.color === item.color) ||
        this.hoveredKey === `color:${item.color}`;

      ctx.fillStyle = palette.bodyTop;
      ctx.fillRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);

      // Диагональный акцентный уголок
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.moveTo(item.rect.x + item.rect.w, item.rect.y);
      ctx.lineTo(item.rect.x + item.rect.w, item.rect.y + 12);
      ctx.lineTo(item.rect.x + item.rect.w - 12, item.rect.y);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = isFocused ? '#ffffff' : isCurrentColor ? '#ffd633' : '#1f2937';
      ctx.lineWidth = isFocused || isCurrentColor ? 3 : 1.5;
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
    const ph = 138;

    ctx.fillStyle = '#141219';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#9f3430';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);

    const activeEntry = getCarCatalogEntry(profile.activeCar);
    const computedStats = calculatePlayerCarStats(profile);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(`ACTIVE: ${activeEntry.name}`, px + 12, py + 16);

    // 5 полосок итоговых физических характеристик (с учётом машины + апгрейдов + героя)
    const rows: Array<{ label: string; value: number; min: number; max: number; color: string }> = [
      { label: 'SPEED', value: computedStats.maxSpeed, min: 390, max: 560, color: '#f97316' },
      { label: 'ACCEL', value: computedStats.acceleration, min: 480, max: 820, color: '#eab308' },
      { label: 'GRIP', value: computedStats.lateralGrip, min: 2.8, max: 6.5, color: '#22c55e' },
      { label: 'JUMP', value: computedStats.jumpImpulse, min: 250, max: 470, color: '#38bdf8' },
      { label: 'ARMOR', value: computedStats.maxHp, min: 80, max: 260, color: '#a855f7' },
    ];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const ry = py + 36 + i * 20;
      const ratio = Math.max(0.08, Math.min(1, (row.value - row.min) / (row.max - row.min)));

      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'left';
      ctx.fillText(row.label, px + 12, ry);

      const barX = px + 68;
      const barW = 176;
      const barH = 10;
      ctx.fillStyle = '#1f2433';
      ctx.fillRect(barX, ry - barH * 0.5, barW, barH);
      ctx.fillStyle = row.color;
      ctx.fillRect(barX + 1, ry - barH * 0.5 + 1, Math.round((barW - 2) * ratio), barH - 2);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#e2e8f0';
      const displayVal = row.label === 'GRIP' ? row.value.toFixed(1) : String(Math.round(row.value));
      ctx.fillText(displayVal, px + pw - 12, ry);
    }

    // Заметная кнопка START RACE
    const startSelected = focus.kind === 'start_race' || this.hoveredKey === 'start_race';
    const pulse = 0.5 + Math.sin(this.elapsedTime * 5) * 0.5;
    const grad = ctx.createLinearGradient(
      this.startRaceRect.x,
      this.startRaceRect.y,
      this.startRaceRect.x,
      this.startRaceRect.y + this.startRaceRect.h,
    );
    grad.addColorStop(0, startSelected ? '#ea580c' : '#c2410c');
    grad.addColorStop(1, startSelected ? '#991b1b' : '#7f1d1d');

    ctx.fillStyle = grad;
    ctx.fillRect(
      this.startRaceRect.x,
      this.startRaceRect.y,
      this.startRaceRect.w,
      this.startRaceRect.h,
    );
    ctx.strokeStyle = startSelected
      ? '#fff3a1'
      : `rgba(255, 209, 59, ${(0.72 + pulse * 0.28).toFixed(2)})`;
    ctx.lineWidth = startSelected ? 3.5 : 2.5;
    ctx.strokeRect(
      this.startRaceRect.x,
      this.startRaceRect.y,
      this.startRaceRect.w,
      this.startRaceRect.h,
    );

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 24px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(
      'START RACE >>',
      this.startRaceRect.x + this.startRaceRect.w * 0.5,
      this.startRaceRect.y + 24,
    );
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#fde68a';
    const nextTrackLabel = this.callbacks.getNextTrackLabel?.() ?? `${profile.progress.planetName} CIRCUIT`;
    ctx.fillText(
      `4 LAPS  |  ${nextTrackLabel}`,
      this.startRaceRect.x + this.startRaceRect.w * 0.5,
      this.startRaceRect.y + 46,
    );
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
        ctx.globalAlpha = 0.58;
      }

      ctx.fillStyle = isSelected ? '#2c181d' : '#17131a';
      ctx.fillRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);
      ctx.strokeStyle = isSelected
        ? '#ffd633'
        : isMax
          ? '#22c55e'
          : canAfford
            ? '#b91c1c'
            : '#475569';
      ctx.lineWidth = isSelected ? 2.8 : 1.8;
      ctx.strokeRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);

      // Заголовок и уровень
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 15px "Courier New", monospace';
      ctx.fillStyle = '#fff3a1';
      ctx.fillText(cfg.label, item.rect.x + 12, item.rect.y + 18);

      ctx.textAlign = 'right';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`LV ${level}/${UPGRADE_MAX_LEVEL}`, item.rect.x + item.rect.w - 12, item.rect.y + 18);

      // Сегментированная 5-уровневая шкала
      const segCount = UPGRADE_MAX_LEVEL;
      const segGap = 5;
      const barPad = 12;
      const segW = Math.floor((item.rect.w - barPad * 2 - segGap * (segCount - 1)) / segCount);
      const segY = item.rect.y + 34;
      const segH = 16;

      for (let s = 0; s < segCount; s += 1) {
        const sx = item.rect.x + barPad + s * (segW + segGap);
        const filled = s < level;
        ctx.fillStyle = filled ? '#ff9d1c' : '#262936';
        ctx.fillRect(sx, segY, segW, segH);
        ctx.strokeStyle = filled ? '#fde047' : '#3f4556';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx, segY, segW, segH);
      }

      // Цена или MAXED
      ctx.textAlign = 'center';
      ctx.font = 'bold 14px "Courier New", monospace';
      if (isMax) {
        ctx.fillStyle = '#4ade80';
        ctx.fillText('MAXED OUT', item.rect.x + item.rect.w * 0.5, item.rect.y + 68);
      } else {
        ctx.fillStyle = canAfford ? '#4ade80' : '#f87171';
        ctx.fillText(`UPGRADE  ${formatMoney(cost)}`, item.rect.x + item.rect.w * 0.5, item.rect.y + 68);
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
      const count = profile.ammoStock[item.key];
      const isFull = count >= cfg.maxLimit;
      const canAfford = !isFull && profile.money >= cfg.cost;
      const isSelected =
        (focus.kind === 'ammo' && focus.key === item.key) ||
        this.hoveredKey === `ammo:${item.key}`;

      ctx.save();
      if (!isFull && !canAfford) {
        ctx.globalAlpha = 0.58;
      }

      ctx.fillStyle = isSelected ? '#1d2233' : '#15141c';
      ctx.fillRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);
      ctx.strokeStyle = isSelected
        ? '#ffd633'
        : isFull
          ? '#38bdf8'
          : canAfford
            ? '#ca8a04'
            : '#475569';
      ctx.lineWidth = isSelected ? 2.8 : 1.8;
      ctx.strokeRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);

      // Название и счётчик зарядов
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(cfg.label, item.rect.x + 12, item.rect.y + 18);

      ctx.textAlign = 'right';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = '#ffe066';
      ctx.fillText(`${count}/${cfg.maxLimit}`, item.rect.x + item.rect.w - 12, item.rect.y + 18);

      // 7 ячеек зарядов
      const segCount = cfg.maxLimit;
      const segGap = 4;
      const barPad = 12;
      const segW = Math.floor((item.rect.w - barPad * 2 - segGap * (segCount - 1)) / segCount);
      const segY = item.rect.y + 33;
      const segH = 14;

      for (let s = 0; s < segCount; s += 1) {
        const sx = item.rect.x + barPad + s * (segW + segGap);
        const filled = s < count;
        ctx.fillStyle = filled ? '#38bdf8' : '#232836';
        ctx.fillRect(sx, segY, segW, segH);
      }

      // Цена пополнения
      ctx.textAlign = 'center';
      ctx.font = 'bold 13px "Courier New", monospace';
      if (isFull) {
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('STOCK FULL', item.rect.x + item.rect.w * 0.5, item.rect.y + 66);
      } else {
        ctx.fillStyle = canAfford ? '#4ade80' : '#f87171';
        ctx.fillText(
          `BUY +${cfg.packSize}  ${formatMoney(cfg.cost)}`,
          item.rect.x + item.rect.w * 0.5,
          item.rect.y + 66,
        );
      }

      ctx.restore();
    }
  }

  private renderFooterBar(ctx: CanvasRenderingContext2D): void {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    if (this.statusTimer > 0 && this.statusMessage) {
      ctx.fillStyle = this.statusIsError ? '#fca5a5' : '#fde047';
      ctx.fillText(this.statusMessage, 24, 524);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('GARAGE: CLICK ITEMS OR USE ARROWS + ENTER', 24, 524);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('ESC: MAIN MENU', this.canvasWidth - 24, 524);
  }

  private renderSmallButton(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    label: string,
    highlighted: boolean,
    enabled: boolean,
    fontSize: number,
  ): void {
    ctx.save();
    if (!enabled) {
      ctx.globalAlpha = 0.4;
    }
    ctx.fillStyle = highlighted ? '#991b1b' : '#261d28';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = highlighted ? '#ffd633' : '#64748b';
    ctx.lineWidth = highlighted ? 2.5 : 1.5;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${fontSize}px "Courier New", monospace`;
    ctx.fillStyle = highlighted ? '#fff3a1' : '#e2e8f0';
    ctx.fillText(label, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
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
