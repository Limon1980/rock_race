import type {
  Car,
  Particle,
  Pickup,
  PlanetId,
  PlanetVisualTheme,
  Projectile,
  Track,
  TrackProp,
  TrackRamp,
  Vec2,
} from '../types/index.ts';
import { isoDepth, world2DToIso, worldToIso } from './isoProjection.ts';
import { getPlanetById } from './planets.ts';
import { buildTrackRibbon, projectPointOnTrack, type TrackRibbonNode } from './trackGeometry.ts';

export interface DepthRenderable {
  depth: number;
  draw: () => void;
}

export interface TrackRenderExtras {
  renderGroundLayer?: (ctx: CanvasRenderingContext2D, camera: Vec2, viewportCenter: Vec2) => void;
  depthItems?: readonly DepthRenderable[];
  pickups?: readonly Pickup[];
  renderPickupFn?: (
    ctx: CanvasRenderingContext2D,
    pickup: Pickup,
    camera: Vec2,
    viewportCenter: Vec2,
    timeSec: number,
  ) => void;
  projectiles?: readonly Projectile[];
  renderProjectileFn?: (
    ctx: CanvasRenderingContext2D,
    projectile: Projectile,
    camera: Vec2,
    viewportCenter: Vec2,
    timeSec: number,
  ) => void;
  particles?: readonly Particle[];
  renderParticleFn?: (
    ctx: CanvasRenderingContext2D,
    particle: Particle,
    camera: Vec2,
    viewportCenter: Vec2,
  ) => void;
}

type DepthQueueEntry =
  | { kind: 'barrier'; depth: number; segmentIndex: number; side: -1 | 1 }
  | { kind: 'prop'; depth: number; prop: TrackProp; screen: Vec2 }
  | { kind: 'car'; depth: number; car: Car }
  | { kind: 'pickup'; depth: number; pickup: Pickup }
  | { kind: 'projectile'; depth: number; projectile: Projectile }
  | { kind: 'particle'; depth: number; particle: Particle }
  | { kind: 'custom'; depth: number; draw: () => void };

const DECK_THICKNESS = 19;
const PILLAR_FLOOR_OFFSET = 135;
const PILLAR_NODE_STEP = 3;
const PILLAR_INSET = 8;
const PILLAR_DRAW_WIDTH = 28;
const PILLAR_SPRITE_WIDTH = 32;
const PILLAR_SPRITE_HEIGHT = 384;
const BARRIER_HEIGHT = 17;
const BARRIER_THICKNESS = 11;
const CURB_WIDTH = 14;
const VIEWPORT_MARGIN = 220;
const ENTITY_CULL_MARGIN = 64;
const PARTICLE_CULL_MARGIN = 40;
const CREASE_SLOPE_DELTA = 0.065;

// Направленный свет сверху-слева для 5-ступенчатой светотени 3D-склонов эстакады
const LIGHT_DIR_LEN = Math.hypot(-0.55, -0.35, 0.76);
const LIGHT_DIR_X = -0.55 / LIGHT_DIR_LEN;
const LIGHT_DIR_Y = -0.35 / LIGHT_DIR_LEN;
const LIGHT_DIR_Z = 0.76 / LIGHT_DIR_LEN;

/**
 * Сдвигает яркость hex-цвета (#rrggbb) для предвычисления оттенков асфальта и бортов на склонах.
 */
function shadeHexColor(hex: string, multiplier: number, additiveLift = 0): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    return hex;
  }
  const num = Number.parseInt(match[1], 16);
  const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 0xff) * multiplier + additiveLift)));
  const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 0xff) * multiplier + additiveLift)));
  const b = Math.max(0, Math.min(255, Math.round((num & 0xff) * multiplier + additiveLift)));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/**
 * Создаёт предвычисленный offscreen-спрайт цилиндрической колонны-опоры (32×384)
 * в визуальной палитре планеты (металлический объём, пояса с заклёпками, сигнальные лампы).
 * Позволяет рисовать каждую видимую опору эстакады за 1 drawImage без искажения пропорций.
 */
function createPillarSprite(
  planetId: PlanetId,
  theme: PlanetVisualTheme,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const w = PILLAR_SPRITE_WIDTH;
  const h = PILLAR_SPRITE_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const pCtx = canvas.getContext('2d');
  if (!pCtx) {
    return null;
  }

  // Цветовая палитра металлического цилиндра по планете
  let cDarkEdge = '#141319';
  let cHighlight = '#7a7f90';
  let cMid = '#4c505e';
  let cShadow = '#23252e';
  let cRimDark = '#0c0b10';

  if (planetId === 'draconis') {
    cDarkEdge = '#1d0d0d';
    cHighlight = '#854b3e';
    cMid = '#522925';
    cShadow = '#261212';
    cRimDark = '#110607';
  } else if (planetId === 'nho') {
    cDarkEdge = '#0d1f33';
    cHighlight = '#74afd9';
    cMid = '#325a7d';
    cShadow = '#162c45';
    cRimDark = '#07111e';
  } else if (planetId === 'inferno') {
    cDarkEdge = '#130d21';
    cHighlight = '#6c51a3';
    cMid = '#38265c';
    cShadow = '#1b122e';
    cRimDark = '#090612';
  } else {
    // CHEM VI — классическая стальная индустриальная опора (в стиле 1994 года)
    cDarkEdge = '#191a21';
    cHighlight = '#818796';
    cMid = '#4e525f';
    cShadow = '#252831';
    cRimDark = '#0d0d12';
  }

  // 1. Цилиндрический объём (один раз при генерации спрайта)
  const cylGrad = pCtx.createLinearGradient(0, 0, w, 0);
  cylGrad.addColorStop(0.0, cDarkEdge);
  cylGrad.addColorStop(0.14, cMid);
  cylGrad.addColorStop(0.32, cHighlight);
  cylGrad.addColorStop(0.56, cMid);
  cylGrad.addColorStop(0.84, cShadow);
  cylGrad.addColorStop(1.0, cRimDark);
  pCtx.fillStyle = cylGrad;
  pCtx.fillRect(1, 0, w - 2, h);

  // Резкий 16-битный вертикальный блик на цилиндре
  pCtx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  pCtx.fillRect(8, 0, 3, h);

  // 2. Верхняя капитель / стыковочный воротник под плитой эстакады
  pCtx.fillStyle = 'rgba(0, 0, 0, 0.48)';
  pCtx.fillRect(1, 0, w - 2, 7);
  pCtx.fillStyle = cHighlight;
  pCtx.fillRect(1, 7, w - 2, 2);
  pCtx.fillStyle = cRimDark;
  pCtx.fillRect(1, 9, w - 2, 2);

  // 3. Повторяющиеся горизонтальные пояса, заклёпки и тематические сигнальные лампы
  const sectionStep = 40;
  for (let y = 18; y < h - 12; y += sectionStep) {
    // Горизонтальный стыковочный пояс
    pCtx.fillStyle = cRimDark;
    pCtx.fillRect(1, y, w - 2, 2);
    pCtx.fillStyle = cHighlight;
    pCtx.fillRect(2, y + 2, w - 4, 2);
    pCtx.fillStyle = cShadow;
    pCtx.fillRect(2, y + 4, w - 4, 2);

    // Индустриальные заклёпки на поясе
    pCtx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    pCtx.fillRect(5, y + 2, 2, 2);
    pCtx.fillRect(14, y + 2, 2, 2);
    pCtx.fillRect(23, y + 2, 2, 2);

    // Тематическая сигнальная деталь посередине пролёта
    const midY = y + 22;
    if (planetId === 'chem_vi') {
      // Фирменная красная круглая сигнальная лампа CHEM VI
      pCtx.fillStyle = '#18090b';
      pCtx.beginPath();
      pCtx.arc(13, midY, 4.6, 0, Math.PI * 2);
      pCtx.fill();

      pCtx.fillStyle = '#e52521';
      pCtx.beginPath();
      pCtx.arc(13, midY, 3.2, 0, Math.PI * 2);
      pCtx.fill();

      pCtx.fillStyle = '#ffc7c4';
      pCtx.beginPath();
      pCtx.arc(11.8, midY - 1.1, 1.2, 0, Math.PI * 2);
      pCtx.fill();
    } else if (planetId === 'draconis') {
      // Раскалённая оранжевая вулканическая полоса-решётка
      pCtx.fillStyle = '#1c0806';
      pCtx.fillRect(5, midY - 3, 18, 6);
      pCtx.fillStyle = '#ff6a1a';
      pCtx.fillRect(6, midY - 2, 16, 4);
      pCtx.fillStyle = '#ffd266';
      pCtx.fillRect(8, midY - 1, 8, 2);
    } else if (planetId === 'nho') {
      // Ледяные кристаллические рёбра с холодным бликом
      pCtx.fillStyle = 'rgba(14, 165, 233, 0.72)';
      pCtx.fillRect(7, midY - 8, 4, 16);
      pCtx.fillStyle = '#e0f2fe';
      pCtx.fillRect(8, midY - 7, 2, 14);
      pCtx.fillStyle = 'rgba(56, 189, 248, 0.55)';
      pCtx.fillRect(18, midY - 6, 3, 12);
    } else {
      // INFERNO: неоновое фиолетово-оранжевое кольцо космодрома
      const isAlt = Math.floor(y / sectionStep) % 2 === 0;
      pCtx.fillStyle = '#0e071a';
      pCtx.fillRect(2, midY - 3, w - 4, 6);
      pCtx.fillStyle = isAlt ? theme.barrierTop : theme.curbAccent;
      pCtx.fillRect(3, midY - 2, w - 6, 4);
      pCtx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      pCtx.fillRect(7, midY - 1, 7, 2);
    }
  }

  // 4. Плавное затухание в глубокую тень к основанию колонны
  const depthFade = pCtx.createLinearGradient(0, h * 0.55, 0, h);
  depthFade.addColorStop(0, 'rgba(6, 6, 10, 0)');
  depthFade.addColorStop(1, 'rgba(6, 6, 10, 0.78)');
  pCtx.fillStyle = depthFade;
  pCtx.fillRect(1, Math.floor(h * 0.55), w - 2, Math.ceil(h * 0.45));

  // Чёткая тёмная вертикальная обводка контура колонны
  pCtx.fillStyle = cRimDark;
  pCtx.fillRect(0, 0, 1.5, h);
  pCtx.fillRect(w - 1.5, 0, 1.5, h);

  return canvas;
}

type PropGlowKind = 'torch' | 'crystal';
const propGlowCache = new Map<PropGlowKind, HTMLCanvasElement>();

/**
 * Сбрасывает модульный offscreen-кэш спрайтов свечения пропсов (при потере/восстановлении Canvas).
 */
export function invalidateTrackGlowCache(): void {
  propGlowCache.clear();
}

/**
 * Лениво создаёт кэшированный offscreen-спрайт 64×64 для радиального свечения факела или кристалла.
 */
function getPropGlowSprite(kind: PropGlowKind): HTMLCanvasElement | null {
  const cached = propGlowCache.get(kind);
  if (cached) {
    return cached;
  }
  if (typeof document === 'undefined') {
    return null;
  }

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const gCtx = canvas.getContext('2d');
  if (!gCtx) {
    return null;
  }

  const half = size * 0.5;
  const grad = gCtx.createRadialGradient(half, half, 2, half, half, half);
  if (kind === 'torch') {
    grad.addColorStop(0, 'rgba(255, 160, 30, 0.45)');
    grad.addColorStop(1, 'rgba(255, 90, 0, 0)');
  } else {
    grad.addColorStop(0, 'rgba(125, 211, 252, 0.38)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  }

  gCtx.fillStyle = grad;
  gCtx.beginPath();
  gCtx.arc(half, half, half, 0, Math.PI * 2);
  gCtx.fill();

  propGlowCache.set(kind, canvas);
  return canvas;
}

/**
 * Проверяет, попадает ли экранная точка в расширенную область видимости Canvas с заданным отступом.
 */
function isNearViewport(
  pt: Vec2,
  width: number,
  height: number,
  margin = VIEWPORT_MARGIN,
): boolean {
  return (
    pt.x >= -margin &&
    pt.x <= width + margin &&
    pt.y >= -margin &&
    pt.y <= height + margin
  );
}

/**
 * Рисует многоугольник по массиву экранных точек.
 */
function drawPolygon(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  fillStyle: string,
  strokeStyle?: string,
  lineWidth = 1,
): void {
  if (points.length < 3) {
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/**
 * Изометрический рендер трассы для всех 4 планет (CHEM VI, DRAKONIS, NHO, INFERNO):
 * - планетарный фон с индустриальной сеткой, лавовыми каналами, ледяными трещинами или неоновыми трассами;
 * - объёмная эстакада полотна с тематическим покрытием и осевой разметкой;
 * - контрастная диагональная кромка безопасности;
 * - стартовая клетчатая линия и металлические трамплины со стрелками;
 * - шипастые отбойники и пропсы (факелы, бочки, трубы, турели, ледяные кристаллы, прожекторы),
 *   отсортированные по глубине с машинами.
 */
export class TrackRenderer {
  private readonly track: Track;
  private readonly ribbon: TrackRibbonNode[];
  private readonly theme: PlanetVisualTheme;
  private readonly pillarFloorZ: number;
  // 5-ступенчатая светотень склонов (0 = крутой спуск .. 2 = ровный .. 4 = крутой подъём)
  private readonly segmentShadeBuckets: Uint8Array;
  // Линии перегибов на стыке у узла i: 1 = выпуклый гребень, -1 = вогнутая лощина, 0 = нет
  private readonly segmentCreaseType: Int8Array;
  private readonly segmentDepths: Float32Array;
  private readonly segmentNearSide: Int8Array;
  private readonly asphaltByShade: readonly [
    readonly [string, string],
    readonly [string, string],
    readonly [string, string],
    readonly [string, string],
    readonly [string, string],
  ];
  private readonly barrierTopByShade: readonly [string, string, string, string, string];
  private readonly deckNearFill: string;
  private readonly deckRimHighlight: string;
  private readonly rampBaseZEnds: Array<readonly [number, number]>;
  private pillarSprite: HTMLCanvasElement | null = null;
  private bgGradient: CanvasGradient | null = null;
  private bgGradientHeight = -1;
  private bgGradientCtx: CanvasRenderingContext2D | null = null;
  // Переиспользуемые буферы на кадр для устранения сотен аллокаций и замыканий
  private readonly depthQueue: DepthQueueEntry[] = [];
  private readonly visibleSegmentIndices: number[] = [];

  constructor(track: Track, theme?: PlanetVisualTheme) {
    this.track = track;
    this.ribbon = buildTrackRibbon(track.centerline);
    this.theme = theme ?? getPlanetById(track.planetId).theme;

    let minElev = 0;
    const count = this.ribbon.length;
    if (count > 0) {
      minElev = this.ribbon[0].elevation;
      for (let i = 1; i < count; i += 1) {
        if (this.ribbon[i].elevation < minElev) {
          minElev = this.ribbon[i].elevation;
        }
      }
    }
    this.pillarFloorZ = minElev - PILLAR_FLOOR_OFFSET;

    // 5 контрастных уровней яркости асфальта (0.62× .. 1.35×) и верхней грани бортов
    this.asphaltByShade = [
      [
        shadeHexColor(this.theme.asphaltEven, 0.62, -6),
        shadeHexColor(this.theme.asphaltOdd, 0.62, -6),
      ],
      [
        shadeHexColor(this.theme.asphaltEven, 0.82, -2),
        shadeHexColor(this.theme.asphaltOdd, 0.82, -2),
      ],
      [this.theme.asphaltEven, this.theme.asphaltOdd],
      [
        shadeHexColor(this.theme.asphaltEven, 1.18, 7),
        shadeHexColor(this.theme.asphaltOdd, 1.18, 7),
      ],
      [
        shadeHexColor(this.theme.asphaltEven, 1.35, 16),
        shadeHexColor(this.theme.asphaltOdd, 1.35, 16),
      ],
    ];

    this.barrierTopByShade = [
      shadeHexColor(this.theme.barrierTop, 0.72, -6),
      shadeHexColor(this.theme.barrierTop, 0.88, -2),
      this.theme.barrierTop,
      shadeHexColor(this.theme.barrierTop, 1.12, 6),
      shadeHexColor(this.theme.barrierTop, 1.24, 14),
    ];

    this.deckNearFill = shadeHexColor(this.theme.deckSideFill, 1.18, 8);
    this.deckRimHighlight = shadeHexColor(this.theme.deckSideFill, 1.65, 22);

    this.segmentShadeBuckets = new Uint8Array(count);
    this.segmentCreaseType = new Int8Array(count);
    this.segmentDepths = new Float32Array(count);
    this.segmentNearSide = new Int8Array(count);

    const segmentSlopes = new Float32Array(count);
    const flatDot = LIGHT_DIR_Z;

    for (let i = 0; i < count; i += 1) {
      const a = this.ribbon[i];
      const b = this.ribbon[(i + 1) % count];
      const dx = b.center.x - a.center.x;
      const dy = b.center.y - a.center.y;
      const dz = b.elevation - a.elevation;
      const ds = Math.hypot(dx, dy);
      const slope = ds > 1e-4 ? dz / ds : 0;
      segmentSlopes[i] = slope;

      // 3D-нормаль поверхности полотна N = tangent3D × rightNormal3D (направлена вверх +Z)
      const len3 = Math.hypot(dx, dy, dz);
      const t3x = len3 > 1e-4 ? dx / len3 : 1;
      const t3y = len3 > 1e-4 ? dy / len3 : 0;
      const t3z = len3 > 1e-4 ? dz / len3 : 0;
      const r3x = a.rightNormal.x;
      const r3y = a.rightNormal.y;
      const nx = -t3z * r3y;
      const ny = t3z * r3x;
      const nz = t3x * r3y - t3y * r3x;
      const nLen = Math.hypot(nx, ny, nz);
      const unx = nLen > 1e-4 ? nx / nLen : 0;
      const uny = nLen > 1e-4 ? ny / nLen : 0;
      const unz = nLen > 1e-4 ? nz / nLen : 1;

      const lightDot = unx * LIGHT_DIR_X + uny * LIGHT_DIR_Y + unz * LIGHT_DIR_Z;
      const normalDelta = lightDot - flatDot;

      // Комбинируем реальное 3D-освещение с продольным уклоном, чтобы подъём/спуск читались на любом курсе
      const shadeSignal = slope * 1.15 + normalDelta * 0.45;
      if (shadeSignal <= -0.19) {
        this.segmentShadeBuckets[i] = 0;
      } else if (shadeSignal <= -0.045) {
        this.segmentShadeBuckets[i] = 1;
      } else if (shadeSignal < 0.045) {
        this.segmentShadeBuckets[i] = 2;
      } else if (shadeSignal < 0.19) {
        this.segmentShadeBuckets[i] = 3;
      } else {
        this.segmentShadeBuckets[i] = 4;
      }

      const centerDepth = (a.center.x + a.center.y + b.center.x + b.center.y) * 0.5;
      const leftDepth = (a.left.x + a.left.y + b.left.x + b.left.y) * 0.5;
      this.segmentDepths[i] = centerDepth;
      this.segmentNearSide[i] = leftDepth > centerDepth ? -1 : 1;
    }

    // Определение резких перегибов (выпуклых гребней и вогнутых лощин) между соседними сегментами
    for (let i = 0; i < count; i += 1) {
      const prevSlope = segmentSlopes[(i - 1 + count) % count];
      const currSlope = segmentSlopes[i];
      const deltaSlope = currSlope - prevSlope;
      if (deltaSlope < -CREASE_SLOPE_DELTA) {
        this.segmentCreaseType[i] = 1; // выпуклый гребень (светлый блик)
      } else if (deltaSlope > CREASE_SLOPE_DELTA) {
        this.segmentCreaseType[i] = -1; // вогнутая лощина (тёмная складка)
      } else {
        this.segmentCreaseType[i] = 0;
      }
    }

    // Кэшируем базовые высоты полотна под началом и концом каждого трамплина
    this.rampBaseZEnds = track.ramps.map((ramp) => {
      const cosA = Math.cos(ramp.angle);
      const sinA = Math.sin(ramp.angle);
      const halfL = ramp.length * 0.5;
      const backZ = projectPointOnTrack(
        { x: ramp.pos.x - cosA * halfL, y: ramp.pos.y - sinA * halfL },
        track,
      ).groundZ;
      const frontZ = projectPointOnTrack(
        { x: ramp.pos.x + cosA * halfL, y: ramp.pos.y + sinA * halfL },
        track,
      ).groundZ;
      return [backZ, frontZ] as const;
    });
  }

  /**
   * Сбрасывает кэшированный градиент фона и offscreen-спрайт колонны (например, после contextrestored).
   */
  public invalidateCache(): void {
    this.bgGradient = null;
    this.bgGradientHeight = -1;
    this.bgGradientCtx = null;
    this.pillarSprite = null;
  }

  private getPillarSprite(): HTMLCanvasElement | null {
    if (!this.pillarSprite) {
      this.pillarSprite = createPillarSprite(this.track.planetId, this.theme);
    }
    return this.pillarSprite;
  }

  /**
   * Выполняет полную отрисовку трассы, объектов и машин с Painter's Algorithm по глубине.
   */
  public render(
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    timeSec: number,
    cars: readonly Car[],
    renderCarFn: (
      ctx: CanvasRenderingContext2D,
      car: Car,
      camera: Vec2,
      viewportCenter: Vec2,
      timeSec?: number,
    ) => void,
    extras?: TrackRenderExtras,
  ): void {
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;

    this.renderIndustrialBackground(ctx, camera, viewportCenter, width, height);
    this.renderTrackDeckAndSurface(ctx, camera, viewportCenter, width, height);
    this.renderStartFinishLine(ctx, camera, viewportCenter, width, height);
    this.renderRamps(ctx, camera, viewportCenter, width, height);

    // Наземные эффекты (следы шин) рисуются непосредственно на полотне
    if (extras?.renderGroundLayer) {
      extras.renderGroundLayer(ctx, camera, viewportCenter);
    }

    // Собираем отбойники, пропсы, машины и боевые объекты в переиспользуемую очередь глубины
    const queue = this.depthQueue;
    queue.length = 0;

    this.collectBarrierSegments(queue);
    this.collectProps(queue, camera, viewportCenter, width, height);

    if (extras?.pickups && extras.renderPickupFn) {
      for (let i = 0; i < extras.pickups.length; i += 1) {
        const pickup = extras.pickups[i];
        if (!pickup.active) {
          continue;
        }
        const screen = world2DToIso(pickup.pos, camera, viewportCenter, pickup.groundZ);
        if (!isNearViewport(screen, width, height, ENTITY_CULL_MARGIN)) {
          continue;
        }
        queue.push({
          kind: 'pickup',
          depth: isoDepth(pickup.pos),
          pickup,
        });
      }
    }

    if (extras?.projectiles && extras.renderProjectileFn) {
      for (let i = 0; i < extras.projectiles.length; i += 1) {
        const proj = extras.projectiles[i];
        if (!proj.active) {
          continue;
        }
        const screen = worldToIso(proj.pos, camera, viewportCenter);
        if (!isNearViewport(screen, width, height, ENTITY_CULL_MARGIN)) {
          continue;
        }
        const zBias = proj.kind === 'missile' ? 4 + proj.pos.z * 0.15 : -1;
        queue.push({
          kind: 'projectile',
          depth: isoDepth(proj.pos) + zBias,
          projectile: proj,
        });
      }
    }

    if (extras?.particles && extras.renderParticleFn) {
      for (let i = 0; i < extras.particles.length; i += 1) {
        const particle = extras.particles[i];
        if (particle.kind === 'skid') {
          continue;
        }
        const screen = worldToIso(particle.pos, camera, viewportCenter);
        if (!isNearViewport(screen, width, height, PARTICLE_CULL_MARGIN)) {
          continue;
        }
        queue.push({
          kind: 'particle',
          depth: isoDepth(particle.pos) + particle.pos.z * 0.15 + 2,
          particle,
        });
      }
    }

    if (extras?.depthItems) {
      for (let i = 0; i < extras.depthItems.length; i += 1) {
        const item = extras.depthItems[i];
        queue.push({
          kind: 'custom',
          depth: item.depth,
          draw: item.draw,
        });
      }
    }

    for (let i = 0; i < cars.length; i += 1) {
      const car = cars[i];
      if (!car.isDestroyed) {
        // Небольшая поправка по высоте гарантирует, что летящая машина рисуется поверх наземных мин
        const altitudeBias = Math.max(0, car.pos.z - car.groundZ) * 0.15;
        queue.push({
          kind: 'car',
          depth: isoDepth(car.pos) + altitudeBias,
          car,
        });
      }
    }

    queue.sort((a, b) => a.depth - b.depth);

    const renderPickupFn = extras?.renderPickupFn;
    const renderProjectileFn = extras?.renderProjectileFn;
    const renderParticleFn = extras?.renderParticleFn;

    for (let i = 0; i < queue.length; i += 1) {
      const entry = queue[i];
      switch (entry.kind) {
        case 'barrier':
          this.renderBarrierSegment(ctx, entry.segmentIndex, entry.side, camera, viewportCenter);
          break;
        case 'prop':
          this.renderProp(ctx, entry.prop, entry.screen, timeSec);
          break;
        case 'car':
          renderCarFn(ctx, entry.car, camera, viewportCenter, timeSec);
          break;
        case 'pickup':
          renderPickupFn?.(ctx, entry.pickup, camera, viewportCenter, timeSec);
          break;
        case 'projectile':
          renderProjectileFn?.(ctx, entry.projectile, camera, viewportCenter, timeSec);
          break;
        case 'particle':
          renderParticleFn?.(ctx, entry.particle, camera, viewportCenter);
          break;
        case 'custom':
          entry.draw();
          break;
      }
    }
  }

  /**
   * Рисует индустриальный фон планеты CHEM VI (стальная сетка, балки и трубы под эстакадой).
   */
  private renderIndustrialBackground(
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
  ): void {
    if (
      !this.bgGradient ||
      this.bgGradientHeight !== height ||
      this.bgGradientCtx !== ctx
    ) {
      const gradient = ctx.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, this.theme.bgTop);
      gradient.addColorStop(0.5, this.theme.bgMid);
      gradient.addColorStop(1, this.theme.bgBottom);
      this.bgGradient = gradient;
      this.bgGradientHeight = height;
      this.bgGradientCtx = ctx;
    }
    ctx.fillStyle = this.bgGradient;
    ctx.fillRect(0, 0, width, height);

    // Изометрическая сетка металлоконструкций в мировых координатах
    const gridStep = 160;
    const minX = Math.floor((camera.x - 1100) / gridStep) * gridStep;
    const maxX = Math.ceil((camera.x + 1100) / gridStep) * gridStep;
    const minY = Math.floor((camera.y - 1100) / gridStep) * gridStep;
    const maxY = Math.ceil((camera.y + 1100) / gridStep) * gridStep;

    const floorZ = this.pillarFloorZ;
    ctx.strokeStyle = this.theme.gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = minX; x <= maxX; x += gridStep) {
      const p0 = world2DToIso({ x, y: minY }, camera, viewportCenter, floorZ);
      const p1 = world2DToIso({ x, y: maxY }, camera, viewportCenter, floorZ);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    for (let y = minY; y <= maxY; y += gridStep) {
      const p0 = world2DToIso({ x: minX, y }, camera, viewportCenter, floorZ);
      const p1 = world2DToIso({ x: maxX, y }, camera, viewportCenter, floorZ);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    ctx.stroke();

    // Крупные индустриальные трубопроводы / лавовые каналы глубоко под эстакадой
    const pipeStep = 480;
    const pipeMinX = Math.floor((camera.x - 1100) / pipeStep) * pipeStep;
    const pipeMaxX = Math.ceil((camera.x + 1100) / pipeStep) * pipeStep;
    ctx.strokeStyle = this.theme.pipeColor;
    ctx.lineWidth = 8;
    ctx.beginPath();
    for (let x = pipeMinX; x <= pipeMaxX; x += pipeStep) {
      const p0 = world2DToIso({ x, y: minY }, camera, viewportCenter, floorZ - 14);
      const p1 = world2DToIso({ x, y: maxY }, camera, viewportCenter, floorZ - 14);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    ctx.stroke();
  }

  /**
   * Рисует массивную цилиндрическую колонну-опору под ближним краем эстакады
   * с использованием кэшированного offscreen-спрайта (1 drawImage на опору).
   */
  private drawSupportPillar(
    ctx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement | null,
    node: TrackRibbonNode,
    nearSide: number,
    camera: Vec2,
    viewportCenter: Vec2,
  ): void {
    const edge = nearSide < 0 ? node.left : node.right;
    // Смещаем ось колонны чуть внутрь от кромки, чтобы опора надёжно подпирала плиту снизу
    const pillarWorld: Vec2 = {
      x: edge.x - node.rightNormal.x * nearSide * PILLAR_INSET,
      y: edge.y - node.rightNormal.y * nearSide * PILLAR_INSET,
    };

    const topZ = node.elevation - DECK_THICKNESS * 0.55;
    const topScreen = world2DToIso(pillarWorld, camera, viewportCenter, topZ);
    const botScreen = world2DToIso(pillarWorld, camera, viewportCenter, this.pillarFloorZ);
    const drawH = botScreen.y - topScreen.y;
    if (drawH <= 4) {
      return;
    }

    const halfW = PILLAR_DRAW_WIDTH * 0.5;
    const drawX = topScreen.x - halfW;

    if (sprite) {
      // Берём срез спрайта сверху вниз, сохраняя натуральные пропорции ламп и поясов
      const srcH = Math.min(PILLAR_SPRITE_HEIGHT, drawH);
      ctx.drawImage(
        sprite,
        0,
        0,
        PILLAR_SPRITE_WIDTH,
        srcH,
        drawX,
        topScreen.y,
        PILLAR_DRAW_WIDTH,
        drawH,
      );
      return;
    }

    // Fallback без offscreen-спрайта: 3-полосная цилиндрическая заливка
    ctx.fillStyle = this.theme.deckSideFill;
    ctx.fillRect(drawX, topScreen.y, PILLAR_DRAW_WIDTH, drawH);
    ctx.fillStyle = this.deckRimHighlight;
    ctx.fillRect(drawX + 5, topScreen.y, 7, drawH);
    ctx.strokeStyle = this.theme.deckSideStroke;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(drawX, topScreen.y, PILLAR_DRAW_WIDTH, drawH);
  }

  /**
   * Рисует объёмную эстакаду в строгом порядке Painter's Algorithm (от дальних сегментов к ближним):
   * цилиндрические колонны-опоры, толстый боковой торец плиты, 5-ступенчатую светотень асфальта,
   * кромки безопасности, осевую разметку и контрастные линии рёбер на перегибах.
   */
  private renderTrackDeckAndSurface(
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
  ): void {
    const count = this.ribbon.length;
    if (count < 2) {
      return;
    }

    // Собираем видимые сегменты (переиспользуются также в collectBarrierSegments)
    const visible = this.visibleSegmentIndices;
    visible.length = 0;
    for (let i = 0; i < count; i += 1) {
      const a = this.ribbon[i];
      const centerIso = world2DToIso(a.center, camera, viewportCenter, a.elevation);
      if (isNearViewport(centerIso, width, height)) {
        visible.push(i);
      }
    }

    if (visible.length === 0) {
      return;
    }

    // Сортируем видимые сегменты от дальних к ближним (~40–70 шт. -> < 0.01 мс)
    const depths = this.segmentDepths;
    visible.sort((idxA, idxB) => depths[idxA] - depths[idxB]);

    const pillarSprite = this.getPillarSprite();

    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      const a = this.ribbon[i];
      const b = this.ribbon[(i + 1) % count];
      const nearSide = this.segmentNearSide[i];

      // 1. Массивная цилиндрическая колонна-опора под ближним к камере краем эстакады
      if (i % PILLAR_NODE_STEP === 0) {
        this.drawSupportPillar(ctx, pillarSprite, a, nearSide, camera, viewportCenter);
      }

      const aL = world2DToIso(a.left, camera, viewportCenter, a.elevation);
      const aR = world2DToIso(a.right, camera, viewportCenter, a.elevation);
      const bR = world2DToIso(b.right, camera, viewportCenter, b.elevation);
      const bL = world2DToIso(b.left, camera, viewportCenter, b.elevation);

      // 2. Толстый боковой торец плиты на ближней к камере стороне эстакады
      const nearA = nearSide < 0 ? a.left : a.right;
      const nearB = nearSide < 0 ? b.left : b.right;
      const nearATop = nearSide < 0 ? aL : aR;
      const nearBTop = nearSide < 0 ? bL : bR;
      const nearABot = world2DToIso(nearA, camera, viewportCenter, a.elevation - DECK_THICKNESS);
      const nearBBot = world2DToIso(nearB, camera, viewportCenter, b.elevation - DECK_THICKNESS);

      ctx.beginPath();
      ctx.moveTo(nearATop.x, nearATop.y);
      ctx.lineTo(nearBTop.x, nearBTop.y);
      ctx.lineTo(nearBBot.x, nearBBot.y);
      ctx.lineTo(nearABot.x, nearABot.y);
      ctx.closePath();
      ctx.fillStyle = this.deckNearFill;
      ctx.fill();
      ctx.strokeStyle = this.theme.deckSideStroke;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Контрастная металлическая кайма вдоль нижней кромки торца плиты
      ctx.beginPath();
      ctx.moveTo(nearATop.x, nearATop.y + 2);
      ctx.lineTo(nearBTop.x, nearBTop.y + 2);
      ctx.strokeStyle = this.deckRimHighlight;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // 3. Плита асфальта с 5-ступенчатой контрастной светотенью 3D-склона
      const shadeBucket = this.segmentShadeBuckets[i];
      ctx.beginPath();
      ctx.moveTo(aL.x, aL.y);
      ctx.lineTo(aR.x, aR.y);
      ctx.lineTo(bR.x, bR.y);
      ctx.lineTo(bL.x, bL.y);
      ctx.closePath();
      ctx.fillStyle = this.asphaltByShade[shadeBucket][i & 1];
      ctx.fill();
      ctx.strokeStyle = this.theme.asphaltStroke;
      ctx.lineWidth = 0.6;
      ctx.stroke();

      // 4. Кромка безопасности (левая и правая)
      const aLeftInner = world2DToIso(
        {
          x: a.left.x + a.rightNormal.x * CURB_WIDTH,
          y: a.left.y + a.rightNormal.y * CURB_WIDTH,
        },
        camera,
        viewportCenter,
        a.elevation,
      );
      const bLeftInner = world2DToIso(
        {
          x: b.left.x + b.rightNormal.x * CURB_WIDTH,
          y: b.left.y + b.rightNormal.y * CURB_WIDTH,
        },
        camera,
        viewportCenter,
        b.elevation,
      );
      const aRightInner = world2DToIso(
        {
          x: a.right.x - a.rightNormal.x * CURB_WIDTH,
          y: a.right.y - a.rightNormal.y * CURB_WIDTH,
        },
        camera,
        viewportCenter,
        a.elevation,
      );
      const bRightInner = world2DToIso(
        {
          x: b.right.x - b.rightNormal.x * CURB_WIDTH,
          y: b.right.y - b.rightNormal.y * CURB_WIDTH,
        },
        camera,
        viewportCenter,
        b.elevation,
      );

      ctx.beginPath();
      ctx.moveTo(aL.x, aL.y);
      ctx.lineTo(aLeftInner.x, aLeftInner.y);
      ctx.lineTo(bLeftInner.x, bLeftInner.y);
      ctx.lineTo(bL.x, bL.y);
      ctx.closePath();
      ctx.moveTo(aRightInner.x, aRightInner.y);
      ctx.lineTo(aR.x, aR.y);
      ctx.lineTo(bR.x, bR.y);
      ctx.lineTo(bRightInner.x, bRightInner.y);
      ctx.closePath();
      ctx.fillStyle = (i & 1) === 0 ? this.theme.curbAccent : this.theme.curbDark;
      ctx.fill();

      // 5. Прерывистая центральная разметка
      if (i % 3 === 0) {
        const c0 = world2DToIso(a.center, camera, viewportCenter, a.elevation);
        const c1 = world2DToIso(b.center, camera, viewportCenter, b.elevation);
        ctx.beginPath();
        ctx.moveTo(c0.x, c0.y);
        ctx.lineTo(c1.x, c1.y);
        ctx.strokeStyle = this.theme.centerLineColor;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // 6. Поперечная линия ребра перегиба (светлый блик на гребне, тёмная складка в лощине)
      const crease = this.segmentCreaseType[i];
      if (crease !== 0) {
        ctx.beginPath();
        ctx.moveTo(aL.x, aL.y);
        ctx.lineTo(aR.x, aR.y);
        if (crease > 0) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.30)';
          ctx.lineWidth = 2.0;
        } else {
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.48)';
          ctx.lineWidth = 2.2;
        }
        ctx.stroke();
      }
    }
  }

  /**
   * Рисует клетчатую стартовую линию и стрелку направления движения у узла 0.
   */
  private renderStartFinishLine(
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
  ): void {
    const startNode = this.ribbon[0];
    if (!startNode) {
      return;
    }

    const startIso = world2DToIso(startNode.center, camera, viewportCenter, startNode.elevation);
    if (!isNearViewport(startIso, width, height)) {
      return;
    }

    const rows = 2;
    const cols = 10;
    const cellLength = 14;
    const usableHalfWidth = startNode.halfWidth - CURB_WIDTH;
    const cellWidth = (usableHalfWidth * 2) / cols;

    for (let r = 0; r < rows; r += 1) {
      const f0 = (r - 1) * cellLength;
      const f1 = f0 + cellLength;

      for (let c = 0; c < cols; c += 1) {
        const s0 = -usableHalfWidth + c * cellWidth;
        const s1 = s0 + cellWidth;

        const pt = (f: number, s: number): Vec2 =>
          world2DToIso(
            {
              x: startNode.center.x + startNode.tangent.x * f + startNode.rightNormal.x * s,
              y: startNode.center.y + startNode.tangent.y * f + startNode.rightNormal.y * s,
            },
            camera,
            viewportCenter,
            startNode.elevation,
          );

        const isWhite = (r + c) % 2 === 0;
        drawPolygon(
          ctx,
          [pt(f0, s0), pt(f1, s0), pt(f1, s1), pt(f0, s1)],
          isWhite ? '#f1f2f6' : '#16161b',
        );
      }
    }

    // Яркая стартовая стрелка направления вперёд
    const arrowBase = 46;
    const arrowTip = 92;
    const arrowHalfW = 28;
    const pTip = world2DToIso(
      {
        x: startNode.center.x + startNode.tangent.x * arrowTip,
        y: startNode.center.y + startNode.tangent.y * arrowTip,
      },
      camera,
      viewportCenter,
      startNode.elevation,
    );
    const pLeft = world2DToIso(
      {
        x: startNode.center.x + startNode.tangent.x * arrowBase - startNode.rightNormal.x * arrowHalfW,
        y: startNode.center.y + startNode.tangent.y * arrowBase - startNode.rightNormal.y * arrowHalfW,
      },
      camera,
      viewportCenter,
      startNode.elevation,
    );
    const pRight = world2DToIso(
      {
        x: startNode.center.x + startNode.tangent.x * arrowBase + startNode.rightNormal.x * arrowHalfW,
        y: startNode.center.y + startNode.tangent.y * arrowBase + startNode.rightNormal.y * arrowHalfW,
      },
      camera,
      viewportCenter,
      startNode.elevation,
    );

    drawPolygon(ctx, [pTip, pLeft, pRight], 'rgba(255, 176, 32, 0.72)', '#1b1610', 1.5);
  }

  /**
   * Рисует металлические решётчатые трамплины со стрелками и видимым наклоном по оси Z,
   * учитывая наклон полотна между началом и концом трамплина.
   */
  private renderRamps(
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
  ): void {
    for (let i = 0; i < this.track.ramps.length; i += 1) {
      const ramp = this.track.ramps[i];
      const ends = this.rampBaseZEnds[i] ?? ([0, 0] as const);
      const midZ = (ends[0] + ends[1]) * 0.5;
      const centerIso = world2DToIso(ramp.pos, camera, viewportCenter, midZ);
      if (!isNearViewport(centerIso, width, height)) {
        continue;
      }
      this.renderSingleRamp(ctx, ramp, ends[0], ends[1], camera, viewportCenter);
    }
  }

  private renderSingleRamp(
    ctx: CanvasRenderingContext2D,
    ramp: TrackRamp,
    baseZBack: number,
    baseZFront: number,
    camera: Vec2,
    viewportCenter: Vec2,
  ): void {
    const cosA = Math.cos(ramp.angle);
    const sinA = Math.sin(ramp.angle);
    const halfL = ramp.length * 0.5;
    const halfW = ramp.width * 0.5;

    const toIso = (lx: number, ly: number, lz: number): Vec2 => {
      const frac = ramp.length > 1e-4 ? (lx + halfL) / ramp.length : 0.5;
      const localBaseZ = baseZBack + (baseZFront - baseZBack) * frac;
      return worldToIso(
        {
          x: ramp.pos.x + lx * cosA - ly * sinA,
          y: ramp.pos.y + lx * sinA + ly * cosA,
          z: localBaseZ + lz,
        },
        camera,
        viewportCenter,
      );
    };

    // Боковые металлические опоры рампы (треугольники подъёма) и задняя стенка,
    // отсортированные по изометрической глубине для корректного отображения при любом угле трамплина
    const toWorld2D = (lx: number, ly: number): Vec2 => ({
      x: ramp.pos.x + lx * cosA - ly * sinA,
      y: ramp.pos.y + lx * sinA + ly * cosA,
    });

    const sideWalls = [
      {
        depth: isoDepth(toWorld2D(halfL, 0)),
        points: [
          toIso(halfL, -halfW, 0),
          toIso(halfL, halfW, 0),
          toIso(halfL, halfW, ramp.height),
          toIso(halfL, -halfW, ramp.height),
        ],
        fill: '#3b3d47',
      },
      {
        depth: isoDepth(toWorld2D(0, -halfW)),
        points: [
          toIso(-halfL, -halfW, 0),
          toIso(halfL, -halfW, 0),
          toIso(halfL, -halfW, ramp.height),
        ],
        fill: '#4a4d59',
      },
      {
        depth: isoDepth(toWorld2D(0, halfW)),
        points: [
          toIso(-halfL, halfW, 0),
          toIso(halfL, halfW, 0),
          toIso(halfL, halfW, ramp.height),
        ],
        fill: '#565a68',
      },
    ];
    sideWalls.sort((a, b) => a.depth - b.depth);
    for (const wall of sideWalls) {
      drawPolygon(ctx, wall.points, wall.fill, '#1a1b20', 1.2);
    }

    // Наклонная металлическая решётка трамплина
    const deck = [
      toIso(-halfL, -halfW, 0),
      toIso(halfL, -halfW, ramp.height),
      toIso(halfL, halfW, ramp.height),
      toIso(-halfL, halfW, 0),
    ];
    drawPolygon(ctx, deck, '#6b707e', '#202229', 1.5);

    // Поперечные металлические рёбра жёсткости
    ctx.strokeStyle = 'rgba(28, 30, 36, 0.55)';
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 5; i += 1) {
      const t = i / 6;
      const lx = -halfL + ramp.length * t;
      const lz = ramp.height * t;
      const p0 = toIso(lx, -halfW + 4, lz + 0.5);
      const p1 = toIso(lx, halfW - 4, lz + 0.5);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // Две яркие оранжево-жёлтые направляющие стрелки-шевроны на трамплине
    for (const frac of [0.32, 0.68]) {
      const cx = -halfL + ramp.length * frac;
      const cz = ramp.height * frac + 1;
      const tip = toIso(cx + 16, 0, cz + (ramp.height * 16) / ramp.length);
      const leftWing = toIso(cx - 10, -halfW * 0.48, Math.max(0, cz - (ramp.height * 10) / ramp.length));
      const rightWing = toIso(cx - 10, halfW * 0.48, Math.max(0, cz - (ramp.height * 10) / ramp.length));
      const notch = toIso(cx - 2, 0, cz);

      drawPolygon(ctx, [tip, leftWing, notch, rightWing], '#ffae19', '#2b1b04', 1);
    }
  }

  /**
   * Добавляет видимые сегменты шипастых отбойников в очередь сортировки по глубине (без аллокации замыканий).
   */
  private collectBarrierSegments(queue: DepthQueueEntry[]): void {
    const count = this.ribbon.length;
    const visible = this.visibleSegmentIndices;

    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      const a = this.ribbon[i];
      const b = this.ribbon[(i + 1) % count];

      for (const side of [-1, 1] as const) {
        const innerA = side < 0 ? a.left : a.right;
        const innerB = side < 0 ? b.left : b.right;
        const outerAX = innerA.x + a.rightNormal.x * side * BARRIER_THICKNESS;
        const outerAY = innerA.y + a.rightNormal.y * side * BARRIER_THICKNESS;
        const outerBX = innerB.x + b.rightNormal.x * side * BARRIER_THICKNESS;
        const outerBY = innerB.y + b.rightNormal.y * side * BARRIER_THICKNESS;

        const midX = (innerA.x + innerB.x + outerAX + outerBX) * 0.25;
        const midY = (innerA.y + innerB.y + outerAY + outerBY) * 0.25;

        queue.push({
          kind: 'barrier',
          depth: midX + midY,
          segmentIndex: i,
          side,
        });
      }
    }
  }

  private renderBarrierSegment(
    ctx: CanvasRenderingContext2D,
    segmentIndex: number,
    side: -1 | 1,
    camera: Vec2,
    viewportCenter: Vec2,
  ): void {
    const count = this.ribbon.length;
    const a = this.ribbon[segmentIndex];
    const b = this.ribbon[(segmentIndex + 1) % count];

    const innerA = side < 0 ? a.left : a.right;
    const innerB = side < 0 ? b.left : b.right;
    const outerA: Vec2 = {
      x: innerA.x + a.rightNormal.x * side * BARRIER_THICKNESS,
      y: innerA.y + a.rightNormal.y * side * BARRIER_THICKNESS,
    };
    const outerB: Vec2 = {
      x: innerB.x + b.rightNormal.x * side * BARRIER_THICKNESS,
      y: innerB.y + b.rightNormal.y * side * BARRIER_THICKNESS,
    };

    const b0 = world2DToIso(innerA, camera, viewportCenter, a.elevation);
    const b1 = world2DToIso(innerB, camera, viewportCenter, b.elevation);
    const t0 = world2DToIso(innerA, camera, viewportCenter, a.elevation + BARRIER_HEIGHT);
    const t1 = world2DToIso(innerB, camera, viewportCenter, b.elevation + BARRIER_HEIGHT);
    const ot0 = world2DToIso(outerA, camera, viewportCenter, a.elevation + BARRIER_HEIGHT);
    const ot1 = world2DToIso(outerB, camera, viewportCenter, b.elevation + BARRIER_HEIGHT);
    const ob0 = world2DToIso(outerA, camera, viewportCenter, a.elevation);
    const ob1 = world2DToIso(outerB, camera, viewportCenter, b.elevation);

    // Внешняя и внутренняя стенки металлического отбойника в правильном порядке глубины
    const innerDepth = (innerA.x + innerB.x + innerA.y + innerB.y) * 0.5;
    const outerDepth = (outerA.x + outerB.x + outerA.y + outerB.y) * 0.5;

    if (outerDepth <= innerDepth) {
      drawPolygon(ctx, [ob0, ob1, ot1, ot0], this.theme.barrierOuter, '#1c181d', 1);
      drawPolygon(ctx, [b0, b1, t1, t0], this.theme.barrierInner, '#1c181d', 1);
    } else {
      drawPolygon(ctx, [b0, b1, t1, t0], this.theme.barrierInner, '#1c181d', 1);
      drawPolygon(ctx, [ob0, ob1, ot1, ot0], this.theme.barrierOuter, '#1c181d', 1);
    }
    // Верхняя грань отбойника с 5-ступенчатой светотенью, подчёркивающей излом бортов на склонах
    const barrierTopColor = this.barrierTopByShade[this.segmentShadeBuckets[segmentIndex] ?? 2];
    drawPolygon(ctx, [t0, t1, ot1, ot0], barrierTopColor, '#221e24', 1);

    // Стальные шипы, направленные внутрь трассы (знаковая деталь Rock n' Roll Racing)
    if (segmentIndex % 2 === 0) {
      const spikeBaseX = (innerA.x + innerB.x) * 0.5;
      const spikeBaseY = (innerA.y + innerB.y) * 0.5;
      const spikeZ = (a.elevation + b.elevation) * 0.5 + BARRIER_HEIGHT * 0.62;
      const spikeTipX = spikeBaseX - a.rightNormal.x * side * 12;
      const spikeTipY = spikeBaseY - a.rightNormal.y * side * 12;

      const baseUp = world2DToIso({ x: spikeBaseX, y: spikeBaseY }, camera, viewportCenter, spikeZ + 4);
      const baseDown = world2DToIso({ x: spikeBaseX, y: spikeBaseY }, camera, viewportCenter, spikeZ - 4);
      const tip = world2DToIso({ x: spikeTipX, y: spikeTipY }, camera, viewportCenter, spikeZ);

      drawPolygon(ctx, [baseUp, tip, baseDown], '#cfd4de', '#2d3038', 0.9);
    }
  }

  /**
   * Добавляет индустриальные пропсы (факелы, бочки, трубы, турели) в очередь глубины (без замыканий).
   */
  private collectProps(
    queue: DepthQueueEntry[],
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
  ): void {
    for (let i = 0; i < this.track.props.length; i += 1) {
      const prop = this.track.props[i];
      const screen = worldToIso(prop.pos, camera, viewportCenter);
      if (!isNearViewport(screen, width, height)) {
        continue;
      }

      queue.push({
        kind: 'prop',
        depth: isoDepth(prop.pos),
        prop,
        screen,
      });
    }
  }

  private renderProp(
    ctx: CanvasRenderingContext2D,
    prop: TrackProp,
    screen: Vec2,
    timeSec: number,
  ): void {
    const s = prop.scale;

    if (prop.kind === 'torch') {
      // Стальная колонна газового факела
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y + 2, 11 * s, 6 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#47424a';
      ctx.strokeStyle = '#1b181d';
      ctx.lineWidth = 1.2;
      ctx.fillRect(screen.x - 5 * s, screen.y - 38 * s, 10 * s, 38 * s);
      ctx.strokeRect(screen.x - 5 * s, screen.y - 38 * s, 10 * s, 38 * s);

      // Чаша горелки
      ctx.fillStyle = '#6e6672';
      ctx.fillRect(screen.x - 9 * s, screen.y - 42 * s, 18 * s, 6 * s);

      // Анимированное пламя
      const phase = timeSec * 11 + prop.pos.x * 0.03;
      const flicker = Math.sin(phase) * 3.5 * s;
      const sway = Math.cos(phase * 0.7) * 2.2 * s;
      const flameBaseY = screen.y - 42 * s;

      // Ореол свечения из кэшированного спрайта (0 createRadialGradient на кадр)
      const glowRadius = 28 * s;
      const glowSprite = getPropGlowSprite('torch');
      if (glowSprite) {
        ctx.drawImage(
          glowSprite,
          screen.x + sway - glowRadius,
          flameBaseY - 12 * s - glowRadius,
          glowRadius * 2,
          glowRadius * 2,
        );
      } else {
        ctx.fillStyle = 'rgba(255, 140, 20, 0.24)';
        ctx.beginPath();
        ctx.arc(screen.x + sway, flameBaseY - 12 * s, glowRadius * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }

      // Внешний язык пламени
      drawPolygon(
        ctx,
        [
          { x: screen.x - 7 * s, y: flameBaseY },
          { x: screen.x + sway, y: flameBaseY - (24 * s + flicker) },
          { x: screen.x + 7 * s, y: flameBaseY },
        ],
        '#ff6a00',
      );
      // Внутреннее яркое ядро
      drawPolygon(
        ctx,
        [
          { x: screen.x - 4 * s, y: flameBaseY },
          { x: screen.x + sway * 0.6, y: flameBaseY - (15 * s + flicker * 0.6) },
          { x: screen.x + 4 * s, y: flameBaseY },
        ],
        '#ffe066',
      );
      return;
    }

    if (prop.kind === 'barrel') {
      // Ржавая индустриальная бочка
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y + 2, 10 * s, 5 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#8d3b24';
      ctx.strokeStyle = '#241410';
      ctx.lineWidth = 1.2;
      ctx.fillRect(screen.x - 8 * s, screen.y - 20 * s, 16 * s, 20 * s);
      ctx.strokeRect(screen.x - 8 * s, screen.y - 20 * s, 16 * s, 20 * s);

      // Предупреждающая жёлтая полоса
      ctx.fillStyle = '#d99b26';
      ctx.fillRect(screen.x - 8 * s, screen.y - 13 * s, 16 * s, 4 * s);

      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y - 20 * s, 8 * s, 4 * s, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#a84a2f';
      ctx.fill();
      ctx.stroke();
      return;
    }

    if (prop.kind === 'pipe') {
      // Вертикальная вытяжная труба завода
      ctx.fillStyle = '#3d454c';
      ctx.strokeStyle = '#171a1d';
      ctx.lineWidth = 1.2;
      ctx.fillRect(screen.x - 7 * s, screen.y - 34 * s, 14 * s, 34 * s);
      ctx.strokeRect(screen.x - 7 * s, screen.y - 34 * s, 14 * s, 34 * s);

      ctx.fillStyle = '#606c75';
      ctx.fillRect(screen.x - 9 * s, screen.y - 36 * s, 18 * s, 5 * s);
      ctx.strokeRect(screen.x - 9 * s, screen.y - 36 * s, 18 * s, 5 * s);
      return;
    }

    if (prop.kind === 'crystal') {
      // Группа из 3 гранёных ледяных кристаллов с холодным пульсирующим свечением (NHO)
      const pulse = 0.72 + Math.sin(timeSec * 3.2 + prop.pos.x * 0.02 + prop.pos.y * 0.02) * 0.28;

      // Тень у основания
      ctx.fillStyle = 'rgba(4, 16, 32, 0.48)';
      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y + 2, 16 * s, 8 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // Мягкое холодное свечение из кэшированного спрайта с пульсацией через globalAlpha
      const glowRadius = 34 * s;
      const glowSprite = getPropGlowSprite('crystal');
      if (glowSprite) {
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * pulse;
        ctx.drawImage(
          glowSprite,
          screen.x - glowRadius,
          screen.y - 22 * s - glowRadius,
          glowRadius * 2,
          glowRadius * 2,
        );
        ctx.globalAlpha = prevAlpha;
      } else {
        ctx.fillStyle = `rgba(125, 211, 252, ${(0.22 * pulse).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y - 22 * s, glowRadius * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }

      // Левый малый кристалл
      drawPolygon(
        ctx,
        [
          { x: screen.x - 12 * s, y: screen.y + 1 * s },
          { x: screen.x - 14 * s, y: screen.y - 17 * s },
          { x: screen.x - 7 * s, y: screen.y - 27 * s },
          { x: screen.x - 3 * s, y: screen.y - 14 * s },
          { x: screen.x - 4 * s, y: screen.y + 1 * s },
        ],
        'rgba(56, 189, 248, 0.78)',
        '#bae6fd',
        1,
      );

      // Правый средний кристалл
      drawPolygon(
        ctx,
        [
          { x: screen.x + 3 * s, y: screen.y + 1 * s },
          { x: screen.x + 5 * s, y: screen.y - 20 * s },
          { x: screen.x + 11 * s, y: screen.y - 31 * s },
          { x: screen.x + 15 * s, y: screen.y - 16 * s },
          { x: screen.x + 11 * s, y: screen.y + 1 * s },
        ],
        'rgba(14, 165, 233, 0.82)',
        '#e0f2fe',
        1,
      );

      // Центральный высокий кристалл (две контрастные грани для объёма)
      drawPolygon(
        ctx,
        [
          { x: screen.x - 7 * s, y: screen.y + 2 * s },
          { x: screen.x - 8 * s, y: screen.y - 26 * s },
          { x: screen.x, y: screen.y - 44 * s },
          { x: screen.x + 1 * s, y: screen.y + 2 * s },
        ],
        'rgba(186, 230, 253, 0.88)',
        '#e0f2fe',
        1.1,
      );
      drawPolygon(
        ctx,
        [
          { x: screen.x, y: screen.y - 44 * s },
          { x: screen.x + 8 * s, y: screen.y - 25 * s },
          { x: screen.x + 6 * s, y: screen.y + 2 * s },
          { x: screen.x + 1 * s, y: screen.y + 2 * s },
        ],
        'rgba(2, 132, 199, 0.86)',
        '#7dd3fc',
        1.1,
      );
      return;
    }

    if (prop.kind === 'spotlight') {
      // Стальная мачта прожектора космодрома с анимированным неоновым лучом (INFERNO)
      const isPurple = Math.abs(Math.round(prop.pos.x + prop.pos.y)) % 2 === 0;
      const beamRgb = isPurple ? '168, 85, 247' : '255, 94, 26';
      const lampColor = isPurple ? '#d8b4fe' : '#fdba74';

      // Тень у основания
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.ellipse(screen.x, screen.y + 2, 12 * s, 6 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // Анимированный качающийся луч света (рисуется от прожектора вверх-вбок)
      const sweep = Math.sin(timeSec * 1.9 + prop.pos.x * 0.015) * 0.55;
      const headX = screen.x;
      const headY = screen.y - 44 * s;
      const beamLen = 92 * s;
      const beamHalfSpread = 22 * s;
      const dirX = Math.sin(sweep);
      const dirY = -Math.cos(sweep);
      const tipX = headX + dirX * beamLen;
      const tipY = headY + dirY * beamLen;
      const perpX = -dirY;
      const perpY = dirX;

      // Двухслойный полупрозрачный конус луча без создания CanvasGradient каждый кадр
      const midX = headX + dirX * (beamLen * 0.52);
      const midY = headY + dirY * (beamLen * 0.52);
      const midHalfSpread = beamHalfSpread * 0.56;

      ctx.beginPath();
      ctx.moveTo(headX - perpX * 4 * s, headY - perpY * 4 * s);
      ctx.lineTo(tipX - perpX * beamHalfSpread, tipY - perpY * beamHalfSpread);
      ctx.lineTo(tipX + perpX * beamHalfSpread, tipY + perpY * beamHalfSpread);
      ctx.lineTo(headX + perpX * 4 * s, headY + perpY * 4 * s);
      ctx.closePath();
      ctx.fillStyle = `rgba(${beamRgb}, 0.16)`;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(headX - perpX * 4 * s, headY - perpY * 4 * s);
      ctx.lineTo(midX - perpX * midHalfSpread, midY - perpY * midHalfSpread);
      ctx.lineTo(midX + perpX * midHalfSpread, midY + perpY * midHalfSpread);
      ctx.lineTo(headX + perpX * 4 * s, headY + perpY * 4 * s);
      ctx.closePath();
      ctx.fillStyle = `rgba(${beamRgb}, 0.28)`;
      ctx.fill();

      // Опора мачты
      ctx.fillStyle = '#2c2740';
      ctx.strokeStyle = '#120f1c';
      ctx.lineWidth = 1.2;
      ctx.fillRect(screen.x - 4 * s, screen.y - 42 * s, 8 * s, 42 * s);
      ctx.strokeRect(screen.x - 4 * s, screen.y - 42 * s, 8 * s, 42 * s);

      // Корпус прожектора и светящаяся лампа
      ctx.fillStyle = '#4c3e6b';
      ctx.fillRect(screen.x - 8 * s, screen.y - 48 * s, 16 * s, 8 * s);
      ctx.strokeRect(screen.x - 8 * s, screen.y - 48 * s, 16 * s, 8 * s);

      ctx.fillStyle = lampColor;
      ctx.beginPath();
      ctx.arc(headX, headY, 4.2 * s, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // Декоративная индустриальная турель/вышка (с тематическим акцентом планеты)
    ctx.fillStyle = '#4e525e';
    ctx.strokeStyle = '#1a1b20';
    ctx.lineWidth = 1.2;
    ctx.fillRect(screen.x - 10 * s, screen.y - 24 * s, 20 * s, 24 * s);
    ctx.strokeRect(screen.x - 10 * s, screen.y - 24 * s, 20 * s, 24 * s);

    ctx.fillStyle = '#7b8091';
    ctx.beginPath();
    ctx.arc(screen.x, screen.y - 26 * s, 8 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = this.theme.propAccentColor;
    ctx.beginPath();
    ctx.arc(screen.x + 2 * s, screen.y - 26 * s, 2.8 * s, 0, Math.PI * 2);
    ctx.fill();
  }
}
