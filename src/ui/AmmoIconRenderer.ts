import type { AmmoKey, UpgradeKey } from '../core/GameData.ts';

export interface AmmoVisualPalette {
  fillStart: string;
  fillEnd: string;
  highlight: string;
  border: string;
  glow: string;
}

/**
 * Единая цветовая кодировка для 4 типов боеприпасов в Гараже и HUD.
 */
export const AMMO_VISUAL_PALETTES: Record<AmmoKey, AmmoVisualPalette> = {
  missiles: {
    fillStart: '#dc2626',
    fillEnd: '#f97316',
    highlight: '#fed7aa',
    border: '#fb923c',
    glow: 'rgba(249, 115, 22, 0.45)',
  },
  mines: {
    fillStart: '#be123c',
    fillEnd: '#f43f5e',
    highlight: '#fecdd3',
    border: '#fb7185',
    glow: 'rgba(244, 63, 94, 0.45)',
  },
  nitro: {
    fillStart: '#d97706',
    fillEnd: '#facc15',
    highlight: '#fef9c3',
    border: '#fde047',
    glow: 'rgba(250, 204, 21, 0.45)',
  },
  jumps: {
    fillStart: '#0284c7',
    fillEnd: '#38bdf8',
    highlight: '#e0f2fe',
    border: '#7dd3fc',
    glow: 'rgba(56, 189, 248, 0.45)',
  },
};

const ICON_SPRITE_SIZE = 48;
const ICON_LOGICAL_SIZE = 30;
const ICON_SPRITE_SCALE = ICON_SPRITE_SIZE / ICON_LOGICAL_SIZE;

const ammoIconCache = new Map<AmmoKey, HTMLCanvasElement>();
const upgradeIconCache = new Map<UpgradeKey, HTMLCanvasElement>();

/**
 * Сбрасывает кэш предрендеренных иконок боеприпасов и апгрейдов (при потере/восстановлении Canvas).
 */
export function invalidateAmmoIconCache(): void {
  ammoIconCache.clear();
  upgradeIconCache.clear();
}

function createIconSprite(drawFn: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = ICON_SPRITE_SIZE;
  canvas.height = ICON_SPRITE_SIZE;
  const gCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!gCtx) {
    return null;
  }
  gCtx.save();
  gCtx.translate(ICON_SPRITE_SIZE * 0.5, ICON_SPRITE_SIZE * 0.5);
  gCtx.scale(ICON_SPRITE_SCALE, ICON_SPRITE_SCALE);
  drawFn(gCtx);
  gCtx.restore();
  return canvas;
}

function getAmmoIconSprite(kind: AmmoKey): HTMLCanvasElement | null {
  const cached = ammoIconCache.get(kind);
  if (cached) {
    return cached;
  }
  const sprite = createIconSprite((gCtx) => {
    if (kind === 'missiles') {
      drawMissileIcon(gCtx);
    } else if (kind === 'mines') {
      drawMineIcon(gCtx);
    } else if (kind === 'nitro') {
      drawNitroIcon(gCtx);
    } else {
      drawJumpIcon(gCtx);
    }
  });
  if (sprite) {
    ammoIconCache.set(kind, sprite);
  }
  return sprite;
}

function getUpgradeIconSprite(kind: UpgradeKey): HTMLCanvasElement | null {
  const cached = upgradeIconCache.get(kind);
  if (cached) {
    return cached;
  }
  const sprite = createIconSprite((gCtx) => {
    if (kind === 'engine') {
      drawEngineIcon(gCtx);
    } else if (kind === 'tires') {
      drawTiresIcon(gCtx);
    } else if (kind === 'suspension') {
      drawSuspensionIcon(gCtx);
    } else {
      drawArmorIcon(gCtx);
    }
  });
  if (sprite) {
    upgradeIconCache.set(kind, sprite);
  }
  return sprite;
}

/**
 * Рисует процедурную 16-битную иконку боеприпаса в точке (cx, cy) с масштабом scale.
 * Использует предрендеренный offscreen-спрайт 48×48 (0 CanvasGradient на кадр).
 */
export function drawAmmoIcon(
  ctx: CanvasRenderingContext2D,
  kind: AmmoKey,
  cx: number,
  cy: number,
  scale = 1,
): void {
  const sprite = getAmmoIconSprite(kind);
  if (sprite) {
    const drawSize = ICON_LOGICAL_SIZE * scale;
    ctx.drawImage(sprite, cx - drawSize * 0.5, cy - drawSize * 0.5, drawSize, drawSize);
    return;
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  if (kind === 'missiles') {
    drawMissileIcon(ctx);
  } else if (kind === 'mines') {
    drawMineIcon(ctx);
  } else if (kind === 'nitro') {
    drawNitroIcon(ctx);
  } else {
    drawJumpIcon(ctx);
  }

  ctx.restore();
}

/**
 * Рисует процедурную индустриальную иконку узла апгрейда в точке (cx, cy) с масштабом scale.
 * Использует предрендеренный offscreen-спрайт 48×48 (0 CanvasGradient на кадр).
 */
export function drawUpgradeIcon(
  ctx: CanvasRenderingContext2D,
  kind: UpgradeKey,
  cx: number,
  cy: number,
  scale = 1,
): void {
  const sprite = getUpgradeIconSprite(kind);
  if (sprite) {
    const drawSize = ICON_LOGICAL_SIZE * scale;
    ctx.drawImage(sprite, cx - drawSize * 0.5, cy - drawSize * 0.5, drawSize, drawSize);
    return;
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  if (kind === 'engine') {
    drawEngineIcon(ctx);
  } else if (kind === 'tires') {
    drawTiresIcon(ctx);
  } else if (kind === 'suspension') {
    drawSuspensionIcon(ctx);
  } else {
    drawArmorIcon(ctx);
  }

  ctx.restore();
}

function drawMissileIcon(ctx: CanvasRenderingContext2D): void {
  ctx.rotate(-Math.PI * 0.22);

  // Реактивное пламя сзади
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.moveTo(-7, -3.2);
  ctx.lineTo(-13.5, 0);
  ctx.lineTo(-7, 3.2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.moveTo(-7, -1.7);
  ctx.lineTo(-10.8, 0);
  ctx.lineTo(-7, 1.7);
  ctx.closePath();
  ctx.fill();

  // Хвостовые стабилизаторы
  ctx.fillStyle = '#b91c1c';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-8, -3);
  ctx.lineTo(-10.5, -7);
  ctx.lineTo(-4.5, -3.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-8, 3);
  ctx.lineTo(-10.5, 7);
  ctx.lineTo(-4.5, 3.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Корпус ракеты с металлическим градиентом
  const bodyGrad = ctx.createLinearGradient(0, -4, 0, 4);
  bodyGrad.addColorStop(0, '#f8fafc');
  bodyGrad.addColorStop(0.45, '#cbd5e1');
  bodyGrad.addColorStop(1, '#475569');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(-7.5, -3.4, 12.5, 6.8);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.1;
  ctx.strokeRect(-7.5, -3.4, 12.5, 6.8);

  // Боеголовка
  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.moveTo(5, -3.5);
  ctx.lineTo(12.2, 0);
  ctx.lineTo(5, 3.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Блик на корпусе и боеголовке
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.fillRect(-5.5, -2.3, 9, 1.3);
}

function drawMineIcon(ctx: CanvasRenderingContext2D): void {
  // 8 острых металлических шипов по кругу
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1;
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const perpX = -sin;
    const perpY = cos;

    ctx.fillStyle = i % 2 === 0 ? '#cbd5e1' : '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(cos * 11.5, sin * 11.5);
    ctx.lineTo(cos * 6.5 + perpX * 2.1, sin * 6.5 + perpY * 2.1);
    ctx.lineTo(cos * 6.5 - perpX * 2.1, sin * 6.5 - perpY * 2.1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Сферический корпус мины
  const bodyGrad = ctx.createRadialGradient(-2.5, -2.5, 1.5, 0, 0, 8.2);
  bodyGrad.addColorStop(0, '#64748b');
  bodyGrad.addColorStop(0.55, '#334155');
  bodyGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 7.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#090d16';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Светящееся красное ядро-детонатор в центре
  const coreGrad = ctx.createRadialGradient(-0.8, -0.8, 0.4, 0, 0, 3.8);
  coreGrad.addColorStop(0, '#ffe4e6');
  coreGrad.addColorStop(0.45, '#f43f5e');
  coreGrad.addColorStop(1, '#9f1239');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawNitroIcon(ctx: CanvasRenderingContext2D): void {
  // Внешнее турбо-пламя за баллоном
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.moveTo(2, -10.5);
  ctx.quadraticCurveTo(11.5, -4, 9.5, 5);
  ctx.quadraticCurveTo(6.5, 11, 1, 10.5);
  ctx.lineTo(1, -10.5);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#fde047';
  ctx.beginPath();
  ctx.moveTo(2.5, -6.5);
  ctx.quadraticCurveTo(8.2, -1.5, 6.8, 4.5);
  ctx.quadraticCurveTo(5, 8.2, 2, 7.5);
  ctx.closePath();
  ctx.fill();

  // Баллон N2O слева
  const tankGrad = ctx.createLinearGradient(-8, 0, 2, 0);
  tankGrad.addColorStop(0, '#b45309');
  tankGrad.addColorStop(0.45, '#f59e0b');
  tankGrad.addColorStop(0.75, '#fef08a');
  tankGrad.addColorStop(1, '#92400e');

  ctx.fillStyle = tankGrad;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(-8.5, -5.5, 9.8, 15.5, 3.5);
  ctx.fill();
  ctx.stroke();

  // Горловина и вентиль сверху
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(-5.6, -9.2, 4.0, 3.8);
  ctx.strokeRect(-5.6, -9.2, 4.0, 3.8);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(-7.2, -10.5, 7.2, 1.9);

  // Чёрная полоса-маркировка на баллоне
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(-7.8, 0.2, 8.4, 3.2);
  ctx.fillStyle = '#fef08a';
  ctx.fillRect(-6.2, 1.1, 5.2, 1.4);
}

function drawJumpIcon(ctx: CanvasRenderingContext2D): void {
  // Стрелка вверх (импульс прыжка)
  ctx.fillStyle = '#38bdf8';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(0, -11.5);
  ctx.lineTo(7.5, -4);
  ctx.lineTo(3.2, -4);
  ctx.lineTo(3.2, -0.5);
  ctx.lineTo(-3.2, -0.5);
  ctx.lineTo(-3.2, -4);
  ctx.lineTo(-7.5, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Верхняя опорная пластина пружины
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(-7.5, 0.2, 15, 2.2);
  ctx.strokeRect(-7.5, 0.2, 15, 2.2);

  // Витки сжатой пружины
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-6, 3.5);
  ctx.lineTo(6, 5.8);
  ctx.lineTo(-6, 8.1);
  ctx.lineTo(6, 10.2);
  ctx.stroke();

  // Нижняя опорная пластина
  ctx.fillStyle = '#94a3b8';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1;
  ctx.fillRect(-7.5, 9.6, 15, 2.2);
  ctx.strokeRect(-7.5, 9.6, 15, 2.2);
}

function drawEngineIcon(ctx: CanvasRenderingContext2D): void {
  // Блок цилиндров
  const blockGrad = ctx.createLinearGradient(-8, -6, 8, 8);
  blockGrad.addColorStop(0, '#cbd5e1');
  blockGrad.addColorStop(0.5, '#64748b');
  blockGrad.addColorStop(1, '#334155');
  ctx.fillStyle = blockGrad;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.1;
  ctx.fillRect(-7.5, -3.5, 15, 10.5);
  ctx.strokeRect(-7.5, -3.5, 15, 10.5);

  // Нагнетатель / воздухозаборник сверху
  ctx.fillStyle = '#f97316';
  ctx.fillRect(-5.5, -7.8, 11, 4.4);
  ctx.strokeRect(-5.5, -7.8, 11, 4.4);

  // Выхлопные патрубки по бокам
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(-10, -1.5, 2.6, 6);
  ctx.fillRect(7.4, -1.5, 2.6, 6);

  // Рёбра охлаждения
  ctx.fillStyle = '#fde047';
  ctx.fillRect(-4.5, -0.5, 9, 1.5);
  ctx.fillRect(-4.5, 2.5, 9, 1.5);
}

function drawTiresIcon(ctx: CanvasRenderingContext2D): void {
  // Зубцы протектора по внешнему контуру
  ctx.fillStyle = '#1e293b';
  for (let i = 0; i < 10; i += 1) {
    const a = (i * Math.PI * 2) / 10;
    ctx.save();
    ctx.rotate(a);
    ctx.fillRect(-1.5, -9.8, 3, 2.4);
    ctx.restore();
  }

  // Шина
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(0, 0, 8.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Стальной диск
  const rimGrad = ctx.createRadialGradient(-1.5, -1.5, 0.8, 0, 0, 4.8);
  rimGrad.addColorStop(0, '#f8fafc');
  rimGrad.addColorStop(0.6, '#94a3b8');
  rimGrad.addColorStop(1, '#475569');
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 4.8, 0, Math.PI * 2);
  ctx.fill();

  // Центральная ступица
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(0, 0, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawSuspensionIcon(ctx: CanvasRenderingContext2D): void {
  // Внутренний шток амортизатора
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(-1.6, -9, 3.2, 18);

  // Верхнее и нижнее крепления
  ctx.fillStyle = '#cbd5e1';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1;
  ctx.fillRect(-6.5, -9.2, 13, 2.6);
  ctx.strokeRect(-6.5, -9.2, 13, 2.6);
  ctx.fillRect(-6.5, 6.6, 13, 2.6);
  ctx.strokeRect(-6.5, 6.6, 13, 2.6);

  // Спираль пружины
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-5.5, -5.5);
  ctx.lineTo(5.5, -3.2);
  ctx.lineTo(-5.5, -0.5);
  ctx.lineTo(5.5, 2.2);
  ctx.lineTo(-5.5, 4.8);
  ctx.stroke();
}

function drawArmorIcon(ctx: CanvasRenderingContext2D): void {
  // Гранёный бронещит
  const shieldGrad = ctx.createLinearGradient(-8, -9, 8, 9);
  shieldGrad.addColorStop(0, '#e2e8f0');
  shieldGrad.addColorStop(0.45, '#64748b');
  shieldGrad.addColorStop(1, '#1e293b');

  ctx.fillStyle = shieldGrad;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, -9.5);
  ctx.lineTo(8, -6.2);
  ctx.lineTo(7, 2.2);
  ctx.lineTo(0, 9.5);
  ctx.lineTo(-7, 2.2);
  ctx.lineTo(-8, -6.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Внутренняя акцентная пластина
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(0, -6.5);
  ctx.lineTo(5, -4.3);
  ctx.lineTo(4.2, 1.3);
  ctx.lineTo(0, 6.2);
  ctx.lineTo(-4.2, 1.3);
  ctx.lineTo(-5, -4.3);
  ctx.closePath();
  ctx.stroke();

  // Заклёпки на щите
  ctx.fillStyle = '#f8fafc';
  const rivets: Array<[number, number]> = [
    [-4.5, -4],
    [4.5, -4],
    [0, 5.2],
  ];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry, 1, 0, Math.PI * 2);
    ctx.fill();
  }
}
