import type { Car, Vec2 } from '../types/index.ts';
import { isoDepth, worldToIso } from '../tracks/isoProjection.ts';
import { CAR_COLOR_PALETTES, type CarColorPalette } from './CarFactory.ts';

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

const DIRT_DEVIL_WHEELS: readonly WheelDef[] = [
  { lx: 15, ly: -15, radius: 7.5, width: 5.5 },
  { lx: 15, ly: 15, radius: 7.5, width: 5.5 },
  { lx: -14, ly: -16, radius: 9.2, width: 6.5 },
  { lx: -14, ly: 16, radius: 9.2, width: 6.5 },
];

const MARAUDER_WHEELS: readonly WheelDef[] = [
  { lx: 16, ly: -17, radius: 7.2, width: 5.2 },
  { lx: 16, ly: 17, radius: 7.2, width: 5.2 },
  { lx: -15, ly: -18, radius: 9.6, width: 6.8 },
  { lx: -15, ly: 18, radius: 9.6, width: 6.8 },
];

const BATTLE_TRAK_WHEELS: readonly WheelDef[] = [
  { lx: 17, ly: -16, radius: 7.4, width: 6.5 },
  { lx: 17, ly: 16, radius: 7.4, width: 6.5 },
  { lx: 0, ly: -16, radius: 7.6, width: 6.5 },
  { lx: 0, ly: 16, radius: 7.6, width: 6.5 },
  { lx: -16, ly: -16, radius: 8.2, width: 6.8 },
  { lx: -16, ly: 16, radius: 8.2, width: 6.8 },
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

  const faces: Array<{ depth: number; pts: Vec2[]; color: string }> = [
    {
      depth: (x1 * cosA - ((y0 + y1) * 0.5) * sinA) + (x1 * sinA + ((y0 + y1) * 0.5) * cosA),
      pts: [b10, b11, t11, t10],
      color: sideColorA,
    },
    {
      depth: (x0 * cosA - ((y0 + y1) * 0.5) * sinA) + (x0 * sinA + ((y0 + y1) * 0.5) * cosA),
      pts: [b00, b01, t01, t00],
      color: sideColorB,
    },
    {
      depth: (((x0 + x1) * 0.5) * cosA - y1 * sinA) + (((x0 + x1) * 0.5) * sinA + y1 * cosA),
      pts: [b01, b11, t11, t01],
      color: sideColorA,
    },
    {
      depth: (((x0 + x1) * 0.5) * cosA - y0 * sinA) + (((x0 + x1) * 0.5) * sinA + y0 * cosA),
      pts: [b00, b10, t10, t00],
      color: sideColorB,
    },
  ];

  faces.sort((a, b) => a.depth - b.depth);
  for (let i = 2; i < 4; i += 1) {
    fillPoly(ctx, faces[i].pts, faces[i].color, outlineColor, 1);
  }

  fillPoly(ctx, [t00, t10, t11, t01], topColor, outlineColor, 1);
}

/**
 * Рисует колесо внедорожника / багги / броневика в изометрии.
 */
function drawWheel(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  wheel: WheelDef,
  camera: Vec2,
  viewportCenter: Vec2,
  rimColor = '#8b909e',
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
  ctx.fillStyle = rimColor;
  ctx.fill();
}

/**
 * Рисует фары на передней кромке машины.
 */
function drawHeadlights(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  camera: Vec2,
  viewportCenter: Vec2,
  lx: number,
  lyOffset: number,
  lz: number,
  color = '#fff5b8',
): void {
  const left = projectLocal(car, cosA, sinA, { x: lx, y: -lyOffset, z: lz }, camera, viewportCenter, car.pos.z);
  const right = projectLocal(car, cosA, sinA, { x: lx, y: lyOffset, z: lz }, camera, viewportCenter, car.pos.z);

  ctx.fillStyle = color;
  for (const light of [left, right]) {
    ctx.beginPath();
    ctx.arc(light.x, light.y, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Силуэт 1: Dirt Devil — сбалансированный пикап-монстр.
 */
function renderDirtDevilBody(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  camera: Vec2,
  viewportCenter: Vec2,
  palette: CarColorPalette,
): void {
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -23, 24, -13, 13, 5, 14,
    palette.bodyTop, palette.bodySide, palette.bodyDark, '#141218',
  );

  // Гоночная полоса на капоте
  const stripePts = [
    projectLocal(car, cosA, sinA, { x: 6, y: -4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 23, y: -4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 23, y: 4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 6, y: 4.2, z: 14.3 }, camera, viewportCenter, car.pos.z),
  ];
  fillPoly(ctx, stripePts, palette.accent);

  // Кабина пикапа
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -9, 7, -10, 10, 14, 22,
    palette.bodyTop, palette.cabinGlass, palette.bodyDark, '#141218',
  );

  // Задняя дуга / спойлер
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -22, -17, -11, 11, 14, 19,
    '#3d404d', '#282a33', '#1b1c22', '#101015',
  );

  drawHeadlights(ctx, car, cosA, sinA, camera, viewportCenter, 24.5, 8, 10);
}

/**
 * Силуэт 2: Marauder — низкий хищный багги с вынесенными колёсами и открытым каркасом.
 */
function renderMarauderBody(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  camera: Vec2,
  viewportCenter: Vec2,
  palette: CarColorPalette,
): void {
  // Узкий клиновидный нос
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    4, 26, -9, 9, 4, 11,
    palette.bodyTop, palette.bodySide, palette.bodyDark, '#141218',
  );

  // Центральная часть кузова
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -19, 8, -12, 12, 5, 13,
    palette.bodyTop, palette.bodySide, palette.bodyDark, '#141218',
  );

  // Агрессивный кокпит со стеклом
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -11, 4, -8, 8, 13, 20,
    palette.cabinGlass, palette.cabinGlass, palette.bodyDark, '#12131a',
  );

  // Высокое антикрыло сзади
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -23, -17, -14, 14, 17, 20,
    palette.accent, palette.bodyDark, '#1b1c24', '#101015',
  );

  // Полоса на носу
  const noseStripe = [
    projectLocal(car, cosA, sinA, { x: 8, y: -3, z: 11.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 25, y: -2.2, z: 11.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 25, y: 2.2, z: 11.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 8, y: 3, z: 11.3 }, camera, viewportCenter, car.pos.z),
  ];
  fillPoly(ctx, noseStripe, palette.accent);

  drawHeadlights(ctx, car, cosA, sinA, camera, viewportCenter, 26.2, 5.5, 8.5, '#d8f9ff');
}

/**
 * Силуэт 3: Battle Trak — тяжёлый броневик-танк с передним отвалом и башней.
 */
function renderBattleTrakBody(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  camera: Vec2,
  viewportCenter: Vec2,
  palette: CarColorPalette,
): void {
  // Передний стальной таранный бампер / отвал
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    22, 27, -15, 15, 4, 12,
    '#7c8496', '#4c5261', '#2f333d', '#111218',
  );

  // Широкий бронированный корпус
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -24, 23, -15, 15, 5, 16,
    palette.bodyTop, palette.bodySide, palette.bodyDark, '#141218',
  );

  // Бронированная рубка / башня
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -13, 9, -11, 11, 16, 24,
    palette.bodySide, palette.cabinGlass, palette.bodyDark, '#141218',
  );

  // Пусковая установка ракет на крыше
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -6, 12, -5, 5, 24, 28,
    palette.accent, '#3b404e', '#22252e', '#101015',
  );

  drawHeadlights(ctx, car, cosA, sinA, camera, viewportCenter, 27.2, 9.5, 9.5, '#ffd166');
}

/**
 * Силуэт 4: Air Blade — футуристичный ховер-болид с боковыми турбинами и двойным килем.
 */
function renderAirBladeBody(
  ctx: CanvasRenderingContext2D,
  car: Car,
  cosA: number,
  sinA: number,
  camera: Vec2,
  viewportCenter: Vec2,
  palette: CarColorPalette,
): void {
  // Антиграв-свечение под корпусом
  const glowCenter = projectLocal(car, cosA, sinA, { x: 0, y: 0, z: 3 }, camera, viewportCenter, car.pos.z);
  ctx.save();
  ctx.fillStyle = 'rgba(0, 245, 212, 0.28)';
  ctx.beginPath();
  ctx.ellipse(glowCenter.x, glowCenter.y + 3, 24, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Левая и правая боковые турбины-гондолы
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -21, 13, -17, -11, 6, 13,
    '#3e4659', palette.accent, '#1c202b', '#10121a',
  );
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -21, 13, 11, 17, 6, 13,
    '#3e4659', palette.accent, '#1c202b', '#10121a',
  );

  // Обтекаемый центральный фюзеляж
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -22, 27, -11, 11, 7, 15,
    palette.bodyTop, palette.bodySide, palette.bodyDark, '#12131c',
  );

  // Неоновая полоса по центру корпуса
  const bladeStripe = [
    projectLocal(car, cosA, sinA, { x: 4, y: -3.2, z: 15.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 26, y: -2.0, z: 15.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 26, y: 2.0, z: 15.3 }, camera, viewportCenter, car.pos.z),
    projectLocal(car, cosA, sinA, { x: 4, y: 3.2, z: 15.3 }, camera, viewportCenter, car.pos.z),
  ];
  fillPoly(ctx, bladeStripe, palette.accent);

  // Вытянутый фонарь кабины истребителя
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -12, 10, -7, 7, 15, 22,
    palette.cabinGlass, palette.cabinGlass, palette.bodyDark, '#10121a',
  );

  // Двойной хвостовой киль
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -23, -14, -12, -9, 15, 23,
    palette.accent, palette.bodySide, palette.bodyDark, '#10121a',
  );
  drawLocalBox(
    ctx, car, cosA, sinA, camera, viewportCenter,
    -23, -14, 9, 12, 15, 23,
    palette.accent, palette.bodySide, palette.bodyDark, '#10121a',
  );

  drawHeadlights(ctx, car, cosA, sinA, camera, viewportCenter, 27.5, 6, 11, '#72efdd');
}

/**
 * Изометрический рендер машины любого из 4 классов (Dirt Devil, Marauder, Battle Trak, Air Blade)
 * с тенью строго на полотне под кузовом, колёсами/турбинами и пламенем нитро.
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
    projectLocal(car, cosA, sinA, { x: 26 * shadowScale, y: -18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
    projectLocal(car, cosA, sinA, { x: 26 * shadowScale, y: 18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
    projectLocal(car, cosA, sinA, { x: -24 * shadowScale, y: 18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
    projectLocal(car, cosA, sinA, { x: -24 * shadowScale, y: -18 * shadowScale, z: 0 }, camera, viewportCenter, car.groundZ),
  ];
  fillPoly(ctx, shadowPts, `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`);

  ctx.save();
  if (car.invulnerableTimer > 0) {
    const blinkLow = Math.floor(car.invulnerableTimer * 16) % 2 === 0;
    ctx.globalAlpha = blinkLow ? 0.35 : 0.95;
  }

  // Реактивное пламя из выхлопа при активном нитро
  if (car.nitroTimer > 0) {
    const flameFlicker = 1 + Math.sin(car.nitroTimer * 60) * 0.22;
    const outerLen = 22 * flameFlicker;
    const innerLen = 13 * flameFlicker;

    for (const side of [-1, 1] as const) {
      const ey = side * (car.classId === 'air_blade' ? 11 : 6.5);
      const baseLeft = projectLocal(car, cosA, sinA, { x: -23.5, y: ey - 2.6, z: 9 }, camera, viewportCenter, car.pos.z);
      const baseRight = projectLocal(car, cosA, sinA, { x: -23.5, y: ey + 2.6, z: 9 }, camera, viewportCenter, car.pos.z);
      const outerTip = projectLocal(car, cosA, sinA, { x: -23.5 - outerLen, y: ey, z: 8.5 }, camera, viewportCenter, car.pos.z);
      const innerTip = projectLocal(car, cosA, sinA, { x: -23.5 - innerLen, y: ey, z: 9 }, camera, viewportCenter, car.pos.z);

      fillPoly(ctx, [baseLeft, outerTip, baseRight], car.classId === 'air_blade' ? '#00d9ff' : '#ff6a00');
      fillPoly(ctx, [baseLeft, innerTip, baseRight], '#fff3a1');
    }
  }

  // 2. Колёса (для всех классов, кроме ховера Air Blade)
  const wheels: readonly WheelDef[] =
    car.classId === 'marauder'
      ? MARAUDER_WHEELS
      : car.classId === 'battle_trak'
        ? BATTLE_TRAK_WHEELS
        : car.classId === 'air_blade'
          ? []
          : DIRT_DEVIL_WHEELS;

  const rimColor = car.classId === 'battle_trak' ? '#636978' : '#8b909e';
  const carCenterDepth = isoDepth(car.pos);
  const sortedWheels = wheels
    .map((wheel) => {
      const wx = car.pos.x + wheel.lx * cosA - wheel.ly * sinA;
      const wy = car.pos.y + wheel.lx * sinA + wheel.ly * cosA;
      return { wheel, depth: isoDepth({ x: wx, y: wy }) };
    })
    .sort((a, b) => a.depth - b.depth);

  for (const item of sortedWheels) {
    if (item.depth <= carCenterDepth) {
      drawWheel(ctx, car, cosA, sinA, item.wheel, camera, viewportCenter, rimColor);
    }
  }

  // 3. Корпус, уникальный для каждого класса
  if (car.classId === 'marauder') {
    renderMarauderBody(ctx, car, cosA, sinA, camera, viewportCenter, palette);
  } else if (car.classId === 'battle_trak') {
    renderBattleTrakBody(ctx, car, cosA, sinA, camera, viewportCenter, palette);
  } else if (car.classId === 'air_blade') {
    renderAirBladeBody(ctx, car, cosA, sinA, camera, viewportCenter, palette);
  } else {
    renderDirtDevilBody(ctx, car, cosA, sinA, camera, viewportCenter, palette);
  }

  // 4. Ближние колёса поверх нижней части кузова
  for (const item of sortedWheels) {
    if (item.depth > carCenterDepth) {
      drawWheel(ctx, car, cosA, sinA, item.wheel, camera, viewportCenter, rimColor);
    }
  }

  ctx.restore();
}
