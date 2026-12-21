import type {
  Car,
  RaceResultEntry,
  RaceSessionState,
  Track,
  Vec2,
} from '../types/index.ts';
import { ISO_SCALE_X, ISO_SCALE_Y, worldToIso } from '../tracks/isoProjection.ts';
import { CAR_COLOR_PALETTES } from '../entities/CarFactory.ts';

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
  private readonly minimap: MinimapBounds;

  constructor(track: Track) {
    this.minimap = buildMinimapGeometry(
      track,
      this.minimapBox.x,
      this.minimapBox.y,
      this.minimapBox.w,
      this.minimapBox.h,
    );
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
  ): void {
    const playerCar = race.cars.find((c) => c.isPlayer) ?? race.cars[0];
    if (!playerCar) {
      return;
    }

    ctx.save();

    // 1. Плавающие золотые бейджи 1ST..4TH над машинами в игровом мире
    this.renderWorldRankBadges(ctx, race, renderCenter, canvasWidth, canvasHeight);

    // 2. Слева вверху: изометрическая миникарта
    this.renderMinimap(ctx, race);

    // 3. По центру вверху: 4 иконки спецсредств (Ракеты, Мины, Нитро, Прыжок)
    this.renderAmmoBar(ctx, playerCar, canvasWidth);

    // 4. Справа вверху: LAPS X/4, кружки кругов и полоски HP / ARMOR
    this.renderStatusPanel(ctx, playerCar, race.track.totalLaps, canvasWidth);

    // 5. Под центральной панелью: текстовый комментатор
    if (race.announcer) {
      this.renderAnnouncer(ctx, race.announcer.text, race.announcer.subtext, canvasWidth);
    }

    // 6. Стартовый отсчёт 3 — 2 — 1 — GO!
    if (race.countdownTimer > 0) {
      this.renderCountdown(ctx, Math.ceil(race.countdownTimer).toString(), false, canvasWidth, canvasHeight);
    } else if (goBannerTimer > 0) {
      this.renderCountdown(ctx, 'GO!', true, canvasWidth, canvasHeight);
    }

    // 7. Компактная подсказка клавиш внизу слева
    this.renderControlsHint(ctx, canvasHeight);

    // 8. Оверлей завершения заезда или паузы
    if (race.results) {
      this.renderFinishOverlay(ctx, race.results, canvasWidth, canvasHeight);
    } else if (race.isPaused) {
      this.renderPauseOverlay(ctx, canvasWidth, canvasHeight);
    }

    ctx.restore();
  }

  private renderWorldRankBadges(
    ctx: CanvasRenderingContext2D,
    race: RaceSessionState,
    renderCenter: Vec2,
    canvasWidth: number,
    canvasHeight: number,
  ): void {
    for (const car of race.cars) {
      if (car.isDestroyed) {
        continue;
      }

      // Показываем бейдж над машиной игрока и 1ST над текущим лидером
      const showBadge = car.isPlayer || car.rank === 1;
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
        screen.x < -40 ||
        screen.x > canvasWidth + 40 ||
        screen.y < 10 ||
        screen.y > canvasHeight + 20
      ) {
        continue;
      }

      const label = RANK_LABELS[car.rank];
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = car.isPlayer
        ? 'bold 15px "Courier New", monospace'
        : 'bold 13px "Courier New", monospace';

      // Тёмная контрастная обводка и золотой шрифт
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0c0a0f';
      ctx.strokeText(label, screen.x, screen.y);

      ctx.fillStyle = car.rank === 1 ? '#ffd633' : car.isPlayer ? '#ffae2b' : '#e2e8f0';
      ctx.fillText(label, screen.x, screen.y);

      // Маленькая стрелочка-указатель вниз под бейджем
      ctx.fillStyle = car.rank === 1 ? '#ffd633' : '#ffae2b';
      ctx.beginPath();
      ctx.moveTo(screen.x - 4, screen.y + 8);
      ctx.lineTo(screen.x + 4, screen.y + 8);
      ctx.lineTo(screen.x, screen.y + 13);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0c0a0f';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderMinimap(ctx: CanvasRenderingContext2D, race: RaceSessionState): void {
    const { x, y, w, h } = this.minimapBox;
    const { isoPoints, scale, offsetX, offsetY } = this.minimap;

    // Полупрозрачная тёмная рамка в ретро-стиле
    ctx.fillStyle = 'rgba(10, 10, 16, 0.72)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255, 184, 51, 0.65)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    if (isoPoints.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(isoPoints[0].x * scale + offsetX, isoPoints[0].y * scale + offsetY);
      for (let i = 1; i < isoPoints.length; i += 1) {
        ctx.lineTo(isoPoints[i].x * scale + offsetX, isoPoints[i].y * scale + offsetY);
      }
      ctx.closePath();

      // Подложка полотна и светлый контур трассы
      ctx.strokeStyle = 'rgba(120, 128, 148, 0.55)';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.strokeStyle = '#d8dee9';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Отметка линии старта/финиша (узел 0)
      const startX = isoPoints[0].x * scale + offsetX;
      const startY = isoPoints[0].y * scale + offsetY;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(startX - 2.5, startY - 2.5, 5, 5);
    }

    // Цветные точки машин (игрока рисуем поверх ботов)
    const drawOrder = [...race.cars].sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));
    for (const car of drawOrder) {
      if (car.isDestroyed) {
        continue;
      }
      const iso = rawIso(car.pos.x, car.pos.y);
      const mx = iso.x * scale + offsetX;
      const my = iso.y * scale + offsetY;
      const palette = CAR_COLOR_PALETTES[car.color];

      ctx.beginPath();
      ctx.arc(mx, my, car.isPlayer ? 4.4 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = palette.minimapDot;
      ctx.fill();

      ctx.strokeStyle = car.isPlayer ? '#ffffff' : '#0c0c12';
      ctx.lineWidth = car.isPlayer ? 1.8 : 1.1;
      ctx.stroke();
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

      // Иконка спецсредства слева в ячейке
      ctx.save();
      ctx.globalAlpha = isEmpty ? 0.4 : 1;
      this.drawAmmoIcon(ctx, slot.kind, sx + 17, sy + 20);
      ctx.restore();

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
      // Шипастая мина
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4);
        ctx.lineTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10);
        ctx.stroke();
      }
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

  private renderControlsHint(ctx: CanvasRenderingContext2D, canvasHeight: number): void {
    ctx.fillStyle = 'rgba(10, 10, 16, 0.62)';
    ctx.fillRect(14, canvasHeight - 28, 456, 20);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '11px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      'ARROWS/WASD: DRIVE | SPACE: MISSILE | SHIFT: MINE | E: NITRO | Q: JUMP',
      22,
      canvasHeight - 18,
    );
  }

  private renderPauseOverlay(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
  ): void {
    ctx.fillStyle = 'rgba(10, 10, 14, 0.65)';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffae19';
    ctx.font = 'bold 38px "Courier New", monospace';
    ctx.fillText('PAUSED', canvasWidth * 0.5, canvasHeight * 0.46);
    ctx.fillStyle = '#e5e7eb';
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillText('PRESS ESC OR P TO RESUME', canvasWidth * 0.5, canvasHeight * 0.55);
  }

  private renderFinishOverlay(
    ctx: CanvasRenderingContext2D,
    results: readonly RaceResultEntry[],
    canvasWidth: number,
    canvasHeight: number,
  ): void {
    ctx.fillStyle = 'rgba(8, 8, 14, 0.78)';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const boxW = 560;
    const boxH = 290;
    const bx = Math.round((canvasWidth - boxW) * 0.5);
    const by = Math.round((canvasHeight - boxH) * 0.5);

    ctx.fillStyle = '#141521';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = '#ffae19';
    ctx.lineWidth = 3;
    ctx.strokeRect(bx, by, boxW, boxH);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 30px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText('RACE FINISHED!', canvasWidth * 0.5, by + 34);

    // Заголовки таблицы
    const headerY = by + 72;
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText('POS', bx + 26, headerY);
    ctx.fillText('DRIVER', bx + 84, headerY);
    ctx.textAlign = 'right';
    ctx.fillText('PRIZE', bx + 320, headerY);
    ctx.fillText('BONUS', bx + 420, headerY);
    ctx.fillText('SCORE', bx + boxW - 26, headerY);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx + 20, headerY + 14);
    ctx.lineTo(bx + boxW - 20, headerY + 14);
    ctx.stroke();

    // Строки участников
    for (let i = 0; i < results.length; i += 1) {
      const row = results[i];
      const ry = headerY + 38 + i * 36;

      if (row.isPlayer) {
        ctx.fillStyle = 'rgba(255, 174, 25, 0.16)';
        ctx.fillRect(bx + 18, ry - 15, boxW - 36, 30);
      }

      ctx.font = row.isPlayer
        ? 'bold 16px "Courier New", monospace'
        : '15px "Courier New", monospace';
      ctx.fillStyle = row.isPlayer ? '#ffe066' : '#e2e8f0';

      ctx.textAlign = 'left';
      ctx.fillText(RANK_LABELS[row.rank], bx + 26, ry);
      ctx.fillText(row.isPlayer ? `${row.name} (YOU)` : row.name, bx + 84, ry);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#4ade80';
      ctx.fillText(`$${row.prizeMoney}`, bx + 320, ry);
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(`+$${row.pickupMoney + row.killBonus}`, bx + 420, ry);
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(`+${row.scoreEarned}`, bx + boxW - 26, ry);
    }

    ctx.textAlign = 'center';
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = '#fde047';
    ctx.fillText('PRESS ENTER OR CLICK TO CONTINUE TO GARAGE', canvasWidth * 0.5, by + boxH - 26);
  }
}
