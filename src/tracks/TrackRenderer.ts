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
import {
  ISO_SCALE_X,
  ISO_SCALE_Y,
  ISO_SCALE_Z,
  isoDepth,
  world2DToIso,
  worldToIso,
} from './isoProjection.ts';
import { getPlanetById } from './planets.ts';
import { buildTrackRibbon, projectPointOnTrack, type TrackRibbonNode } from './trackGeometry.ts';

export interface DepthRenderable {
  depth: number;
  draw: () => void;
}

export interface TrackRenderExtras {
  renderGroundLayer?: (
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    minZ?: number,
    maxZ?: number,
  ) => void;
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
  renderAirParticlesFn?: (
    ctx: CanvasRenderingContext2D,
    particles: readonly Particle[],
    camera: Vec2,
    viewportCenter: Vec2,
    minZ?: number,
    maxZ?: number,
  ) => void;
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
const VIEWPORT_MARGIN = 150;
const SEGMENT_CULL_MARGIN = 175;
const SEGMENT_CULL_TOP_MARGIN = 260;
const ENTITY_CULL_MARGIN = 64;
const CREASE_SLOPE_DELTA = 0.065;
const OVERPASS_SHADOW_SHIFT_X = 18;
const OVERPASS_SHADOW_SHIFT_Y = 12;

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

const BARRIER_SPIKE_STEP = 3;
const BARRIER_HEIGHT_PX = BARRIER_HEIGHT * ISO_SCALE_Z;
const DECK_THICKNESS_PX = DECK_THICKNESS * ISO_SCALE_Z;

/**
 * Проверяет, попадает ли экранная точка (x, y) в расширенную область видимости Canvas.
 */
function isNearViewportXY(
  x: number,
  y: number,
  width: number,
  height: number,
  margin = VIEWPORT_MARGIN,
): boolean {
  return x >= -margin && x <= width + margin && y >= -margin && y <= height + margin;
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
  return isNearViewportXY(pt.x, pt.y, width, height, margin);
}

interface ShadowPolyVertex {
  x: number;
  y: number;
  z: number;
}

/**
 * Вычисляет удвоенную ориентированную площадь 2D-многоугольника.
 */
function signedArea2D(poly: readonly Vec2[]): number {
  let area2 = 0;
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  return area2;
}

/**
 * Приводит 2D-многоугольник к единой положительной ориентации (signedArea2D > 0),
 * чтобы алгоритм Сазерленда–Ходжмана и nonzero-заливка работали без самопогашения.
 */
function ensurePositiveWinding(poly: readonly Vec2[]): Vec2[] {
  const copy = poly.map((p) => ({ x: p.x, y: p.y }));
  if (signedArea2D(copy) < 0) {
    copy.reverse();
  }
  return copy;
}

/**
 * Разбивает четырёхугольник на 1 выпуклый многоугольник (или 2 треугольника при невыпуклости).
 */
function toConvexPositivePolys(quad: readonly [Vec2, Vec2, Vec2, Vec2]): Vec2[][] {
  const q = ensurePositiveWinding(quad);
  let isConvex = true;
  for (let i = 0; i < 4; i += 1) {
    const a = q[i];
    const b = q[(i + 1) & 3];
    const c = q[(i + 2) & 3];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross < -1e-4) {
      isConvex = false;
      break;
    }
  }
  if (isConvex && signedArea2D(q) > 1e-2) {
    return [q];
  }

  const tris: Vec2[][] = [];
  const t1 = ensurePositiveWinding([q[0], q[1], q[2]]);
  if (signedArea2D(t1) > 1e-2) {
    tris.push(t1);
  }
  const t2 = ensurePositiveWinding([q[0], q[2], q[3]]);
  if (signedArea2D(t2) > 1e-2) {
    tris.push(t2);
  }
  return tris;
}

/**
 * Геометрическое отсечение 2D-многоугольника subject выпуклым clip (Сазерленд–Ходжман).
 * Позволяет предвычислять точную тень моста на нижнем полотне без аппаратного клиппинга Canvas.
 */
function clipPolygonConvex2D(subject: readonly Vec2[], clip: readonly Vec2[]): Vec2[] {
  let output: Vec2[] = subject.map((p) => ({ x: p.x, y: p.y }));
  const clipCount = clip.length;
  if (clipCount < 3 || output.length < 3) {
    return [];
  }

  for (let c = 0; c < clipCount; c += 1) {
    if (output.length < 3) {
      return [];
    }
    const edgeA = clip[c];
    const edgeB = clip[(c + 1) % clipCount];
    const edgeX = edgeB.x - edgeA.x;
    const edgeY = edgeB.y - edgeA.y;

    const input = output;
    output = [];

    const inCount = input.length;
    for (let i = 0; i < inCount; i += 1) {
      const prev = input[(i + inCount - 1) % inCount];
      const curr = input[i];
      const prevCross = edgeX * (prev.y - edgeA.y) - edgeY * (prev.x - edgeA.x);
      const currCross = edgeX * (curr.y - edgeA.y) - edgeY * (curr.x - edgeA.x);
      const prevInside = prevCross >= -1e-6;
      const currInside = currCross >= -1e-6;

      if (currInside) {
        if (!prevInside) {
          const denom = prevCross - currCross;
          const t = Math.abs(denom) > 1e-9 ? prevCross / denom : 0;
          output.push({
            x: prev.x + (curr.x - prev.x) * t,
            y: prev.y + (curr.y - prev.y) * t,
          });
        }
        output.push(curr);
      } else if (prevInside) {
        const denom = prevCross - currCross;
        const t = Math.abs(denom) > 1e-9 ? prevCross / denom : 0;
        output.push({
          x: prev.x + (curr.x - prev.x) * t,
          y: prev.y + (curr.y - prev.y) * t,
        });
      }
    }
  }

  return output.length >= 3 && Math.abs(signedArea2D(output)) > 1e-2
    ? ensurePositiveWinding(output)
    : [];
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
  // Предвычисленные данные двухслойного рендера для трасс-восьмёрок (Figure-8)
  private readonly hasOverpass: boolean;
  private readonly bridgeDeckThresholdZ: number;
  private readonly isOverpassSegment: Uint8Array;
  private readonly suppressedPillarNodes: Uint8Array;
  private readonly forcedPillarNodes: Uint8Array;
  private readonly overpassPillarFrontMask: Uint8Array;
  private readonly underpassLowerSegments: number[] = [];
  private readonly overpassShadowPolygons: ShadowPolyVertex[][] = [];
  private readonly nodeNearViewport: Uint8Array;
  // 5-ступенчатая светотень склонов (0 = крутой спуск .. 2 = ровный .. 4 = крутой подъём)
  private readonly segmentShadeBuckets: Uint8Array;
  // Линии перегибов на стыке у узла i: 1 = выпуклый гребень, -1 = вогнутая лощина, 0 = нет
  private readonly segmentCreaseType: Int8Array;
  private readonly segmentDepths: Float32Array;
  private readonly segmentNearSide: Int8Array;
  private readonly barrierLeftDepths: Float32Array;
  private readonly barrierRightDepths: Float32Array;
  private readonly barrierLeftOuterCloser: Uint8Array;
  private readonly barrierRightOuterCloser: Uint8Array;
  // Предвычисленные мировые координаты внутренних кромок и внешних граней отбойников
  private readonly worldLeftInnerX: Float32Array;
  private readonly worldLeftInnerY: Float32Array;
  private readonly worldRightInnerX: Float32Array;
  private readonly worldRightInnerY: Float32Array;
  private readonly worldLeftOuterX: Float32Array;
  private readonly worldLeftOuterY: Float32Array;
  private readonly worldRightOuterX: Float32Array;
  private readonly worldRightOuterY: Float32Array;
  // Плоские переиспользуемые буферы экранных координат узлов (0 аллокаций Vec2 на кадр)
  private readonly nodeProjectedFrame: Uint32Array;
  private renderFrameId = 0;
  private readonly nodeLeftX: Float32Array;
  private readonly nodeLeftY: Float32Array;
  private readonly nodeRightX: Float32Array;
  private readonly nodeRightY: Float32Array;
  private readonly nodeCenterX: Float32Array;
  private readonly nodeCenterY: Float32Array;
  private readonly nodeLeftInnerX: Float32Array;
  private readonly nodeLeftInnerY: Float32Array;
  private readonly nodeRightInnerX: Float32Array;
  private readonly nodeRightInnerY: Float32Array;
  private readonly nodeLeftOuterX: Float32Array;
  private readonly nodeLeftOuterY: Float32Array;
  private readonly nodeRightOuterX: Float32Array;
  private readonly nodeRightOuterY: Float32Array;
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
  private readonly visiblePillarIndices: number[] = [];
  private readonly visibleOverpassSegmentIndices: number[] = [];
  private readonly visibleOverpassFrontPillars: number[] = [];
  private readonly asphaltBuckets: number[][] = Array.from({ length: 10 }, () => []);
  private readonly barrierTopBuckets: number[][] = Array.from({ length: 5 }, () => []);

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
    this.barrierLeftDepths = new Float32Array(count);
    this.barrierRightDepths = new Float32Array(count);
    this.barrierLeftOuterCloser = new Uint8Array(count);
    this.barrierRightOuterCloser = new Uint8Array(count);

    this.worldLeftInnerX = new Float32Array(count);
    this.worldLeftInnerY = new Float32Array(count);
    this.worldRightInnerX = new Float32Array(count);
    this.worldRightInnerY = new Float32Array(count);
    this.worldLeftOuterX = new Float32Array(count);
    this.worldLeftOuterY = new Float32Array(count);
    this.worldRightOuterX = new Float32Array(count);
    this.worldRightOuterY = new Float32Array(count);

    this.nodeProjectedFrame = new Uint32Array(count);
    this.nodeNearViewport = new Uint8Array(count);
    this.nodeLeftX = new Float32Array(count);
    this.nodeLeftY = new Float32Array(count);
    this.nodeRightX = new Float32Array(count);
    this.nodeRightY = new Float32Array(count);
    this.nodeCenterX = new Float32Array(count);
    this.nodeCenterY = new Float32Array(count);
    this.nodeLeftInnerX = new Float32Array(count);
    this.nodeLeftInnerY = new Float32Array(count);
    this.nodeRightInnerX = new Float32Array(count);
    this.nodeRightInnerY = new Float32Array(count);
    this.nodeLeftOuterX = new Float32Array(count);
    this.nodeLeftOuterY = new Float32Array(count);
    this.nodeRightOuterX = new Float32Array(count);
    this.nodeRightOuterY = new Float32Array(count);

    for (let i = 0; i < count; i += 1) {
      const node = this.ribbon[i];
      const rnx = node.rightNormal.x;
      const rny = node.rightNormal.y;
      this.worldLeftInnerX[i] = node.left.x + rnx * CURB_WIDTH;
      this.worldLeftInnerY[i] = node.left.y + rny * CURB_WIDTH;
      this.worldRightInnerX[i] = node.right.x - rnx * CURB_WIDTH;
      this.worldRightInnerY[i] = node.right.y - rny * CURB_WIDTH;
      this.worldLeftOuterX[i] = node.left.x - rnx * BARRIER_THICKNESS;
      this.worldLeftOuterY[i] = node.left.y - rny * BARRIER_THICKNESS;
      this.worldRightOuterX[i] = node.right.x + rnx * BARRIER_THICKNESS;
      this.worldRightOuterY[i] = node.right.y + rny * BARRIER_THICKNESS;
    }

    const segmentSlopes = new Float32Array(count);
    const flatDot = LIGHT_DIR_Z;

    for (let i = 0; i < count; i += 1) {
      const nextIdx = (i + 1) % count;
      const a = this.ribbon[i];
      const b = this.ribbon[nextIdx];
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

      // Предвычисление глубины и видимой стороны отбойников (backface culling задней грани)
      const leftInnerDepth = leftDepth;
      const leftOuterDepth =
        (this.worldLeftOuterX[i] +
          this.worldLeftOuterY[i] +
          this.worldLeftOuterX[nextIdx] +
          this.worldLeftOuterY[nextIdx]) *
        0.5;
      this.barrierLeftDepths[i] = (leftInnerDepth + leftOuterDepth) * 0.5;
      this.barrierLeftOuterCloser[i] = leftOuterDepth > leftInnerDepth ? 1 : 0;

      const rightInnerDepth = (a.right.x + a.right.y + b.right.x + b.right.y) * 0.5;
      const rightOuterDepth =
        (this.worldRightOuterX[i] +
          this.worldRightOuterY[i] +
          this.worldRightOuterX[nextIdx] +
          this.worldRightOuterY[nextIdx]) *
        0.5;
      this.barrierRightDepths[i] = (rightInnerDepth + rightOuterDepth) * 0.5;
      this.barrierRightOuterCloser[i] = rightOuterDepth > rightInnerDepth ? 1 : 0;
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

    // Предвычисление слоёв, тени и безопасных опор для трасс-восьмёрок (hasOverpass)
    const spans = track.overpassSpans ?? [];
    this.hasOverpass = track.hasOverpass === true && spans.length > 0 && count >= 3;
    this.isOverpassSegment = new Uint8Array(count);
    this.suppressedPillarNodes = new Uint8Array(count);
    this.forcedPillarNodes = new Uint8Array(count);
    this.overpassPillarFrontMask = new Uint8Array(count);

    let computedThresholdZ = 50;

    if (this.hasOverpass) {
      let minDeckZ = Number.POSITIVE_INFINITY;
      for (const span of spans) {
        if (Number.isFinite(span.deckZ) && span.deckZ < minDeckZ) {
          minDeckZ = span.deckZ;
        }
      }
      if (!Number.isFinite(minDeckZ)) {
        minDeckZ = 90;
      }
      // Порог ровно посередине между нижним проездом (~0) и полотном моста (85..100)
      computedThresholdZ = Math.max(44, Math.min(58, Math.round(minDeckZ * 0.54)));

      // 1. Помечаем все сегменты overpassSpans и связно расширяем на верхнюю часть пандусов (>= thresholdZ)
      for (const span of spans) {
        const s0 = Math.max(0, Math.min(count - 1, span.startIndex));
        const s1 = Math.max(s0, Math.min(count - 1, span.endIndex));
        for (let i = s0; i <= s1; i += 1) {
          this.isOverpassSegment[i] = 1;
        }

        // Связное расширение назад по подъёму до порога bridgeDeckThresholdZ
        let back = (s0 - 1 + count) % count;
        for (let guard = 0; guard < count; guard += 1) {
          if (this.isOverpassSegment[back] === 1) {
            break;
          }
          const next = (back + 1) % count;
          const midElev = (this.ribbon[back].elevation + this.ribbon[next].elevation) * 0.5;
          if (midElev < computedThresholdZ) {
            break;
          }
          this.isOverpassSegment[back] = 1;
          back = (back - 1 + count) % count;
        }

        // Связное расширение вперёд по спуску до порога bridgeDeckThresholdZ
        let fwd = (s1 + 1) % count;
        for (let guard = 0; guard < count; guard += 1) {
          if (this.isOverpassSegment[fwd] === 1) {
            break;
          }
          const next = (fwd + 1) % count;
          const midElev = (this.ribbon[fwd].elevation + this.ribbon[next].elevation) * 0.5;
          if (midElev < computedThresholdZ) {
            break;
          }
          this.isOverpassSegment[fwd] = 1;
          fwd = (fwd + 1) % count;
        }
      }

      // 2. Определяем зону перекрёстка: нижние сегменты под мостом и верхние сегменты, отбрасывающие тень
      const underpassLowerSet = new Set<number>();
      const bridgeShadowSet = new Set<number>();

      for (let i = 0; i < count; i += 1) {
        if (this.isOverpassSegment[i] !== 1) {
          continue;
        }
        const hi = this.ribbon[i];
        for (let j = 0; j < count; j += 1) {
          if (this.isOverpassSegment[j] !== 0) {
            continue;
          }
          const lo = this.ribbon[j];
          const dist = Math.hypot(hi.center.x - lo.center.x, hi.center.y - lo.center.y);
          if (dist <= hi.halfWidth + lo.halfWidth + 140) {
            underpassLowerSet.add(j);
            bridgeShadowSet.add(i);
          }
        }
      }

      // Расширяем наборы на ±2 соседних сегмента для чистого клипа и ровного края тени
      const expandSet = (source: Set<number>, requiredMask: 0 | 1): number[] => {
        const expanded = new Set<number>(source);
        for (const idx of source) {
          for (let d = -2; d <= 2; d += 1) {
            const k = (idx + d + count) % count;
            if (this.isOverpassSegment[k] === requiredMask) {
              expanded.add(k);
            }
          }
        }
        return Array.from(expanded).sort((a, b) => a - b);
      };

      const lowerSegs = expandSet(underpassLowerSet, 0);
      const shadowSegs = expandSet(bridgeShadowSet, 1);
      this.underpassLowerSegments.push(...lowerSegs);

      // Предвычисляем 2D-полигоны пересечения тени верхнего моста с полотном нижней ветки
      // методом Сазерленда–Ходжмана (1 fill на кадр, без аппаратного клиппинга)
      for (let ls = 0; ls < lowerSegs.length; ls += 1) {
        const j = lowerSegs[ls];
        const nextJ = (j + 1) % count;
        const loA = this.ribbon[j];
        const loB = this.ribbon[nextJ];
        const lowerQuad: [Vec2, Vec2, Vec2, Vec2] = [loA.left, loA.right, loB.right, loB.left];
        const loMinX = Math.min(loA.left.x, loA.right.x, loB.right.x, loB.left.x);
        const loMaxX = Math.max(loA.left.x, loA.right.x, loB.right.x, loB.left.x);
        const loMinY = Math.min(loA.left.y, loA.right.y, loB.right.y, loB.left.y);
        const loMaxY = Math.max(loA.left.y, loA.right.y, loB.right.y, loB.left.y);
        const lowerConvexClips = toConvexPositivePolys(lowerQuad);
        if (lowerConvexClips.length === 0) {
          continue;
        }

        const segDx = loB.center.x - loA.center.x;
        const segDy = loB.center.y - loA.center.y;
        const segLenSq = segDx * segDx + segDy * segDy;

        for (let ss = 0; ss < shadowSegs.length; ss += 1) {
          const i = shadowSegs[ss];
          const nextI = (i + 1) % count;

          const p0x = this.worldLeftOuterX[i] + OVERPASS_SHADOW_SHIFT_X;
          const p0y = this.worldLeftOuterY[i] + OVERPASS_SHADOW_SHIFT_Y;
          const p1x = this.worldRightOuterX[i] + OVERPASS_SHADOW_SHIFT_X;
          const p1y = this.worldRightOuterY[i] + OVERPASS_SHADOW_SHIFT_Y;
          const p2x = this.worldRightOuterX[nextI] + OVERPASS_SHADOW_SHIFT_X;
          const p2y = this.worldRightOuterY[nextI] + OVERPASS_SHADOW_SHIFT_Y;
          const p3x = this.worldLeftOuterX[nextI] + OVERPASS_SHADOW_SHIFT_X;
          const p3y = this.worldLeftOuterY[nextI] + OVERPASS_SHADOW_SHIFT_Y;

          // Быстрый AABB-отсев непересекающихся пар сегментов
          if (
            Math.max(p0x, p1x, p2x, p3x) < loMinX ||
            Math.min(p0x, p1x, p2x, p3x) > loMaxX ||
            Math.max(p0y, p1y, p2y, p3y) < loMinY ||
            Math.min(p0y, p1y, p2y, p3y) > loMaxY
          ) {
            continue;
          }

          const bridgePoly = ensurePositiveWinding([
            { x: p0x, y: p0y },
            { x: p1x, y: p1y },
            { x: p2x, y: p2y },
            { x: p3x, y: p3y },
          ]);

          for (let c = 0; c < lowerConvexClips.length; c += 1) {
            const clipped = clipPolygonConvex2D(bridgePoly, lowerConvexClips[c]);
            if (clipped.length < 3) {
              continue;
            }
            const poly3D: ShadowPolyVertex[] = clipped.map((pt) => {
              let t = 0.5;
              if (segLenSq > 1e-6) {
                const rawT = ((pt.x - loA.center.x) * segDx + (pt.y - loA.center.y) * segDy) / segLenSq;
                t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
              }
              return {
                x: pt.x,
                y: pt.y,
                z: loA.elevation + (loB.elevation - loA.elevation) * t,
              };
            });
            this.overpassShadowPolygons.push(poly3D);
          }
        }
      }

      // 3. Подавляем колонны верхнего моста, попадающие на полотно нижней ветки, и ставим крайние опоры
      for (let i = 0; i < count; i += 1) {
        if (this.isOverpassSegment[i] !== 1) {
          continue;
        }
        const node = this.ribbon[i];
        const nearSide = this.segmentNearSide[i];
        const edge = nearSide < 0 ? node.left : node.right;
        const px = edge.x - node.rightNormal.x * nearSide * PILLAR_INSET;
        const py = edge.y - node.rightNormal.y * nearSide * PILLAR_INSET;

        let hitsLowerRoad = false;
        let nearestLowerDistSq = Number.POSITIVE_INFINITY;
        let nearestLowerDepth = 0;

        for (let j = 0; j < count; j += 1) {
          if (this.isOverpassSegment[j] !== 0) {
            continue;
          }
          const lo0 = this.ribbon[j];
          const lo1 = this.ribbon[(j + 1) % count];
          const segX = lo1.center.x - lo0.center.x;
          const segY = lo1.center.y - lo0.center.y;
          const segLenSq = segX * segX + segY * segY;
          let t = 0;
          if (segLenSq > 1e-6) {
            const rawT = ((px - lo0.center.x) * segX + (py - lo0.center.y) * segY) / segLenSq;
            t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
          }
          const cx = lo0.center.x + segX * t;
          const cy = lo0.center.y + segY * t;
          const dx = px - cx;
          const dy = py - cy;
          const distSq = dx * dx + dy * dy;

          if (distSq < nearestLowerDistSq) {
            nearestLowerDistSq = distSq;
            nearestLowerDepth = cx + cy;
          }

          const lowerHalfW = lo0.halfWidth + (lo1.halfWidth - lo0.halfWidth) * t;
          const forbiddenRadius = lowerHalfW + 32;
          if (distSq <= forbiddenRadius * forbiddenRadius) {
            hitsLowerRoad = true;
          }
        }

        if (hitsLowerRoad) {
          this.suppressedPillarNodes[i] = 1;
        } else {
          // Передние опоры (ближе к камере, чем нижняя дорога) рисуются в Проходе 2,
          // задние опоры (дальше от камеры) — в Проходе 1 ДО нижнего полотна
          const pillarDepth = px + py;
          this.overpassPillarFrontMask[i] = pillarDepth > nearestLowerDepth + 8 ? 1 : 0;
        }
      }

      // Принудительно ставим симметричные крайние опоры сразу по краям пролёта над нижней дорогой
      for (let i = 0; i < count; i += 1) {
        if (this.isOverpassSegment[i] !== 1 || this.suppressedPillarNodes[i] === 1) {
          continue;
        }
        const prev = (i - 1 + count) % count;
        const next = (i + 1) % count;
        if (
          (this.isOverpassSegment[prev] === 1 && this.suppressedPillarNodes[prev] === 1) ||
          (this.isOverpassSegment[next] === 1 && this.suppressedPillarNodes[next] === 1)
        ) {
          this.forcedPillarNodes[i] = 1;
        }
      }
    }

    this.bridgeDeckThresholdZ = computedThresholdZ;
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
   * Для трасс-восьмёрок (hasOverpass) использует двухслойный 3D-проход:
   * Слой 1 (нижняя дорога + тень моста + нижние машины) -> Слой 2 (верхний мост + верхние машины).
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

    if (!this.hasOverpass) {
      // Быстрый однослойный путь для обычных кольцевых трасс (без накладных расходов)
      this.renderTrackDeckAndSurface(ctx, camera, viewportCenter, width, height);
      this.renderStartFinishLine(ctx, camera, viewportCenter, width, height);
      this.renderRamps(ctx, camera, viewportCenter, width, height, 'all');

      if (extras?.renderGroundLayer) {
        extras.renderGroundLayer(ctx, camera, viewportCenter);
      }

      this.renderDepthPass(
        ctx,
        this.visibleSegmentIndices,
        'all',
        camera,
        viewportCenter,
        width,
        height,
        timeSec,
        cars,
        renderCarFn,
        extras,
      );
      return;
    }

    // Двухслойный 3D-проход для трасс-восьмёрок (Figure-8) с мостом-эстакадой
    const camX = camera.x;
    const camY = camera.y;
    const vpX = viewportCenter.x;
    const vpY = viewportCenter.y;
    this.collectVisibleSegmentsSplit(camX, camY, vpX, vpY, width, height);

    // Проход 1: нижний уровень полотна, задние опоры, тень моста и все нижние сущности
    this.renderDeckSegmentsBatched(
      ctx,
      this.visibleSegmentIndices,
      this.visiblePillarIndices,
      camX,
      camY,
      vpX,
      vpY,
    );
    this.renderOverpassShadowOnLowerDeck(ctx, camX, camY, vpX, vpY);
    this.renderStartFinishLine(ctx, camera, viewportCenter, width, height);
    this.renderRamps(ctx, camera, viewportCenter, width, height, 'lower');

    if (extras?.renderGroundLayer) {
      extras.renderGroundLayer(
        ctx,
        camera,
        viewportCenter,
        Number.NEGATIVE_INFINITY,
        this.bridgeDeckThresholdZ,
      );
    }

    this.renderDepthPass(
      ctx,
      this.visibleSegmentIndices,
      'lower',
      camera,
      viewportCenter,
      width,
      height,
      timeSec,
      cars,
      renderCarFn,
      extras,
    );

    // Проход 2: верхний мост-эстакада (передние опоры, полотно, шипастые борта и верхние сущности)
    if (
      this.visibleOverpassSegmentIndices.length > 0 ||
      this.visibleOverpassFrontPillars.length > 0
    ) {
      this.renderDeckSegmentsBatched(
        ctx,
        this.visibleOverpassSegmentIndices,
        this.visibleOverpassFrontPillars,
        camX,
        camY,
        vpX,
        vpY,
      );
    }
    this.renderRamps(ctx, camera, viewportCenter, width, height, 'upper');

    if (extras?.renderGroundLayer) {
      extras.renderGroundLayer(
        ctx,
        camera,
        viewportCenter,
        this.bridgeDeckThresholdZ,
        Number.POSITIVE_INFINITY,
      );
    }

    this.renderDepthPass(
      ctx,
      this.visibleOverpassSegmentIndices,
      'upper',
      camera,
      viewportCenter,
      width,
      height,
      timeSec,
      cars,
      renderCarFn,
      extras,
    );
  }

  private matchesLayerZ(z: number, layer: 'all' | 'lower' | 'upper'): boolean {
    if (layer === 'all') {
      return true;
    }
    return layer === 'upper' ? z >= this.bridgeDeckThresholdZ : z < this.bridgeDeckThresholdZ;
  }

  private renderDepthPass(
    ctx: CanvasRenderingContext2D,
    barrierSegments: readonly number[],
    layer: 'all' | 'lower' | 'upper',
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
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
    const queue = this.depthQueue;
    queue.length = 0;

    this.collectBarrierSegments(queue, barrierSegments);
    this.collectProps(queue, camera, viewportCenter, width, height, layer);

    if (extras?.pickups && extras.renderPickupFn) {
      for (let i = 0; i < extras.pickups.length; i += 1) {
        const pickup = extras.pickups[i];
        if (!pickup.active || !this.matchesLayerZ(pickup.groundZ, layer)) {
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
        // Ракета летит на groundZ + 11, поэтому корректируем порог разделения уровней
        const projLayerZ = proj.kind === 'missile' ? proj.pos.z - 8 : proj.pos.z;
        if (!this.matchesLayerZ(projLayerZ, layer)) {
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

    if (extras?.depthItems && layer !== 'upper') {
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
        // Опираемся на car.groundZ: машина, прыгнувшая под мостом, остаётся ПОД мостом
        if (!this.matchesLayerZ(car.groundZ, layer)) {
          continue;
        }
        const altitudeBias = Math.max(0, car.pos.z - car.groundZ) * 0.15;
        queue.push({
          kind: 'car',
          depth: isoDepth(car.pos) + altitudeBias,
          car,
        });
      }
    }

    if (queue.length > 0) {
      queue.sort((a, b) => a.depth - b.depth);

      const renderPickupFn = extras?.renderPickupFn;
      const renderProjectileFn = extras?.renderProjectileFn;

      let qIdx = 0;
      while (qIdx < queue.length) {
        const entry = queue[qIdx];
        if (entry.kind === 'barrier') {
          let runEnd = qIdx + 1;
          while (runEnd < queue.length && queue[runEnd].kind === 'barrier') {
            runEnd += 1;
          }
          this.renderBarrierRun(ctx, queue, qIdx, runEnd, camera, viewportCenter);
          qIdx = runEnd;
          continue;
        }

        switch (entry.kind) {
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
          case 'custom':
            entry.draw();
            break;
        }
        qIdx += 1;
      }
    }

    // Воздушные частицы рисуются единым лёгким проходом после твёрдой геометрии,
    // чтобы не дробить батчи renderBarrierRun на десятки мелких draw calls
    if (extras?.particles && extras.particles.length > 0) {
      const minZ = layer === 'upper' ? this.bridgeDeckThresholdZ : Number.NEGATIVE_INFINITY;
      const maxZ = layer === 'lower' ? this.bridgeDeckThresholdZ : Number.POSITIVE_INFINITY;
      if (extras.renderAirParticlesFn) {
        extras.renderAirParticlesFn(ctx, extras.particles, camera, viewportCenter, minZ, maxZ);
      } else if (extras.renderParticleFn) {
        for (let i = 0; i < extras.particles.length; i += 1) {
          const particle = extras.particles[i];
          if (particle.kind === 'skid' || !this.matchesLayerZ(particle.pos.z, layer)) {
            continue;
          }
          extras.renderParticleFn(ctx, particle, camera, viewportCenter);
        }
      }
    }
  }

  /**
   * Рисует индустриальный фон планеты (кэшированный градиент + строго видимая сетка и трубы под эстакадой).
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

    const floorZ = this.pillarFloorZ;
    const camX = camera.x;
    const camY = camera.y;
    const vpX = viewportCenter.x;
    const vpY = viewportCenter.y;
    const floorOffsetY = vpY - floorZ * ISO_SCALE_Z;

    // Обратная изометрическая проекция 4 углов экрана на плоскость floorZ:
    // u = (sx - vpX) / ISO_SCALE_X = dx - dy, v = (sy - floorOffsetY) / ISO_SCALE_Y = dx + dy
    const uMin = -vpX / ISO_SCALE_X;
    const uMax = (width - vpX) / ISO_SCALE_X;
    const vMin = -floorOffsetY / ISO_SCALE_Y;
    const vMax = (height - floorOffsetY) / ISO_SCALE_Y;

    const pad = 48;
    const worldMinX = camX + (vMin + uMin) * 0.5 - pad;
    const worldMaxX = camX + (vMax + uMax) * 0.5 + pad;
    const worldMinY = camY + (vMin - uMax) * 0.5 - pad;
    const worldMaxY = camY + (vMax - uMin) * 0.5 + pad;

    // Изометрическая сетка металлоконструкций строго в видимой области экрана
    const gridStep = 210;
    const minX = Math.floor(worldMinX / gridStep) * gridStep;
    const maxX = Math.ceil(worldMaxX / gridStep) * gridStep;
    const minY = Math.floor(worldMinY / gridStep) * gridStep;
    const maxY = Math.ceil(worldMaxY / gridStep) * gridStep;

    ctx.strokeStyle = this.theme.gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const dy0 = minY - camY;
    const dy1 = maxY - camY;
    for (let x = minX; x <= maxX; x += gridStep) {
      const dx = x - camX;
      ctx.moveTo(vpX + (dx - dy0) * ISO_SCALE_X, floorOffsetY + (dx + dy0) * ISO_SCALE_Y);
      ctx.lineTo(vpX + (dx - dy1) * ISO_SCALE_X, floorOffsetY + (dx + dy1) * ISO_SCALE_Y);
    }
    const dx0 = minX - camX;
    const dx1 = maxX - camX;
    for (let y = minY; y <= maxY; y += gridStep) {
      const dy = y - camY;
      ctx.moveTo(vpX + (dx0 - dy) * ISO_SCALE_X, floorOffsetY + (dx0 + dy) * ISO_SCALE_Y);
      ctx.lineTo(vpX + (dx1 - dy) * ISO_SCALE_X, floorOffsetY + (dx1 + dy) * ISO_SCALE_Y);
    }
    ctx.stroke();

    // Крупные индустриальные трубопроводы / лавовые каналы глубоко под эстакадой
    const pipeStep = 480;
    const pipeOffsetY = vpY - (floorZ - 14) * ISO_SCALE_Z;
    const pipeVMin = -pipeOffsetY / ISO_SCALE_Y;
    const pipeVMax = (height - pipeOffsetY) / ISO_SCALE_Y;
    const pipeMinX = Math.floor((camX + (pipeVMin + uMin) * 0.5 - pad) / pipeStep) * pipeStep;
    const pipeMaxX = Math.ceil((camX + (pipeVMax + uMax) * 0.5 + pad) / pipeStep) * pipeStep;
    const pipeDy0 = camY + (pipeVMin - uMax) * 0.5 - pad - camY;
    const pipeDy1 = camY + (pipeVMax - uMin) * 0.5 + pad - camY;

    ctx.strokeStyle = this.theme.pipeColor;
    ctx.lineWidth = 8;
    ctx.beginPath();
    for (let x = pipeMinX; x <= pipeMaxX; x += pipeStep) {
      const dx = x - camX;
      ctx.moveTo(vpX + (dx - pipeDy0) * ISO_SCALE_X, pipeOffsetY + (dx + pipeDy0) * ISO_SCALE_Y);
      ctx.lineTo(vpX + (dx - pipeDy1) * ISO_SCALE_X, pipeOffsetY + (dx + pipeDy1) * ISO_SCALE_Y);
    }
    ctx.stroke();
  }

  /**
   * Проецирует все ключевые экранные точки узла idx в плоские Float32Array не более 1 раза за кадр.
   */
  private ensureNodeProjected(
    idx: number,
    camX: number,
    camY: number,
    vpX: number,
    vpY: number,
  ): void {
    if (this.nodeProjectedFrame[idx] === this.renderFrameId) {
      return;
    }
    this.nodeProjectedFrame[idx] = this.renderFrameId;

    const node = this.ribbon[idx];
    const baseY = vpY - node.elevation * ISO_SCALE_Z;

    const cDx = node.center.x - camX;
    const cDy = node.center.y - camY;
    this.nodeCenterX[idx] = vpX + (cDx - cDy) * ISO_SCALE_X;
    this.nodeCenterY[idx] = baseY + (cDx + cDy) * ISO_SCALE_Y;

    const lDx = node.left.x - camX;
    const lDy = node.left.y - camY;
    this.nodeLeftX[idx] = vpX + (lDx - lDy) * ISO_SCALE_X;
    this.nodeLeftY[idx] = baseY + (lDx + lDy) * ISO_SCALE_Y;

    const rDx = node.right.x - camX;
    const rDy = node.right.y - camY;
    this.nodeRightX[idx] = vpX + (rDx - rDy) * ISO_SCALE_X;
    this.nodeRightY[idx] = baseY + (rDx + rDy) * ISO_SCALE_Y;

    const liDx = this.worldLeftInnerX[idx] - camX;
    const liDy = this.worldLeftInnerY[idx] - camY;
    this.nodeLeftInnerX[idx] = vpX + (liDx - liDy) * ISO_SCALE_X;
    this.nodeLeftInnerY[idx] = baseY + (liDx + liDy) * ISO_SCALE_Y;

    const riDx = this.worldRightInnerX[idx] - camX;
    const riDy = this.worldRightInnerY[idx] - camY;
    this.nodeRightInnerX[idx] = vpX + (riDx - riDy) * ISO_SCALE_X;
    this.nodeRightInnerY[idx] = baseY + (riDx + riDy) * ISO_SCALE_Y;

    const loDx = this.worldLeftOuterX[idx] - camX;
    const loDy = this.worldLeftOuterY[idx] - camY;
    this.nodeLeftOuterX[idx] = vpX + (loDx - loDy) * ISO_SCALE_X;
    this.nodeLeftOuterY[idx] = baseY + (loDx + loDy) * ISO_SCALE_Y;

    const roDx = this.worldRightOuterX[idx] - camX;
    const roDy = this.worldRightOuterY[idx] - camY;
    this.nodeRightOuterX[idx] = vpX + (roDx - roDy) * ISO_SCALE_X;
    this.nodeRightOuterY[idx] = baseY + (roDx + roDy) * ISO_SCALE_Y;
  }

  /**
   * Рисует массивную цилиндрическую колонну-опору под ближним краем эстакады
   * с использованием кэшированного offscreen-спрайта (1 drawImage на опору, 0 аллокаций Vec2).
   */
  private drawSupportPillar(
    ctx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement | null,
    node: TrackRibbonNode,
    nearSide: number,
    camX: number,
    camY: number,
    vpX: number,
    vpY: number,
  ): void {
    const edge = nearSide < 0 ? node.left : node.right;
    // Смещаем ось колонны чуть внутрь от кромки, чтобы опора надёжно подпирала плиту снизу
    const px = edge.x - node.rightNormal.x * nearSide * PILLAR_INSET;
    const py = edge.y - node.rightNormal.y * nearSide * PILLAR_INSET;

    const topZ = node.elevation - DECK_THICKNESS * 0.55;
    const drawH = (topZ - this.pillarFloorZ) * ISO_SCALE_Z;
    if (drawH <= 4) {
      return;
    }

    const dx = px - camX;
    const dy = py - camY;
    const topScreenX = vpX + (dx - dy) * ISO_SCALE_X;
    const topScreenY = vpY + (dx + dy) * ISO_SCALE_Y - topZ * ISO_SCALE_Z;
    const drawX = topScreenX - PILLAR_DRAW_WIDTH * 0.5;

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
        topScreenY,
        PILLAR_DRAW_WIDTH,
        drawH,
      );
      return;
    }

    // Fallback без offscreen-спрайта: 3-полосная цилиндрическая заливка
    ctx.fillStyle = this.theme.deckSideFill;
    ctx.fillRect(drawX, topScreenY, PILLAR_DRAW_WIDTH, drawH);
    ctx.fillStyle = this.deckRimHighlight;
    ctx.fillRect(drawX + 5, topScreenY, 7, drawH);
    ctx.strokeStyle = this.theme.deckSideStroke;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(drawX, topScreenY, PILLAR_DRAW_WIDTH, drawH);
  }

  /**
   * Точный frustum culling сегмента трассы: проверяет попадание center, left или right узла
   * в расширенный viewport (отступ 175 px по бокам/снизу и 260 px сверху для колонн-опор),
   * исключая «моргание» краёв широких полотен и внезапное всплывание опор у границ экрана.
   */
  private isSegmentNodeNearViewport(
    node: TrackRibbonNode,
    camX: number,
    camY: number,
    vpX: number,
    vpY: number,
    width: number,
    height: number,
  ): boolean {
    const baseY = vpY - node.elevation * ISO_SCALE_Z;
    const cdx = node.center.x - camX;
    const cdy = node.center.y - camY;
    const cx = vpX + (cdx - cdy) * ISO_SCALE_X;
    const cy = baseY + (cdx + cdy) * ISO_SCALE_Y;

    const minX = -SEGMENT_CULL_MARGIN;
    const maxX = width + SEGMENT_CULL_MARGIN;
    const minY = -SEGMENT_CULL_TOP_MARGIN;
    const maxY = height + SEGMENT_CULL_MARGIN;

    if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) {
      return true;
    }

    // Быстрый отсев сегментов, чей центр слишком далеко, чтобы даже края left/right достали до экрана
    if (cx < minX - 200 || cx > maxX + 200 || cy < minY - 130 || cy > maxY + 130) {
      return false;
    }

    const ldx = node.left.x - camX;
    const ldy = node.left.y - camY;
    const lx = vpX + (ldx - ldy) * ISO_SCALE_X;
    const ly = baseY + (ldx + ldy) * ISO_SCALE_Y;
    if (lx >= minX && lx <= maxX && ly >= minY && ly <= maxY) {
      return true;
    }

    const rdx = node.right.x - camX;
    const rdy = node.right.y - camY;
    const rx = vpX + (rdx - rdy) * ISO_SCALE_X;
    const ry = baseY + (rdx + rdy) * ISO_SCALE_Y;
    return rx >= minX && rx <= maxX && ry >= minY && ry <= maxY;
  }

  /**
   * Для трасс-восьмёрок (hasOverpass) за один проход собирает видимые сегменты и опоры,
   * разделяя их на нижний уровень и верхний мост-эстакаду, и проецирует узлы 1 раз за кадр.
   */
  private collectVisibleSegmentsSplit(
    camX: number,
    camY: number,
    vpX: number,
    vpY: number,
    width: number,
    height: number,
  ): void {
    const count = this.ribbon.length;
    this.renderFrameId += 1;
    if (this.renderFrameId >= 0xfffffffe) {
      this.nodeProjectedFrame.fill(0);
      this.renderFrameId = 1;
    }

    const lowerSegs = this.visibleSegmentIndices;
    const lowerPillars = this.visiblePillarIndices;
    const upperSegs = this.visibleOverpassSegmentIndices;
    const upperFrontPillars = this.visibleOverpassFrontPillars;
    lowerSegs.length = 0;
    lowerPillars.length = 0;
    upperSegs.length = 0;
    upperFrontPillars.length = 0;

    if (count < 2) {
      return;
    }

    const nodeNear = this.nodeNearViewport;
    for (let i = 0; i < count; i += 1) {
      nodeNear[i] = this.isSegmentNodeNearViewport(
        this.ribbon[i],
        camX,
        camY,
        vpX,
        vpY,
        width,
        height,
      )
        ? 1
        : 0;
    }

    for (let i = 0; i < count; i += 1) {
      const next = i + 1 < count ? i + 1 : 0;
      if (nodeNear[i] === 0 && nodeNear[next] === 0) {
        continue;
      }

      this.ensureNodeProjected(i, camX, camY, vpX, vpY);
      this.ensureNodeProjected(next, camX, camY, vpX, vpY);

      if (this.isOverpassSegment[i] === 1) {
        upperSegs.push(i);
        const wantPillar =
          this.suppressedPillarNodes[i] === 0 &&
          (i % PILLAR_NODE_STEP === 0 || this.forcedPillarNodes[i] === 1);
        if (wantPillar) {
          if (this.overpassPillarFrontMask[i] === 1) {
            upperFrontPillars.push(i);
          } else {
            // Задние опоры моста рисуются до нижнего полотна для честной 3D-окклюзии
            lowerPillars.push(i);
          }
        }
      } else {
        lowerSegs.push(i);
        if (i % PILLAR_NODE_STEP === 0) {
          lowerPillars.push(i);
        }
      }
    }
  }

  /**
   * Рисует полупрозрачную тёмную тень верхнего моста строго поверх нижнего асфальта
   * по предвычисленным 2D-полигонам пересечения за 1 draw call (без клиппинга и save/restore).
   */
  private renderOverpassShadowOnLowerDeck(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    vpX: number,
    vpY: number,
  ): void {
    const lowerSegs = this.underpassLowerSegments;
    const polys = this.overpassShadowPolygons;
    if (lowerSegs.length === 0 || polys.length === 0) {
      return;
    }

    const frameId = this.renderFrameId;
    let hasVisibleLower = false;
    for (let k = 0; k < lowerSegs.length; k += 1) {
      const idx = lowerSegs[k];
      if (this.nodeProjectedFrame[idx] === frameId) {
        hasVisibleLower = true;
        break;
      }
    }
    if (!hasVisibleLower) {
      return;
    }

    ctx.beginPath();
    for (let p = 0; p < polys.length; p += 1) {
      const poly = polys[p];
      const v0 = poly[0];
      const dx0 = v0.x - camX;
      const dy0 = v0.y - camY;
      ctx.moveTo(
        vpX + (dx0 - dy0) * ISO_SCALE_X,
        vpY + (dx0 + dy0) * ISO_SCALE_Y - v0.z * ISO_SCALE_Z,
      );
      for (let k = 1; k < poly.length; k += 1) {
        const vk = poly[k];
        const dx = vk.x - camX;
        const dy = vk.y - camY;
        ctx.lineTo(
          vpX + (dx - dy) * ISO_SCALE_X,
          vpY + (dx + dy) * ISO_SCALE_Y - vk.z * ISO_SCALE_Z,
        );
      }
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
    ctx.fill();
  }

  /**
   * Рисует объёмную эстакаду батчами (~30 draw calls вместо >500) с сохранением
   * цилиндрических колонн-опор, толстого торца плиты, 5-ступенчатой светотени асфальта,
   * кромок безопасности, осевой разметки и контрастных линий рёбер на перегибах.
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

    const camX = camera.x;
    const camY = camera.y;
    const vpX = viewportCenter.x;
    const vpY = viewportCenter.y;

    this.renderFrameId += 1;
    if (this.renderFrameId >= 0xfffffffe) {
      this.nodeProjectedFrame.fill(0);
      this.renderFrameId = 1;
    }

    // 0. Собираем видимые сегменты и проецируем их узлы ровно 1 раз в плоские Float32Array
    const visible = this.visibleSegmentIndices;
    const pillars = this.visiblePillarIndices;
    visible.length = 0;
    pillars.length = 0;

    const nodeNear = this.nodeNearViewport;
    for (let i = 0; i < count; i += 1) {
      nodeNear[i] = this.isSegmentNodeNearViewport(
        this.ribbon[i],
        camX,
        camY,
        vpX,
        vpY,
        width,
        height,
      )
        ? 1
        : 0;
    }

    for (let i = 0; i < count; i += 1) {
      const next = i + 1 < count ? i + 1 : 0;
      if (nodeNear[i] === 1 || nodeNear[next] === 1) {
        visible.push(i);
        if (i % PILLAR_NODE_STEP === 0) {
          pillars.push(i);
        }
        this.ensureNodeProjected(i, camX, camY, vpX, vpY);
        this.ensureNodeProjected(next, camX, camY, vpX, vpY);
      }
    }

    this.renderDeckSegmentsBatched(ctx, visible, pillars, camX, camY, vpX, vpY);
  }

  /**
   * Рисует произвольный набор видимых сегментов полотна и опор батчами (единый движок для 1- и 2-слойного рендера).
   */
  private renderDeckSegmentsBatched(
    ctx: CanvasRenderingContext2D,
    visible: readonly number[],
    pillars: number[],
    camX: number,
    camY: number,
    vpX: number,
    vpY: number,
  ): void {
    const count = this.ribbon.length;
    if (visible.length === 0 && pillars.length === 0) {
      return;
    }

    // Шаг 1. Колонны-опоры под эстакадой: сортируем только ~15-25 видимых опор по глубине
    const depths = this.segmentDepths;
    if (pillars.length > 1) {
      pillars.sort((idxA, idxB) => depths[idxA] - depths[idxB]);
    }
    const pillarSprite = this.getPillarSprite();
    for (let p = 0; p < pillars.length; p += 1) {
      const idx = pillars[p];
      this.drawSupportPillar(
        ctx,
        pillarSprite,
        this.ribbon[idx],
        this.segmentNearSide[idx],
        camX,
        camY,
        vpX,
        vpY,
      );
    }

    if (visible.length === 0) {
      return;
    }

    const leftX = this.nodeLeftX;
    const leftY = this.nodeLeftY;
    const rightX = this.nodeRightX;
    const rightY = this.nodeRightY;
    const leftInnerX = this.nodeLeftInnerX;
    const leftInnerY = this.nodeLeftInnerY;
    const rightInnerX = this.nodeRightInnerX;
    const rightInnerY = this.nodeRightInnerY;
    const centerX = this.nodeCenterX;
    const centerY = this.nodeCenterY;

    // Шаг 2. Боковой торец плиты эстакады (1 fill + 1 stroke) + верхняя металлическая кайма (1 stroke)
    ctx.beginPath();
    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      const next = i + 1 < count ? i + 1 : 0;
      const nearSide = this.segmentNearSide[i];
      const ax = nearSide < 0 ? leftX[i] : rightX[i];
      const ay = nearSide < 0 ? leftY[i] : rightY[i];
      const bx = nearSide < 0 ? leftX[next] : rightX[next];
      const by = nearSide < 0 ? leftY[next] : rightY[next];
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx, by + DECK_THICKNESS_PX);
      ctx.lineTo(ax, ay + DECK_THICKNESS_PX);
      ctx.closePath();
    }
    ctx.fillStyle = this.deckNearFill;
    ctx.fill();
    ctx.strokeStyle = this.theme.deckSideStroke;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.beginPath();
    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      const next = i + 1 < count ? i + 1 : 0;
      const nearSide = this.segmentNearSide[i];
      const ax = nearSide < 0 ? leftX[i] : rightX[i];
      const ay = nearSide < 0 ? leftY[i] : rightY[i];
      const bx = nearSide < 0 ? leftX[next] : rightX[next];
      const by = nearSide < 0 ? leftY[next] : rightY[next];
      ctx.moveTo(ax, ay + 2);
      ctx.lineTo(bx, by + 2);
    }
    ctx.strokeStyle = this.deckRimHighlight;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Шаг 3. Асфальт с 5-ступенчатой светотенью: без двойного overdraw подслоя asphaltStroke;
    // минимальное перекрытие передней кромки (~0.8% ≈ 0.3 px) закрывает AA-щели без наползания на соседний оттенок
    for (let b = 0; b < 10; b += 1) {
      this.asphaltBuckets[b].length = 0;
    }

    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      const shadeBucket = this.segmentShadeBuckets[i];
      this.asphaltBuckets[shadeBucket * 2 + (i & 1)].push(i);
    }

    const seamOverlap = 0.008;
    for (let shade = 0; shade < 5; shade += 1) {
      for (let parity = 0; parity < 2; parity += 1) {
        const bucket = this.asphaltBuckets[shade * 2 + parity];
        if (bucket.length === 0) {
          continue;
        }
        ctx.beginPath();
        for (let k = 0; k < bucket.length; k += 1) {
          const i = bucket[k];
          const next = i + 1 < count ? i + 1 : 0;
          const lx0 = leftX[i];
          const ly0 = leftY[i];
          const rx0 = rightX[i];
          const ry0 = rightY[i];
          const lx1 = leftX[next];
          const ly1 = leftY[next];
          const rx1 = rightX[next];
          const ry1 = rightY[next];

          ctx.moveTo(lx0, ly0);
          ctx.lineTo(rx0, ry0);
          ctx.lineTo(rx1 + (rx1 - rx0) * seamOverlap, ry1 + (ry1 - ry0) * seamOverlap);
          ctx.lineTo(lx1 + (lx1 - lx0) * seamOverlap, ly1 + (ly1 - ly0) * seamOverlap);
          ctx.closePath();
        }
        ctx.fillStyle = this.asphaltByShade[shade][parity];
        ctx.fill();
      }
    }

    // Шаг 4. Кромки безопасности: 2 батча (curbAccent для чётных и curbDark для нечётных)
    for (let parity = 0; parity < 2; parity += 1) {
      let hasAny = false;
      ctx.beginPath();
      for (let v = 0; v < visible.length; v += 1) {
        const i = visible[v];
        if ((i & 1) !== parity) {
          continue;
        }
        hasAny = true;
        const next = i + 1 < count ? i + 1 : 0;

        ctx.moveTo(leftX[i], leftY[i]);
        ctx.lineTo(leftInnerX[i], leftInnerY[i]);
        ctx.lineTo(leftInnerX[next], leftInnerY[next]);
        ctx.lineTo(leftX[next], leftY[next]);
        ctx.closePath();

        ctx.moveTo(rightInnerX[i], rightInnerY[i]);
        ctx.lineTo(rightX[i], rightY[i]);
        ctx.lineTo(rightX[next], rightY[next]);
        ctx.lineTo(rightInnerX[next], rightInnerY[next]);
        ctx.closePath();
      }
      if (hasAny) {
        ctx.fillStyle = parity === 0 ? this.theme.curbAccent : this.theme.curbDark;
        ctx.fill();
      }
    }

    // Шаг 5. Прерывистая центральная разметка (1 батч) + линии перегибов гребней/лощин (до 2 батчей)
    let hasDashes = false;
    ctx.beginPath();
    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      if (i % 3 !== 0) {
        continue;
      }
      hasDashes = true;
      const next = i + 1 < count ? i + 1 : 0;
      ctx.moveTo(centerX[i], centerY[i]);
      ctx.lineTo(centerX[next], centerY[next]);
    }
    if (hasDashes) {
      ctx.strokeStyle = this.theme.centerLineColor;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    let hasRidgeCrease = false;
    let hasValleyCrease = false;
    for (let v = 0; v < visible.length; v += 1) {
      const crease = this.segmentCreaseType[visible[v]];
      if (crease > 0) {
        hasRidgeCrease = true;
      } else if (crease < 0) {
        hasValleyCrease = true;
      }
    }

    if (hasRidgeCrease) {
      ctx.beginPath();
      for (let v = 0; v < visible.length; v += 1) {
        const i = visible[v];
        if (this.segmentCreaseType[i] > 0) {
          ctx.moveTo(leftX[i], leftY[i]);
          ctx.lineTo(rightX[i], rightY[i]);
        }
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.30)';
      ctx.lineWidth = 2.0;
      ctx.stroke();
    }

    if (hasValleyCrease) {
      ctx.beginPath();
      for (let v = 0; v < visible.length; v += 1) {
        const i = visible[v];
        if (this.segmentCreaseType[i] < 0) {
          ctx.moveTo(leftX[i], leftY[i]);
          ctx.lineTo(rightX[i], rightY[i]);
        }
      }
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.lineWidth = 2.2;
      ctx.stroke();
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
    const camX = camera.x;
    const camY = camera.y;
    const vpX = viewportCenter.x;
    const baseY = viewportCenter.y - startNode.elevation * ISO_SCALE_Z;
    const scx = startNode.center.x - camX;
    const scy = startNode.center.y - camY;
    const tx = startNode.tangent.x;
    const ty = startNode.tangent.y;
    const rx = startNode.rightNormal.x;
    const ry = startNode.rightNormal.y;

    // Батчинг клетчатой линии старта: 2 draw calls (белые и чёрные клетки) вместо 20
    for (let parity = 0; parity < 2; parity += 1) {
      ctx.beginPath();
      for (let r = 0; r < rows; r += 1) {
        const f0 = (r - 1) * cellLength;
        const f1 = f0 + cellLength;
        for (let c = 0; c < cols; c += 1) {
          if (((r + c) & 1) !== parity) {
            continue;
          }
          const s0 = -usableHalfWidth + c * cellWidth;
          const s1 = s0 + cellWidth;

          const x00 = scx + tx * f0 + rx * s0;
          const y00 = scy + ty * f0 + ry * s0;
          const x10 = scx + tx * f1 + rx * s0;
          const y10 = scy + ty * f1 + ry * s0;
          const x11 = scx + tx * f1 + rx * s1;
          const y11 = scy + ty * f1 + ry * s1;
          const x01 = scx + tx * f0 + rx * s1;
          const y01 = scy + ty * f0 + ry * s1;

          ctx.moveTo(vpX + (x00 - y00) * ISO_SCALE_X, baseY + (x00 + y00) * ISO_SCALE_Y);
          ctx.lineTo(vpX + (x10 - y10) * ISO_SCALE_X, baseY + (x10 + y10) * ISO_SCALE_Y);
          ctx.lineTo(vpX + (x11 - y11) * ISO_SCALE_X, baseY + (x11 + y11) * ISO_SCALE_Y);
          ctx.lineTo(vpX + (x01 - y01) * ISO_SCALE_X, baseY + (x01 + y01) * ISO_SCALE_Y);
          ctx.closePath();
        }
      }
      ctx.fillStyle = parity === 0 ? '#f1f2f6' : '#16161b';
      ctx.fill();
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
    layer: 'all' | 'lower' | 'upper' = 'all',
  ): void {
    for (let i = 0; i < this.track.ramps.length; i += 1) {
      const ramp = this.track.ramps[i];
      const ends = this.rampBaseZEnds[i] ?? ([0, 0] as const);
      const midZ = (ends[0] + ends[1]) * 0.5;
      if (!this.matchesLayerZ(midZ, layer)) {
        continue;
      }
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
    const camX = camera.x;
    const camY = camera.y;
    const vpX = viewportCenter.x;
    const vpY = viewportCenter.y;

    // 6 опорных вершин трамплина без замыканий и временных Vec2
    const cx = ramp.pos.x - camX;
    const cy = ramp.pos.y - camY;
    const fwdX = halfL * cosA;
    const fwdY = halfL * sinA;
    const sideX = -halfW * sinA;
    const sideY = halfW * cosA;

    const backBaseY = vpY - baseZBack * ISO_SCALE_Z;
    const frontBaseY = vpY - baseZFront * ISO_SCALE_Z;
    const heightPx = ramp.height * ISO_SCALE_Z;

    // Задние углы у основания полотна (-halfL, ±halfW)
    const blDx = cx - fwdX - sideX;
    const blDy = cy - fwdY - sideY;
    const blX = vpX + (blDx - blDy) * ISO_SCALE_X;
    const blY = backBaseY + (blDx + blDy) * ISO_SCALE_Y;

    const brDx = cx - fwdX + sideX;
    const brDy = cy - fwdY + sideY;
    const brX = vpX + (brDx - brDy) * ISO_SCALE_X;
    const brY = backBaseY + (brDx + brDy) * ISO_SCALE_Y;

    // Передние углы у основания (+halfL, ±halfW) и на вершине вылета (+ramp.height)
    const flDx = cx + fwdX - sideX;
    const flDy = cy + fwdY - sideY;
    const fl0X = vpX + (flDx - flDy) * ISO_SCALE_X;
    const fl0Y = frontBaseY + (flDx + flDy) * ISO_SCALE_Y;
    const fl1Y = fl0Y - heightPx;

    const frDx = cx + fwdX + sideX;
    const frDy = cy + fwdY + sideY;
    const fr0X = vpX + (frDx - frDy) * ISO_SCALE_X;
    const fr0Y = frontBaseY + (frDx + frDy) * ISO_SCALE_Y;
    const fr1Y = fr0Y - heightPx;

    // Backface culling вертикальных стенок клина по направлению к камере CAM_DIR = (1, 1):
    // рисуем только 1–2 обращённые к камере стенки вместо 3 с сортировкой
    ctx.strokeStyle = '#1a1b20';
    ctx.lineWidth = 1.2;

    if (cosA + sinA > 0) {
      // Передняя (вылетная) стенка: нормаль (cosA, sinA)
      ctx.beginPath();
      ctx.moveTo(fl0X, fl0Y);
      ctx.lineTo(fr0X, fr0Y);
      ctx.lineTo(fr0X, fr1Y);
      ctx.lineTo(fl0X, fl1Y);
      ctx.closePath();
      ctx.fillStyle = '#3b3d47';
      ctx.fill();
      ctx.stroke();
    }

    if (sinA - cosA > 0) {
      // Левая боковая треугольная опора: нормаль (sinA, -cosA)
      ctx.beginPath();
      ctx.moveTo(blX, blY);
      ctx.lineTo(fl0X, fl0Y);
      ctx.lineTo(fl0X, fl1Y);
      ctx.closePath();
      ctx.fillStyle = '#4a4d59';
      ctx.fill();
      ctx.stroke();
    } else if (cosA - sinA > 0) {
      // Правая боковая треугольная опора: нормаль (-sinA, cosA)
      ctx.beginPath();
      ctx.moveTo(brX, brY);
      ctx.lineTo(fr0X, fr0Y);
      ctx.lineTo(fr0X, fr1Y);
      ctx.closePath();
      ctx.fillStyle = '#565a68';
      ctx.fill();
      ctx.stroke();
    }

    // Наклонная металлическая решётка трамплина (аффинный базис l = вдоль подъёма, w = поперёк)
    ctx.beginPath();
    ctx.moveTo(blX, blY);
    ctx.lineTo(fl0X, fl1Y);
    ctx.lineTo(fr0X, fr1Y);
    ctx.lineTo(brX, brY);
    ctx.closePath();
    ctx.fillStyle = '#6b707e';
    ctx.fill();
    ctx.strokeStyle = '#202229';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const lVecX = fl0X - blX;
    const lVecY = fl1Y - blY;
    const wVecX = brX - blX;
    const wVecY = brY - blY;

    // 5 поперечных металлических рёбер жёсткости — единым батчем (1 beginPath + 1 stroke)
    const ribInsetFrac = ramp.width > 1e-4 ? 4 / ramp.width : 0.05;
    const ribLiftY = 0.5 * ISO_SCALE_Z;
    ctx.beginPath();
    for (let i = 1; i <= 5; i += 1) {
      const t = i / 6;
      const baseX = blX + lVecX * t;
      const baseY = blY + lVecY * t - ribLiftY;
      ctx.moveTo(baseX + wVecX * ribInsetFrac, baseY + wVecY * ribInsetFrac);
      ctx.lineTo(baseX + wVecX * (1 - ribInsetFrac), baseY + wVecY * (1 - ribInsetFrac));
    }
    ctx.strokeStyle = 'rgba(28, 30, 36, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Две оранжево-жёлтые направляющие стрелки-шевроны — единым батчем (1 fill + 1 stroke)
    const invLen = ramp.length > 1e-4 ? 1 / ramp.length : 0.01;
    const dtTip = 16 * invLen;
    const dtWing = 10 * invLen;
    const dtNotch = 2 * invLen;
    const chevronLiftY = 1.0 * ISO_SCALE_Z;
    const leftWingS = 0.5 - 0.24;
    const rightWingS = 0.5 + 0.24;

    ctx.beginPath();
    for (let c = 0; c < 2; c += 1) {
      const frac = c === 0 ? 0.32 : 0.68;
      const tTip = frac + dtTip;
      const tWing = Math.max(0, frac - dtWing);
      const tNotch = Math.max(0, frac - dtNotch);

      const tipX = blX + lVecX * tTip + wVecX * 0.5;
      const tipY = blY + lVecY * tTip + wVecY * 0.5 - chevronLiftY;
      const lwX = blX + lVecX * tWing + wVecX * leftWingS;
      const lwY = blY + lVecY * tWing + wVecY * leftWingS - chevronLiftY;
      const notchX = blX + lVecX * tNotch + wVecX * 0.5;
      const notchY = blY + lVecY * tNotch + wVecY * 0.5 - chevronLiftY;
      const rwX = blX + lVecX * tWing + wVecX * rightWingS;
      const rwY = blY + lVecY * tWing + wVecY * rightWingS - chevronLiftY;

      ctx.moveTo(tipX, tipY);
      ctx.lineTo(lwX, lwY);
      ctx.lineTo(notchX, notchY);
      ctx.lineTo(rwX, rwY);
      ctx.closePath();
    }
    ctx.fillStyle = '#ffae19';
    ctx.fill();
    ctx.strokeStyle = '#2b1b04';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /**
   * Добавляет видимые сегменты шипастых отбойников в очередь сортировки по глубине
   * с предвычисленными значениями глубины (без повторной геометрии на кадр).
   */
  private collectBarrierSegments(
    queue: DepthQueueEntry[],
    visible: readonly number[],
  ): void {
    const leftDepths = this.barrierLeftDepths;
    const rightDepths = this.barrierRightDepths;

    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      queue.push({
        kind: 'barrier',
        depth: leftDepths[i],
        segmentIndex: i,
        side: -1,
      });
      queue.push({
        kind: 'barrier',
        depth: rightDepths[i],
        segmentIndex: i,
        side: 1,
      });
    }
  }

  /**
   * Батчит подряд идущую в отсортированной очереди глубины серию отбойников [start..end):
   * - отсекает невидимую заднюю вертикальную грань (backface culling по outerCloser);
   * - объединяет видимые стенки (inner / outer), верхние грани по оттенкам светотени и шипы (шаг 3).
   */
  private renderBarrierRun(
    ctx: CanvasRenderingContext2D,
    queue: readonly DepthQueueEntry[],
    start: number,
    end: number,
    camera: Vec2,
    viewportCenter: Vec2,
  ): void {
    const count = this.ribbon.length;
    const camX = camera.x;
    const camY = camera.y;
    const vpX = viewportCenter.x;
    const vpY = viewportCenter.y;

    const leftX = this.nodeLeftX;
    const leftY = this.nodeLeftY;
    const rightX = this.nodeRightX;
    const rightY = this.nodeRightY;
    const leftOuterX = this.nodeLeftOuterX;
    const leftOuterY = this.nodeLeftOuterY;
    const rightOuterX = this.nodeRightOuterX;
    const rightOuterY = this.nodeRightOuterY;

    for (let s = 0; s < 5; s += 1) {
      this.barrierTopBuckets[s].length = 0;
    }

    let hasInnerWall = false;
    let hasOuterWall = false;
    let hasSpikes = false;

    for (let q = start; q < end; q += 1) {
      const entry = queue[q];
      if (entry.kind !== 'barrier') {
        continue;
      }
      const i = entry.segmentIndex;
      const next = i + 1 < count ? i + 1 : 0;
      this.ensureNodeProjected(i, camX, camY, vpX, vpY);
      this.ensureNodeProjected(next, camX, camY, vpX, vpY);

      const outerCloser =
        entry.side < 0 ? this.barrierLeftOuterCloser[i] : this.barrierRightOuterCloser[i];
      if (outerCloser === 0) {
        hasInnerWall = true;
      } else {
        hasOuterWall = true;
      }

      const shade = this.segmentShadeBuckets[i] ?? 2;
      this.barrierTopBuckets[shade].push(q);

      if (i % BARRIER_SPIKE_STEP === 0) {
        hasSpikes = true;
      }
    }

    ctx.lineWidth = 1;

    // 1. Внутренние стенки дальних отбойников (видимы только при outerDepth <= innerDepth)
    if (hasInnerWall) {
      ctx.beginPath();
      for (let q = start; q < end; q += 1) {
        const entry = queue[q];
        if (entry.kind !== 'barrier') {
          continue;
        }
        const i = entry.segmentIndex;
        const outerCloser =
          entry.side < 0 ? this.barrierLeftOuterCloser[i] : this.barrierRightOuterCloser[i];
        if (outerCloser !== 0) {
          continue;
        }
        const next = i + 1 < count ? i + 1 : 0;
        const b0x = entry.side < 0 ? leftX[i] : rightX[i];
        const b0y = entry.side < 0 ? leftY[i] : rightY[i];
        const b1x = entry.side < 0 ? leftX[next] : rightX[next];
        const b1y = entry.side < 0 ? leftY[next] : rightY[next];
        ctx.moveTo(b0x, b0y);
        ctx.lineTo(b1x, b1y);
        ctx.lineTo(b1x, b1y - BARRIER_HEIGHT_PX);
        ctx.lineTo(b0x, b0y - BARRIER_HEIGHT_PX);
        ctx.closePath();
      }
      ctx.fillStyle = this.theme.barrierInner;
      ctx.fill();
      ctx.strokeStyle = '#1c181d';
      ctx.stroke();
    }

    // 2. Внешние стенки ближних отбойников (видимы только при outerDepth > innerDepth)
    if (hasOuterWall) {
      ctx.beginPath();
      for (let q = start; q < end; q += 1) {
        const entry = queue[q];
        if (entry.kind !== 'barrier') {
          continue;
        }
        const i = entry.segmentIndex;
        const outerCloser =
          entry.side < 0 ? this.barrierLeftOuterCloser[i] : this.barrierRightOuterCloser[i];
        if (outerCloser === 0) {
          continue;
        }
        const next = i + 1 < count ? i + 1 : 0;
        const ob0x = entry.side < 0 ? leftOuterX[i] : rightOuterX[i];
        const ob0y = entry.side < 0 ? leftOuterY[i] : rightOuterY[i];
        const ob1x = entry.side < 0 ? leftOuterX[next] : rightOuterX[next];
        const ob1y = entry.side < 0 ? leftOuterY[next] : rightOuterY[next];
        ctx.moveTo(ob0x, ob0y);
        ctx.lineTo(ob1x, ob1y);
        ctx.lineTo(ob1x, ob1y - BARRIER_HEIGHT_PX);
        ctx.lineTo(ob0x, ob0y - BARRIER_HEIGHT_PX);
        ctx.closePath();
      }
      ctx.fillStyle = this.theme.barrierOuter;
      ctx.fill();
      ctx.strokeStyle = '#1c181d';
      ctx.stroke();
    }

    // 3. Верхние грани отбойников, сгруппированные по 5 ступеням светотени склонов
    ctx.strokeStyle = '#221e24';
    for (let shade = 0; shade < 5; shade += 1) {
      const bucket = this.barrierTopBuckets[shade];
      if (bucket.length === 0) {
        continue;
      }
      ctx.beginPath();
      for (let k = 0; k < bucket.length; k += 1) {
        const entry = queue[bucket[k]];
        if (entry.kind !== 'barrier') {
          continue;
        }
        const i = entry.segmentIndex;
        const next = i + 1 < count ? i + 1 : 0;
        const t0x = entry.side < 0 ? leftX[i] : rightX[i];
        const t0y = (entry.side < 0 ? leftY[i] : rightY[i]) - BARRIER_HEIGHT_PX;
        const t1x = entry.side < 0 ? leftX[next] : rightX[next];
        const t1y = (entry.side < 0 ? leftY[next] : rightY[next]) - BARRIER_HEIGHT_PX;
        const ot0x = entry.side < 0 ? leftOuterX[i] : rightOuterX[i];
        const ot0y = (entry.side < 0 ? leftOuterY[i] : rightOuterY[i]) - BARRIER_HEIGHT_PX;
        const ot1x = entry.side < 0 ? leftOuterX[next] : rightOuterX[next];
        const ot1y = (entry.side < 0 ? leftOuterY[next] : rightOuterY[next]) - BARRIER_HEIGHT_PX;

        ctx.moveTo(t0x, t0y);
        ctx.lineTo(t1x, t1y);
        ctx.lineTo(ot1x, ot1y);
        ctx.lineTo(ot0x, ot0y);
        ctx.closePath();
      }
      ctx.fillStyle = this.barrierTopByShade[shade];
      ctx.fill();
      ctx.stroke();
    }

    // 4. Стальные шипы, направленные внутрь трассы (каждый 3-й сегмент, 1 общий батч)
    if (hasSpikes) {
      const spikeZOffset = BARRIER_HEIGHT * 0.62 * ISO_SCALE_Z;
      const halfSpikePx = 4 * ISO_SCALE_Z;

      ctx.beginPath();
      for (let q = start; q < end; q += 1) {
        const entry = queue[q];
        if (entry.kind !== 'barrier' || entry.segmentIndex % BARRIER_SPIKE_STEP !== 0) {
          continue;
        }
        const i = entry.segmentIndex;
        const next = i + 1 < count ? i + 1 : 0;
        const b0x = entry.side < 0 ? leftX[i] : rightX[i];
        const b0y = entry.side < 0 ? leftY[i] : rightY[i];
        const b1x = entry.side < 0 ? leftX[next] : rightX[next];
        const b1y = entry.side < 0 ? leftY[next] : rightY[next];

        const midX = (b0x + b1x) * 0.5;
        const midY = (b0y + b1y) * 0.5 - spikeZOffset;

        const node = this.ribbon[i];
        const dtx = -node.rightNormal.x * entry.side * 12;
        const dty = -node.rightNormal.y * entry.side * 12;
        const tipX = midX + (dtx - dty) * ISO_SCALE_X;
        const tipY = midY + (dtx + dty) * ISO_SCALE_Y;

        ctx.moveTo(midX, midY - halfSpikePx);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(midX, midY + halfSpikePx);
        ctx.closePath();
      }
      ctx.fillStyle = '#cfd4de';
      ctx.fill();
      ctx.strokeStyle = '#2d3038';
      ctx.lineWidth = 0.9;
      ctx.stroke();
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
    layer: 'all' | 'lower' | 'upper' = 'all',
  ): void {
    for (let i = 0; i < this.track.props.length; i += 1) {
      const prop = this.track.props[i];
      if (!this.matchesLayerZ(prop.pos.z, layer)) {
        continue;
      }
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
