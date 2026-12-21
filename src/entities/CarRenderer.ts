import type { Car, Vec2 } from '../types/index.ts';
import { isoDepth, worldToIso } from '../tracks/isoProjection.ts';
import { CAR_COLOR_PALETTES } from './CarFactory.ts';

interface LocalPoint3 {
  x: number;
  y: number;
  z: number;
}

interface WheelDef {
  lx: number;
  ly: number;
  radius: number;
  width: number;
}

const WHEELS: readonly WheelDef[] = [
  { lx: 15, ly: -15, radius: 7.5, width: 5.5 },  // переднее левое
  { lx: 15, ly: 15, radius: 7.5, width: 5.5 },   // переднее правое
  { lx: -14, ly: -16, radius: 9.0, width: 6.5 }, // заднее левое (крупнее)
  { lx: -14, ly: 16, radius: 9.0, width: 6.5 },  // заднее правое (крупнее)
];

/**
 * Переводит локальную точку кузова (в системе координат машины) в экранную изометрию.
 */
function projectLocal(
  car: Car,
  cosA: number,
  sinA: number,
  local: LocalPoint3,
  camera: Vec2,
  viewportCenter: Vec2,
  zBase: number,
): Vec2 {
  const wx = car.pos.x + local.x * cosA - local.y * sinA;
  const wy = car.pos.y + local.x * sinA + local.y * cosA;
  const wz = zBase + local.z;
  return worldToIso({ x: wx, y: wy, z: wz }, camera, viewportCenter);
}

/**
 * Рисует заполненный многоугольник по массиву 2D-точек.
 */
function fillPoly(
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
 * Рисует 3D-блок в локальных координатах машины с корректным порядком видимых боковых граней.
 */
function drawLocalBox(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  camera: Vec2,
  viewportCenter: Vec2,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  topColor: string,
  sideColorA: string,
  sideColorB: string,
  outlineColor: string,
): void {
  const p = (lx: number, ly: number, lz: number): Vec2 =>
    projectLocal(car, cosA, sinA, { x: lx, y: ly, z: lz }, camera, viewportCenter, car.pos.z);

  const b00 = p(x0, y0, z0);
  const b10 = p(x1, y0, z0);
  const b11 = p(x1, y1, z0);
  const b01 = p(x0, y1, z0);

  const t00 = p(x0, y0, z1);
  const t10 = p(x1, y0, z1);
  const t11 = p(x1, y1, z1);
  const t01 = p(x0, y1, z1);

  // Определяем видимые боковые грани по глубине их центров относительно центра блока
  const faces: Array<{ depth: number; pts: Vec2[]; color: string }> = [
    {
      // Передняя грань (x1)
      depth: (x1 * cosA - ((y0 + y1) * 0.5) * sinA) + (x1 * sinA + ((y0 + y1) * 0.5) * cosA),
      pts: [b10, b11, t11, t10],
      color: sideColorA,
    },
    {
      // Задняя грань (x0)
      depth: (x0 * cosA - ((y0 + y1) * 0.5) * sinA) + (x0 * sinA + ((y0 + y1) * 0.5) * cosA),
      pts: [b00, b01, t01, t00],
      color: sideColorB,
    },
    {
      // Правая грань (y1)
      depth: (((x0 + x1) * 0.5) * cosA - y1 * sinA) + (((x0 + x1) * 0.5) * sinA + y1 * cosA),
      pts: [b01, b11, t11, t01],
      color: sideColorA,
    },
    {
      // Левая грань (y0)
      depth: (((x0 + x1) * 0.5) * cosA - y0 * sinA) + (((x0 + x1) * 0.5) * sinA + y0 * cosA),
      pts: [b00, b10, t10, t00],
      color: sideColorB,
    },
  ];

  // Сортируем боковые грани от дальних к ближним
  faces.sort((a, b) => a.depth - b.depth);
  // Рисуем 2 ближние боковые грани
  for (let i = 2; i < 4; i += 1) {
    fillPoly(ctx, faces[i].pts, faces[i].color, outlineColor, 1);
  }

  // Верхняя грань всегда видна в изометрии сверху
  fillPoly(ctx, [t00, t10, t11, t01], topColor, outlineColor, 1);
}

/**
 * Рисует крупное колесо внедорожника в изометрической проекции.
 */
function drawWheel(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  wheel: WheelDef,
  camera: Vec2,
  viewportCenter: Vec2,
): void {
  const center = projectLocal(
    car,
    cosA,
    sinA,
    { x: wheel.lx, y: wheel.ly, z: wheel.radius * 0.65 },
    camera,
    viewportCenter,
    car.pos.z,
  );

  // Покрышка
  ctx.beginPath();
  ctx.ellipse(
    center.x,
    center.y,
    wheel.radius * 1.05,
    wheel.radius * 0.82,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = '#141418';
  ctx.fill();
  ctx.strokeStyle = '#33343d';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Металлический диск
  ctx.beginPath();
  ctx.ellipse(
    center.x,
    center.y,
    wheel.radius * 0.48,
    wheel.radius * 0.38,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = '#8b909e';
  ctx.fill();
}

/**
 * Изометрический рендер машины (Dirt Devil) с тенью строго на полотне под кузовом,
 * крупными колёсами и чётким отображением угла поворота angle.
 */
export function renderCar(
  ctx: CanvasRenderingContext2D,
  car: Car,
  camera: Vec2,
  viewportCenter: Vec2,
): void {
  if (car.isDestroyed) {
    return;
  }

  const palette = CAR_COLOR_PALETTES[car.color];
  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);

  // 1. Тень строго под кузовом на высоте полотна groundZ
  const altitude = Math.max(0, car.pos.z - car.groundZ);
  const shadowScale = Math.max(0.48, 1 - altitude * 0.0075);
  const shadowAlpha = Math.max(0.16, 0.5 - altitude * 0.0045);

  const shadowPts = [
    projectLocal(car, cosA, sinA, { x: 25 * shadowScale, y: -18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
    projectLocal(car, cosA, sinA, { x: 25 * shadowScale, y: 18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
    projectLocal(car, cosA, sinA, { x: -24 * shadowScale, y: 18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
    projectLocal(car, cosA, sinA, { x: -24 * shadowScale, y: -18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
  ];
  fillPoly(ctx, shadowPts, `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`);

  // Визуальное мигание корпуса во время неуязвимости после респавна
  ctx.save();
  if (car.invulnerableTimer > 0) {
    const blinkLow = Math.floor(car.invulnerableTimer * 16) % 2 === 0;
    ctx.globalAlpha = blinkLow ? 0.35 : 0.95;
  }

  // Реактивное пламя из задних выхлопных труб при активном нитро
  if (car.nitroTimer > 0) {
    const flameFlicker = 1 + Math.sin(car.nitroTimer * 60) * 0.22;
    const outerLen = 22 * flameFlicker;
    const innerLen = 13 * flameFlicker;

    for (const side of [-1, 1] as const) {
      const ey = side * 6.5;
      const baseLeft = projectLocal(car, cosA, sinA, { x: -23.5, y: ey - 2.6, z: 9 }, camera, viewportCenter, car.pos.z);
      const baseRight = projectLocal(car, cosA, sinA, { x: -23.5, y: ey + 2.6, z: 9 }, camera, viewportCenter, car.pos.z);
      const outerTip = projectLocal(car, cosA, sinA, { x: -23.5 - outerLen, y: ey, z: 8.5 }, camera, viewportCenter, car.pos.z);
      const innerTip = projectLocal(car, cosA, sinA, { x: -23.5 - innerLen, y: ey, z: 9 }, camera, viewportCenter, car.pos.z);

      fillPoly(ctx, [baseLeft, outerTip, baseRight], '#ff6a00');
      fillPoly(ctx, [baseLeft, innerTip, baseRight], '#fff3a1');
    }
  }

  // 2. Разделяем колёса на дальние (рисуем до кузова) и ближние (после кузова)
  const carCenterDepth = isoDepth(car.pos);
  const sortedWheels = WHEELS.map((wheel) => {
    const wx = car.pos.x + wheel.lx * cosA - wheel.ly * sinA;
    const wy = car.pos.y + wheel.lx * sinA + wheel.ly * cosA;
    return { wheel, depth: isoDepth({ x: wx, y: wy }) };
  }).sort((a, b) => a.depth - b.depth);

  for (const item of sortedWheels) {
    if (item.depth <= carCenterDepth) {
      drawWheel(ctx, car, cosA, sinA, item.wheel, camera, viewportCenter);
    }
  }

  // 3. Нижняя рама / шасси и основной кузов пикапа-монстра
  drawLocalBox(
    ctx,
    car,
    cosA,
    sinA,
    camera,
    viewportCenter,
    -23,
    24,
    -13,
    13,
    5,
    14,
    palette.bodyTop,
    palette.bodySide,
    palette.bodyDark,
    '#141218',
  );

  // 4. Акцентная гоночная полоса на капоте
  const stripePts = [
    projectLocal(car, cosA, sinA, { x: 6, y: -4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 23, y: -4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 23, y: 4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 6, y: 4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
  ];
  fillPoly(ctx, stripePts, palette.accent);

  // 5. Кабина пикапа (смещена чуть назад от капота)
  drawLocalBox(
    ctx,
    car,
    cosA,
    sinA,
    camera,
    viewportCenter,
    -9,
    7,
    -10,
    10,
    14,
    22,
    palette.bodyTop,
    palette.cabinGlass,
    palette.bodyDark,
    '#141218',
  );

  // 6. Задний спойлер / дуга безопасности в кузове
  drawLocalBox(
    ctx,
    car,
    cosA,
    sinA,
    camera,
    viewportCenter,
    -22,
    -17,
    -11,
    11,
    14,
    19,
    '#3d404d',
    '#282a33',
    '#1b1c22',
    '#101015',
  );

  // 7. Фары спереди (ярко показывают направление носа машины)
  const leftHeadlight = projectLocal(car, cosA, sinA, { x: 24.5, y: -8, z: 10 }, camera, viewportCenter, car.pos.z);
  const rightHeadlight = projectLocal(car, cosA, sinA, { x: 24.5, y: 8, z: 10 }, camera, viewportCenter, car.pos.z);

  ctx.fillStyle = '#fff5b8';
  for (const light of [leftHeadlight, rightHeadlight]) {
    ctx.beginPath();
    ctx.arc(light.x, light.y, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  // 8. Ближние колёса поверх нижней части кузова
  for (const item of sortedWheels) {
    if (item.depth > carCenterDepth) {
      drawWheel(ctx, car, cosA, sinA, item.wheel, camera, viewportCenter);
    }
  }

  ctx.restore();
}
