import type {
  Car,
  RaceSessionState,
  Track,
  Vec2,
} from '../types/index.ts';
import { ISO_SCALE_X, ISO_SCALE_Y, worldToIso } from '../tracks/isoProjection.ts';
import { CAR_COLOR_PALETTES } from '../entities/CarFactory.ts';

export interface TrackToastState {
  title: string;
  ttl: number;
}

export interface HudButtonRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PauseOverlayButtons {
  resume: HudButtonRect;
  exitToGarage: HudButtonRect;
}

export interface OnlineLeaveOverlayButtons {
  resume: HudButtonRect;
  leaveToGarage: HudButtonRect;
}

export interface OnlineHudOptions {
  isOnline: boolean;
  pingMs: number | null;
  localFinished: boolean;
  finishGraceTimer: number | null;
  leavePromptOpen: boolean;
}

const RANK_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: '1ST',
  2: '2ND',
  3: '3RD',
  4: '4TH',
};

interface MinimapBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  isoPoints: Vec2[];
}

/**
 * Проецирует мировую точку (x, y) в плоские изометрические координаты без смещения камеры
 * для построения контура миникарты.
 */
function rawIso(x: number, y: number): Vec2 {
  return {
    x: (x - y) * ISO_SCALE_X,
    y: (x + y) * ISO_SCALE_Y,
  };
}

/**
 * Предрассчитывает масштабирование и изометрические точки контура трассы для миникарты.
 */
function buildMinimapGeometry(
  track: Track,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): MinimapBounds {
  const isoPoints = track.centerline.map((pt) => rawIso(pt.x, pt.y));

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pt of isoPoints) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const padding = 14;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = Math.min((boxW - padding * 2) / spanX, (boxH - padding * 2) / spanY);

  const mapW = spanX * scale;
  const mapH = spanY * scale;
  const offsetX = boxX + (boxW - mapW) * 0.5 - minX * scale;
  const offsetY = boxY + (boxH - mapH) * 0.5 - minY * scale;

  return { minX, maxX, minY, maxY, scale, offsetX, offsetY, isoPoints };
}

/**
 * Рендерер гоночного HUD в стиле оригинального Rock n' Roll Racing:
 * миникарта слева, 4 иконки зарядов по центру, LAPS и HP/ARMOR справа,
 * фразы комментатора, плавающие бейджи 1ST..4TH над машинами, отсчёт 3-2-1-GO и финиш.
 */
export class RaceHudRenderer {
  private readonly minimapBox = { x: 14, y: 12, w: 126, h: 102 };
  private readonly track: Track;
  private readonly minimap: MinimapBounds;
  private minimapBgCanvas: HTMLCanvasElement | null = null;

  constructor(track: Track) {
    this.track = track;
    this.minimap = buildMinimapGeometry(
      track,
      this.minimapBox.x,
      this.minimapBox.y,
      this.minimapBox.w,
      this.minimapBox.h,
    );
  }

  /**
   * Сбрасывает offscreen-кэш статической подложки миникарты (при потере/восстановлении Canvas).
   */
  public invalidateCache(): void {
    this.minimapBgCanvas = null;
  }

  /**
   * Возвращает прямоугольник кнопки Mute в правом нижнем углу HUD.
   */
  public getMuteButtonRect(
    canvasWidth: number,
    canvasHeight: number,
  ): HudButtonRect {
    return { x: canvasWidth - 128, y: canvasHeight - 30, w: 114, h: 22 };
  }

  /**
   * Возвращает hit-rect кликабельных кнопок оверлея паузы (одиночная гонка).
   */
  public getPauseOverlayButtons(
    canvasWidth: number,
    canvasHeight: number,
  ): PauseOverlayButtons {
    const bw = 424;
    const bh = 186;
    const bx = Math.round((canvasWidth - bw) * 0.5);
    const by = Math.round((canvasHeight - bh) * 0.5);
    const btnW = 178;
    const btnH = 44;
    const gap = 18;
    const startX = bx + Math.round((bw - (btnW * 2 + gap)) * 0.5);
    const rowY = by + 98;

    return {
      resume: { x: startX, y: rowY, w: btnW, h: btnH },
      exitToGarage: { x: startX + btnW + gap, y: rowY, w: btnW, h: btnH },
    };
  }

  /**
   * Возвращает hit-rect кликабельных кнопок оверлея выхода из онлайн-гонки.
   */
  public getOnlineLeaveOverlayButtons(
    canvasWidth: number,
    canvasHeight: number,
  ): OnlineLeaveOverlayButtons {
    const bw = 436;
    const bh = 182;
    const bx = Math.round((canvasWidth - bw) * 0.5);
    const by = Math.round((canvasHeight - bh) * 0.5);
    const btnW = 184;
    const btnH = 44;
    const gap = 18;
    const startX = bx + Math.round((bw - (btnW * 2 + gap)) * 0.5);
    const rowY = by + 94;

    return {
      resume: { x: startX, y: rowY, w: btnW, h: btnH },
      leaveToGarage: { x: startX + btnW + gap, y: rowY, w: btnW, h: btnH },
    };
  }

  /**
   * Рисует полный слой гоночного HUD поверх сцены трассы.
   */
  public render(
    ctx: CanvasRenderingContext2D,
    race: RaceSessionState,
    canvasWidth: number,
    canvasHeight: number,
    renderCenter: Vec2,
    goBannerTimer: number,
    isSoundMuted = false,
    trackToast: TrackToastState | null = null,
    online?: OnlineHudOptions,
    isTouchActive = false,
    pointerPos: Vec2 | null = null,
  ): void {
    const playerCar = race.cars.find((c) => c.isPlayer) ?? race.cars[0];
    if (!playerCar) {
      return;
    }

    const isOnline = online?.isOnline === true;

    ctx.save();

    // 1. Плавающие золотые бейджи 1ST..4TH (в онлайн-режиме с никнеймами пилотов)
    this.renderWorldRankBadges(ctx, race, renderCenter, canvasWidth, canvasHeight, isOnline);

    // 2. Слева вверху: изометрическая миникарта
    this.renderMinimap(ctx, race);

    // 2b. В онлайн-режиме: индикатор ONLINE | PING XX ms под миникартой
    if (isOnline) {
      this.renderOnlineBadge(ctx, online.pingMs);
    }

    // 3. По центру вверху: 4 иконки спецсредств (Ракеты, Мины, Нитро, Прыжок)
    this.renderAmmoBar(ctx, playerCar, canvasWidth);

    // 4. Справа вверху: LAPS X/4, кружки кругов и полоски HP / ARMOR
    this.renderStatusPanel(ctx, playerCar, race.track.totalLaps, canvasWidth);

    // 5. Под центральной панелью: текстовый комментатор
    if (race.announcer) {
      this.renderAnnouncer(ctx, race.announcer.text, race.announcer.subtext, canvasWidth);
    }

    // 5b. Баннер ожидания финиша остальных игроков в онлайн-режиме
    if (isOnline && online.localFinished) {
      this.renderOnlineWaitingBanner(ctx, online.finishGraceTimer, canvasWidth);
    }

    // 6. Стартовый отсчёт 3 — 2 — 1 — GO!
    if (race.countdownTimer > 0) {
      this.renderCountdown(ctx, Math.ceil(race.countdownTimer).toString(), false, canvasWidth, canvasHeight);
    } else if (goBannerTimer > 0) {
      this.renderCountdown(ctx, 'GO!', true, canvasWidth, canvasHeight);
    }

    // 7. Тост текущего MP3-трека; на десктопе — нижняя подсказка клавиш и кнопка звука
    if (trackToast && trackToast.ttl > 0) {
      this.renderTrackToast(
        ctx,
        trackToast,
        canvasWidth,
        canvasHeight,
        isTouchActive,
        race.announcer !== null,
      );
    }
    if (!isTouchActive) {
      this.renderControlsHint(ctx, canvasHeight);
      this.renderMuteButton(ctx, canvasWidth, canvasHeight, isSoundMuted);
    }

    // 8. Оверлей паузы (в сингле) или подтверждения выхода (в онлайне)
    if (isOnline && online.leavePromptOpen) {
      this.renderOnlineLeaveOverlay(ctx, canvasWidth, canvasHeight, pointerPos);
    } else if (race.isPaused) {
      this.renderPauseOverlay(ctx, canvasWidth, canvasHeight, pointerPos);
    }

    ctx.restore();
  }

  private renderWorldRankBadges(
    ctx: CanvasRenderingContext2D,
    race: RaceSessionState,
    renderCenter: Vec2,
    canvasWidth: number,
    canvasHeight: number,
    isOnline = false,
  ): void {
    // Выставляем выравнивание текста один раз до цикла вместо поштучного ctx.save()/restore()
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const car of race.cars) {
      if (car.isDestroyed) {
        continue;
      }

      // В синглплеере: бейдж над игроком и лидером; в онлайне: над всеми 4 машинами с коротким никнеймом
      const showBadge = isOnline || car.isPlayer || car.rank === 1;
      if (!showBadge) {
        continue;
      }

      const bob = Math.sin(race.elapsedTime * 6 + (car.isPlayer ? 0 : 1.7)) * 2.2;
      const screen = worldToIso(
        { x: car.pos.x, y: car.pos.y, z: car.pos.z + 36 + bob },
        race.cameraPos,
        renderCenter,
      );

      if (
        screen.x < -60 ||
        screen.x > canvasWidth + 60 ||
        screen.y < 10 ||
        screen.y > canvasHeight + 20
      ) {
        continue;
      }

      const rankText = RANK_LABELS[car.rank];
      const shortName = car.name.length > 10 ? `${car.name.slice(0, 9)}.` : car.name;
      const label = isOnline ? `${rankText} ${shortName}` : rankText;
      ctx.font = car.isPlayer
        ? isOnline
          ? 'bold 13px "Courier New", monospace'
          : 'bold 15px "Courier New", monospace'
        : isOnline
          ? 'bold 11px "Courier New", monospace'
          : 'bold 13px "Courier New", monospace';

      // Тёмная контрастная обводка и золотой шрифт
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0c0a0f';
      ctx.strokeText(label, screen.x, screen.y);

      ctx.fillStyle = car.rank === 1 ? '#ffd633' : car.isPlayer ? '#ffae2b' : '#e2e8f0';
      ctx.fillText(label, screen.x, screen.y);

      // Маленькая стрелочка-указатель вниз под бейджем
      ctx.fillStyle = car.rank === 1 ? '#ffd633' : car.isPlayer ? '#ffae2b' : '#94a3b8';
      ctx.beginPath();
      ctx.moveTo(screen.x - 4, screen.y + 8);
      ctx.lineTo(screen.x + 4, screen.y + 8);
      ctx.lineTo(screen.x, screen.y + 13);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0c0a0f';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  /**
   * Рисует статическую подложку, рамку, контур трассы (включая мост Figure-8) и отметку старта.
   */
  private drawMinimapStaticLayer(
    targetCtx: CanvasRenderingContext2D,
    originX: number,
    originY: number,
  ): void {
    const { x, y, w, h } = this.minimapBox;
    const { isoPoints, scale, offsetX, offsetY } = this.minimap;
    const shiftX = originX - x;
    const shiftY = originY - y;

    // Полупрозрачная тёмная рамка в ретро-стиле
    targetCtx.fillStyle = 'rgba(10, 10, 16, 0.72)';
    targetCtx.fillRect(originX, originY, w, h);
    targetCtx.strokeStyle = 'rgba(255, 184, 51, 0.65)';
    targetCtx.lineWidth = 2;
    targetCtx.strokeRect(originX + 1, originY + 1, w - 2, h - 2);

    if (isoPoints.length < 2) {
      return;
    }

    targetCtx.beginPath();
    targetCtx.moveTo(
      isoPoints[0].x * scale + offsetX + shiftX,
      isoPoints[0].y * scale + offsetY + shiftY,
    );
    for (let i = 1; i < isoPoints.length; i += 1) {
      targetCtx.lineTo(
        isoPoints[i].x * scale + offsetX + shiftX,
        isoPoints[i].y * scale + offsetY + shiftY,
      );
    }
    targetCtx.closePath();

    // Подложка полотна и светлый контур трассы
    targetCtx.strokeStyle = 'rgba(120, 128, 148, 0.55)';
    targetCtx.lineWidth = 5;
    targetCtx.lineJoin = 'round';
    targetCtx.stroke();

    targetCtx.strokeStyle = '#d8dee9';
    targetCtx.lineWidth = 2;
    targetCtx.stroke();

    // Для трасс-восьмёрок рисуем верхний мост вторым слоем с тёмной обводкой-разрывом
    if (
      this.track.hasOverpass &&
      this.track.overpassSpans &&
      this.track.overpassSpans.length > 0
    ) {
      const ptCount = isoPoints.length;
      targetCtx.lineCap = 'butt';
      targetCtx.lineJoin = 'round';
      for (const span of this.track.overpassSpans) {
        const fromIdx = Math.max(0, Math.min(ptCount - 1, span.startIndex));
        const toIdx = Math.max(fromIdx, Math.min(ptCount - 1, span.endIndex));
        if (toIdx - fromIdx < 1) {
          continue;
        }

        targetCtx.beginPath();
        targetCtx.moveTo(
          isoPoints[fromIdx].x * scale + offsetX + shiftX,
          isoPoints[fromIdx].y * scale + offsetY + shiftY,
        );
        for (let i = fromIdx + 1; i <= toIdx; i += 1) {
          targetCtx.lineTo(
            isoPoints[i].x * scale + offsetX + shiftX,
            isoPoints[i].y * scale + offsetY + shiftY,
          );
        }

        // Тёмная подложка-разрыв (lineWidth + 3) визуально отделяет верхний мост от нижней дороги
        targetCtx.strokeStyle = 'rgba(10, 10, 16, 0.94)';
        targetCtx.lineWidth = 8;
        targetCtx.stroke();

        targetCtx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
        targetCtx.lineWidth = 5;
        targetCtx.stroke();

        targetCtx.strokeStyle = '#ffffff';
        targetCtx.lineWidth = 2.4;
        targetCtx.stroke();
      }
    }

    // Отметка линии старта/финиша (узел 0)
    const startX = isoPoints[0].x * scale + offsetX + shiftX;
    const startY = isoPoints[0].y * scale + offsetY + shiftY;
    targetCtx.fillStyle = '#ffffff';
    targetCtx.fillRect(startX - 2.5, startY - 2.5, 5, 5);
  }

  /**
   * Лениво строит offscreen-кэш статической подложки миникарты 126×102 (1 drawImage на кадр).
   */
  private getMinimapBgCanvas(): HTMLCanvasElement | null {
    if (this.minimapBgCanvas) {
      return this.minimapBgCanvas;
    }
    if (typeof document === 'undefined') {
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = this.minimapBox.w;
    canvas.height = this.minimapBox.h;
    const bgCtx = canvas.getContext('2d', { willReadFrequently: true });
    if (!bgCtx) {
      return null;
    }

    this.drawMinimapStaticLayer(bgCtx, 0, 0);
    this.minimapBgCanvas = canvas;
    return canvas;
  }

  private drawMinimapCarDot(ctx: CanvasRenderingContext2D, car: Car): void {
    const { scale, offsetX, offsetY } = this.minimap;
    const isoX = (car.pos.x - car.pos.y) * ISO_SCALE_X;
    const isoY = (car.pos.x + car.pos.y) * ISO_SCALE_Y;
    const mx = isoX * scale + offsetX;
    const my = isoY * scale + offsetY;
    const palette = CAR_COLOR_PALETTES[car.color];

    ctx.beginPath();
    ctx.arc(mx, my, car.isPlayer ? 4.4 : 3.4, 0, Math.PI * 2);
    ctx.fillStyle = palette.minimapDot;
    ctx.fill();

    ctx.strokeStyle = car.isPlayer ? '#ffffff' : '#0c0c12';
    ctx.lineWidth = car.isPlayer ? 1.8 : 1.1;
    ctx.stroke();
  }

  private renderMinimap(ctx: CanvasRenderingContext2D, race: RaceSessionState): void {
    const { x, y } = this.minimapBox;
    const bgCanvas = this.getMinimapBgCanvas();
    if (bgCanvas) {
      ctx.drawImage(bgCanvas, x, y);
    } else {
      this.drawMinimapStaticLayer(ctx, x, y);
    }

    // Точки машин в 2 коротких прохода (сначала боты, затем игрок) — без аллокации [...race.cars].sort()
    const cars = race.cars;
    if (this.track.hasOverpass) {
      // На трассах-восьмёрках сохраняем порядок Z (нижние боты -> верхние боты -> игрок) без аллокаций
      for (let i = 0; i < cars.length; i += 1) {
        const car = cars[i];
        if (!car.isDestroyed && !car.isPlayer && car.pos.z < 50) {
          this.drawMinimapCarDot(ctx, car);
        }
      }
      for (let i = 0; i < cars.length; i += 1) {
        const car = cars[i];
        if (!car.isDestroyed && !car.isPlayer && car.pos.z >= 50) {
          this.drawMinimapCarDot(ctx, car);
        }
      }
    } else {
      for (let i = 0; i < cars.length; i += 1) {
        const car = cars[i];
        if (!car.isDestroyed && !car.isPlayer) {
          this.drawMinimapCarDot(ctx, car);
        }
      }
    }

    for (let i = 0; i < cars.length; i += 1) {
      const car = cars[i];
      if (!car.isDestroyed && car.isPlayer) {
        this.drawMinimapCarDot(ctx, car);
      }
    }
  }

  private renderAmmoBar(
    ctx: CanvasRenderingContext2D,
    playerCar: Car,
    canvasWidth: number,
  ): void {
    const slotW = 54;
    const slotH = 44;
    const gap = 8;
    const totalW = slotW * 4 + gap * 3;
    const startX = Math.round((canvasWidth - totalW) * 0.5);
    const startY = 12;

    const slots: Array<{
      kind: 'missile' | 'mine' | 'nitro' | 'jump';
      count: number;
      keyHint: string;
      active: boolean;
    }> = [
      { kind: 'missile', count: playerCar.ammo.missiles, keyHint: 'SPC', active: false },
      { kind: 'mine', count: playerCar.ammo.mines, keyHint: 'SHF', active: false },
      { kind: 'nitro', count: playerCar.ammo.nitro, keyHint: 'E', active: playerCar.nitroTimer > 0 },
      { kind: 'jump', count: playerCar.ammo.jumps, keyHint: 'Q', active: playerCar.isAirborne },
    ];

    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      const sx = startX + i * (slotW + gap);
      const sy = startY;
      const isEmpty = slot.count <= 0;

      // Корпус ячейки
      ctx.fillStyle = isEmpty ? 'rgba(18, 16, 22, 0.72)' : 'rgba(16, 18, 28, 0.86)';
      ctx.fillRect(sx, sy, slotW, slotH);
      ctx.strokeStyle = slot.active
        ? '#ffd633'
        : isEmpty
          ? 'rgba(120, 120, 136, 0.45)'
          : 'rgba(255, 174, 25, 0.78)';
      ctx.lineWidth = slot.active ? 2.2 : 1.6;
      ctx.strokeRect(sx, sy, slotW, slotH);

      // Иконка спецсредства слева в ячейке (без ctx.save()/restore())
      ctx.globalAlpha = isEmpty ? 0.4 : 1;
      this.drawAmmoIcon(ctx, slot.kind, sx + 17, sy + 20);
      ctx.globalAlpha = 1;
      ctx.lineCap = 'butt';

      // Цифра оставшихся зарядов справа
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 20px "Courier New", monospace';
      ctx.fillStyle = isEmpty ? '#64748b' : '#ffe066';
      ctx.fillText(String(slot.count), sx + slotW - 6, sy + 21);

      // Мелкая подсказка клавиши внизу ячейки
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.font = 'bold 9px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(slot.keyHint, sx + slotW * 0.5, sy + slotH - 2);
    }
  }

  private drawAmmoIcon(
    ctx: CanvasRenderingContext2D,
    kind: 'missile' | 'mine' | 'nitro' | 'jump',
    cx: number,
    cy: number,
  ): void {
    if (kind === 'missile') {
      // Ракета по диагонали
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy + 7);
      ctx.lineTo(cx + 6, cy - 6);
      ctx.stroke();

      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(cx + 7, cy - 7, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffae19';
      ctx.beginPath();
      ctx.arc(cx - 8, cy + 8, 2.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'mine') {
      // Шипастая мина (единый батч шипов)
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        ctx.moveTo(cx + cosA * 4, cy + sinA * 4);
        ctx.lineTo(cx + cosA * 10, cy + sinA * 10);
      }
      ctx.stroke();
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'nitro') {
      // Канистра/пламя нитро
      ctx.fillStyle = '#ff6a00';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 10);
      ctx.lineTo(cx + 7, cy + 2);
      ctx.lineTo(cx + 3, cy + 9);
      ctx.lineTo(cx - 3, cy + 9);
      ctx.lineTo(cx - 7, cy + 2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#fff08a';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 4);
      ctx.lineTo(cx + 3.5, cy + 4);
      ctx.lineTo(cx - 3.5, cy + 4);
      ctx.closePath();
      ctx.fill();
    } else {
      // Пружина прыжка (зигзаг + стрелка вверх)
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 8);
      ctx.lineTo(cx + 6, cy + 4);
      ctx.lineTo(cx - 6, cy);
      ctx.lineTo(cx + 6, cy - 4);
      ctx.stroke();

      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 11);
      ctx.lineTo(cx + 5, cy - 5);
      ctx.lineTo(cx - 5, cy - 5);
      ctx.closePath();
      ctx.fill();
    }
  }

  private renderStatusPanel(
    ctx: CanvasRenderingContext2D,
    playerCar: Car,
    totalLaps: number,
    canvasWidth: number,
  ): void {
    const panelW = 196;
    const panelH = 92;
    const px = canvasWidth - panelW - 14;
    const py = 12;

    ctx.fillStyle = 'rgba(10, 10, 16, 0.78)';
    ctx.fillRect(px, py, panelW, panelH);
    ctx.strokeStyle = 'rgba(255, 184, 51, 0.65)';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, panelW, panelH);

    // Верхняя строка: LAPS X/4 и 4 кружка-индикатора
    const displayLap = Math.min(totalLaps, playerCar.lap);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = '#ffcb3d';
    ctx.fillText(`LAPS ${displayLap}/${totalLaps}`, px + 10, py + 18);

    const dotsStartX = px + panelW - 16 - (totalLaps - 1) * 16;
    for (let i = 0; i < totalLaps; i += 1) {
      const dx = dotsStartX + i * 16;
      const dy = py + 18;
      const completed = playerCar.finished || i < playerCar.lap - 1;
      const current = !playerCar.finished && i === playerCar.lap - 1;

      ctx.beginPath();
      ctx.arc(dx, dy, 5, 0, Math.PI * 2);
      ctx.fillStyle = completed ? '#ff9d1c' : current ? '#ffe066' : '#262936';
      ctx.fill();
      ctx.strokeStyle = completed || current ? '#fff3b0' : '#4b5563';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Полоска HP (красный крест)
    const hpRatio = Math.max(0, Math.min(1, playerCar.hp / Math.max(1, playerCar.maxHp)));
    this.renderStatBar(
      ctx,
      px + 10,
      py + 36,
      panelW - 20,
      12,
      hpRatio,
      hpRatio > 0.5 ? '#22c55e' : hpRatio > 0.25 ? '#f59e0b' : '#ef4444',
      'hp',
    );

    // Полоска ARMOR (синий щит — отображает текущую прочность брони)
    const armorRatio = Math.max(0, Math.min(1, playerCar.hp / Math.max(1, playerCar.maxHp)));
    this.renderStatBar(
      ctx,
      px + 10,
      py + 55,
      panelW - 20,
      12,
      armorRatio,
      '#38bdf8',
      'armor',
    );

    // Нижняя строка: позиция и деньги заезда
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#ffd633';
    ctx.fillText(`POS ${RANK_LABELS[playerCar.rank]}`, px + 10, py + 79);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`$${playerCar.moneyCollected}`, px + panelW - 10, py + 79);
  }

  private renderStatBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    ratio: number,
    fillColor: string,
    icon: 'hp' | 'armor',
  ): void {
    const iconSize = 14;
    const barX = x + iconSize + 6;
    const barW = width - iconSize - 6;

    // Мини-иконка слева от полоски
    const icx = x + iconSize * 0.5;
    const icy = y + height * 0.5;
    if (icon === 'hp') {
      // Красный крест
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(icx - 5, icy - 2, 10, 4);
      ctx.fillRect(icx - 2, icy - 5, 4, 10);
    } else {
      // Синий щит
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(icx, icy - 6);
      ctx.lineTo(icx + 5, icy - 3.5);
      ctx.lineTo(icx + 4, icy + 2.5);
      ctx.lineTo(icx, icy + 6);
      ctx.lineTo(icx - 4, icy + 2.5);
      ctx.lineTo(icx - 5, icy - 3.5);
      ctx.closePath();
      ctx.fill();
    }

    // Фон полоски
    ctx.fillStyle = '#1e2230';
    ctx.fillRect(barX, y, barW, height);

    // Заполнение
    ctx.fillStyle = fillColor;
    ctx.fillRect(barX + 1, y + 1, Math.round((barW - 2) * ratio), height - 2);

    // Сегментные деления для ретро-вида
    ctx.strokeStyle = 'rgba(10, 10, 16, 0.55)';
    ctx.lineWidth = 1;
    const segments = 8;
    for (let i = 1; i < segments; i += 1) {
      const sx = barX + (barW * i) / segments;
      ctx.beginPath();
      ctx.moveTo(sx, y);
      ctx.lineTo(sx, y + height);
      ctx.stroke();
    }

    ctx.strokeStyle = '#0d0e14';
    ctx.strokeRect(barX, y, barW, height);
  }

  private renderAnnouncer(
    ctx: CanvasRenderingContext2D,
    text: string,
    subtext: string | undefined,
    canvasWidth: number,
  ): void {
    const centerX = canvasWidth * 0.5;
    const baseY = 68;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 23px "Courier New", monospace';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#0b090e';
    ctx.strokeText(text, centerX, baseY);
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(text, centerX, baseY);

    if (subtext) {
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0b090e';
      ctx.strokeText(subtext, centerX, baseY + 28);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(subtext, centerX, baseY + 28);
    }
    ctx.restore();
  }

  private renderCountdown(
    ctx: CanvasRenderingContext2D,
    label: string,
    isGo: boolean,
    canvasWidth: number,
    canvasHeight: number,
  ): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = isGo
      ? 'bold 76px "Courier New", monospace'
      : 'bold 84px "Courier New", monospace';

    const cx = canvasWidth * 0.5;
    const cy = canvasHeight * 0.44;

    ctx.lineWidth = 9;
    ctx.strokeStyle = '#0c0a10';
    ctx.strokeText(label, cx, cy);

    ctx.fillStyle = isGo ? '#4ade80' : '#ffae19';
    ctx.fillText(label, cx, cy);
    ctx.restore();
  }

  private renderTrackToast(
    ctx: CanvasRenderingContext2D,
    trackToast: TrackToastState,
    canvasWidth: number,
    canvasHeight: number,
    isTouchActive: boolean,
    hasAnnouncer: boolean,
  ): void {
    const fadeAlpha = Math.max(0, Math.min(1, trackToast.ttl / 0.5));
    const label = `♪ TRACK: ${trackToast.title}`;

    ctx.save();
    ctx.globalAlpha = fadeAlpha;
    ctx.font = 'bold 12px "Courier New", monospace';
    const textWidth = ctx.measureText(label).width;
    const boxW = Math.ceil(textWidth) + 20;
    const boxH = 22;
    // В сенсорном режиме выводим тост сверху по центру в безопасной зоне, чтобы его не закрывал джойстик
    const boxX = isTouchActive ? Math.round((canvasWidth - boxW) * 0.5) : 14;
    const boxY = isTouchActive ? (hasAnnouncer ? 114 : 64) : canvasHeight - 58;

    ctx.fillStyle = 'rgba(10, 12, 20, 0.84)';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = 'rgba(255, 184, 51, 0.78)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd633';
    ctx.fillText(label, boxX + 10, boxY + boxH * 0.5);
    ctx.restore();
  }

  private renderControlsHint(ctx: CanvasRenderingContext2D, canvasHeight: number): void {
    ctx.fillStyle = 'rgba(10, 10, 16, 0.62)';
    ctx.fillRect(14, canvasHeight - 30, 655, 22);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '11px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      'ARROWS/WASD: DRIVE | SPC: MISSILE | SHF: MINE | E: NITRO | Q: JUMP | M: MUTE | N: TRACK',
      22,
      canvasHeight - 19,
    );
  }

  private renderMuteButton(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    isMuted: boolean,
  ): void {
    const rect = this.getMuteButtonRect(canvasWidth, canvasHeight);
    ctx.fillStyle = isMuted ? 'rgba(127, 29, 29, 0.8)' : 'rgba(14, 24, 38, 0.78)';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = isMuted ? '#f87171' : 'rgba(255, 184, 51, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = isMuted ? '#fecaca' : '#ffe066';
    ctx.fillText(
      isMuted ? 'AUDIO: OFF [M]' : 'AUDIO: ON [M]',
      rect.x + rect.w * 0.5,
      rect.y + rect.h * 0.5,
    );
  }

  private isPointInRect(pt: Vec2 | null, rect: HudButtonRect): boolean {
    return (
      pt !== null &&
      pt.x >= rect.x &&
      pt.x <= rect.x + rect.w &&
      pt.y >= rect.y &&
      pt.y <= rect.y + rect.h
    );
  }

  private drawOverlayButton(
    ctx: CanvasRenderingContext2D,
    rect: HudButtonRect,
    label: string,
    variant: 'primary' | 'danger',
    hovered: boolean,
  ): void {
    if (variant === 'primary') {
      ctx.fillStyle = hovered ? '#15803d' : '#166534';
      ctx.strokeStyle = hovered ? '#fef08a' : '#4ade80';
    } else {
      ctx.fillStyle = hovered ? '#b91c1c' : '#7f1d1d';
      ctx.strokeStyle = hovered ? '#fef08a' : '#fb7185';
    }
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.lineWidth = hovered ? 2.6 : 2;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = '#fff8dc';
    ctx.fillText(label, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5 + 1);
  }

  private renderPauseOverlay(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    pointerPos: Vec2 | null,
  ): void {
    ctx.fillStyle = 'rgba(8, 8, 14, 0.72)';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const bw = 424;
    const bh = 186;
    const bx = Math.round((canvasWidth - bw) * 0.5);
    const by = Math.round((canvasHeight - bh) * 0.5);

    ctx.fillStyle = 'rgba(16, 14, 24, 0.94)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#ffae19';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd13b';
    ctx.font = 'bold 34px "Courier New", monospace';
    ctx.fillText('PAUSED', canvasWidth * 0.5, by + 40);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillText('TAP BUTTON OR PRESS ESC / P TO RESUME', canvasWidth * 0.5, by + 72);

    const buttons = this.getPauseOverlayButtons(canvasWidth, canvasHeight);
    this.drawOverlayButton(
      ctx,
      buttons.resume,
      'RESUME',
      'primary',
      this.isPointInRect(pointerPos, buttons.resume),
    );
    this.drawOverlayButton(
      ctx,
      buttons.exitToGarage,
      'EXIT TO GARAGE',
      'danger',
      this.isPointInRect(pointerPos, buttons.exitToGarage),
    );

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillText('[ESC / P] RESUME', canvasWidth * 0.5, by + bh - 18);
  }

  private renderOnlineBadge(ctx: CanvasRenderingContext2D, pingMs: number | null): void {
    const bx = 14;
    const by = 118;
    const bw = 126;
    const bh = 22;

    ctx.fillStyle = 'rgba(10, 14, 22, 0.82)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.beginPath();
    ctx.arc(bx + 10, by + bh * 0.5, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#4ade80';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 10px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    const label = pingMs !== null ? `ONLINE | ${pingMs}ms` : 'ONLINE | LIVE';
    ctx.fillText(label, bx + 18, by + bh * 0.5);
  }

  private renderOnlineWaitingBanner(
    ctx: CanvasRenderingContext2D,
    finishGraceTimer: number | null,
    canvasWidth: number,
  ): void {
    const sec = finishGraceTimer !== null ? Math.max(0, Math.ceil(finishGraceTimer)) : null;
    const text =
      sec !== null
        ? `FINISHED — WAITING FOR RACERS... (${sec}s)`
        : 'FINISHED — WAITING FOR RACERS...';

    const bw = 430;
    const bh = 30;
    const bx = Math.round((canvasWidth - bw) * 0.5);
    const by = 118;

    ctx.fillStyle = 'rgba(12, 18, 30, 0.86)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#fde047';
    ctx.fillText(text, canvasWidth * 0.5, by + bh * 0.5);
  }

  private renderOnlineLeaveOverlay(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    pointerPos: Vec2 | null,
  ): void {
    ctx.fillStyle = 'rgba(8, 8, 14, 0.45)';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const bw = 436;
    const bh = 182;
    const bx = Math.round((canvasWidth - bw) * 0.5);
    const by = Math.round((canvasHeight - bh) * 0.5);

    ctx.fillStyle = 'rgba(10, 12, 22, 0.94)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#ffae19';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd13b';
    ctx.font = 'bold 22px "Courier New", monospace';
    ctx.fillText('LEAVE ONLINE RACE?', canvasWidth * 0.5, by + 36);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillText('RACE CONTINUES ON SERVER', canvasWidth * 0.5, by + 66);

    const buttons = this.getOnlineLeaveOverlayButtons(canvasWidth, canvasHeight);
    this.drawOverlayButton(
      ctx,
      buttons.resume,
      'RESUME',
      'primary',
      this.isPointInRect(pointerPos, buttons.resume),
    );
    this.drawOverlayButton(
      ctx,
      buttons.leaveToGarage,
      'LEAVE TO GARAGE',
      'danger',
      this.isPointInRect(pointerPos, buttons.leaveToGarage),
    );

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillText('[ESC] RESUME   |   [ENTER] LEAVE TO GARAGE', canvasWidth * 0.5, by + bh - 18);
  }
}
