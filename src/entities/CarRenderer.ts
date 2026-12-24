import type { Car, CarClassId, CarColorId, Vec2 } from '../types/index.ts';
import { worldToIso } from '../tracks/isoProjection.ts';
import { CAR_COLOR_PALETTES, type CarColorPalette } from './CarFactory.ts';
import {
  BODY_OUTLINE,
  type CarTransform,
  type LocalPoint3,
  type PrismColors,
  type WheelDef,
  depth3D,
  draw3DWheel,
  drawLocalBox,
  drawLocalDisc,
  drawLocalPrism,
  drawLocalQuad,
  drawLocalTube,
  facingCamera,
  fillPoly,
  isWheelBehindBody,
  localNormalToWorld,
  localToWorld,
  projectGround,
  projectLocal,
} from './carMeshPrimitives.ts';

export type { LocalPoint3 };

export type CarRenderDetail = 'race' | 'showcase';

export interface CarRenderOptions {
  detail?: CarRenderDetail;
}

const RACE_WHEEL_SEGMENTS = 8;
const SHOWCASE_WHEEL_SEGMENTS = 14;
const CAR_CULL_MARGIN = 95;

// Параметры ленивого спрайт-кэша 3D-машин для гоночного режима ('race')
const RACE_SPRITE_ANGLE_BINS = 48;
const RACE_SPRITE_PITCH_ANGLES: readonly [number, number, number] = [-0.22, 0, 0.26];
const RACE_SPRITE_PITCH_THRESHOLD = 0.10;
const CAR_SPRITE_SIZE = 96;
const CAR_SPRITE_ANCHOR_X = 48;
const CAR_SPRITE_ANCHOR_Y = 56;
const MAX_CAR_SPRITE_CACHE = 320;
const TWO_PI = Math.PI * 2;
const SPRITE_CAMERA: Readonly<Vec2> = { x: 0, y: 0 };
const SPRITE_VIEWPORT_CENTER: Readonly<Vec2> = {
  x: CAR_SPRITE_ANCHOR_X,
  y: CAR_SPRITE_ANCHOR_Y,
};

let airBladeGlowSprite: HTMLCanvasElement | null = null;
const carSpriteCache = new Map<string, HTMLCanvasElement>();

/**
 * Переиспользуемая заглушка Car в начале координат для предрендера 3D-спрайта в offscreen-кэш.
 */
const SPRITE_TEMPLATE_CAR: Car = {
  id: '__sprite__',
  name: '__sprite__',
  isPlayer: false,
  heroId: 'jake',
  classId: 'dirt_devil',
  color: 'red',
  pos: { x: 0, y: 0, z: 0 },
  vel: { x: 0, y: 0, z: 0 },
  angle: 0,
  pitch: 0,
  groundZ: 0,
  isAirborne: false,
  stats: {
    maxSpeed: 300,
    acceleration: 300,
    turnRate: 3,
    lateralGrip: 4,
    jumpImpulse: 200,
    maxHp: 100,
    mass: 1,
  },
  ammo: { missiles: 0, mines: 0, nitro: 0, jumps: 0 },
  hp: 100,
  maxHp: 100,
  nitroTimer: 0,
  fireCooldown: 0,
  mineCooldown: 0,
  invulnerableTimer: 0,
  respawnTimer: 0,
  isDestroyed: false,
  lap: 1,
  nextCheckpointIndex: 0,
  raceProgress: 0,
  rank: 1,
  finished: false,
  finishTime: null,
  moneyCollected: 0,
  kills: 0,
};

/**
 * Сбрасывает модульные offscreen-кэши CarRenderer (свечение Air Blade и спрайт-кэш 3D-машин).
 */
export function invalidateCarRendererCache(): void {
  airBladeGlowSprite = null;
  carSpriteCache.clear();
}

/**
 * Дискретизирует курс машины в один из 48 ракурсов (шаг 7.5°).
 */
function quantizeRaceAngleBin(angle: number): number {
  const normalized = ((angle % TWO_PI) + TWO_PI) % TWO_PI;
  return Math.round((normalized / TWO_PI) * RACE_SPRITE_ANGLE_BINS) % RACE_SPRITE_ANGLE_BINS;
}

/**
 * Дискретизирует тангаж машины в 3 состояния: спуск (0), ровно (1), подъём/прыжок (2).
 */
function quantizeRacePitchBin(pitch: number): 0 | 1 | 2 {
  if (pitch < -RACE_SPRITE_PITCH_THRESHOLD) {
    return 0;
  }
  if (pitch > RACE_SPRITE_PITCH_THRESHOLD) {
    return 2;
  }
  return 1;
}

/**
 * Лениво возвращает предрендеренный 96×96 CPU-спрайт 3D-машины для гоночного режима.
 * При промахе рендерит модель один раз на offscreen-холст (willReadFrequently: true)
 * и кэширует с FIFO-лимитом MAX_CAR_SPRITE_CACHE.
 */
function getCarRaceSprite(
  classId: CarClassId,
  color: CarColorId,
  angleBin: number,
  pitchBin: 0 | 1 | 2,
): HTMLCanvasElement | null {
  const key = `${classId}|${color}|${angleBin}|${pitchBin}`;
  const cached = carSpriteCache.get(key);
  if (cached) {
    return cached;
  }
  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = CAR_SPRITE_SIZE;
  canvas.height = CAR_SPRITE_SIZE;
  const sCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) {
    return null;
  }

  const quantizedAngle = (angleBin / RACE_SPRITE_ANGLE_BINS) * TWO_PI;
  const quantizedPitch = RACE_SPRITE_PITCH_ANGLES[pitchBin];
  const palette = CAR_COLOR_PALETTES[color];
  const bodyColors = BODY_PRISM_COLORS[color];

  SPRITE_TEMPLATE_CAR.classId = classId;
  SPRITE_TEMPLATE_CAR.color = color;
  SPRITE_TEMPLATE_CAR.angle = quantizedAngle;
  SPRITE_TEMPLATE_CAR.pitch = quantizedPitch;

  const spriteTransform: CarTransform = {
    car: SPRITE_TEMPLATE_CAR,
    cosA: Math.cos(quantizedAngle),
    sinA: Math.sin(quantizedAngle),
    cosP: Math.cos(quantizedPitch),
    sinP: Math.sin(quantizedPitch),
    zBase: 0,
    camera: SPRITE_CAMERA,
    viewportCenter: SPRITE_VIEWPORT_CENTER,
    timeSec: 0,
    wheelSegments: RACE_WHEEL_SEGMENTS,
    isShowcase: false,
  };

  sCtx.lineCap = 'round';
  sCtx.lineJoin = 'round';
  renderCarBodyMesh(sCtx, classId, spriteTransform, palette, bodyColors);

  // Ограничиваем объём RAM по FIFO (типичная гонка занимает ~120–200 спрайтов)
  if (carSpriteCache.size >= MAX_CAR_SPRITE_CACHE) {
    const oldestKey = carSpriteCache.keys().next().value;
    if (oldestKey !== undefined) {
      carSpriteCache.delete(oldestKey);
    }
  }
  carSpriteCache.set(key, canvas);
  return canvas;
}

/**
 * Вызывает 3D-рендер выбранного класса машины (используется и для спрайт-кэша, и для showcase).
 */
function renderCarBodyMesh(
  ctx: CanvasRenderingContext2D,
  classId: CarClassId,
  transform: CarTransform,
  palette: CarColorPalette,
  bodyColors: PrismColors,
): void {
  if (classId === 'marauder') {
    renderMarauder(ctx, transform, palette, bodyColors);
  } else if (classId === 'battle_trak') {
    renderBattleTrak(ctx, transform, palette, bodyColors);
  } else if (classId === 'air_blade') {
    renderAirBlade(ctx, transform, palette, bodyColors);
  } else {
    renderDirtDevil(ctx, transform, palette, bodyColors);
  }
}

/**
 * Лениво создаёт offscreen-спрайт антиграв-свечения Air Blade (96×96),
 * заменяя createRadialGradient на каждом кадре.
 */
function getAirBladeGlowSprite(): HTMLCanvasElement | null {
  if (airBladeGlowSprite) {
    return airBladeGlowSprite;
  }
  if (typeof document === 'undefined') {
    return null;
  }
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const gCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!gCtx) {
    return null;
  }
  const half = size * 0.5;
  const grad = gCtx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, 'rgba(0, 245, 212, 0.52)');
  grad.addColorStop(0.55, 'rgba(0, 195, 255, 0.25)');
  grad.addColorStop(1, 'rgba(0, 180, 255, 0)');
  gCtx.fillStyle = grad;
  gCtx.beginPath();
  gCtx.arc(half, half, half, 0, Math.PI * 2);
  gCtx.fill();

  airBladeGlowSprite = canvas;
  return canvas;
}

const VISUAL_PITCH_BOOST = 1.15;
const VISUAL_PITCH_MIN = -0.46;
const VISUAL_PITCH_MAX = 0.54;
const MUZZLE_FLASH_THRESHOLD = 0.24;
const MUZZLE_FLASH_WINDOW = 0.11;

/**
 * Координаты выхлопных сопел/труб в локальной системе каждого класса машин.
 * Используются в CarRenderer (визуальное пламя нитро) и ParticleSystem (частицы нитро и дым урона).
 */
const CAR_EXHAUST_PORTS: Record<CarClassId, readonly LocalPoint3[]> = {
  dirt_devil: [
    { x: -25.8, y: -7.8, z: 9.2 },
    { x: -25.8, y: 7.8, z: 9.2 },
  ],
  marauder: [
    { x: -24.2, y: -5.4, z: 11.2 },
    { x: -24.2, y: 5.4, z: 11.2 },
  ],
  battle_trak: [
    { x: -26.5, y: -9.5, z: 13.5 },
    { x: -26.5, y: 9.5, z: 13.5 },
  ],
  air_blade: [
    { x: -25.8, y: -13.6, z: 10.8 },
    { x: -25.8, y: 13.6, z: 10.8 },
  ],
};

/**
 * Локальные координаты дульных срезов вооружения для дульных вспышек при выстреле ракетой.
 */
const CAR_MUZZLE_PORTS: Record<CarClassId, readonly LocalPoint3[]> = {
  dirt_devil: [
    { x: 13.8, y: -2.4, z: 28.4 },
    { x: 13.8, y: 2.4, z: 28.4 },
  ],
  marauder: [
    { x: 12.8, y: -10.5, z: 12.5 },
    { x: 12.8, y: 10.5, z: 12.5 },
  ],
  battle_trak: [
    { x: 14.4, y: -3.0, z: 27.6 },
    { x: 14.4, y: 3.0, z: 27.6 },
  ],
  air_blade: [
    { x: 18.8, y: -10.2, z: 8.6 },
    { x: 18.8, y: 10.2, z: 8.6 },
  ],
};

/**
 * Возвращает локальные координаты выхлопных труб/сопел для заданного класса машины.
 */
export function getCarExhaustLocalPorts(classId: CarClassId): ReadonlyArray<LocalPoint3> {
  return CAR_EXHAUST_PORTS[classId];
}

// 4-ступенчатые палитры кузова (верх / освещённый борт / средний борт / глубокая тень)
const BODY_PRISM_COLORS: Record<CarColorId, PrismColors> = {
  red: {
    top: '#eb3d4b',
    sideLight: '#cf2a37',
    sideMid: '#a61c27',
    sideDark: '#6b1017',
  },
  blue: {
    top: '#3085ff',
    sideLight: '#2168db',
    sideMid: '#184ca3',
    sideDark: '#0e2d66',
  },
  yellow: {
    top: '#f5c733',
    sideLight: '#dda71b',
    sideMid: '#b5840d',
    sideDark: '#755305',
  },
  green: {
    top: '#3eb800',
    sideLight: '#2f9400',
    sideMid: '#216c00',
    sideDark: '#134200',
  },
  dark: {
    top: '#7868f2',
    sideLight: '#5c4dca',
    sideMid: '#43369b',
    sideDark: '#281f61',
  },
};

const CHROME_PRISM: PrismColors = {
  top: '#e2e8f2',
  sideLight: '#b9c3d4',
  sideMid: '#8691a6',
  sideDark: '#4d5566',
};

const STEEL_PRISM: PrismColors = {
  top: '#9aa4b8',
  sideLight: '#768094',
  sideMid: '#555d6e',
  sideDark: '#303642',
};

const DARK_METAL_PRISM: PrismColors = {
  top: '#5d6678',
  sideLight: '#464d5c',
  sideMid: '#313744',
  sideDark: '#1b1f29',
};

const TREAD_PRISM: PrismColors = {
  top: '#2e3340',
  sideLight: '#252935',
  sideMid: '#1c202a',
  sideDark: '#11141b',
};

// Пропорциональная колея Dirt Devil (монстр-пикап без эффекта разъезда колёс)
const DIRT_DEVIL_WHEELS: readonly WheelDef[] = [
  { lx: 15.0, ly: -14.4, radius: 8.2, width: 6.8, spokes: 5 },
  { lx: 15.0, ly: 14.4, radius: 8.2, width: 6.8, spokes: 5 },
  { lx: -14.0, ly: -14.8, radius: 9.2, width: 7.6, spokes: 5 },
  { lx: -14.0, ly: 14.8, radius: 9.2, width: 7.6, spokes: 5 },
];

// Сбалансированная ширококолейная база Marauder (багги-баха)
const MARAUDER_WHEELS: readonly WheelDef[] = [
  { lx: 15.8, ly: -14.8, radius: 6.8, width: 5.4, spokes: 5 },
  { lx: 15.8, ly: 14.8, radius: 6.8, width: 5.4, spokes: 5 },
  { lx: -13.8, ly: -15.8, radius: 9.0, width: 7.4, spokes: 5 },
  { lx: -13.8, ly: 15.8, radius: 9.0, width: 7.4, spokes: 5 },
];

const NORM_FRONT: Readonly<LocalPoint3> = { x: 1, y: 0, z: 0 };
const NORM_REAR: Readonly<LocalPoint3> = { x: -1, y: 0, z: 0 };
const NORM_UP: Readonly<LocalPoint3> = { x: 0, y: 0, z: 1 };
const AXIS_X: Readonly<LocalPoint3> = { x: 1, y: 0, z: 0 };
const AXIS_Y: Readonly<LocalPoint3> = { x: 0, y: 1, z: 0 };
const AXIS_Z: Readonly<LocalPoint3> = { x: 0, y: 0, z: 1 };

/**
 * Возвращает флаги ориентации: farSide/nearSide (поперёк) и noseInFront (вдоль продольной оси X).
 */
function getCarOrientationOrder(t: CarTransform): {
  farSide: -1 | 1;
  nearSide: -1 | 1;
  noseInFront: boolean;
} {
  const rightFacing = t.cosA - t.sinA;
  const farSide: -1 | 1 = rightFacing >= 0 ? -1 : 1;
  const noseInFront = t.cosA + t.sinA >= 0;
  return { farSide, nearSide: farSide === -1 ? 1 : -1, noseInFront };
}

/**
 * Разделяет колёса на дальний и ближний слои и сортирует каждую группу по 3D-глубине.
 */
function partitionWheels(
  t: CarTransform,
  wheels: readonly WheelDef[],
): { farWheels: WheelDef[]; nearWheels: WheelDef[] } {
  const far: Array<{ wheel: WheelDef; depth: number }> = [];
  const near: Array<{ wheel: WheelDef; depth: number }> = [];

  for (let i = 0; i < wheels.length; i += 1) {
    const wheel = wheels[i];
    const wCenter = localToWorld(t, { x: wheel.lx, y: wheel.ly, z: wheel.radius });
    const entry = { wheel, depth: depth3D(wCenter) };
    if (isWheelBehindBody(t, wheel)) {
      far.push(entry);
    } else {
      near.push(entry);
    }
  }

  far.sort((a, b) => a.depth - b.depth);
  near.sort((a, b) => a.depth - b.depth);

  return {
    farWheels: far.map((item) => item.wheel),
    nearWheels: near.map((item) => item.wheel),
  };
}

/**
 * Рисует тонкую линию расшивки / ребро в 3D, с опциональным backface culling.
 */
function drawLocalLine(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  a: LocalPoint3,
  b: LocalPoint3,
  color: string,
  lineWidth = 1.0,
  cullNormal?: LocalPoint3,
): void {
  if (cullNormal) {
    const wNorm = localNormalToWorld(t, cullNormal);
    if (facingCamera(wNorm) <= 0.02) {
      return;
    }
  }
  const pa = projectLocal(t, a);
  const pb = projectLocal(t, b);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.stroke();
}

/**
 * Рисует металлические заклёпки в локальных точках с проверкой видимости стороны.
 */
function drawRivets(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  points: readonly LocalPoint3[],
  normal: LocalPoint3,
  radius = 1.05,
): void {
  // В гонке 1x микро-заклёпки 1px нечитаемы — рисуем их только в showcase
  if (!t.isShowcase) {
    return;
  }
  if (facingCamera(localNormalToWorld(t, normal)) <= 0.05) {
    return;
  }
  ctx.fillStyle = '#cfd6e6';
  for (let i = 0; i < points.length; i += 1) {
    const p = projectLocal(t, points[i]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Рисует полупрозрачные пучки света фар впереди по полотну.
 */
function drawHeadlightBeamsOnGround(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  frontX: number,
  yOffset: number,
  beamLength: number,
  beamColor: string,
): void {
  for (const side of [-1, 1] as const) {
    const baseY = side * yOffset;
    const p0 = projectGround(t, frontX, baseY - 2.2, 0.8);
    const p1 = projectGround(t, frontX, baseY + 2.2, 0.8);
    const p2 = projectGround(t, frontX + beamLength, baseY + 8.5, 0.8);
    const p3 = projectGround(t, frontX + beamLength, baseY - 8.5, 0.8);
    fillPoly(ctx, [p0, p1, p2, p3], beamColor);
  }
}

/**
 * Рисует прямоугольные ориентированные фары и задние стоп-сигналы с честным backface culling.
 */
function drawOrientedRectLights(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  front?: { x: number; yOffset: number; z: number; halfW: number; halfH: number; color: string },
  rear?: { x: number; yOffset: number; z: number; halfW: number; halfH: number },
): void {
  // Передние фары — видны только со стороны носа
  if (front && facingCamera(localNormalToWorld(t, NORM_FRONT)) > 0.04) {
    for (const side of [-1, 1] as const) {
      const cy = side * front.yOffset;
      // Тёмный корпус фары
      drawLocalQuad(
        ctx,
        t,
        [
          { x: front.x, y: cy - front.halfW - 0.5, z: front.z - front.halfH - 0.4 },
          { x: front.x, y: cy + front.halfW + 0.5, z: front.z - front.halfH - 0.4 },
          { x: front.x, y: cy + front.halfW + 0.5, z: front.z + front.halfH + 0.4 },
          { x: front.x, y: cy - front.halfW - 0.5, z: front.z + front.halfH + 0.4 },
        ],
        '#141720',
        BODY_OUTLINE,
        0.9,
      );
      // Яркая линза
      drawLocalQuad(
        ctx,
        t,
        [
          { x: front.x + 0.15, y: cy - front.halfW, z: front.z - front.halfH },
          { x: front.x + 0.15, y: cy + front.halfW, z: front.z - front.halfH },
          { x: front.x + 0.15, y: cy + front.halfW, z: front.z + front.halfH },
          { x: front.x + 0.15, y: cy - front.halfW, z: front.z + front.halfH },
        ],
        front.color,
      );
    }
  }

  // Задние габаритные огни — видны только со стороны кормы
  if (rear && facingCamera(localNormalToWorld(t, NORM_REAR)) > 0.04) {
    for (const side of [-1, 1] as const) {
      const cy = side * rear.yOffset;
      drawLocalQuad(
        ctx,
        t,
        [
          { x: rear.x, y: cy - rear.halfW - 0.4, z: rear.z - rear.halfH - 0.35 },
          { x: rear.x, y: cy + rear.halfW + 0.4, z: rear.z - rear.halfH - 0.35 },
          { x: rear.x, y: cy + rear.halfW + 0.4, z: rear.z + rear.halfH + 0.35 },
          { x: rear.x, y: cy - rear.halfW - 0.4, z: rear.z + rear.halfH + 0.35 },
        ],
        '#1d0a0f',
        BODY_OUTLINE,
        0.85,
      );
      drawLocalQuad(
        ctx,
        t,
        [
          { x: rear.x - 0.15, y: cy - rear.halfW, z: rear.z - rear.halfH },
          { x: rear.x - 0.15, y: cy + rear.halfW, z: rear.z - rear.halfH },
          { x: rear.x - 0.15, y: cy + rear.halfW, z: rear.z + rear.halfH },
          { x: rear.x - 0.15, y: cy - rear.halfW, z: rear.z + rear.halfH },
        ],
        '#ff2a3c',
      );
    }
  }
}

/**
 * Рисует круглый раллийный прожектор: 3D-корпус + ориентированная линза через drawLocalDisc.
 */
function drawRallyLamp(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  center: LocalPoint3,
  radius: number,
  lensColor = '#fff7b2',
): void {
  const half = radius * 0.88;
  drawLocalBox(
    ctx,
    t,
    center.x - radius * 0.9,
    center.x + radius * 0.35,
    center.y - half,
    center.y + half,
    center.z - half,
    center.z + half,
    DARK_METAL_PRISM,
    0.9,
  );
  drawLocalDisc(ctx, t, {
    center: { x: center.x + radius * 0.45, y: center.y, z: center.z },
    radius: radius * 0.82,
    normal: { x: 0.96, y: 0, z: 0.25 },
    uAxis: AXIS_Y,
    vAxis: AXIS_Z,
    fillStyle: lensColor,
    strokeStyle: '#171922',
    lineWidth: 0.85,
    segments: 10,
    cullThreshold: 0.04,
  });
}

/**
 * Рисует общую тень машины и точные контактные тени колёс / гусениц на уровне groundZ.
 */
function renderGroundShadows(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  const altitude = Math.max(0, t.car.pos.z - t.car.groundZ);
  const shadowScale = Math.max(0.45, 1 - altitude * 0.0075);
  const shadowAlpha = Math.max(0.15, 0.44 - altitude * 0.004);

  // 1. Общая мягкая тень корпуса
  const halfLen = t.car.classId === 'air_blade' ? 27 : 25;
  const halfWid = t.car.classId === 'battle_trak' ? 17.5 : 15.5;
  const shadowPts = [
    projectGround(t, halfLen * shadowScale, -halfWid * shadowScale),
    projectGround(t, halfLen * shadowScale, halfWid * shadowScale),
    projectGround(t, -halfLen * shadowScale, halfWid * shadowScale),
    projectGround(t, -halfLen * shadowScale, -halfWid * shadowScale),
  ];
  fillPoly(ctx, shadowPts, `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`);

  // 2. Антиграв-свечение для Air Blade (кэшированный offscreen-спрайт + 2 пульсирующих кольца)
  if (t.car.classId === 'air_blade') {
    const pulse = 0.72 + Math.sin(t.timeSec * 8.5) * 0.28;
    const hoverCenter = projectGround(t, -2, 0, 1.2);
    const glowRx = 25 * shadowScale;
    const glowRy = 13 * shadowScale;

    const prevAlpha = ctx.globalAlpha;
    const sprite = getAirBladeGlowSprite();
    if (sprite) {
      const rx = glowRx * 1.15;
      const ry = glowRy * 1.15;
      ctx.globalAlpha = prevAlpha * Math.max(0, Math.min(1, pulse * shadowScale));
      ctx.drawImage(sprite, hoverCenter.x - rx, hoverCenter.y - ry, rx * 2, ry * 2);
      ctx.globalAlpha = prevAlpha;
    } else {
      ctx.fillStyle = `rgba(0, 220, 230, ${(0.24 * pulse * shadowScale).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(hoverCenter.x, hoverCenter.y, glowRx * 1.1, glowRy * 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = `rgba(114, 239, 221, ${(0.68 * pulse * shadowScale).toFixed(2)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(hoverCenter.x, hoverCenter.y, glowRx * 0.78, glowRy * 0.78, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(215, 255, 252, ${(0.58 * pulse * shadowScale).toFixed(2)})`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(hoverCenter.x, hoverCenter.y, glowRx * 0.42, glowRy * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }

  // 3. Контактные тени под гусеницами или под каждым 3D-колесом в точной колее
  const contactAlpha = Math.max(0.14, 0.56 - altitude * 0.006);
  const contactColor = `rgba(0, 0, 0, ${contactAlpha.toFixed(2)})`;

  if (t.car.classId === 'battle_trak') {
    for (const side of [-1, 1] as const) {
      const ty = side * 15.2 * shadowScale;
      const trackShadow = [
        projectGround(t, 21.5 * shadowScale, ty - 3.8 * shadowScale, 0.4),
        projectGround(t, 21.5 * shadowScale, ty + 3.8 * shadowScale, 0.4),
        projectGround(t, -21.5 * shadowScale, ty + 3.8 * shadowScale, 0.4),
        projectGround(t, -21.5 * shadowScale, ty - 3.8 * shadowScale, 0.4),
      ];
      fillPoly(ctx, trackShadow, contactColor);
    }
    return;
  }

  const wheels = t.car.classId === 'marauder' ? MARAUDER_WHEELS : DIRT_DEVIL_WHEELS;
  for (let i = 0; i < wheels.length; i += 1) {
    const w = wheels[i];
    const rx = w.radius * 0.88 * shadowScale;
    const ry = w.width * 0.62 * shadowScale;
    const lx = w.lx * shadowScale;
    const ly = w.ly * shadowScale;
    const wheelShadow = [
      projectGround(t, lx + rx, ly - ry * 0.7, 0.4),
      projectGround(t, lx + rx, ly + ry * 0.7, 0.4),
      projectGround(t, lx + rx * 0.55, ly + ry, 0.4),
      projectGround(t, lx - rx * 0.55, ly + ry, 0.4),
      projectGround(t, lx - rx, ly + ry * 0.7, 0.4),
      projectGround(t, lx - rx, ly - ry * 0.7, 0.4),
      projectGround(t, lx - rx * 0.55, ly - ry, 0.4),
      projectGround(t, lx + rx * 0.55, ly - ry, 0.4),
    ];
    fillPoly(ctx, wheelShadow, contactColor);
  }
}

/**
 * Рисует многослойное реактивное пламя нитро точно из координат выхлопных сопел класса.
 */
function renderNitroFlames(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  if (t.car.nitroTimer <= 0) {
    return;
  }

  const ports = getCarExhaustLocalPorts(t.car.classId);
  const isHover = t.car.classId === 'air_blade';
  const flicker = 1 + Math.sin(t.timeSec * 65 + t.car.nitroTimer * 40) * 0.24;
  const outerLen = (isHover ? 28 : 23) * flicker;
  const midLen = (isHover ? 19 : 15) * flicker;
  const coreLen = (isHover ? 11 : 9) * flicker;

  const outerColor = isHover ? '#00b4ff' : '#ff5500';
  const midColor = isHover ? '#5cecff' : '#ffaa00';
  const coreColor = isHover ? '#ecfeff' : '#fff8c9';

  for (let i = 0; i < ports.length; i += 1) {
    const port = ports[i];
    const halfSpread = isHover ? 3.3 : 2.5;
    const baseL = projectLocal(t, { x: port.x, y: port.y - halfSpread, z: port.z });
    const baseR = projectLocal(t, { x: port.x, y: port.y + halfSpread, z: port.z });
    const baseUp = projectLocal(t, { x: port.x, y: port.y, z: port.z + halfSpread * 0.85 });
    const baseDn = projectLocal(t, { x: port.x, y: port.y, z: port.z - halfSpread * 0.85 });

    const tipOuter = projectLocal(t, { x: port.x - outerLen, y: port.y, z: port.z - 0.4 });
    const tipMid = projectLocal(t, { x: port.x - midLen, y: port.y, z: port.z });
    const tipCore = projectLocal(t, { x: port.x - coreLen, y: port.y, z: port.z + 0.25 });

    fillPoly(ctx, [baseL, tipOuter, baseR], outerColor);
    fillPoly(ctx, [baseUp, tipOuter, baseDn], outerColor);
    fillPoly(ctx, [baseL, tipMid, baseR], midColor);
    fillPoly(ctx, [baseL, tipCore, baseR], coreColor);
  }
}

/**
 * Рисует короткую многослойную 3D-дульную вспышку при выстреле ракетой (fireCooldown > 0.24).
 */
function renderMuzzleFlashes(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  behindBodyOnly: boolean,
  centerDepth: number,
): void {
  if (t.car.fireCooldown <= MUZZLE_FLASH_THRESHOLD) {
    return;
  }

  const intensity = Math.max(
    0.2,
    Math.min(1, (t.car.fireCooldown - MUZZLE_FLASH_THRESHOLD) / MUZZLE_FLASH_WINDOW),
  );
  const ports = CAR_MUZZLE_PORTS[t.car.classId];
  const isHover = t.car.classId === 'air_blade';

  const outerColor = isHover ? '#00d8ff' : '#ff5e00';
  const midColor = isHover ? '#80f5ff' : '#ffd000';
  const coreColor = '#ffffff';

  const outerLen = (15.5 + intensity * 6.5) * (0.85 + Math.sin(t.timeSec * 90) * 0.15);
  const midLen = outerLen * 0.66;
  const coreLen = outerLen * 0.36;
  const spread = 3.2 + intensity * 2.2;

  for (let i = 0; i < ports.length; i += 1) {
    const port = ports[i];
    const wPort = localToWorld(t, port);
    const isBehind = depth3D(wPort) < centerDepth;
    if (isBehind !== behindBodyOnly) {
      continue;
    }

    const baseL = projectLocal(t, { x: port.x - 0.5, y: port.y - spread, z: port.z });
    const baseR = projectLocal(t, { x: port.x - 0.5, y: port.y + spread, z: port.z });
    const baseUp = projectLocal(t, { x: port.x - 0.5, y: port.y, z: port.z + spread * 0.9 });
    const baseDn = projectLocal(t, { x: port.x - 0.5, y: port.y, z: port.z - spread * 0.9 });

    const tipOuter = projectLocal(t, { x: port.x + outerLen, y: port.y, z: port.z });
    const tipMid = projectLocal(t, { x: port.x + midLen, y: port.y, z: port.z });
    const tipCore = projectLocal(t, { x: port.x + coreLen, y: port.y, z: port.z });

    const flareL = projectLocal(t, { x: port.x + 2.5, y: port.y - spread * 1.35, z: port.z });
    const flareR = projectLocal(t, { x: port.x + 2.5, y: port.y + spread * 1.35, z: port.z });

    // Звезда + направленный огненный клин
    fillPoly(ctx, [baseL, flareL, tipOuter, flareR, baseR], outerColor);
    fillPoly(ctx, [baseUp, tipOuter, baseDn], outerColor);
    fillPoly(ctx, [baseL, tipMid, baseR], midColor);
    fillPoly(ctx, [baseUp, tipMid, baseDn], midColor);
    fillPoly(ctx, [baseL, tipCore, baseR], coreColor);
  }
}

// ============================================================================
// СИЛУЭТ 1: DIRT DEVIL — тяжёлый боевой монстр-пикап
// ============================================================================

function drawDirtDevilWheelSuspension(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  wheel: WheelDef,
  accentColor: string,
): void {
  const sideSign = wheel.ly >= 0 ? 1 : -1;
  const hubZ = wheel.radius;
  const innerY = sideSign * 7.2;
  const outerY = wheel.ly - sideSign * (wheel.width * 0.25);

  // Полуось и рычаг моста
  drawLocalTube(
    ctx,
    t,
    { x: wheel.lx, y: innerY, z: hubZ + 0.5 },
    { x: wheel.lx, y: outerY, z: hubZ },
    2.5,
    '#525969',
    '#9aa4b8',
  );
  // Наклонный амортизатор к раме
  drawLocalTube(
    ctx,
    t,
    { x: wheel.lx - 1.5, y: sideSign * 8.6, z: 12.6 },
    { x: wheel.lx, y: outerY - sideSign * 1.0, z: hubZ + 0.6 },
    2.0,
    accentColor,
    '#fff8d6',
  );
}

function drawDirtDevilFenders(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
  bodyColors: PrismColors,
): void {
  const y0 = side < 0 ? -14.6 : 11.8;
  const y1 = side < 0 ? -11.8 : 14.6;

  // Передняя расширенная колёсная арка (фендер)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: 8.6, y: y0, z: 14.8 },
      { x: 21.4, y: y0, z: 14.8 },
      { x: 21.4, y: y1, z: 14.8 },
      { x: 8.6, y: y1, z: 14.8 },
    ],
    [
      { x: 10.4, y: y0, z: 18.0 },
      { x: 19.6, y: y0, z: 18.0 },
      { x: 19.6, y: y1, z: 18.0 },
      { x: 10.4, y: y1, z: 18.0 },
    ],
    bodyColors,
    1.2,
  );

  // Задняя расширенная колёсная арка (фендер)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -20.8, y: y0, z: 15.8 },
      { x: -7.2, y: y0, z: 15.8 },
      { x: -7.2, y: y1, z: 15.8 },
      { x: -20.8, y: y1, z: 15.8 },
    ],
    [
      { x: -18.8, y: y0, z: 19.3 },
      { x: -9.2, y: y0, z: 19.3 },
      { x: -9.2, y: y1, z: 19.3 },
      { x: -18.8, y: y1, z: 19.3 },
    ],
    bodyColors,
    1.2,
  );
}

function drawDirtDevilBullbar(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  drawLocalBox(ctx, t, 24.0, 26.2, -11.6, 11.6, 10.2, 12.6, STEEL_PRISM, 1.2);
  drawLocalTube(ctx, t, { x: 26.5, y: -10.8, z: 11.6 }, { x: 26.5, y: 10.8, z: 11.6 }, 2.3, '#c8d0df', '#ffffff');
  drawLocalTube(ctx, t, { x: 26.2, y: -9.8, z: 16.6 }, { x: 26.2, y: 9.8, z: 16.6 }, 2.1, '#c8d0df', '#ffffff');
  drawLocalTube(ctx, t, { x: 26.5, y: -10.8, z: 11.6 }, { x: 26.2, y: -9.8, z: 16.6 }, 2.0, '#aeb7c7', '#f1f5f9');
  drawLocalTube(ctx, t, { x: 26.5, y: 10.8, z: 11.6 }, { x: 26.2, y: 9.8, z: 16.6 }, 2.0, '#aeb7c7', '#f1f5f9');
  drawLocalTube(ctx, t, { x: 26.6, y: -4.2, z: 11.6 }, { x: 26.3, y: -4.2, z: 16.8 }, 1.8, '#aeb7c7', '#f1f5f9');
  drawLocalTube(ctx, t, { x: 26.6, y: 4.2, z: 11.6 }, { x: 26.3, y: 4.2, z: 16.8 }, 1.8, '#aeb7c7', '#f1f5f9');
}

function drawDirtDevilRearHardware(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  for (const port of getCarExhaustLocalPorts('dirt_devil')) {
    drawLocalTube(
      ctx,
      t,
      { x: port.x + 6.5, y: port.y, z: port.z - 0.5 },
      { x: port.x, y: port.y, z: port.z },
      3.0,
      '#a4adbd',
      '#f1f5f9',
    );
  }
  drawLocalBox(ctx, t, -25.6, -23.6, -12.0, 12.0, 10.2, 13.0, STEEL_PRISM, 1.2);
}

function drawDirtDevilRollBar(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  drawLocalTube(ctx, t, { x: -8.2, y: -10.2, z: 19.6 }, { x: -8.2, y: -9.0, z: 27.8 }, 2.5, '#c2cad9', '#ffffff');
  drawLocalTube(ctx, t, { x: -8.2, y: 10.2, z: 19.6 }, { x: -8.2, y: 9.0, z: 27.8 }, 2.5, '#c2cad9', '#ffffff');
  drawLocalTube(ctx, t, { x: -8.2, y: -9.0, z: 27.8 }, { x: -8.2, y: 9.0, z: 27.8 }, 2.5, '#c2cad9', '#ffffff');
  drawLocalTube(ctx, t, { x: -8.2, y: -9.0, z: 26.4 }, { x: -17.5, y: -9.8, z: 19.6 }, 2.0, '#96a0b2', '#e2e8f0');
  drawLocalTube(ctx, t, { x: -8.2, y: 9.0, z: 26.4 }, { x: -17.5, y: 9.8, z: 19.6 }, 2.0, '#96a0b2', '#e2e8f0');

  for (const ly of [-5.8, -2.0, 2.0, 5.8]) {
    drawRallyLamp(ctx, t, { x: -7.8, y: ly, z: 29.3 }, 1.85, '#fff5a8');
  }
}

function renderDirtDevil(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
  bodyColors: PrismColors,
): void {
  const { farWheels, nearWheels } = partitionWheels(t, DIRT_DEVIL_WHEELS);
  const { farSide, nearSide, noseInFront } = getCarOrientationOrder(t);

  // 1. Дальние 3D-колёса
  for (let i = 0; i < farWheels.length; i += 1) {
    draw3DWheel(ctx, t, farWheels[i], '#c4cbd8', '#525866');
  }

  // 2. Рычаги подвески и полуоси дальних колёс
  for (let i = 0; i < farWheels.length; i += 1) {
    drawDirtDevilWheelSuspension(ctx, t, farWheels[i], palette.accent);
  }

  // 3. Центральная продольная рама днища
  drawLocalTube(ctx, t, { x: -18, y: -6.2, z: 8.6 }, { x: 18, y: -6.2, z: 8.6 }, 2.2, '#2d323e');
  drawLocalTube(ctx, t, { x: -18, y: 6.2, z: 8.6 }, { x: 18, y: 6.2, z: 8.6 }, 2.2, '#2d323e');

  // Дальний бампер/навес (в зависимости от направления носа к камере)
  if (noseInFront) {
    drawDirtDevilRearHardware(ctx, t);
  } else {
    drawDirtDevilBullbar(ctx, t);
  }

  // Дальние расширенные колёсные арки
  drawDirtDevilFenders(ctx, t, farSide, bodyColors);

  // Основной высокий кузов пикапа
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24.0, y: -12.6, z: 10.4 },
      { x: 24.0, y: -12.2, z: 10.4 },
      { x: 24.0, y: 12.2, z: 10.4 },
      { x: -24.0, y: 12.6, z: 10.4 },
    ],
    [
      { x: -24.0, y: -12.0, z: 17.6 },
      { x: 23.0, y: -11.4, z: 17.2 },
      { x: 23.0, y: 11.4, z: 17.2 },
      { x: -24.0, y: 12.0, z: 17.6 },
    ],
    bodyColors,
    1.5,
  );

  // Линия стыка двери и порога на видимом борту
  for (const side of [-1, 1] as const) {
    const sy = side * 12.25;
    const sNorm: LocalPoint3 = { x: 0, y: side, z: 0 };
    drawLocalLine(ctx, t, { x: -6.4, y: sy, z: 11.0 }, { x: -6.4, y: sy, z: 17.3 }, BODY_OUTLINE, 1.0, sNorm);
    drawLocalLine(ctx, t, { x: 7.4, y: sy, z: 11.0 }, { x: 7.4, y: sy, z: 17.2 }, BODY_OUTLINE, 1.0, sNorm);
    drawLocalLine(ctx, t, { x: -22.5, y: sy, z: 13.4 }, { x: 22.0, y: sy, z: 13.2 }, 'rgba(255,255,255,0.22)', 1.1, sNorm);
  }

  // Ближние расширенные колёсные арки
  drawDirtDevilFenders(ctx, t, nearSide, bodyColors);

  // Решётка радиатора с вертикальными металлическими рёбрами (с backface culling)
  const grillVisible = drawLocalQuad(
    ctx,
    t,
    [
      { x: 24.05, y: -6.8, z: 11.4 },
      { x: 24.05, y: 6.8, z: 11.4 },
      { x: 23.4, y: 6.5, z: 16.2 },
      { x: 23.4, y: -6.5, z: 16.2 },
    ],
    '#14171f',
    '#8f99ad',
    1.2,
    NORM_FRONT,
    0.04,
  );
  if (grillVisible) {
    for (const gy of [-5.0, -3.0, -1.0, 1.0, 3.0, 5.0]) {
      drawLocalLine(
        ctx,
        t,
        { x: 24.1, y: gy, z: 11.7 },
        { x: 23.5, y: gy, z: 16.0 },
        '#b8c2d4',
        1.1,
      );
    }
  }

  // Двойные прямоугольные фары и задние красные фонари (ориентированные)
  drawOrientedRectLights(
    ctx,
    t,
    { x: 23.85, yOffset: 9.2, z: 14.3, halfW: 1.75, halfH: 1.25, color: '#fff7bd' },
    { x: -24.15, yOffset: 9.5, z: 14.8, halfW: 1.6, halfH: 1.1 },
  );

  // Ближний бампер / кенгурятник (поверх кузова)
  if (noseInFront) {
    drawDirtDevilBullbar(ctx, t);
  } else {
    drawDirtDevilRearHardware(ctx, t);
  }

  // Открытый задний кузов-пикап: тёмное рифлёное дно + окрашенные борта
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -22.2, y: -9.8, z: 17.8 },
      { x: -6.5, y: -9.8, z: 17.8 },
      { x: -6.5, y: 9.8, z: 17.8 },
      { x: -22.2, y: 9.8, z: 17.8 },
    ],
    '#191c24',
    '#0d0f14',
    1.0,
  );
  for (const ry of [-6.4, -3.2, 0, 3.2, 6.4]) {
    drawLocalLine(ctx, t, { x: -21.6, y: ry, z: 18.0 }, { x: -7.2, y: ry, z: 18.0 }, '#363b4a', 1.0);
  }
  const bedFarY0 = farSide < 0 ? -12.0 : 9.8;
  const bedFarY1 = farSide < 0 ? -9.8 : 12.0;
  const bedNearY0 = nearSide < 0 ? -12.0 : 9.8;
  const bedNearY1 = nearSide < 0 ? -9.8 : 12.0;
  drawLocalBox(ctx, t, -23.8, -6.5, bedFarY0, bedFarY1, 17.6, 20.0, bodyColors, 1.15);
  drawLocalBox(ctx, t, -24.0, -22.0, -12.0, 12.0, 17.6, 19.9, bodyColors, 1.15);
  drawLocalBox(ctx, t, -23.8, -6.5, bedNearY0, bedNearY1, 17.6, 20.0, bodyColors, 1.15);

  // Рельефный капот: гоночная полоса, стыки и спекулярный блик
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 7.5, y: -4.2, z: 17.55 },
      { x: 22.6, y: -3.5, z: 17.35 },
      { x: 22.6, y: 3.5, z: 17.35 },
      { x: 7.5, y: 4.2, z: 17.55 },
    ],
    palette.accent,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 9.6, y: -9.4, z: 17.5 },
      { x: 21.4, y: -8.6, z: 17.35 },
      { x: 21.4, y: -6.1, z: 17.35 },
      { x: 9.6, y: -6.8, z: 17.5 },
    ],
    'rgba(255, 255, 255, 0.30)',
  );
  drawLocalLine(ctx, t, { x: 8.6, y: -10.8, z: 17.5 }, { x: 22.4, y: -10.2, z: 17.35 }, BODY_OUTLINE, 0.9);
  drawLocalLine(ctx, t, { x: 8.6, y: 10.8, z: 17.5 }, { x: 22.4, y: 10.2, z: 17.35 }, BODY_OUTLINE, 0.9);

  // Если корма дальше — дуга безопасности рисуется ДО кабины; если нос дальше — нагнетатель ДО кабины
  if (noseInFront) {
    drawDirtDevilRollBar(ctx, t);
  } else {
    drawLocalBox(ctx, t, 10.2, 18.8, -4.6, 4.6, 17.4, 21.4, CHROME_PRISM, 1.25);
    drawLocalBox(ctx, t, 11.4, 19.4, -3.9, 3.9, 21.3, 22.4, STEEL_PRISM, 1.0);
  }

  // Выраженная кабина пикапа
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -6.8, y: -11.2, z: 17.5 },
      { x: 8.6, y: -10.8, z: 17.4 },
      { x: 8.6, y: 10.8, z: 17.4 },
      { x: -6.8, y: 11.2, z: 17.5 },
    ],
    [
      { x: -6.2, y: -9.4, z: 25.8 },
      { x: 4.2, y: -9.0, z: 25.8 },
      { x: 4.2, y: 9.0, z: 25.8 },
      { x: -6.2, y: 9.4, z: 25.8 },
    ],
    bodyColors,
    1.45,
  );

  // Лобовое стекло с жёстким диагональным бликом (с backface culling)
  const windshieldNorm: LocalPoint3 = { x: 0.88, y: 0, z: 0.48 };
  const windshieldVisible = drawLocalQuad(
    ctx,
    t,
    [
      { x: 8.35, y: -9.3, z: 18.2 },
      { x: 8.35, y: 9.3, z: 18.2 },
      { x: 4.5, y: 8.1, z: 25.0 },
      { x: 4.5, y: -8.1, z: 25.0 },
    ],
    palette.cabinGlass,
    '#10131b',
    1.1,
    windshieldNorm,
    0.04,
  );
  if (windshieldVisible) {
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 7.85, y: -6.8, z: 19.0 },
        { x: 7.85, y: -2.0, z: 19.0 },
        { x: 4.85, y: -1.4, z: 24.4 },
        { x: 4.85, y: -5.4, z: 24.4 },
      ],
      'rgba(255, 255, 255, 0.56)',
    );
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 7.85, y: 0.4, z: 19.0 },
        { x: 7.85, y: 2.0, z: 19.0 },
        { x: 4.85, y: 2.4, z: 24.4 },
        { x: 4.85, y: 1.0, z: 24.4 },
      ],
      'rgba(255, 255, 255, 0.28)',
    );
  }

  // Боковые окна кабины (разделённые центральной стойкой, с backface culling)
  for (const side of [-1, 1] as const) {
    const sideNorm: LocalPoint3 = { x: 0, y: side, z: 0.18 };
    const yBot = side * 11.05;
    const yTop = side * 9.35;
    // Передняя секция бокового окна
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 0.5, y: yBot, z: 18.5 },
        { x: 7.2, y: yBot, z: 18.5 },
        { x: 3.6, y: yTop, z: 24.8 },
        { x: 0.5, y: yTop, z: 24.8 },
      ],
      palette.cabinGlass,
      '#10131b',
      1.0,
      sideNorm,
      0.04,
    );
    // Задняя форточка за стойкой
    drawLocalQuad(
      ctx,
      t,
      [
        { x: -5.4, y: yBot, z: 18.5 },
        { x: -0.9, y: yBot, z: 18.5 },
        { x: -0.9, y: yTop, z: 24.8 },
        { x: -5.1, y: yTop, z: 24.8 },
      ],
      '#1e2c44',
      '#10131b',
      1.0,
      sideNorm,
      0.04,
    );
  }

  // Заднее окно кабины (с backface culling)
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -6.7, y: -7.8, z: 19.4 },
      { x: -6.7, y: 7.8, z: 19.4 },
      { x: -6.25, y: 7.2, z: 24.4 },
      { x: -6.25, y: -7.2, z: 24.4 },
    ],
    '#1f2d47',
    '#10131b',
    1.0,
    NORM_REAR,
    0.04,
  );

  // Блик на крыше кабины
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -5.0, y: -7.6, z: 25.95 },
      { x: 2.8, y: -7.2, z: 25.95 },
      { x: 2.8, y: -4.4, z: 25.95 },
      { x: -5.0, y: -4.8, z: 25.95 },
    ],
    'rgba(255, 255, 255, 0.34)',
  );

  // Спаренная боевая турель/пушки на поворотном основании на крыше кабины
  drawLocalBox(ctx, t, -4.6, 2.2, -4.4, 4.4, 25.8, 27.1, DARK_METAL_PRISM, 1.1);
  drawLocalBox(ctx, t, -4.2, 3.2, -4.2, 4.2, 27.0, 29.8, STEEL_PRISM, 1.2);
  for (const side of [-1, 1] as const) {
    drawLocalTube(
      ctx,
      t,
      { x: 1.5, y: side * 2.4, z: 28.4 },
      { x: 13.4, y: side * 2.4, z: 28.4 },
      2.4,
      '#9da7ba',
      '#f1f5f9',
    );
    drawLocalDisc(ctx, t, {
      center: { x: 13.6, y: side * 2.4, z: 28.4 },
      radius: 1.35,
      normal: NORM_FRONT,
      uAxis: AXIS_Y,
      vAxis: AXIS_Z,
      fillStyle: '#11131a',
      strokeStyle: palette.accent,
      lineWidth: 0.9,
      segments: 10,
      cullThreshold: 0.04,
    });
  }

  // Ближний к камере навес над кузовом (нагнетатель при виде спереди, дуга при виде сзади)
  if (noseInFront) {
    drawLocalBox(ctx, t, 10.2, 18.8, -4.6, 4.6, 17.4, 21.4, CHROME_PRISM, 1.25);
    drawLocalBox(ctx, t, 11.4, 19.4, -3.9, 3.9, 21.3, 22.4, STEEL_PRISM, 1.0);
    if (facingCamera(localNormalToWorld(t, NORM_FRONT)) > 0.04) {
      drawLocalQuad(
        ctx,
        t,
        [
          { x: 19.0, y: -3.8, z: 18.0 },
          { x: 19.0, y: 3.8, z: 18.0 },
          { x: 19.0, y: 3.8, z: 21.0 },
          { x: 19.0, y: -3.8, z: 21.0 },
        ],
        '#14161e',
        BODY_OUTLINE,
        0.9,
      );
      for (const fy of [-2.3, 0, 2.3]) {
        drawLocalDisc(ctx, t, {
          center: { x: 19.15, y: fy, z: 19.5 },
          radius: 1.05,
          normal: NORM_FRONT,
          uAxis: AXIS_Y,
          vAxis: AXIS_Z,
          fillStyle: '#ff2b45',
          strokeStyle: '#4a0712',
          lineWidth: 0.75,
          segments: 10,
          cullThreshold: 0.04,
        });
      }
    }
  } else {
    drawDirtDevilRollBar(ctx, t);
  }

  // 4. Рычаги подвески и полуоси ближних колёс
  for (let i = 0; i < nearWheels.length; i += 1) {
    drawDirtDevilWheelSuspension(ctx, t, nearWheels[i], palette.accent);
  }

  // 5. Ближние 3D-колёса
  for (let i = 0; i < nearWheels.length; i += 1) {
    draw3DWheel(ctx, t, nearWheels[i], '#c4cbd8', '#525866');
  }
}

// ============================================================================
// СИЛУЭТ 2: MARAUDER — агрессивный багги-баха с открытой подвеской и каркасом
// ============================================================================

function drawMarauderWheelSuspension(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  wheel: WheelDef,
  accentColor: string,
): void {
  const sideSign = wheel.ly >= 0 ? 1 : -1;
  const isFront = wheel.lx > 0;
  const hubZ = wheel.radius;
  const hubY = wheel.ly - sideSign * (wheel.width * 0.28);

  if (isFront) {
    // Передние двойные A-рычаги
    drawLocalTube(
      ctx,
      t,
      { x: 18.6, y: sideSign * 6.8, z: 6.2 },
      { x: wheel.lx, y: hubY, z: hubZ - 0.5 },
      1.9,
      '#949eb0',
      '#e2e8f0',
    );
    drawLocalTube(
      ctx,
      t,
      { x: 12.2, y: sideSign * 8.2, z: 6.2 },
      { x: wheel.lx, y: hubY, z: hubZ - 0.5 },
      1.9,
      '#7f899c',
    );
    // Яркий передний амортизатор с контрастной пружиной
    const shockTop: LocalPoint3 = { x: 15.2, y: sideSign * 7.6, z: 11.4 };
    const shockBot: LocalPoint3 = { x: wheel.lx, y: hubY - sideSign * 0.6, z: hubZ + 0.6 };
    drawLocalTube(ctx, t, shockTop, shockBot, 2.4, accentColor, '#ffffff');
    for (const frac of [0.3, 0.52, 0.74]) {
      const mx = shockTop.x + (shockBot.x - shockTop.x) * frac;
      const my = shockTop.y + (shockBot.y - shockTop.y) * frac;
      const mz = shockTop.z + (shockBot.z - shockTop.z) * frac;
      drawLocalLine(
        ctx,
        t,
        { x: mx - 0.9, y: my, z: mz + 0.5 },
        { x: mx + 0.9, y: my, z: mz - 0.5 },
        '#141720',
        1.2,
      );
    }
  } else {
    // Задние массивные рычаги
    drawLocalTube(
      ctx,
      t,
      { x: -10.2, y: sideSign * 9.2, z: 7.4 },
      { x: wheel.lx, y: hubY, z: hubZ - 0.5 },
      2.3,
      '#949eb0',
      '#e2e8f0',
    );
    drawLocalTube(
      ctx,
      t,
      { x: -18.2, y: sideSign * 8.4, z: 7.4 },
      { x: wheel.lx, y: hubY, z: hubZ - 0.5 },
      2.3,
      '#7f899c',
    );
    // Яркий задний амортизатор с контрастными витками пружины
    const shockTop: LocalPoint3 = { x: -13.2, y: sideSign * 9.2, z: 13.8 };
    const shockBot: LocalPoint3 = { x: wheel.lx, y: hubY - sideSign * 0.8, z: hubZ + 0.8 };
    drawLocalTube(ctx, t, shockTop, shockBot, 2.6, accentColor, '#ffffff');
    for (const frac of [0.28, 0.5, 0.72]) {
      const mx = shockTop.x + (shockBot.x - shockTop.x) * frac;
      const my = shockTop.y + (shockBot.y - shockTop.y) * frac;
      const mz = shockTop.z + (shockBot.z - shockTop.z) * frac;
      drawLocalLine(
        ctx,
        t,
        { x: mx - 1.1, y: my, z: mz + 0.6 },
        { x: mx + 1.1, y: my, z: mz - 0.6 },
        '#141720',
        1.25,
      );
    }
  }
}

function drawMarauderRocketPod(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
  accentColor: string,
): void {
  const cy = side * 10.5;
  drawLocalBox(ctx, t, -2.5, 9.5, cy - 1.7, cy + 1.7, 11.2, 14.0, DARK_METAL_PRISM, 1.1);
  drawLocalTube(
    ctx,
    t,
    { x: 4.5, y: cy, z: 12.5 },
    { x: 12.5, y: cy, z: 12.5 },
    2.2,
    '#9aa4b8',
    '#f1f5f9',
  );
  drawLocalDisc(ctx, t, {
    center: { x: 12.7, y: cy, z: 12.5 },
    radius: 1.25,
    normal: NORM_FRONT,
    uAxis: AXIS_Y,
    vAxis: AXIS_Z,
    fillStyle: accentColor,
    strokeStyle: '#141720',
    lineWidth: 0.85,
    segments: 10,
    cullThreshold: 0.04,
  });
}

function drawMarauderFrontBumper(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  drawLocalTube(ctx, t, { x: 26.8, y: -7.2, z: 6.2 }, { x: 26.8, y: 7.2, z: 6.2 }, 2.1, '#c4ccd9', '#ffffff');
  drawLocalTube(ctx, t, { x: 24.5, y: -8.6, z: 5.4 }, { x: 26.8, y: -7.2, z: 6.2 }, 1.9, '#9aa4b8');
  drawLocalTube(ctx, t, { x: 24.5, y: 8.6, z: 5.4 }, { x: 26.8, y: 7.2, z: 6.2 }, 1.9, '#9aa4b8');
  drawLocalTube(ctx, t, { x: 25.8, y: -5.4, z: 9.2 }, { x: 25.8, y: 5.4, z: 9.2 }, 1.7, '#c4ccd9', '#ffffff');
  drawLocalTube(ctx, t, { x: 26.8, y: -5.4, z: 6.2 }, { x: 25.8, y: -5.4, z: 9.2 }, 1.6, '#9aa4b8');
  drawLocalTube(ctx, t, { x: 26.8, y: 5.4, z: 6.2 }, { x: 25.8, y: 5.4, z: 9.2 }, 1.6, '#9aa4b8');
}

function drawMarauderRearEngineAndSpoiler(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
  bodyColors: PrismColors,
  farSide: -1 | 1,
  nearSide: -1 | 1,
): void {
  // Открытый ребристый силовой агрегат сзади и парные выхлопные трубы
  drawLocalBox(ctx, t, -21.8, -13.2, -6.8, 6.8, 8.2, 14.6, STEEL_PRISM, 1.25);
  drawLocalBox(ctx, t, -20.8, -14.2, -5.6, -1.2, 14.5, 16.0, CHROME_PRISM, 0.95);
  drawLocalBox(ctx, t, -20.8, -14.2, 1.2, 5.6, 14.5, 16.0, CHROME_PRISM, 0.95);
  for (const rx of [-19.4, -17.5, -15.6]) {
    drawLocalLine(ctx, t, { x: rx, y: -5.2, z: 16.1 }, { x: rx, y: -1.5, z: 16.1 }, '#363d4d', 0.95);
    drawLocalLine(ctx, t, { x: rx, y: 1.5, z: 16.1 }, { x: rx, y: 5.2, z: 16.1 }, '#363d4d', 0.95);
  }
  for (const port of getCarExhaustLocalPorts('marauder')) {
    drawLocalTube(
      ctx,
      t,
      { x: port.x + 5.5, y: port.y, z: port.z - 0.8 },
      { x: port.x, y: port.y, z: port.z },
      2.6,
      '#b4bccb',
      '#f8fafc',
    );
  }

  // Задние красные габариты (ориентированные)
  drawOrientedRectLights(
    ctx,
    t,
    undefined,
    { x: -22.0, yOffset: 7.4, z: 10.6, halfW: 1.5, halfH: 1.0 },
  );

  // Стойки высокого заднего антикрыла и само антикрыло с отсортированными шайбами
  drawLocalTube(ctx, t, { x: -19.2, y: -6.8, z: 13.2 }, { x: -21.8, y: -6.8, z: 20.8 }, 2.1, '#393f4d');
  drawLocalTube(ctx, t, { x: -19.2, y: 6.8, z: 13.2 }, { x: -21.8, y: 6.8, z: 20.8 }, 2.1, '#393f4d');

  const farEndY = farSide * 15.2;
  drawLocalBox(ctx, t, -25.4, -18.6, farEndY - 0.85, farEndY + 0.85, 18.2, 23.4, bodyColors, 1.15);

  drawLocalPrism(
    ctx,
    t,
    [
      { x: -25.0, y: -15.0, z: 20.4 },
      { x: -19.0, y: -15.0, z: 19.6 },
      { x: -19.0, y: 15.0, z: 19.6 },
      { x: -25.0, y: 15.0, z: 20.4 },
    ],
    [
      { x: -25.0, y: -15.0, z: 22.1 },
      { x: -19.0, y: -15.0, z: 21.0 },
      { x: -19.0, y: 15.0, z: 21.0 },
      { x: -25.0, y: 15.0, z: 22.1 },
    ],
    {
      top: palette.accent,
      sideLight: bodyColors.sideLight,
      sideMid: bodyColors.sideMid,
      sideDark: bodyColors.sideDark,
    },
    1.35,
  );

  const nearEndY = nearSide * 15.2;
  drawLocalBox(ctx, t, -25.4, -18.6, nearEndY - 0.85, nearEndY + 0.85, 18.2, 23.4, bodyColors, 1.15);
}

function renderMarauder(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
  bodyColors: PrismColors,
): void {
  const { farWheels, nearWheels } = partitionWheels(t, MARAUDER_WHEELS);
  const { farSide, nearSide, noseInFront } = getCarOrientationOrder(t);

  // 1. Дальние 3D-колёса
  for (let i = 0; i < farWheels.length; i += 1) {
    draw3DWheel(ctx, t, farWheels[i], '#d4dae6', palette.accent);
  }

  // 2. Дальние рычаги подвески и амортизаторы
  for (let i = 0; i < farWheels.length; i += 1) {
    drawMarauderWheelSuspension(ctx, t, farWheels[i], palette.accent);
  }

  // 3. Дальняя бортовая ракетная направляющая
  drawMarauderRocketPod(ctx, t, farSide, palette.accent);

  // Дальний торец (при виде спереди — задний двигатель+спойлер до кабины; при виде сзади — передний бампер до носа)
  if (noseInFront) {
    drawMarauderRearEngineAndSpoiler(ctx, t, palette, bodyColors, farSide, nearSide);
  } else {
    drawMarauderFrontBumper(ctx, t);
  }

  // Основная капсула и клиновидный нос (от дальнего к ближнему)
  const drawNose = (): void => {
    drawLocalPrism(
      ctx,
      t,
      [
        { x: 4.0, y: -9.6, z: 4.8 },
        { x: 26.2, y: -4.4, z: 5.2 },
        { x: 26.2, y: 4.4, z: 5.2 },
        { x: 4.0, y: 9.6, z: 4.8 },
      ],
      [
        { x: 4.0, y: -9.0, z: 12.0 },
        { x: 25.5, y: -3.6, z: 8.2 },
        { x: 25.5, y: 3.6, z: 8.2 },
        { x: 4.0, y: 9.0, z: 12.0 },
      ],
      bodyColors,
      1.5,
    );
    // V-образная графика, воздухозаборник и блик на носу
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 6.8, y: -6.8, z: 12.15 },
        { x: 24.8, y: -1.6, z: 8.45 },
        { x: 24.8, y: 0, z: 8.45 },
        { x: 6.8, y: -3.4, z: 12.15 },
      ],
      palette.accent,
    );
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 6.8, y: 3.4, z: 12.15 },
        { x: 24.8, y: 0, z: 8.45 },
        { x: 24.8, y: 1.6, z: 8.45 },
        { x: 6.8, y: 6.8, z: 12.15 },
      ],
      palette.accent,
    );
    drawLocalBox(ctx, t, 8.2, 15.2, -2.6, 2.6, 11.4, 13.0, DARK_METAL_PRISM, 1.0);
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 8.5, y: -7.8, z: 11.9 },
        { x: 23.0, y: -3.2, z: 8.7 },
        { x: 23.0, y: -2.2, z: 8.7 },
        { x: 8.5, y: -6.2, z: 11.9 },
      ],
      'rgba(255, 255, 255, 0.34)',
    );
    for (const side of [-1, 1] as const) {
      drawRallyLamp(ctx, t, { x: 25.0, y: side * 3.8, z: 8.8 }, 2.1, '#d9faff');
    }
  };

  const drawCenterTub = (): void => {
    drawLocalPrism(
      ctx,
      t,
      [
        { x: -18.0, y: -10.2, z: 5.2 },
        { x: 5.6, y: -9.8, z: 4.8 },
        { x: 5.6, y: 9.8, z: 4.8 },
        { x: -18.0, y: 10.2, z: 5.2 },
      ],
      [
        { x: -17.0, y: -9.2, z: 12.8 },
        { x: 5.2, y: -9.1, z: 12.1 },
        { x: 5.2, y: 9.1, z: 12.1 },
        { x: -17.0, y: 9.2, z: 12.8 },
      ],
      bodyColors,
      1.5,
    );
  };

  if (noseInFront) {
    drawCenterTub();
    drawNose();
    drawMarauderFrontBumper(ctx, t);
  } else {
    drawNose();
    drawCenterTub();
  }

  // Ванна кокпита
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -12.0, y: -6.8, z: 12.9 },
      { x: 4.5, y: -6.0, z: 12.4 },
      { x: 4.5, y: 6.0, z: 12.4 },
      { x: -12.0, y: 6.8, z: 12.9 },
    ],
    '#141720',
    BODY_OUTLINE,
    1.1,
  );

  // Дальние стойки пространственного каркаса безопасности (roll cage)
  const farCageYBot = farSide * 7.6;
  const farCageYTop = farSide * 5.2;
  drawLocalTube(ctx, t, { x: 5.2, y: farSide * 6.8, z: 12.4 }, { x: 0.4, y: farCageYTop, z: 19.6 }, 1.85, '#cfd6e4', '#ffffff');
  drawLocalTube(ctx, t, { x: -12.4, y: farCageYBot, z: 12.8 }, { x: -9.6, y: farCageYTop, z: 20.0 }, 1.85, '#cfd6e4', '#ffffff');
  drawLocalTube(ctx, t, { x: 0.4, y: farCageYTop, z: 19.6 }, { x: -9.6, y: farCageYTop, z: 20.0 }, 1.85, '#cfd6e4', '#ffffff');
  drawLocalTube(ctx, t, { x: -9.6, y: farCageYTop, z: 19.4 }, { x: -16.8, y: farSide * 6.4, z: 13.4 }, 1.6, '#9ba5b8');

  // Узнаваемый силуэт шлема пилота внутри кокпита (с визором)
  drawLocalBox(ctx, t, -8.8, -5.0, -3.4, 3.4, 12.8, 15.6, DARK_METAL_PRISM, 1.0);
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -6.8, y: -2.8, z: 14.4 },
      { x: -1.6, y: -2.6, z: 14.4 },
      { x: -1.6, y: 2.6, z: 14.4 },
      { x: -6.8, y: 2.8, z: 14.4 },
    ],
    [
      { x: -6.2, y: -2.2, z: 18.6 },
      { x: -2.4, y: -2.0, z: 18.6 },
      { x: -2.4, y: 2.0, z: 18.6 },
      { x: -6.2, y: 2.2, z: 18.6 },
    ],
    { top: '#f8fafc', sideLight: '#dce3f0', sideMid: '#b5bfd1', sideDark: '#6b7488' },
    1.1,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -1.55, y: -2.1, z: 15.6 },
      { x: -1.55, y: 2.1, z: 15.6 },
      { x: -2.05, y: 1.9, z: 17.6 },
      { x: -2.05, y: -1.9, z: 17.6 },
    ],
    '#0f172a',
    palette.accent,
    0.85,
    { x: 0.92, y: 0, z: 0.35 },
    0.04,
  );

  // Наклонное тонированное ветровое стекло спереди каркаса
  const glassVisible = drawLocalQuad(
    ctx,
    t,
    [
      { x: 5.0, y: -6.3, z: 12.6 },
      { x: 5.0, y: 6.3, z: 12.6 },
      { x: 0.6, y: 4.9, z: 19.3 },
      { x: 0.6, y: -4.9, z: 19.3 },
    ],
    'rgba(100, 210, 255, 0.52)',
    '#141824',
    1.1,
    { x: 0.78, y: 0, z: 0.62 },
    0.02,
  );
  if (glassVisible) {
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 4.5, y: -4.6, z: 13.4 },
        { x: 4.5, y: -1.6, z: 13.4 },
        { x: 1.0, y: -1.0, z: 18.7 },
        { x: 1.0, y: -3.5, z: 18.7 },
      ],
      'rgba(255, 255, 255, 0.52)',
    );
  }

  // Поперечины и ближние стойки пространственного каркаса безопасности
  const nearCageYBot = nearSide * 7.6;
  const nearCageYTop = nearSide * 5.2;
  drawLocalTube(ctx, t, { x: 0.4, y: -5.2, z: 19.6 }, { x: 0.4, y: 5.2, z: 19.6 }, 1.9, '#d6dde9', '#ffffff');
  drawLocalTube(ctx, t, { x: -9.6, y: -5.2, z: 20.0 }, { x: -9.6, y: 5.2, z: 20.0 }, 1.9, '#d6dde9', '#ffffff');
  drawLocalTube(ctx, t, { x: 5.2, y: nearSide * 6.8, z: 12.4 }, { x: 0.4, y: nearCageYTop, z: 19.6 }, 1.9, '#d6dde9', '#ffffff');
  drawLocalTube(ctx, t, { x: -12.4, y: nearCageYBot, z: 12.8 }, { x: -9.6, y: nearCageYTop, z: 20.0 }, 1.9, '#d6dde9', '#ffffff');
  drawLocalTube(ctx, t, { x: 0.4, y: nearCageYTop, z: 19.6 }, { x: -9.6, y: nearCageYTop, z: 20.0 }, 1.9, '#d6dde9', '#ffffff');
  drawLocalTube(ctx, t, { x: -9.6, y: nearCageYTop, z: 19.4 }, { x: -16.8, y: nearSide * 6.4, z: 13.4 }, 1.65, '#9ba5b8', '#e2e8f0');

  // 4 раллийных мини-прожектора на верхней передней балке каркаса
  for (const ly of [-3.9, -1.3, 1.3, 3.9]) {
    drawRallyLamp(ctx, t, { x: 0.8, y: ly, z: 21.1 }, 1.5, '#fff6a6');
  }

  // При виде с кормы двигатель и спойлер рисуются ПОСЛЕ кабины
  if (!noseInFront) {
    drawMarauderRearEngineAndSpoiler(ctx, t, palette, bodyColors, farSide, nearSide);
  }

  // Ближняя бортовая ракетная направляющая
  drawMarauderRocketPod(ctx, t, nearSide, palette.accent);

  // 4. Ближние рычаги подвески и амортизаторы
  for (let i = 0; i < nearWheels.length; i += 1) {
    drawMarauderWheelSuspension(ctx, t, nearWheels[i], palette.accent);
  }

  // 5. Ближние 3D-колёса
  for (let i = 0; i < nearWheels.length; i += 1) {
    draw3DWheel(ctx, t, nearWheels[i], '#d4dae6', palette.accent);
  }
}

// ============================================================================
// СИЛУЭТ 3: BATTLE TRAK — тяжёлый штурмовой броневик-танк на 3D-гусеницах
// ============================================================================

function drawBattleTrakTread(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
): void {
  const y0 = side < 0 ? -18.4 : 12.0;
  const y1 = side < 0 ? -12.0 : 18.4;
  const yOuterFace = side < 0 ? y0 - 0.12 : y1 + 0.12;
  const yMid = (y0 + y1) * 0.5;
  const sideNorm: LocalPoint3 = { x: 0, y: side, z: 0 };

  // Массивный трапециевидный гусеничный блок
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -19.2, y: y0, z: 0.4 },
      { x: 19.2, y: y0, z: 0.4 },
      { x: 19.2, y: y1, z: 0.4 },
      { x: -19.2, y: y1, z: 0.4 },
    ],
    [
      { x: -23.6, y: y0, z: 10.6 },
      { x: 23.6, y: y0, z: 10.6 },
      { x: 23.6, y: y1, z: 10.6 },
      { x: -23.6, y: y1, z: 10.6 },
    ],
    TREAD_PRISM,
    1.45,
  );

  // Рельефные поперечные траки по верхней грани (с анимацией при движении)
  const speedXY = Math.hypot(t.car.vel.x, t.car.vel.y);
  const treadShift = speedXY > 12 ? (t.timeSec * Math.min(26, speedXY * 0.08)) % 5.2 : 0;
  for (let gx = -21.0 + treadShift; gx <= 21.5; gx += 5.2) {
    drawLocalLine(ctx, t, { x: gx, y: y0 + 0.5, z: 10.75 }, { x: gx, y: y1 - 0.5, z: 10.75 }, '#545c70', 1.35);
    drawLocalLine(ctx, t, { x: gx + 1.2, y: y0 + 0.5, z: 10.75 }, { x: gx + 1.2, y: y1 - 0.5, z: 10.75 }, '#11141c', 1.0);
  }

  // Поперечные траки на наклонных передней и задней гранях гусеницы (с backface culling)
  const frontSlopeNorm: LocalPoint3 = { x: 0.92, y: 0, z: -0.39 };
  if (facingCamera(localNormalToWorld(t, frontSlopeNorm)) > 0.05) {
    for (const f of [0.28, 0.56, 0.82]) {
      const fx = 19.2 + (23.6 - 19.2) * f;
      const fz = 0.4 + (10.6 - 0.4) * f;
      drawLocalLine(ctx, t, { x: fx + 0.1, y: y0 + 0.5, z: fz }, { x: fx + 0.1, y: y1 - 0.5, z: fz }, '#525a6e', 1.2);
    }
  }
  const rearSlopeNorm: LocalPoint3 = { x: -0.92, y: 0, z: -0.39 };
  if (facingCamera(localNormalToWorld(t, rearSlopeNorm)) > 0.05) {
    for (const f of [0.28, 0.56, 0.82]) {
      const rx = -19.2 - (23.6 - 19.2) * f;
      const rz = 0.4 + (10.6 - 0.4) * f;
      drawLocalLine(ctx, t, { x: rx - 0.1, y: y0 + 0.5, z: rz }, { x: rx - 0.1, y: y1 - 0.5, z: rz }, '#525a6e', 1.2);
    }
  }

  // 4 стальных опорных катка + 2 ведущие звёздочки СТРОГО на видимом внешнем борту через drawLocalDisc
  if (facingCamera(localNormalToWorld(t, sideNorm)) > 0.04) {
    // 2 ведущие/направляющие звёздочки (выше и ближе к краям)
    for (const sx of [-17.8, 17.8]) {
      drawLocalDisc(ctx, t, {
        center: { x: sx, y: yOuterFace, z: 7.4 },
        radius: 3.1,
        normal: sideNorm,
        uAxis: AXIS_X,
        vAxis: AXIS_Z,
        fillStyle: '#6a7387',
        strokeStyle: BODY_OUTLINE,
        lineWidth: 1.15,
        segments: 10,
      });
      drawLocalDisc(ctx, t, {
        center: { x: sx, y: yOuterFace + side * 0.12, z: 7.4 },
        radius: 1.35,
        normal: sideNorm,
        uAxis: AXIS_X,
        vAxis: AXIS_Z,
        fillStyle: '#b8c2d6',
        strokeStyle: '#1a1e28',
        lineWidth: 0.8,
        segments: 8,
      });
    }

    // 4 опорных катка внизу
    for (const rx of [-11.4, -3.8, 3.8, 11.4]) {
      drawLocalDisc(ctx, t, {
        center: { x: rx, y: yOuterFace, z: 4.5 },
        radius: 3.45,
        normal: sideNorm,
        uAxis: AXIS_X,
        vAxis: AXIS_Z,
        fillStyle: '#545c6e',
        strokeStyle: BODY_OUTLINE,
        lineWidth: 1.15,
        segments: 10,
      });
      drawLocalDisc(ctx, t, {
        center: { x: rx, y: yOuterFace + side * 0.08, z: 4.5 },
        radius: 2.2,
        normal: sideNorm,
        uAxis: AXIS_X,
        vAxis: AXIS_Z,
        fillStyle: '#7f899e',
        strokeStyle: '#1b1f29',
        lineWidth: 0.85,
        segments: 10,
      });
      drawLocalDisc(ctx, t, {
        center: { x: rx, y: yOuterFace + side * 0.15, z: 4.5 },
        radius: 0.95,
        normal: sideNorm,
        uAxis: AXIS_X,
        vAxis: AXIS_Z,
        fillStyle: '#cfd6e6',
        segments: 8,
      });
    }
  }

  // Скошенный верхний бронещиток над гусеницей с заклёпками
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24.0, y: yMid - 3.6, z: 10.6 },
      { x: 24.0, y: yMid - 3.6, z: 10.6 },
      { x: 24.0, y: yMid + 3.6, z: 10.6 },
      { x: -24.0, y: yMid + 3.6, z: 10.6 },
    ],
    [
      { x: -22.5, y: yMid - 3.1, z: 13.0 },
      { x: 22.5, y: yMid - 3.1, z: 13.0 },
      { x: 22.5, y: yMid + 3.1, z: 13.0 },
      { x: -22.5, y: yMid + 3.1, z: 13.0 },
    ],
    STEEL_PRISM,
    1.25,
  );
  drawRivets(
    ctx,
    t,
    [
      { x: -18, y: yMid + side * 3.35, z: 11.8 },
      { x: -9, y: yMid + side * 3.35, z: 11.8 },
      { x: 0, y: yMid + side * 3.35, z: 11.8 },
      { x: 9, y: yMid + side * 3.35, z: 11.8 },
      { x: 18, y: yMid + side * 3.35, z: 11.8 },
    ],
    sideNorm,
    0.95,
  );
}

function drawBattleTrakExhausts(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  for (const port of getCarExhaustLocalPorts('battle_trak')) {
    drawLocalBox(
      ctx,
      t,
      port.x,
      port.x + 5.8,
      port.y - 2.3,
      port.y + 2.3,
      port.z - 2.2,
      port.z + 2.2,
      STEEL_PRISM,
      1.25,
    );
    drawLocalDisc(ctx, t, {
      center: { x: port.x - 0.1, y: port.y, z: port.z },
      radius: 1.5,
      normal: NORM_REAR,
      uAxis: AXIS_Y,
      vAxis: AXIS_Z,
      fillStyle: '#11141c',
      strokeStyle: '#8f98ab',
      lineWidth: 0.9,
      segments: 10,
    });
  }
}

function drawBattleTrakRam(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  drawLocalPrism(
    ctx,
    t,
    [
      { x: 22.4, y: -16.6, z: 3.6 },
      { x: 29.2, y: -14.2, z: 4.2 },
      { x: 29.2, y: 14.2, z: 4.2 },
      { x: 22.4, y: 16.6, z: 3.6 },
    ],
    [
      { x: 22.0, y: -15.0, z: 13.6 },
      { x: 25.4, y: -13.0, z: 12.6 },
      { x: 25.4, y: 13.0, z: 12.6 },
      { x: 22.0, y: 15.0, z: 13.6 },
    ],
    STEEL_PRISM,
    1.5,
  );
  for (const ry of [-9.5, 0, 9.5]) {
    drawLocalLine(ctx, t, { x: 25.4, y: ry, z: 12.6 }, { x: 29.0, y: ry, z: 4.5 }, '#dce3f0', 1.35, NORM_FRONT);
  }
  for (const sy of [-10.4, -5.2, 0, 5.2, 10.4]) {
    const bL = projectLocal(t, { x: 27.4, y: sy - 1.55, z: 6.2 });
    const bR = projectLocal(t, { x: 27.4, y: sy + 1.55, z: 6.2 });
    const bTop = projectLocal(t, { x: 26.8, y: sy, z: 8.6 });
    const tip = projectLocal(t, { x: 33.0, y: sy, z: 6.8 });
    fillPoly(ctx, [bL, tip, bR], '#9da7ba', BODY_OUTLINE, 1.0);
    fillPoly(ctx, [bL, bTop, tip], '#e5ebf7', BODY_OUTLINE, 0.95);
    fillPoly(ctx, [bTop, bR, tip], '#b4bfd4', BODY_OUTLINE, 0.95);
  }
}

function renderBattleTrak(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
  bodyColors: PrismColors,
): void {
  const { farSide, nearSide, noseInFront } = getCarOrientationOrder(t);

  // 1. Дальняя 3D-гусеница
  drawBattleTrakTread(ctx, t, farSide);

  // 2. Дальний навес (выхлопные коллекторы при виде спереди, таранный отвал при виде сзади)
  if (noseInFront) {
    drawBattleTrakExhausts(ctx, t);
  } else {
    drawBattleTrakRam(ctx, t);
  }

  // 3. Многогранный бронекорпус из скошенных плит
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24.5, y: -14.2, z: 6.4 },
      { x: 23.0, y: -14.2, z: 6.4 },
      { x: 23.0, y: 14.2, z: 6.4 },
      { x: -24.5, y: 14.2, z: 6.4 },
    ],
    [
      { x: -23.0, y: -12.0, z: 17.6 },
      { x: 21.0, y: -11.6, z: 16.6 },
      { x: 21.0, y: 11.6, z: 16.6 },
      { x: -23.0, y: 12.0, z: 17.6 },
    ],
    bodyColors,
    1.65,
  );

  // Боковые бронеэкраны с заклёпками
  for (const side of [-1, 1] as const) {
    const sy = side * 13.0;
    const sNorm: LocalPoint3 = { x: 0, y: side, z: 0.2 };
    drawLocalQuad(
      ctx,
      t,
      [
        { x: -16.5, y: sy + side * 0.4, z: 12.4 },
        { x: 14.5, y: sy + side * 0.4, z: 12.2 },
        { x: 13.5, y: sy - side * 0.4, z: 16.2 },
        { x: -15.5, y: sy - side * 0.4, z: 16.8 },
      ],
      bodyColors.sideLight,
      BODY_OUTLINE,
      1.1,
      sNorm,
      0.04,
    );
    drawRivets(
      ctx,
      t,
      [
        { x: -12, y: sy, z: 14.6 },
        { x: -4, y: sy, z: 14.4 },
        { x: 4, y: sy, z: 14.2 },
        { x: 11, y: sy, z: 14.0 },
      ],
      sNorm,
      0.95,
    );
  }

  // Лобовая бронеплита с расшивкой, заклёпками и бликом
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 8.5, y: -11.0, z: 17.05 },
      { x: 20.5, y: -10.8, z: 16.75 },
      { x: 20.5, y: 10.8, z: 16.75 },
      { x: 8.5, y: 11.0, z: 17.05 },
    ],
    bodyColors.sideLight,
    BODY_OUTLINE,
    1.15,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 9.8, y: -9.4, z: 17.15 },
      { x: 19.2, y: -9.2, z: 16.9 },
      { x: 19.2, y: -6.2, z: 16.9 },
      { x: 9.8, y: -6.4, z: 17.15 },
    ],
    'rgba(255, 255, 255, 0.28)',
  );
  drawRivets(
    ctx,
    t,
    [
      { x: 19.2, y: -9.2, z: 16.95 },
      { x: 19.2, y: -3.2, z: 16.95 },
      { x: 19.2, y: 3.2, z: 16.95 },
      { x: 19.2, y: 9.2, z: 16.95 },
    ],
    NORM_UP,
    0.9,
  );

  // Задняя вентиляционная решётка моторного отсека (верхняя палуба + кормовой торец с backface culling)
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -22.0, y: -8.6, z: 17.75 },
      { x: -15.8, y: -8.6, z: 17.65 },
      { x: -15.8, y: 8.6, z: 17.65 },
      { x: -22.0, y: 8.6, z: 17.75 },
    ],
    '#171a24',
    '#4f5769',
    1.0,
  );
  for (const gx of [-20.8, -19.2, -17.6]) {
    drawLocalLine(ctx, t, { x: gx, y: -8.0, z: 17.85 }, { x: gx, y: 8.0, z: 17.85 }, '#626b80', 1.15);
  }
  const rearVentVis = drawLocalQuad(
    ctx,
    t,
    [
      { x: -23.85, y: -6.6, z: 11.4 },
      { x: -23.85, y: 6.6, z: 11.4 },
      { x: -23.35, y: 6.2, z: 15.8 },
      { x: -23.35, y: -6.2, z: 15.8 },
    ],
    '#161922',
    '#6a7387',
    1.0,
    NORM_REAR,
    0.04,
  );
  if (rearVentVis) {
    for (const vz of [12.4, 13.6, 14.8]) {
      drawLocalLine(ctx, t, { x: -23.75, y: -5.8, z: vz }, { x: -23.75, y: 5.8, z: vz }, '#7c869c', 1.0);
    }
  }

  // 4. Ближний навес (таранный отвал при виде спереди, выхлопные коллекторы при виде сзади)
  if (noseInFront) {
    drawBattleTrakRam(ctx, t);
  } else {
    drawBattleTrakExhausts(ctx, t);
  }

  // 5. Скошенная бронированная рубка (башня)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -15.2, y: -10.8, z: 17.3 },
      { x: 10.6, y: -10.2, z: 16.9 },
      { x: 10.6, y: 10.2, z: 16.9 },
      { x: -15.2, y: 10.8, z: 17.3 },
    ],
    [
      { x: -13.2, y: -8.8, z: 25.0 },
      { x: 7.0, y: -8.4, z: 24.7 },
      { x: 7.0, y: 8.4, z: 24.7 },
      { x: -13.2, y: 8.8, z: 25.0 },
    ],
    bodyColors,
    1.55,
  );

  // Углублённый светящийся неоновый визор на лбу рубки (с backface culling)
  const visorNorm: LocalPoint3 = { x: 0.9, y: 0, z: 0.42 };
  const visorVis = drawLocalQuad(
    ctx,
    t,
    [
      { x: 9.75, y: -7.8, z: 18.8 },
      { x: 9.75, y: 7.8, z: 18.8 },
      { x: 8.3, y: 7.2, z: 22.2 },
      { x: 8.3, y: -7.2, z: 22.2 },
    ],
    '#0d111a',
    BODY_OUTLINE,
    1.05,
    visorNorm,
    0.04,
  );
  if (visorVis) {
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 9.65, y: -6.9, z: 19.4 },
        { x: 9.65, y: 6.9, z: 19.4 },
        { x: 8.6, y: 6.4, z: 21.6 },
        { x: 8.6, y: -6.4, z: 21.6 },
      ],
      palette.cabinGlass,
    );
    drawLocalQuad(
      ctx,
      t,
      [
        { x: 9.5, y: -5.2, z: 19.8 },
        { x: 9.5, y: -1.4, z: 19.8 },
        { x: 8.8, y: -1.0, z: 21.2 },
        { x: 8.8, y: -4.4, z: 21.2 },
      ],
      'rgba(255, 255, 255, 0.58)',
    );
  }

  // Боковые смотровые щели рубки (с backface culling)
  for (const side of [-1, 1] as const) {
    drawLocalQuad(
      ctx,
      t,
      [
        { x: -3.5, y: side * 9.9, z: 19.8 },
        { x: 4.5, y: side * 9.7, z: 19.6 },
        { x: 3.6, y: side * 9.1, z: 21.8 },
        { x: -3.2, y: side * 9.3, z: 22.0 },
      ],
      palette.cabinGlass,
      '#0d1018',
      0.95,
      { x: 0, y: side, z: 0.26 },
      0.04,
    );
  }

  // Командирский люк на крыше рубки и блик
  drawLocalDisc(ctx, t, {
    center: { x: -9.8, y: -3.6, z: 25.15 },
    radius: 2.6,
    normal: NORM_UP,
    uAxis: AXIS_X,
    vAxis: AXIS_Y,
    fillStyle: '#5d6678',
    strokeStyle: BODY_OUTLINE,
    lineWidth: 1.1,
    segments: 10,
  });
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -6.0, y: -7.2, z: 25.0 },
      { x: 5.5, y: -6.8, z: 24.85 },
      { x: 5.5, y: -4.6, z: 24.85 },
      { x: -6.0, y: -5.0, z: 25.0 },
    ],
    'rgba(255, 255, 255, 0.30)',
  );

  // 6. Массивная спаренная ракетная установка на башне (короб + 2 ствола с дульными кольцами)
  drawLocalBox(ctx, t, -9.8, 4.8, -5.8, 5.8, 25.0, 29.2, DARK_METAL_PRISM, 1.35);
  drawLocalBox(ctx, t, -8.5, 4.0, -4.6, 4.6, 29.1, 30.1, STEEL_PRISM, 1.0);
  for (const side of [-1, 1] as const) {
    drawLocalTube(
      ctx,
      t,
      { x: -4.5, y: side * 3.0, z: 27.6 },
      { x: 13.8, y: side * 3.0, z: 27.6 },
      3.1,
      '#9aa4b8',
      '#eef2ff',
    );
    drawLocalDisc(ctx, t, {
      center: { x: 14.0, y: side * 3.0, z: 27.6 },
      radius: 1.75,
      normal: NORM_FRONT,
      uAxis: AXIS_Y,
      vAxis: AXIS_Z,
      fillStyle: '#11141c',
      strokeStyle: palette.accent,
      lineWidth: 1.05,
      segments: 10,
      cullThreshold: 0.04,
    });
  }

  // Ориентированные передние фары и задние габариты
  drawOrientedRectLights(
    ctx,
    t,
    { x: 22.9, yOffset: 9.8, z: 14.0, halfW: 1.7, halfH: 1.1, color: '#ffd873' },
    { x: -24.45, yOffset: 10.6, z: 14.0, halfW: 1.5, halfH: 1.0 },
  );

  // 7. Ближняя 3D-гусеница
  drawBattleTrakTread(ctx, t, nearSide);
}

// ============================================================================
// СИЛУЭТ 4: AIR BLADE — футуристичный реактивный ховер-перехватчик
// ============================================================================

function drawAirBladeCanardAndPylon(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
  bodyColors: PrismColors,
  accentColor: string,
): void {
  // Передняя плоскость-канард (порядок вершин против часовой стрелки при взгляде сверху +z)
  const canardBottom: [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3] =
    side > 0
      ? [
          { x: 9.2, y: 6.8, z: 8.6 },
          { x: 20.5, y: 6.2, z: 9.2 },
          { x: 15.2, y: 14.2, z: 8.6 },
          { x: 8.8, y: 13.6, z: 8.4 },
        ]
      : [
          { x: 8.8, y: -13.6, z: 8.4 },
          { x: 15.2, y: -14.2, z: 8.6 },
          { x: 20.5, y: -6.2, z: 9.2 },
          { x: 9.2, y: -6.8, z: 8.6 },
        ];
  const canardTop: [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3] =
    side > 0
      ? [
          { x: 9.2, y: 6.8, z: 10.2 },
          { x: 20.5, y: 6.2, z: 10.5 },
          { x: 15.2, y: 14.2, z: 9.7 },
          { x: 8.8, y: 13.6, z: 9.5 },
        ]
      : [
          { x: 8.8, y: -13.6, z: 9.5 },
          { x: 15.2, y: -14.2, z: 9.7 },
          { x: 20.5, y: -6.2, z: 10.5 },
          { x: 9.2, y: -6.8, z: 10.2 },
        ];
  drawLocalPrism(ctx, t, canardBottom, canardTop, bodyColors, 1.2);

  // Подкрыльевой курсовой пусковой пилон
  const py = side * 10.2;
  drawLocalBox(ctx, t, 3.0, 14.5, py - 1.4, py + 1.4, 7.4, 9.6, DARK_METAL_PRISM, 1.05);
  drawLocalTube(
    ctx,
    t,
    { x: 9.5, y: py, z: 8.6 },
    { x: 18.4, y: py, z: 8.6 },
    2.0,
    '#8e98ad',
    '#e2e8f0',
  );
  drawLocalDisc(ctx, t, {
    center: { x: 18.6, y: py, z: 8.6 },
    radius: 1.15,
    normal: NORM_FRONT,
    uAxis: AXIS_Y,
    vAxis: AXIS_Z,
    fillStyle: accentColor,
    strokeStyle: '#0f131c',
    lineWidth: 0.8,
    segments: 8,
    cullThreshold: 0.04,
  });
}

function drawAirBladeTurbine(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
  palette: CarColorPalette,
  bodyColors: PrismColors,
): void {
  const cy = side * 13.6;
  const r = 4.0;

  // Многогранная (8-гранный профиль со скосами) реактивная гондола турбины
  // Нижняя скошенная секция
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24.5, y: cy - r * 0.72, z: 6.8 },
      { x: 6.2, y: cy - r * 0.64, z: 7.4 },
      { x: 6.2, y: cy + r * 0.64, z: 7.4 },
      { x: -24.5, y: cy + r * 0.72, z: 6.8 },
    ],
    [
      { x: -25.2, y: cy - r, z: 8.8 },
      { x: 6.8, y: cy - r * 0.88, z: 9.2 },
      { x: 6.8, y: cy + r * 0.88, z: 9.2 },
      { x: -25.2, y: cy + r, z: 8.8 },
    ],
    DARK_METAL_PRISM,
    1.15,
  );
  // Центральная основная секция гондолы
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -25.2, y: cy - r, z: 8.8 },
      { x: 6.8, y: cy - r * 0.88, z: 9.2 },
      { x: 6.8, y: cy + r * 0.88, z: 9.2 },
      { x: -25.2, y: cy + r, z: 8.8 },
    ],
    [
      { x: -25.2, y: cy - r, z: 12.8 },
      { x: 6.8, y: cy - r * 0.88, z: 12.6 },
      { x: 6.8, y: cy + r * 0.88, z: 12.6 },
      { x: -25.2, y: cy + r, z: 12.8 },
    ],
    STEEL_PRISM,
    1.25,
  );
  // Верхний скошенный кожух гондолы
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -25.2, y: cy - r, z: 12.8 },
      { x: 6.8, y: cy - r * 0.88, z: 12.6 },
      { x: 6.8, y: cy + r * 0.88, z: 12.6 },
      { x: -25.2, y: cy + r, z: 12.8 },
    ],
    [
      { x: -24.5, y: cy - r * 0.7, z: 14.8 },
      { x: 6.0, y: cy - r * 0.62, z: 14.4 },
      { x: 6.0, y: cy + r * 0.62, z: 14.4 },
      { x: -24.5, y: cy + r * 0.7, z: 14.8 },
    ],
    DARK_METAL_PRISM,
    1.25,
  );

  // Акцентная полоса и рёбра охлаждения сверху
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -18.5, y: cy - 1.7, z: 14.9 },
      { x: 2.8, y: cy - 1.4, z: 14.55 },
      { x: 2.8, y: cy + 1.4, z: 14.55 },
      { x: -18.5, y: cy + 1.7, z: 14.9 },
    ],
    palette.accent,
  );
  for (const gx of [-14.0, -9.5, -5.0, -0.5]) {
    drawLocalLine(ctx, t, { x: gx, y: cy - 2.3, z: 14.8 }, { x: gx, y: cy + 2.3, z: 14.8 }, '#1a1f2c', 0.95);
  }

  // 3D-воздухозаборник спереди (виден ТОЛЬКО со стороны носа через drawLocalDisc!)
  const intakeVisible = drawLocalDisc(ctx, t, {
    center: { x: 6.95, y: cy, z: 10.9 },
    radius: 3.35,
    normal: NORM_FRONT,
    uAxis: AXIS_Y,
    vAxis: AXIS_Z,
    fillStyle: '#111521',
    strokeStyle: '#72efdd',
    lineWidth: 1.2,
    segments: 12,
    cullThreshold: 0.04,
  });
  if (intakeVisible) {
    // Лопатки компрессора внутри воздухозаборника
    for (let b = 0; b < 4; b += 1) {
      const a = (b / 4) * Math.PI + t.timeSec * 6;
      const dy = Math.cos(a) * 2.7;
      const dz = Math.sin(a) * 2.7;
      drawLocalLine(
        ctx,
        t,
        { x: 7.05, y: cy - dy, z: 10.9 - dz },
        { x: 7.05, y: cy + dy, z: 10.9 + dz },
        '#4c566e',
        1.05,
      );
    }
    drawLocalDisc(ctx, t, {
      center: { x: 7.12, y: cy, z: 10.9 },
      radius: 1.05,
      normal: NORM_FRONT,
      uAxis: AXIS_Y,
      vAxis: AXIS_Z,
      fillStyle: '#cbd5e1',
      strokeStyle: '#141720',
      lineWidth: 0.7,
      segments: 8,
      cullThreshold: 0.04,
    });
  }

  // 3D-сопло сзади с пульсирующим бирюзовым ядром (видно ТОЛЬКО со стороны кормы!)
  const nozzleVisible = drawLocalDisc(ctx, t, {
    center: { x: -25.4, y: cy, z: 10.8 },
    radius: 3.65,
    normal: NORM_REAR,
    uAxis: AXIS_Y,
    vAxis: AXIS_Z,
    fillStyle: '#121622',
    strokeStyle: '#8f9ab0',
    lineWidth: 1.3,
    segments: 12,
    cullThreshold: 0.04,
  });
  if (nozzleVisible) {
    const glowPulse = 0.78 + Math.sin(t.timeSec * 14 + side) * 0.22;
    drawLocalDisc(ctx, t, {
      center: { x: -25.55, y: cy, z: 10.8 },
      radius: 2.55 * glowPulse,
      normal: NORM_REAR,
      uAxis: AXIS_Y,
      vAxis: AXIS_Z,
      fillStyle: '#00f5d4',
      segments: 12,
      cullThreshold: 0.04,
    });
    drawLocalDisc(ctx, t, {
      center: { x: -25.65, y: cy, z: 10.8 },
      radius: 1.25 * glowPulse,
      normal: NORM_REAR,
      uAxis: AXIS_Y,
      vAxis: AXIS_Z,
      fillStyle: '#e6fffb',
      segments: 10,
      cullThreshold: 0.04,
    });
  }

  // Наклонный киль-стабилизатор поверх турбины с акцентной полосой
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -23.6, y: cy - 1.2, z: 14.5 },
      { x: -10.0, y: cy - 1.2, z: 14.5 },
      { x: -10.0, y: cy + 1.2, z: 14.5 },
      { x: -23.6, y: cy + 1.2, z: 14.5 },
    ],
    [
      { x: -27.0, y: cy + side * 2.4 - 0.9, z: 23.8 },
      { x: -17.5, y: cy + side * 2.4 - 0.9, z: 23.0 },
      { x: -17.5, y: cy + side * 2.4 + 0.9, z: 23.0 },
      { x: -27.0, y: cy + side * 2.4 + 0.9, z: 23.8 },
    ],
    {
      top: palette.accent,
      sideLight: bodyColors.top,
      sideMid: bodyColors.sideMid,
      sideDark: bodyColors.sideDark,
    },
    1.35,
  );
}

function renderAirBlade(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
  bodyColors: PrismColors,
): void {
  const { farSide, nearSide, noseInFront } = getCarOrientationOrder(t);

  // 1. Дальняя турбина, киль, канард и подкрыльевой пусковой пилон
  drawAirBladeTurbine(ctx, t, farSide, palette, bodyColors);
  drawAirBladeCanardAndPylon(ctx, t, farSide, bodyColors, palette.accent);

  // 2. Многосоставной остроносый дельта-фюзеляж (от дальней секции к ближней)
  const drawRearHull = (): void => {
    drawLocalPrism(
      ctx,
      t,
      [
        { x: -22.5, y: -13.0, z: 7.4 },
        { x: 10.2, y: -8.6, z: 7.8 },
        { x: 10.2, y: 8.6, z: 7.8 },
        { x: -22.5, y: 13.0, z: 7.4 },
      ],
      [
        { x: -21.0, y: -10.6, z: 15.2 },
        { x: 9.6, y: -7.2, z: 14.4 },
        { x: 9.6, y: 7.2, z: 14.4 },
        { x: -21.0, y: 10.6, z: 15.2 },
      ],
      bodyColors,
      1.55,
    );
  };
  const drawNoseCone = (): void => {
    drawLocalPrism(
      ctx,
      t,
      [
        { x: 9.6, y: -8.6, z: 7.8 },
        { x: 30.2, y: -2.0, z: 8.8 },
        { x: 30.2, y: 2.0, z: 8.8 },
        { x: 9.6, y: 8.6, z: 7.8 },
      ],
      [
        { x: 9.2, y: -7.1, z: 14.4 },
        { x: 29.4, y: -1.3, z: 10.8 },
        { x: 29.4, y: 1.3, z: 10.8 },
        { x: 9.2, y: 7.1, z: 14.4 },
      ],
      bodyColors,
      1.55,
    );
  };

  if (noseInFront) {
    drawRearHull();
    drawNoseCone();
  } else {
    drawNoseCone();
    drawRearHull();
  }

  // Боковые воздухозаборники на фюзеляже с неоновой кромкой (с backface culling)
  for (const side of [-1, 1] as const) {
    drawLocalQuad(
      ctx,
      t,
      [
        { x: -4.0, y: side * 10.8, z: 9.2 },
        { x: 7.2, y: side * 8.6, z: 9.4 },
        { x: 6.5, y: side * 7.8, z: 12.8 },
        { x: -4.2, y: side * 9.8, z: 13.2 },
      ],
      '#131826',
      '#00f5d4',
      1.05,
      { x: 0.2, y: side, z: 0.2 },
      0.04,
    );
  }

  // Линии расшивки бронепанелей, стреловидная полоса и спекулярный блик
  drawLocalLine(ctx, t, { x: -8.5, y: -9.4, z: 15.0 }, { x: -8.5, y: 9.4, z: 15.0 }, BODY_OUTLINE, 0.95);
  drawLocalLine(ctx, t, { x: 9.5, y: -7.1, z: 14.5 }, { x: 9.5, y: 7.1, z: 14.5 }, BODY_OUTLINE, 0.95);

  drawLocalQuad(
    ctx,
    t,
    [
      { x: 4.5, y: -3.2, z: 14.7 },
      { x: 28.6, y: -0.85, z: 11.05 },
      { x: 28.6, y: 0.85, z: 11.05 },
      { x: 4.5, y: 3.2, z: 14.7 },
    ],
    palette.accent,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -16.5, y: -9.0, z: 15.25 },
      { x: 24.5, y: -3.0, z: 11.75 },
      { x: 24.5, y: -1.8, z: 11.75 },
      { x: -16.5, y: -6.6, z: 15.25 },
    ],
    'rgba(255, 255, 255, 0.34)',
  );

  // Панорамный многогранный фонарь кокпита истребителя
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -13.0, y: -6.6, z: 15.0 },
      { x: 13.8, y: -4.0, z: 13.8 },
      { x: 13.8, y: 4.0, z: 13.8 },
      { x: -13.0, y: 6.6, z: 15.0 },
    ],
    [
      { x: -10.5, y: -4.2, z: 21.8 },
      { x: 4.8, y: -2.5, z: 20.6 },
      { x: 4.8, y: 2.5, z: 20.6 },
      { x: -10.5, y: 4.2, z: 21.8 },
    ],
    {
      top: palette.cabinGlass,
      sideLight: palette.cabinGlass,
      sideMid: '#2b5d8a',
      sideDark: '#132238',
    },
    1.45,
  );

  // Тонкий металлический переплёт фонаря кабины (поперечная арка + продольная полоса)
  drawLocalLine(ctx, t, { x: -1.5, y: -5.4, z: 14.5 }, { x: -1.5, y: -3.4, z: 21.2 }, '#1b2333', 1.35, { x: 0, y: -1, z: 0.4 });
  drawLocalLine(ctx, t, { x: -1.5, y: 5.4, z: 14.5 }, { x: -1.5, y: 3.4, z: 21.2 }, '#1b2333', 1.35, { x: 0, y: 1, z: 0.4 });
  drawLocalLine(ctx, t, { x: -1.5, y: -3.4, z: 21.3 }, { x: -1.5, y: 3.4, z: 21.3 }, '#1b2333', 1.45);
  drawLocalLine(ctx, t, { x: -10.4, y: 0, z: 21.9 }, { x: 4.8, y: 0, z: 20.7 }, 'rgba(20, 28, 42, 0.7)', 1.0);

  // Двойной диагональный блик на фонаре истребителя
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -8.6, y: -3.4, z: 21.95 },
      { x: 3.6, y: -1.7, z: 20.75 },
      { x: 3.6, y: -0.3, z: 20.75 },
      { x: -8.6, y: -1.4, z: 21.95 },
    ],
    'rgba(255, 255, 255, 0.64)',
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 5.4, y: -2.0, z: 20.1 },
      { x: 12.2, y: -2.6, z: 14.9 },
      { x: 12.2, y: -1.2, z: 14.9 },
      { x: 5.4, y: -0.8, z: 20.1 },
    ],
    'rgba(255, 255, 255, 0.48)',
    undefined,
    1,
    { x: 0.8, y: 0, z: 0.6 },
    0.04,
  );

  // Ориентированные неоновые фары и задние габариты
  drawOrientedRectLights(
    ctx,
    t,
    { x: 29.8, yOffset: 1.0, z: 9.7, halfW: 0.65, halfH: 0.6, color: '#72efdd' },
    { x: -22.2, yOffset: 5.6, z: 11.8, halfW: 1.8, halfH: 0.9 },
  );

  // 3. Ближний канард, подкрыльевой пилон и ближняя 3D-турбина с килем
  drawAirBladeCanardAndPylon(ctx, t, nearSide, bodyColors, palette.accent);
  drawAirBladeTurbine(ctx, t, nearSide, palette, bodyColors);
}

/**
 * Изометрический 3D/2.5D-рендер автомобиля любого из 4 классов
 * (Dirt Devil, Marauder, Battle Trak, Air Blade) с честными 3D-колёсами,
 * точным backface culling, дульными вспышками, тенями, фарами и пламенем нитро.
 */
export function renderCar(
  ctx: CanvasRenderingContext2D,
  car: Car,
  camera: Vec2,
  viewportCenter: Vec2,
  timeSec = 0,
  options?: CarRenderOptions,
): void {
  if (
    car.isDestroyed ||
    !Number.isFinite(car.pos.x) ||
    !Number.isFinite(car.pos.y) ||
    !Number.isFinite(car.pos.z) ||
    !Number.isFinite(car.angle)
  ) {
    return;
  }

  const isShowcase = options?.detail === 'showcase';
  const centerScreen = !isShowcase ? worldToIso(car.pos, camera, viewportCenter) : null;
  if (centerScreen) {
    // Viewport culling в гонке: не проецируем и не рисуем машины далеко за краем экрана
    if (
      centerScreen.x < -CAR_CULL_MARGIN ||
      centerScreen.x > ctx.canvas.width + CAR_CULL_MARGIN ||
      centerScreen.y < -CAR_CULL_MARGIN ||
      centerScreen.y > ctx.canvas.height + CAR_CULL_MARGIN
    ) {
      return;
    }
  }
  const wheelSegments = isShowcase ? SHOWCASE_WHEEL_SEGMENTS : RACE_WHEEL_SEGMENTS;
  const palette = CAR_COLOR_PALETTES[car.color];
  const bodyColors = BODY_PRISM_COLORS[car.color];
  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);

  // Усиление визуального тангажа для чёткого чтения прыжков и трамплинов под углом 30°
  const rawPitch = Number.isFinite(car.pitch) ? car.pitch : 0;
  const visualPitch = Math.max(
    VISUAL_PITCH_MIN,
    Math.min(VISUAL_PITCH_MAX, rawPitch * VISUAL_PITCH_BOOST),
  );
  const cosP = Math.cos(visualPitch);
  const sinP = Math.sin(visualPitch);

  // Плавное левитирующее покачивание по высоте z для ховера Air Blade
  const hoverBob = car.classId === 'air_blade' ? Math.sin(timeSec * 5.5) * 1.6 : 0;

  const transform: CarTransform = {
    car,
    cosA,
    sinA,
    cosP,
    sinP,
    zBase: car.pos.z + hoverBob,
    camera,
    viewportCenter,
    timeSec,
    wheelSegments,
    isShowcase,
  };

  // 1. Общая тень и контактные тени колёс / гусениц или антиграв-свечение строго на полотне
  renderGroundShadows(ctx, transform);

  // 2. Короткий полупрозрачный пучок света фар впереди по курсу
  const beamColor =
    car.classId === 'air_blade'
      ? 'rgba(114, 239, 221, 0.14)'
      : 'rgba(255, 244, 185, 0.13)';
  const beamFrontX = car.classId === 'air_blade' ? 28 : car.classId === 'marauder' ? 25 : 24;
  const beamYOffset = car.classId === 'air_blade' ? 4.5 : car.classId === 'marauder' ? 4.8 : 8.5;
  drawHeadlightBeamsOnGround(ctx, transform, beamFrontX, beamYOffset, 34, beamColor);

  // 3. Точная 3D-глубина центра и кормы для корректного порядка пламени нитро и дульных вспышек
  const centerDepth = depth3D(localToWorld(transform, { x: 0, y: 0, z: 10 }));
  const rearDepth = depth3D(localToWorld(transform, { x: -26, y: 0, z: 10 }));
  const flameBehindBody = rearDepth <= centerDepth;

  // Быстрый гоночный путь ('race'): 1 drawImage из ленивого 3D-спрайт-кэша (48×3) без ctx.save/restore
  if (!isShowcase && centerScreen) {
    const angleBin = quantizeRaceAngleBin(car.angle);
    const pitchBin = quantizeRacePitchBin(visualPitch);
    const sprite = getCarRaceSprite(car.classId, car.color, angleBin, pitchBin);

    if (sprite) {
      const hasInvulnBlink = car.invulnerableTimer > 0;
      const prevAlpha = ctx.globalAlpha;
      if (hasInvulnBlink) {
        const blinkLow = Math.floor(car.invulnerableTimer * 16) % 2 === 0;
        ctx.globalAlpha = prevAlpha * (blinkLow ? 0.35 : 0.95);
      }

      if (flameBehindBody) {
        renderNitroFlames(ctx, transform);
      }
      renderMuzzleFlashes(ctx, transform, true, centerDepth);

      // hoverBob поднимает машину по Z -> в изометрии (ISO_SCALE_Z = 1) сдвигает Y вверх на hoverBob
      const drawX = Math.round(centerScreen.x - CAR_SPRITE_ANCHOR_X);
      const drawY = Math.round(centerScreen.y - hoverBob - CAR_SPRITE_ANCHOR_Y);
      ctx.drawImage(sprite, drawX, drawY);

      if (!flameBehindBody) {
        renderNitroFlames(ctx, transform);
      }
      renderMuzzleFlashes(ctx, transform, false, centerDepth);

      if (hasInvulnBlink) {
        ctx.globalAlpha = prevAlpha;
      }
      return;
    }
  }

  // Полный векторный 3D-рендер для шоурума ('showcase') и fallback без DOM
  ctx.save();
  // Выставляем round один раз на всю машину, чтобы drawLocalTube не делал лишние save/restore
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (car.invulnerableTimer > 0) {
    const blinkLow = Math.floor(car.invulnerableTimer * 16) % 2 === 0;
    ctx.globalAlpha = blinkLow ? 0.35 : 0.95;
  }

  if (flameBehindBody) {
    renderNitroFlames(ctx, transform);
  }
  renderMuzzleFlashes(ctx, transform, true, centerDepth);

  // 4. Высокодетализированный 3D-силуэт выбранного класса
  renderCarBodyMesh(ctx, car.classId, transform, palette, bodyColors);

  if (!flameBehindBody) {
    renderNitroFlames(ctx, transform);
  }
  renderMuzzleFlashes(ctx, transform, false, centerDepth);

  ctx.restore();
}
