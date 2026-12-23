import type {
  Car,
  Particle,
  Pickup,
  PlanetVisualTheme,
  Projectile,
  Track,
  TrackBumpZone,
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

const DECK_THICKNESS = 22;
const BARRIER_HEIGHT = 17;
const BARRIER_THICKNESS = 11;
const CURB_WIDTH = 14;
const VIEWPORT_MARGIN = 170;
const ENTITY_CULL_MARGIN = 64;
const PARTICLE_CULL_MARGIN = 40;
const SLOPE_SHADE_THRESHOLD = 0.018;

/**
 * Сдвигает яркость hex-цвета (#rrggbb) для предвычисления оттенков асфальта на подъёмах и спусках.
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
  private readonly minElevation: number;
  private readonly deckBaseZ: number;
  // Корзины уклона по сегментам: 0 = спуск (темнее), 1 = ровный, 2 = подъём (светлее)
  private readonly segmentSlopeBuckets: Uint8Array;
  private readonly asphaltBySlope: readonly [
    readonly [string, string],
    readonly [string, string],
    readonly [string, string],
  ];
  private readonly rampBaseZ: number[];
  private readonly bumpBaseZ: number[];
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
    this.minElevation = minElev;
    this.deckBaseZ = Math.min(-DECK_THICKNESS, minElev - DECK_THICKNESS);

    // Предвычисляем 3 пары оттенков асфальта (спуск / ровный / подъём) без аллокаций в цикле рендера
    this.asphaltBySlope = [
      [
        shadeHexColor(this.theme.asphaltEven, 0.87, -2),
        shadeHexColor(this.theme.asphaltOdd, 0.87, -2),
      ],
      [this.theme.asphaltEven, this.theme.asphaltOdd],
      [
        shadeHexColor(this.theme.asphaltEven, 1.13, 5),
        shadeHexColor(this.theme.asphaltOdd, 1.13, 5),
      ],
    ];

    this.segmentSlopeBuckets = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      const a = this.ribbon[i];
      const b = this.ribbon[(i + 1) % count];
      const ds = Math.hypot(b.center.x - a.center.x, b.center.y - a.center.y);
      const slope = ds > 1e-4 ? (b.elevation - a.elevation) / ds : 0;
      if (slope > SLOPE_SHADE_THRESHOLD) {
        this.segmentSlopeBuckets[i] = 2;
      } else if (slope < -SLOPE_SHADE_THRESHOLD) {
        this.segmentSlopeBuckets[i] = 0;
      } else {
        this.segmentSlopeBuckets[i] = 1;
      }
    }

    // Кэшируем базовые высоты полотна под трамплинами и зонами неровностей
    this.rampBaseZ = track.ramps.map((ramp) => projectPointOnTrack(ramp.pos, track).groundZ);
    this.bumpBaseZ = (track.bumps ?? []).map((bump) => projectPointOnTrack(bump.pos, track).groundZ);
  }

  /**
   * Сбрасывает кэшированный градиент фона (например, после события contextrestored).
   */
  public invalidateCache(): void {
    this.bgGradient = null;
    this.bgGradientHeight = -1;
    this.bgGradientCtx = null;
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
    this.renderBumps(ctx, camera, viewportCenter, width, height);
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

    ctx.strokeStyle = this.theme.gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = minX; x <= maxX; x += gridStep) {
      const p0 = world2DToIso({ x, y: minY }, camera, viewportCenter, this.deckBaseZ);
      const p1 = world2DToIso({ x, y: maxY }, camera, viewportCenter, this.deckBaseZ);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    for (let y = minY; y <= maxY; y += gridStep) {
      const p0 = world2DToIso({ x: minX, y }, camera, viewportCenter, this.deckBaseZ);
      const p1 = world2DToIso({ x: maxX, y }, camera, viewportCenter, this.deckBaseZ);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    ctx.stroke();

    // Крупные индустриальные трубопроводы / лавовые каналы под эстакадой
    const pipeStep = 480;
    const pipeMinX = Math.floor((camera.x - 1100) / pipeStep) * pipeStep;
    const pipeMaxX = Math.ceil((camera.x + 1100) / pipeStep) * pipeStep;
    ctx.strokeStyle = this.theme.pipeColor;
    ctx.lineWidth = 8;
    ctx.beginPath();
    for (let x = pipeMinX; x <= pipeMaxX; x += pipeStep) {
      const p0 = world2DToIso({ x, y: minY }, camera, viewportCenter, this.deckBaseZ - 14);
      const p1 = world2DToIso({ x, y: maxY }, camera, viewportCenter, this.deckBaseZ - 14);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
    }
    ctx.stroke();
  }

  /**
   * Рисует объёмную боковину эстакады, дорожное полотно, кромку безопасности и осевую разметку батчами.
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

    // За один проход собираем индексы видимых сегментов (переиспользуются также в collectBarrierSegments)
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

    // 1. Все видимые боковины эстакады переменной высоты (до единой опорной плоскости deckBaseZ) — 1 fill + 1 stroke
    const baseZ = this.deckBaseZ;
    ctx.beginPath();
    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      const a = this.ribbon[i];
      const b = this.ribbon[(i + 1) % count];

      const l0Top = world2DToIso(a.left, camera, viewportCenter, a.elevation);
      const l1Top = world2DToIso(b.left, camera, viewportCenter, b.elevation);
      const l1Bot = world2DToIso(b.left, camera, viewportCenter, baseZ);
      const l0Bot = world2DToIso(a.left, camera, viewportCenter, baseZ);
      ctx.moveTo(l0Top.x, l0Top.y);
      ctx.lineTo(l1Top.x, l1Top.y);
      ctx.lineTo(l1Bot.x, l1Bot.y);
      ctx.lineTo(l0Bot.x, l0Bot.y);
      ctx.closePath();

      const r0Top = world2DToIso(a.right, camera, viewportCenter, a.elevation);
      const r1Top = world2DToIso(b.right, camera, viewportCenter, b.elevation);
      const r1Bot = world2DToIso(b.right, camera, viewportCenter, baseZ);
      const r0Bot = world2DToIso(a.right, camera, viewportCenter, baseZ);
      ctx.moveTo(r0Top.x, r0Top.y);
      ctx.lineTo(r1Top.x, r1Top.y);
      ctx.lineTo(r1Bot.x, r1Bot.y);
      ctx.lineTo(r0Bot.x, r0Bot.y);
      ctx.closePath();
    }
    ctx.fillStyle = this.theme.deckSideFill;
    ctx.fill();
    ctx.strokeStyle = this.theme.deckSideStroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 1b. Вертикальные рёбра опор на высоких участках эстакады (> 12 ед. над минимумом) — 1 батч stroke
    ctx.beginPath();
    let hasPillarRibs = false;
    const ribThreshold = this.minElevation + 12;
    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      if ((i & 1) !== 0) {
        continue;
      }
      const a = this.ribbon[i];
      if (a.elevation <= ribThreshold) {
        continue;
      }
      const lTop = world2DToIso(a.left, camera, viewportCenter, a.elevation);
      const lBot = world2DToIso(a.left, camera, viewportCenter, baseZ);
      ctx.moveTo(lTop.x, lTop.y);
      ctx.lineTo(lBot.x, lBot.y);

      const rTop = world2DToIso(a.right, camera, viewportCenter, a.elevation);
      const rBot = world2DToIso(a.right, camera, viewportCenter, baseZ);
      ctx.moveTo(rTop.x, rTop.y);
      ctx.lineTo(rBot.x, rBot.y);
      hasPillarRibs = true;
    }
    if (hasPillarRibs) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 2. Плиты асфальта по 3 корзинам уклона (спуск / ровный / подъём) × 2 чётности (<= 6 батчей)
    ctx.strokeStyle = this.theme.asphaltStroke;
    ctx.lineWidth = 0.6;
    for (let slopeBucket = 0; slopeBucket <= 2; slopeBucket += 1) {
      for (let parity = 0; parity <= 1; parity += 1) {
        ctx.beginPath();
        let hasPath = false;
        for (let v = 0; v < visible.length; v += 1) {
          const i = visible[v];
          if ((i & 1) !== parity || this.segmentSlopeBuckets[i] !== slopeBucket) {
            continue;
          }
          const a = this.ribbon[i];
          const b = this.ribbon[(i + 1) % count];
          const aL = world2DToIso(a.left, camera, viewportCenter, a.elevation);
          const aR = world2DToIso(a.right, camera, viewportCenter, a.elevation);
          const bR = world2DToIso(b.right, camera, viewportCenter, b.elevation);
          const bL = world2DToIso(b.left, camera, viewportCenter, b.elevation);
          ctx.moveTo(aL.x, aL.y);
          ctx.lineTo(aR.x, aR.y);
          ctx.lineTo(bR.x, bR.y);
          ctx.lineTo(bL.x, bL.y);
          ctx.closePath();
          hasPath = true;
        }
        if (hasPath) {
          ctx.fillStyle = this.asphaltBySlope[slopeBucket][parity];
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // 3. Чётные и нечётные сегменты кромки безопасности — по 1 fill на цвет
    for (let parity = 0; parity <= 1; parity += 1) {
      ctx.beginPath();
      let hasPath = false;
      for (let v = 0; v < visible.length; v += 1) {
        const i = visible[v];
        if ((i & 1) !== parity) {
          continue;
        }
        const a = this.ribbon[i];
        const b = this.ribbon[(i + 1) % count];

        const aL = world2DToIso(a.left, camera, viewportCenter, a.elevation);
        const bL = world2DToIso(b.left, camera, viewportCenter, b.elevation);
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
        ctx.moveTo(aL.x, aL.y);
        ctx.lineTo(aLeftInner.x, aLeftInner.y);
        ctx.lineTo(bLeftInner.x, bLeftInner.y);
        ctx.lineTo(bL.x, bL.y);
        ctx.closePath();

        const aR = world2DToIso(a.right, camera, viewportCenter, a.elevation);
        const bR = world2DToIso(b.right, camera, viewportCenter, b.elevation);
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
        ctx.moveTo(aRightInner.x, aRightInner.y);
        ctx.lineTo(aR.x, aR.y);
        ctx.lineTo(bR.x, bR.y);
        ctx.lineTo(bRightInner.x, bRightInner.y);
        ctx.closePath();
        hasPath = true;
      }
      if (hasPath) {
        ctx.fillStyle = parity === 0 ? this.theme.curbAccent : this.theme.curbDark;
        ctx.fill();
      }
    }

    // 4. Прерывистая центральная разметка — единый beginPath() + stroke()
    ctx.strokeStyle = this.theme.centerLineColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let hasCenterLine = false;
    for (let v = 0; v < visible.length; v += 1) {
      const i = visible[v];
      if (i % 3 !== 0) {
        continue;
      }
      const a = this.ribbon[i];
      const b = this.ribbon[(i + 1) % count];
      const c0 = world2DToIso(a.center, camera, viewportCenter, a.elevation);
      const c1 = world2DToIso(b.center, camera, viewportCenter, b.elevation);
      ctx.moveTo(c0.x, c0.y);
      ctx.lineTo(c1.x, c1.y);
      hasCenterLine = true;
    }
    if (hasCenterLine) {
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
   * Рисует локальные зоны неровностей полотна: бугры (bump), ямы (dip) и гребёнку (washboard).
   */
  private renderBumps(
    ctx: CanvasRenderingContext2D,
    camera: Vec2,
    viewportCenter: Vec2,
    width: number,
    height: number,
  ): void {
    const bumps = this.track.bumps;
    if (!bumps || bumps.length === 0) {
      return;
    }

    for (let i = 0; i < bumps.length; i += 1) {
      const bump = bumps[i];
      const baseZ = this.bumpBaseZ[i] ?? 0;
      const centerIso = world2DToIso(bump.pos, camera, viewportCenter, baseZ);
      if (!isNearViewport(centerIso, width, height)) {
        continue;
      }
      this.renderSingleBump(ctx, bump, baseZ, camera, viewportCenter);
    }
  }

  private renderSingleBump(
    ctx: CanvasRenderingContext2D,
    bump: TrackBumpZone,
    baseZ: number,
    camera: Vec2,
    viewportCenter: Vec2,
  ): void {
    const cosA = Math.cos(bump.angle);
    const sinA = Math.sin(bump.angle);
    const halfL = bump.length * 0.5;
    const halfW = bump.width * 0.5;

    const toIso = (lx: number, ly: number, dz = 0): Vec2 =>
      worldToIso(
        {
          x: bump.pos.x + lx * cosA - ly * sinA,
          y: bump.pos.y + lx * sinA + ly * cosA,
          z: baseZ + dz,
        },
        camera,
        viewportCenter,
      );

    if (bump.kind === 'bump') {
      // Выпуклый поперечный бугор: освещённый заездной склон + тёмный теневой скат + блик гребня
      const peakZ = Math.min(8, bump.amplitude * 0.65);
      const frontFace = [
        toIso(-halfL, -halfW, 0.3),
        toIso(0, -halfW, peakZ),
        toIso(0, halfW, peakZ),
        toIso(-halfL, halfW, 0.3),
      ];
      drawPolygon(ctx, frontFace, 'rgba(255, 248, 224, 0.20)');

      const backFace = [
        toIso(0, -halfW, peakZ),
        toIso(halfL, -halfW, 0.3),
        toIso(halfL, halfW, 0.3),
        toIso(0, halfW, peakZ),
      ];
      drawPolygon(ctx, backFace, 'rgba(6, 8, 14, 0.36)');

      // Контрастная светлая кромка гребня
      const ridgeL = toIso(0, -halfW + 4, peakZ + 0.4);
      const ridgeR = toIso(0, halfW - 4, peakZ + 0.4);
      ctx.strokeStyle = 'rgba(255, 220, 140, 0.52)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ridgeL.x, ridgeL.y);
      ctx.lineTo(ridgeR.x, ridgeR.y);
      ctx.stroke();

      // Боковые предупреждающие метки по краям бугра
      for (const side of [-1, 1] as const) {
        const y0 = side * (halfW - 7);
        const y1 = side * halfW;
        drawPolygon(
          ctx,
          [
            toIso(-halfL * 0.45, y0, 0.6),
            toIso(halfL * 0.45, y0, 0.6),
            toIso(halfL * 0.45, y1, 0.6),
            toIso(-halfL * 0.45, y1, 0.6),
          ],
          'rgba(244, 180, 26, 0.72)',
          '#18181f',
          0.9,
        );
      }
      return;
    }

    if (bump.kind === 'dip') {
      // Вогнутая яма/ухаб: тёмная просадка на входе и светлый откос на выходе
      const troughZ = -Math.min(5, bump.amplitude * 0.4);
      const leadFace = [
        toIso(-halfL, -halfW, 0.2),
        toIso(0, -halfW, troughZ),
        toIso(0, halfW, troughZ),
        toIso(-halfL, halfW, 0.2),
      ];
      drawPolygon(ctx, leadFace, 'rgba(4, 6, 12, 0.46)');

      const exitFace = [
        toIso(0, -halfW, troughZ),
        toIso(halfL, -halfW, 0.2),
        toIso(halfL, halfW, 0.2),
        toIso(0, halfW, troughZ),
      ];
      drawPolygon(ctx, exitFace, 'rgba(220, 232, 255, 0.16)');

      // Тёмная линия дна просадки и тонкий блик выходной кромки
      const troughL = toIso(-halfL * 0.1, -halfW + 5, troughZ);
      const troughR = toIso(-halfL * 0.1, halfW - 5, troughZ);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(troughL.x, troughL.y);
      ctx.lineTo(troughR.x, troughR.y);
      ctx.stroke();

      const lipL = toIso(halfL * 0.85, -halfW + 4, 0.4);
      const lipR = toIso(halfL * 0.85, halfW - 4, 0.4);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.30)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(lipL.x, lipL.y);
      ctx.lineTo(lipR.x, lipR.y);
      ctx.stroke();
      return;
    }

    // Гребёнка («стиральная доска»): серия контрастных поперечных рёбер батчами (светлое + тёмное)
    const cycles = Math.max(3, Math.min(10, Math.round(bump.cycles)));
    const stepLen = bump.length / cycles;
    const innerW = Math.max(8, halfW - 7);

    // Светлые гребни волн — единый path
    ctx.beginPath();
    for (let c = 0; c < cycles; c += 1) {
      const x0 = -halfL + c * stepLen;
      const xMid = x0 + stepLen * 0.48;
      const p0 = toIso(x0, -innerW, 0.4);
      const p1 = toIso(xMid, -innerW, 1.8);
      const p2 = toIso(xMid, innerW, 1.8);
      const p3 = toIso(x0, innerW, 0.4);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(240, 245, 255, 0.22)';
    ctx.fill();

    // Тёмные впадины волн — единый path
    ctx.beginPath();
    for (let c = 0; c < cycles; c += 1) {
      const xMid = -halfL + c * stepLen + stepLen * 0.48;
      const x1 = -halfL + (c + 1) * stepLen;
      const p0 = toIso(xMid, -innerW, 1.6);
      const p1 = toIso(x1, -innerW, 0.2);
      const p2 = toIso(x1, innerW, 0.2);
      const p3 = toIso(xMid, innerW, 1.6);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(6, 8, 14, 0.40)';
    ctx.fill();

    // Боковые жёлто-тёмные предупредительные метки на обоих краях гребёнки (2 батча)
    for (let parity = 0; parity <= 1; parity += 1) {
      ctx.beginPath();
      for (let c = parity; c < cycles; c += 2) {
        const x0 = -halfL + c * stepLen;
        const x1 = x0 + stepLen;
        for (const side of [-1, 1] as const) {
          const yIn = side * innerW;
          const yOut = side * halfW;
          const m0 = toIso(x0, yIn, 0.7);
          const m1 = toIso(x1, yIn, 0.7);
          const m2 = toIso(x1, yOut, 0.7);
          const m3 = toIso(x0, yOut, 0.7);
          ctx.moveTo(m0.x, m0.y);
          ctx.lineTo(m1.x, m1.y);
          ctx.lineTo(m2.x, m2.y);
          ctx.lineTo(m3.x, m3.y);
          ctx.closePath();
        }
      }
      ctx.fillStyle = parity === 0 ? 'rgba(244, 180, 26, 0.82)' : 'rgba(20, 20, 28, 0.85)';
      ctx.fill();
    }
  }

  /**
   * Рисует металлические решётчатые трамплины со стрелками и видимым наклоном по оси Z.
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
      const baseZ = this.rampBaseZ[i] ?? 0;
      const centerIso = world2DToIso(ramp.pos, camera, viewportCenter, baseZ);
      if (!isNearViewport(centerIso, width, height)) {
        continue;
      }
      this.renderSingleRamp(ctx, ramp, baseZ, camera, viewportCenter);
    }
  }

  private renderSingleRamp(
    ctx: CanvasRenderingContext2D,
    ramp: TrackRamp,
    baseZ: number,
    camera: Vec2,
    viewportCenter: Vec2,
  ): void {
    const cosA = Math.cos(ramp.angle);
    const sinA = Math.sin(ramp.angle);
    const halfL = ramp.length * 0.5;
    const halfW = ramp.width * 0.5;

    const toIso = (lx: number, ly: number, lz: number): Vec2 =>
      worldToIso(
        {
          x: ramp.pos.x + lx * cosA - ly * sinA,
          y: ramp.pos.y + lx * sinA + ly * cosA,
          z: baseZ + lz,
        },
        camera,
        viewportCenter,
      );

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
    // Верхняя грань отбойника
    drawPolygon(ctx, [t0, t1, ot1, ot0], this.theme.barrierTop, '#221e24', 1);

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
