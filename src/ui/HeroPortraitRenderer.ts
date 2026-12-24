import type { HeroId } from '../types/index.ts';

const PORTRAIT_BASE_SIZE = 120;
const heroPortraitCache = new Map<HeroId, HTMLCanvasElement>();

/**
 * Сбрасывает кэш статических основ портретов пилотов (при потере/восстановлении Canvas).
 */
export function invalidateHeroPortraitCache(): void {
  heroPortraitCache.clear();
}

function getHeroPortraitBase(heroId: HeroId): HTMLCanvasElement | null {
  const cached = heroPortraitCache.get(heroId);
  if (cached) {
    return cached;
  }
  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = PORTRAIT_BASE_SIZE;
  canvas.height = PORTRAIT_BASE_SIZE;
  const gCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!gCtx) {
    return null;
  }

  if (heroId === 'jake') {
    drawJakePortraitStatic(gCtx);
  } else if (heroId === 'tarquin') {
    drawTarquinPortraitStatic(gCtx);
  } else if (heroId === 'katarina') {
    drawKatarinaPortraitStatic(gCtx);
  } else {
    drawCyberhawkPortraitStatic(gCtx);
  }

  // Лёгкие ретро-сканлайны запекаются 1 раз в статический спрайт (0 fillRect на кадр)
  gCtx.fillStyle = 'rgba(0, 0, 0, 0.12)';
  for (let sy = 0; sy < PORTRAIT_BASE_SIZE; sy += 4) {
    gCtx.fillRect(0, sy, PORTRAIT_BASE_SIZE, 1);
  }

  heroPortraitCache.set(heroId, canvas);
  return canvas;
}

/**
 * Рисует только лёгкий анимированный блик/визор поверх кэшированного портрета (0 градиентов).
 */
function drawHeroPortraitAnimation(
  ctx: CanvasRenderingContext2D,
  heroId: HeroId,
  time: number,
): void {
  if (heroId === 'jake') {
    const glintShift = (Math.sin(time * 2.5) + 1) * 3;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.fillRect(40 + glintShift, 48, 5, 3);
    ctx.fillRect(66 + glintShift, 48, 5, 3);
    return;
  }

  if (heroId === 'tarquin') {
    const glow = 0.78 + Math.sin(time * 4) * 0.18;
    ctx.fillStyle = `rgba(56, 239, 255, ${glow.toFixed(2)})`;
    ctx.fillRect(39, 47, 42, 7);
    return;
  }

  if (heroId === 'katarina') {
    const shimmer = 38 + ((time * 18) % 40);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(shimmer, 31, 4, 8);
    return;
  }

  // Cyberhawk: пульсирующий оптический визор и яркое ядро
  const pulse = 0.72 + Math.sin(time * 6) * 0.28;
  ctx.fillStyle = `rgba(244, 63, 94, ${pulse.toFixed(2)})`;
  ctx.beginPath();
  ctx.moveTo(39, 46);
  ctx.lineTo(58, 52);
  ctx.lineTo(81, 46);
  ctx.lineTo(78, 56);
  ctx.lineTo(60, 59);
  ctx.lineTo(42, 56);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#fde047';
  ctx.fillRect(55, 51, 10, 4);
}

/**
 * Процедурная отрисовка стилизованного 16-битного портрета пилота
 * в заданном прямоугольнике (x, y, width, height) на Canvas.
 */
export function renderHeroPortrait(
  ctx: CanvasRenderingContext2D,
  heroId: HeroId,
  x: number,
  y: number,
  width: number,
  height: number,
  time = 0,
): void {
  const baseSprite = getHeroPortraitBase(heroId);
  if (baseSprite) {
    ctx.drawImage(baseSprite, x, y, width, height);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width / PORTRAIT_BASE_SIZE, height / PORTRAIT_BASE_SIZE);
    drawHeroPortraitAnimation(ctx, heroId, time);
    ctx.restore();
    return;
  }

  // Безопасный fallback, если offscreen-контекст недоступен
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();

  const scaleX = width / PORTRAIT_BASE_SIZE;
  const scaleY = height / PORTRAIT_BASE_SIZE;
  ctx.translate(x, y);
  ctx.scale(scaleX, scaleY);

  if (heroId === 'jake') {
    drawJakePortraitStatic(ctx);
  } else if (heroId === 'tarquin') {
    drawTarquinPortraitStatic(ctx);
  } else if (heroId === 'katarina') {
    drawKatarinaPortraitStatic(ctx);
  } else {
    drawCyberhawkPortraitStatic(ctx);
  }
  drawHeroPortraitAnimation(ctx, heroId, time);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
  for (let sy = 0; sy < PORTRAIT_BASE_SIZE; sy += 4) {
    ctx.fillRect(0, sy, PORTRAIT_BASE_SIZE, 1);
  }

  ctx.restore();
}

function drawJakePortraitStatic(ctx: CanvasRenderingContext2D): void {
  // Тёплый пустынно-огненный фон Xeno Prime
  const bg = ctx.createLinearGradient(0, 0, 0, 120);
  bg.addColorStop(0, '#4a1b10');
  bg.addColorStop(1, '#1c0b09');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 120, 120);

  // Кожаная куртка с шипами
  ctx.fillStyle = '#1b1d24';
  ctx.beginPath();
  ctx.moveTo(12, 120);
  ctx.lineTo(26, 86);
  ctx.lineTo(94, 86);
  ctx.lineTo(108, 120);
  ctx.closePath();
  ctx.fill();

  // Красная футболка и лацканы
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(48, 86, 24, 34);
  ctx.fillStyle = '#374151';
  ctx.beginPath();
  ctx.moveTo(32, 86);
  ctx.lineTo(48, 92);
  ctx.lineTo(42, 114);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(88, 86);
  ctx.lineTo(72, 92);
  ctx.lineTo(78, 114);
  ctx.closePath();
  ctx.fill();

  // Металлические шипы на плечах
  ctx.fillStyle = '#cbd5e1';
  for (const sx of [24, 32, 88, 96]) {
    ctx.beginPath();
    ctx.moveTo(sx - 3, 94);
    ctx.lineTo(sx, 87);
    ctx.lineTo(sx + 3, 94);
    ctx.closePath();
    ctx.fill();
  }

  // Шея
  ctx.fillStyle = '#d49a6a';
  ctx.fillRect(49, 74, 22, 16);

  // Длинные тёмные волосы сзади
  ctx.fillStyle = '#241712';
  ctx.fillRect(28, 30, 64, 54);

  // Лицо
  ctx.fillStyle = '#eab384';
  ctx.beginPath();
  ctx.moveTo(36, 38);
  ctx.lineTo(84, 38);
  ctx.lineTo(81, 70);
  ctx.lineTo(66, 82);
  ctx.lineTo(54, 82);
  ctx.lineTo(39, 70);
  ctx.closePath();
  ctx.fill();

  // Лёгкая тень скул и щетина
  ctx.fillStyle = 'rgba(72, 42, 26, 0.35)';
  ctx.beginPath();
  ctx.moveTo(41, 63);
  ctx.lineTo(79, 63);
  ctx.lineTo(76, 73);
  ctx.lineTo(65, 81);
  ctx.lineTo(55, 81);
  ctx.lineTo(44, 73);
  ctx.closePath();
  ctx.fill();

  // Оранжевая бандана на лбу
  ctx.fillStyle = '#ff6b1a';
  ctx.fillRect(32, 28, 56, 13);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(32, 34, 56, 3);

  // Тёмные солнцезащитные очки (анимированный блик рисуется поверх в drawHeroPortraitAnimation)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(36, 46, 22, 12);
  ctx.fillRect(62, 46, 22, 12);
  ctx.fillRect(56, 49, 8, 3);

  // Уверенная ухмылка
  ctx.strokeStyle = '#4a2518';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(51, 70);
  ctx.quadraticCurveTo(61, 74, 71, 68);
  ctx.stroke();

  // Волосы сверху
  ctx.fillStyle = '#2d1c15';
  ctx.beginPath();
  ctx.moveTo(30, 30);
  ctx.lineTo(44, 16);
  ctx.lineTo(60, 20);
  ctx.lineTo(78, 15);
  ctx.lineTo(90, 30);
  ctx.closePath();
  ctx.fill();
}

function drawTarquinPortraitStatic(ctx: CanvasRenderingContext2D): void {
  // Космический сине-бирюзовый фон Aurora
  const bg = ctx.createLinearGradient(0, 0, 0, 120);
  bg.addColorStop(0, '#0c2d48');
  bg.addColorStop(1, '#071324');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 120, 120);

  // Звёзды на фоне
  ctx.fillStyle = 'rgba(186, 230, 253, 0.7)';
  for (const [sx, sy] of [
    [16, 18],
    [102, 22],
    [22, 54],
    [98, 62],
  ]) {
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Высокотехнологичный костюм с высоким воротником
  ctx.fillStyle = '#1e3a5f';
  ctx.beginPath();
  ctx.moveTo(10, 120);
  ctx.lineTo(24, 82);
  ctx.lineTo(96, 82);
  ctx.lineTo(110, 120);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(44, 86, 32, 6);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(50, 94, 20, 26);

  // Шея
  ctx.fillStyle = '#5bb5d8';
  ctx.fillRect(50, 72, 20, 15);

  // Инопланетная голова (вытянутые скулы, сине-голубая кожа)
  ctx.fillStyle = '#7dd3fc';
  ctx.beginPath();
  ctx.moveTo(35, 36);
  ctx.lineTo(85, 36);
  ctx.lineTo(80, 66);
  ctx.lineTo(65, 82);
  ctx.lineTo(55, 82);
  ctx.lineTo(40, 66);
  ctx.closePath();
  ctx.fill();

  // Серебристый аэродинамичный гребень-шлем
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(32, 38);
  ctx.lineTo(42, 16);
  ctx.lineTo(60, 11);
  ctx.lineTo(78, 16);
  ctx.lineTo(88, 38);
  ctx.lineTo(76, 32);
  ctx.lineTo(44, 32);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0284c7';
  ctx.fillRect(55, 12, 10, 20);

  // Рамка голубого визора (анимированное свечение рисуется поверх в drawHeroPortraitAnimation)
  ctx.fillStyle = '#0c192c';
  ctx.fillRect(36, 44, 48, 13);

  // Спокойная линия рта
  ctx.strokeStyle = '#0c4a6e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(52, 70);
  ctx.lineTo(68, 70);
  ctx.stroke();
}

function drawKatarinaPortraitStatic(ctx: CanvasRenderingContext2D): void {
  // Тёплый пурпурно-алый фон Panis V
  const bg = ctx.createLinearGradient(0, 0, 0, 120);
  bg.addColorStop(0, '#4c102a');
  bg.addColorStop(1, '#1a0714');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 120, 120);

  // Боевой пилотский жилет
  ctx.fillStyle = '#291c33';
  ctx.beginPath();
  ctx.moveTo(14, 120);
  ctx.lineTo(28, 86);
  ctx.lineTo(92, 86);
  ctx.lineTo(106, 120);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f43f5e';
  ctx.beginPath();
  ctx.moveTo(34, 86);
  ctx.lineTo(60, 106);
  ctx.lineTo(86, 86);
  ctx.lineTo(78, 86);
  ctx.lineTo(60, 98);
  ctx.lineTo(42, 86);
  ctx.closePath();
  ctx.fill();

  // Пышные малиново-огненные волосы сзади
  ctx.fillStyle = '#9f1239';
  ctx.beginPath();
  ctx.arc(60, 48, 34, 0, Math.PI * 2);
  ctx.fill();

  // Шея
  ctx.fillStyle = '#f1b993';
  ctx.fillRect(51, 74, 18, 14);

  // Лицо
  ctx.fillStyle = '#fbd0b0';
  ctx.beginPath();
  ctx.moveTo(39, 40);
  ctx.lineTo(81, 40);
  ctx.lineTo(78, 68);
  ctx.lineTo(65, 80);
  ctx.lineTo(55, 80);
  ctx.lineTo(42, 68);
  ctx.closePath();
  ctx.fill();

  // Яркая повязка на лбу с золотой эмблемой
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(36, 31, 48, 8);
  ctx.fillStyle = '#e11d48';
  ctx.beginPath();
  ctx.arc(60, 35, 4, 0, Math.PI * 2);
  ctx.fill();

  // Выразительные глаза и брови
  ctx.fillStyle = '#1f1224';
  ctx.fillRect(43, 47, 13, 3);
  ctx.fillRect(64, 47, 13, 3);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(45, 51, 10, 5);
  ctx.fillRect(65, 51, 10, 5);
  ctx.fillStyle = '#0ea5e9';
  ctx.fillRect(48, 51, 5, 5);
  ctx.fillRect(68, 51, 5, 5);

  // Губы
  ctx.fillStyle = '#e11d48';
  ctx.fillRect(53, 69, 14, 3.5);

  // Чёлка и пряди спереди
  ctx.fillStyle = '#be123c';
  ctx.beginPath();
  ctx.moveTo(28, 34);
  ctx.lineTo(48, 16);
  ctx.lineTo(74, 16);
  ctx.lineTo(92, 34);
  ctx.lineTo(82, 32);
  ctx.lineTo(60, 26);
  ctx.lineTo(38, 32);
  ctx.closePath();
  ctx.fill();
}

function drawCyberhawkPortraitStatic(ctx: CanvasRenderingContext2D): void {
  // Тёмный кибер-фон Serpentis
  const bg = ctx.createLinearGradient(0, 0, 0, 120);
  bg.addColorStop(0, '#2a1242');
  bg.addColorStop(1, '#090912');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 120, 120);

  // Кибернетическая сетка на фоне
  ctx.strokeStyle = 'rgba(168, 85, 247, 0.25)';
  ctx.lineWidth = 1;
  for (let gx = 15; gx < 120; gx += 20) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, 120);
    ctx.stroke();
  }

  // Стальные наплечники
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.moveTo(8, 120);
  ctx.lineTo(22, 82);
  ctx.lineTo(98, 82);
  ctx.lineTo(112, 120);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#9333ea';
  ctx.fillRect(36, 86, 48, 8);

  // Гидравлическая шея
  ctx.fillStyle = '#475569';
  ctx.fillRect(48, 72, 24, 16);
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(52, 74, 4, 12);
  ctx.fillRect(64, 74, 4, 12);

  // Металлическая голова-шлем хищной птицы/киборга
  ctx.fillStyle = '#94a3b8';
  ctx.beginPath();
  ctx.moveTo(32, 34);
  ctx.lineTo(48, 16);
  ctx.lineTo(72, 16);
  ctx.lineTo(88, 34);
  ctx.lineTo(84, 68);
  ctx.lineTo(66, 82);
  ctx.lineTo(54, 82);
  ctx.lineTo(36, 68);
  ctx.closePath();
  ctx.fill();

  // Тёмная лицевая пластина
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.moveTo(38, 42);
  ctx.lineTo(82, 42);
  ctx.lineTo(78, 74);
  ctx.lineTo(60, 80);
  ctx.lineTo(42, 74);
  ctx.closePath();
  ctx.fill();

  // Металлическая решётка-челюсть (пульсирующий визор рисуется поверх в drawHeroPortraitAnimation)
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  for (let mx = 48; mx <= 72; mx += 6) {
    ctx.beginPath();
    ctx.moveTo(mx, 64);
    ctx.lineTo(mx, 74);
    ctx.stroke();
  }
}
