import type { Car, CarClassId, Vec2 } from '../types/index.ts';
import { isoDepth, worldToIso } from '../tracks/isoProjection.ts';
import { CAR_COLOR_PALETTES, type CarColorPalette } from './CarFactory.ts';

export interface LocalPoint3 {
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

interface CarTransform {
  car: Car;
  cosA: number;
  sinA: number;
  cosP: number;
  sinP: number;
  zBase: number;
  camera: Vec2;
  viewportCenter: Vec2;
  timeSec: number;
}

interface PrismColors {
  top: string;
  sideLight: string;
  sideDark: string;
  outline?: string;
}

const BODY_OUTLINE = '#0a0a10';
const VISUAL_PITCH_BOOST = 1.15;
const VISUAL_PITCH_MIN = -0.46;
const VISUAL_PITCH_MAX = 0.54;

/**
 * Координаты выхлопных сопел/труб в локальной системе каждого класса машин.
 * Используются как в CarRenderer (визуальное пламя нитро), так и в ParticleSystem (частицы нитро и дым урона).
 */
const CAR_EXHAUST_PORTS: Record<CarClassId, readonly LocalPoint3[]> = {
  dirt_devil: [
    { x: -25.5, y: -7.8, z: 9.5 },
    { x: -25.5, y: 7.8, z: 9.5 },
  ],
  marauder: [
    { x: -23.5, y: -5.4, z: 11.2 },
    { x: -23.5, y: 5.4, z: 11.2 },
  ],
  battle_trak: [
    { x: -26.5, y: -9.5, z: 13.5 },
    { x: -26.5, y: 9.5, z: 13.5 },
  ],
  air_blade: [
    { x: -25.5, y: -13.5, z: 10.5 },
    { x: -25.5, y: 13.5, z: 10.5 },
  ],
};

/**
 * Возвращает локальные координаты выхлопных труб/сопел для заданного класса машины.
 */
export function getCarExhaustLocalPorts(classId: CarClassId): ReadonlyArray<LocalPoint3> {
  return CAR_EXHAUST_PORTS[classId];
}

// Колёса Dirt Devil: 4 массивных внедорожных колеса
const DIRT_DEVIL_WHEELS: readonly WheelDef[] = [
  { lx: 15.5, ly: -15.5, radius: 9.0, width: 6.4 },
  { lx: 15.5, ly: 15.5, radius: 9.0, width: 6.4 },
  { lx: -14.5, ly: -16.2, radius: 10.2, width: 7.2 },
  { lx: -14.5, ly: 16.2, radius: 10.2, width: 7.2 },
];

// Колёса Marauder: широкая колея, задние ощутимо крупнее передних
const MARAUDER_WHEELS: readonly WheelDef[] = [
  { lx: 16.5, ly: -18.0, radius: 7.0, width: 5.2 },
  { lx: 16.5, ly: 18.0, radius: 7.0, width: 5.2 },
  { lx: -14.5, ly: -19.2, radius: 10.4, width: 7.4 },
  { lx: -14.5, ly: 19.2, radius: 10.4, width: 7.4 },
];

/**
 * Переводит локальную точку кузова в мировые 3D-координаты с учётом тангажа (pitch) и курса (angle).
 * Положительный pitch задирает нос (+x) вверх по оси +z.
 */
function localToWorld(t: CarTransform, local: LocalPoint3): LocalPoint3 {
  const px = local.x * t.cosP - local.z * t.sinP;
  const py = local.y;
  const pz = local.x * t.sinP + local.z * t.cosP;

  return {
    x: t.car.pos.x + px * t.cosA - py * t.sinA,
    y: t.car.pos.y + px * t.sinA + py * t.cosA,
    z: t.zBase + pz,
  };
}

/**
 * Проецирует локальную точку кузова в экранную изометрию.
 */
function projectLocal(t: CarTransform, local: LocalPoint3): Vec2 {
  const w = localToWorld(t, local);
  return worldToIso(w, t.camera, t.viewportCenter);
}

/**
 * Проецирует локальную точку строго на уровень полотна (groundZ) без наклона по тангажу.
 */
function projectGround(t: CarTransform, lx: number, ly: number, zOffset = 0): Vec2 {
  const wx = t.car.pos.x + lx * t.cosA - ly * t.sinA;
  const wy = t.car.pos.y + lx * t.sinA + ly * t.cosA;
  return worldToIso({ x: wx, y: wy, z: t.car.groundZ + zOffset }, t.camera, t.viewportCenter);
}

/**
 * Рисует заполненный многоугольник по массиву экранных точек.
 */
function fillPoly(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  fillStyle: string,
  strokeStyle?: string,
  lineWidth = 1.2,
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
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/**
 * Рисует плоский четырёхугольник в локальных координатах машины (полосы, блики, визоры).
 */
function drawLocalQuad(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  pts: readonly [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3],
  fillStyle: string,
  strokeStyle?: string,
  lineWidth = 1,
): void {
  const screenPts = [
    projectLocal(t, pts[0]),
    projectLocal(t, pts[1]),
    projectLocal(t, pts[2]),
    projectLocal(t, pts[3]),
  ];
  fillPoly(ctx, screenPts, fillStyle, strokeStyle, lineWidth);
}

/**
 * Рисует произвольную 4-угольную призму / клин / трапецию по 4 нижним и 4 верхним локальным вершинам.
 * Порядок вершин против часовой стрелки при взгляде сверху (+z):
 * 0: (-x,-y), 1: (+x,-y), 2: (+x,+y), 3: (-x,+y).
 * Использует отсечение невидимых боковых граней по мировой нормали и сортировку по изометрической глубине.
 */
function drawLocalPrism(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  bottom: readonly [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3],
  top: readonly [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3],
  colors: PrismColors,
  outlineWidth = 1.5,
): void {
  const wb = [
    localToWorld(t, bottom[0]),
    localToWorld(t, bottom[1]),
    localToWorld(t, bottom[2]),
    localToWorld(t, bottom[3]),
  ];
  const wt = [
    localToWorld(t, top[0]),
    localToWorld(t, top[1]),
    localToWorld(t, top[2]),
    localToWorld(t, top[3]),
  ];

  const sb = wb.map((p) => worldToIso(p, t.camera, t.viewportCenter));
  const st = wt.map((p) => worldToIso(p, t.camera, t.viewportCenter));

  const outline = colors.outline ?? BODY_OUTLINE;

  // В изометрии камера смотрит со стороны (+x, +y, +z)
  const visibleSides: Array<{ depth: number; pts: Vec2[]; color: string }> = [];

  for (let i = 0; i < 4; i += 1) {
    const next = (i + 1) % 4;
    const p0 = wb[i];
    const p1 = wb[next];
    const p2 = wt[next];
    const p3 = wt[i];

    // Два ребра грани для расчёта внешней 3D-нормали (e1 x e2)
    const e1x = p1.x - p0.x;
    const e1y = p1.y - p0.y;
    const e1z = p1.z - p0.z;

    const e2x = p3.x - p0.x;
    const e2y = p3.y - p0.y;
    const e2z = p3.z - p0.z;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    // Грань видима, если её внешняя нормаль направлена к изометрической камере (+1, +1, +0.85)
    const facing = nx + ny + nz * 0.85;
    if (facing <= 0.001) {
      continue;
    }

    const cx = (p0.x + p1.x + p2.x + p3.x) * 0.25;
    const cy = (p0.y + p1.y + p2.y + p3.y) * 0.25;
    // Освещение: грани, повёрнутые к правому-верхнему источнику (nx > ny), светлее
    const isLitSide = nx >= ny;

    visibleSides.push({
      depth: cx + cy,
      pts: [sb[i], sb[next], st[next], st[i]],
      color: isLitSide ? colors.sideLight : colors.sideDark,
    });
  }

  visibleSides.sort((a, b) => a.depth - b.depth);
  for (const side of visibleSides) {
    fillPoly(ctx, side.pts, side.color, outline, outlineWidth);
  }

  fillPoly(ctx, [st[0], st[1], st[2], st[3]], colors.top, outline, outlineWidth);
}

/**
 * Рисует прямоугольный 3D-блок через универсальную призму.
 */
function drawLocalBox(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  colors: PrismColors,
  outlineWidth = 1.5,
): void {
  drawLocalPrism(
    ctx,
    t,
    [
      { x: x0, y: y0, z: z0 },
      { x: x1, y: y0, z: z0 },
      { x: x1, y: y1, z: z0 },
      { x: x0, y: y1, z: z0 },
    ],
    [
      { x: x0, y: y0, z: z1 },
      { x: x1, y: y0, z: z1 },
      { x: x1, y: y1, z: z1 },
      { x: x0, y: y1, z: z1 },
    ],
    colors,
    outlineWidth,
  );
}

/**
 * Рисует объёмную трубу / дугу безопасности / рычаг подвески между двумя локальными точками.
 */
function drawLocalTube(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  a: LocalPoint3,
  b: LocalPoint3,
  thickness: number,
  color: string,
  highlightColor?: string,
): void {
  const pa = projectLocal(t, a);
  const pb = projectLocal(t, b);

  ctx.save();
  ctx.lineCap = 'round';

  // Тёмная внешняя обводка
  ctx.strokeStyle = BODY_OUTLINE;
  ctx.lineWidth = thickness + 2.4;
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.stroke();

  // Основное тело трубы
  ctx.strokeStyle = color;
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.stroke();

  // Тонкий металлический блик
  if (highlightColor) {
    ctx.strokeStyle = highlightColor;
    ctx.lineWidth = Math.max(1, thickness * 0.34);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y - 0.8);
    ctx.lineTo(pb.x, pb.y - 0.8);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Рисует объёмное колесо с толщиной протектора, контрастной обводкой, диском и ступицей.
 */
function drawDetailedWheel(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  wheel: WheelDef,
  rimColor: string,
  hubColor: string,
): void {
  const halfW = wheel.width * 0.5;
  const sideSign = wheel.ly >= 0 ? 1 : -1;

  // Внутренняя и внешняя точки оси колеса для передачи толщины шины
  const innerCenter = projectLocal(t, {
    x: wheel.lx,
    y: wheel.ly - sideSign * halfW * 0.65,
    z: wheel.radius * 0.78,
  });
  const outerCenter = projectLocal(t, {
    x: wheel.lx,
    y: wheel.ly + sideSign * halfW * 0.65,
    z: wheel.radius * 0.78,
  });

  const rx = wheel.radius * 1.06;
  const ry = wheel.radius * 0.84;

  // Задняя часть шины (передаёт ширину протектора)
  ctx.beginPath();
  ctx.ellipse(innerCenter.x, innerCenter.y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#0e0f14';
  ctx.fill();
  ctx.strokeStyle = BODY_OUTLINE;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Основной корпус протектора
  ctx.beginPath();
  ctx.ellipse(outerCenter.x, outerCenter.y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#1b1d24';
  ctx.fill();
  ctx.strokeStyle = '#383b47';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Рифление протектора (короткие засечки по краю шины)
  ctx.strokeStyle = '#0c0d11';
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + t.car.angle * 0.5;
    const x1 = outerCenter.x + Math.cos(a) * rx * 0.68;
    const y1 = outerCenter.y + Math.sin(a) * ry * 0.68;
    const x2 = outerCenter.x + Math.cos(a) * rx * 0.96;
    const y2 = outerCenter.y + Math.sin(a) * ry * 0.96;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Металлический диск
  ctx.beginPath();
  ctx.ellipse(outerCenter.x, outerCenter.y, rx * 0.54, ry * 0.54, 0, 0, Math.PI * 2);
  ctx.fillStyle = rimColor;
  ctx.fill();
  ctx.strokeStyle = '#181a22';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Ступица с бликом
  ctx.beginPath();
  ctx.ellipse(outerCenter.x, outerCenter.y, rx * 0.24, ry * 0.24, 0, 0, Math.PI * 2);
  ctx.fillStyle = hubColor;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(outerCenter.x - rx * 0.16, outerCenter.y - ry * 0.18, Math.max(1.2, wheel.radius * 0.13), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fill();
}

/**
 * Рисует фары, мягкий пучок света впереди по курсу и красные задние габариты.
 */
function drawHeadlightBeamsOnGround(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  frontX: number,
  yOffset: number,
  beamLength: number,
  beamColor: string,
): void {
  ctx.save();
  for (const side of [-1, 1] as const) {
    const baseY = side * yOffset;
    const p0 = projectGround(t, frontX, baseY - 2.2, 0.8);
    const p1 = projectGround(t, frontX, baseY + 2.2, 0.8);
    const p2 = projectGround(t, frontX + beamLength, baseY + 8.5, 0.8);
    const p3 = projectGround(t, frontX + beamLength, baseY - 8.5, 0.8);
    fillPoly(ctx, [p0, p1, p2, p3], beamColor);
  }
  ctx.restore();
}

/**
 * Рисует линзы передних фар и красные задние габаритные огни.
 */
function drawLights(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  frontX: number,
  frontYOffset: number,
  frontZ: number,
  rearX: number,
  rearYOffset: number,
  rearZ: number,
  headlightColor = '#fff7c2',
): void {
  // Передние фары
  for (const side of [-1, 1] as const) {
    const pt = projectLocal(t, { x: frontX, y: side * frontYOffset, z: frontZ });
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 3.1, 0, Math.PI * 2);
    ctx.fillStyle = '#181820';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = headlightColor;
    ctx.fill();
  }

  // Задние красные габариты
  for (const side of [-1, 1] as const) {
    const pt = projectLocal(t, { x: rearX, y: side * rearYOffset, z: rearZ });
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = '#1b0a0e';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.7, 0, Math.PI * 2);
    ctx.fillStyle = '#ff2a3c';
    ctx.fill();
  }
}

/**
 * Рисует общую тень машины и компактные контактные тени колёс / гусениц на уровне groundZ.
 */
function renderGroundShadows(ctx: CanvasRenderingContext2D, t: CarTransform): void {
  const altitude = Math.max(0, t.car.pos.z - t.car.groundZ);
  const shadowScale = Math.max(0.45, 1 - altitude * 0.0075);
  const shadowAlpha = Math.max(0.15, 0.46 - altitude * 0.0042);

  // 1. Общая мягкая тень корпуса
  const halfLen = t.car.classId === 'air_blade' ? 28 : 26;
  const halfWid = t.car.classId === 'marauder' ? 19 : t.car.classId === 'battle_trak' ? 18 : 17;
  const shadowPts = [
    projectGround(t, halfLen * shadowScale, -halfWid * shadowScale),
    projectGround(t, halfLen * shadowScale, halfWid * shadowScale),
    projectGround(t, -halfLen * shadowScale, halfWid * shadowScale),
    projectGround(t, -halfLen * shadowScale, -halfWid * shadowScale),
  ];
  fillPoly(ctx, shadowPts, `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`);

  // 2. Контактные тени под колёсами / гусеницами или антиграв-свечение Air Blade
  if (t.car.classId === 'air_blade') {
    const pulse = 0.72 + Math.sin(t.timeSec * 8.5) * 0.28;
    const hoverCenter = projectGround(t, -2, 0, 1.2);
    const glowRx = 26 * shadowScale;
    const glowRy = 13.5 * shadowScale;

    // Один экономный radialGradient на весь ховер
    const grad = ctx.createRadialGradient(
      hoverCenter.x,
      hoverCenter.y,
      2,
      hoverCenter.x,
      hoverCenter.y,
      glowRx * 1.15,
    );
    grad.addColorStop(0, `rgba(0, 245, 212, ${(0.42 * pulse * shadowScale).toFixed(2)})`);
    grad.addColorStop(0.55, `rgba(0, 195, 255, ${(0.22 * pulse * shadowScale).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(0, 180, 255, 0)');

    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(hoverCenter.x, hoverCenter.y, glowRx * 1.15, glowRy * 1.15, 0, 0, Math.PI * 2);
    ctx.fill();

    // Два неоновых антиграв-кольца под днищем
    ctx.strokeStyle = `rgba(114, 239, 221, ${(0.65 * pulse * shadowScale).toFixed(2)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(hoverCenter.x, hoverCenter.y, glowRx * 0.78, glowRy * 0.78, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(210, 255, 250, ${(0.55 * pulse * shadowScale).toFixed(2)})`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(hoverCenter.x, hoverCenter.y, glowRx * 0.42, glowRy * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const contactAlpha = Math.max(0.12, 0.56 - altitude * 0.006);
  ctx.save();
  ctx.fillStyle = `rgba(0, 0, 0, ${contactAlpha.toFixed(2)})`;

  if (t.car.classId === 'battle_trak') {
    for (const side of [-1, 1] as const) {
      const ty = side * 16 * shadowScale;
      const trackShadow = [
        projectGround(t, 22 * shadowScale, ty - 4.5 * shadowScale, 0.4),
        projectGround(t, 22 * shadowScale, ty + 4.5 * shadowScale, 0.4),
        projectGround(t, -22 * shadowScale, ty + 4.5 * shadowScale, 0.4),
        projectGround(t, -22 * shadowScale, ty - 4.5 * shadowScale, 0.4),
      ];
      fillPoly(ctx, trackShadow, `rgba(0, 0, 0, ${contactAlpha.toFixed(2)})`);
    }
  } else {
    const wheels = t.car.classId === 'marauder' ? MARAUDER_WHEELS : DIRT_DEVIL_WHEELS;
    for (const w of wheels) {
      const center = projectGround(t, w.lx * shadowScale, w.ly * shadowScale, 0.4);
      ctx.beginPath();
      ctx.ellipse(
        center.x,
        center.y,
        w.radius * 0.92 * shadowScale,
        w.radius * 0.52 * shadowScale,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
  ctx.restore();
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

  for (const port of ports) {
    const halfSpread = isHover ? 3.4 : 2.7;
    const baseL = projectLocal(t, { x: port.x, y: port.y - halfSpread, z: port.z });
    const baseR = projectLocal(t, { x: port.x, y: port.y + halfSpread, z: port.z });
    const baseUp = projectLocal(t, { x: port.x, y: port.y, z: port.z + halfSpread * 0.8 });
    const baseDn = projectLocal(t, { x: port.x, y: port.y, z: port.z - halfSpread * 0.8 });

    const tipOuter = projectLocal(t, { x: port.x - outerLen, y: port.y, z: port.z - 0.5 });
    const tipMid = projectLocal(t, { x: port.x - midLen, y: port.y, z: port.z });
    const tipCore = projectLocal(t, { x: port.x - coreLen, y: port.y, z: port.z + 0.3 });

    fillPoly(ctx, [baseL, tipOuter, baseR], outerColor);
    fillPoly(ctx, [baseUp, tipOuter, baseDn], outerColor);
    fillPoly(ctx, [baseL, tipMid, baseR], midColor);
    fillPoly(ctx, [baseL, tipCore, baseR], coreColor);
  }
}

// ============================================================================
// СИЛУЭТ 1: DIRT DEVIL — высокий монстр-трак / пикап
// ============================================================================
function renderDirtDevil(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
): void {
  const carCenterDepth = isoDepth(t.car.pos);
  const sortedWheels = DIRT_DEVIL_WHEELS.map((wheel) => {
    const wPos = localToWorld(t, { x: wheel.lx, y: wheel.ly, z: wheel.radius * 0.78 });
    return { wheel, depth: isoDepth(wPos) };
  }).sort((a, b) => a.depth - b.depth);

  // Дальние колёса
  for (const item of sortedWheels) {
    if (item.depth <= carCenterDepth) {
      drawDetailedWheel(ctx, t, item.wheel, '#b8beca', '#525866');
    }
  }

  // Поперечные оси и рама подвески под высоким днищем
  drawLocalTube(ctx, t, { x: 15.5, y: -14.5, z: 7.2 }, { x: 15.5, y: 14.5, z: 7.2 }, 2.6, '#4c5261', '#8a92a6');
  drawLocalTube(ctx, t, { x: -14.5, y: -15.2, z: 7.6 }, { x: -14.5, y: 15.2, z: 7.6 }, 2.8, '#4c5261', '#8a92a6');
  drawLocalTube(ctx, t, { x: -16, y: -6, z: 8.2 }, { x: 17, y: -6, z: 8.2 }, 2.2, '#2d313b');
  drawLocalTube(ctx, t, { x: -16, y: 6, z: 8.2 }, { x: 17, y: 6, z: 8.2 }, 2.2, '#2d313b');

  // Хромированные выхлопные трубы сзади
  for (const port of getCarExhaustLocalPorts('dirt_devil')) {
    drawLocalTube(
      ctx,
      t,
      { x: port.x + 6, y: port.y, z: port.z - 0.5 },
      { x: port.x, y: port.y, z: port.z },
      3.0,
      '#9da5b4',
      '#eef2ff',
    );
  }

  // Высокий массивный корпус пикапа (нижняя часть + капот)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24, y: -13.2, z: 9.2 },
      { x: 24.5, y: -12.6, z: 9.2 },
      { x: 24.5, y: 12.6, z: 9.2 },
      { x: -24, y: 13.2, z: 9.2 },
    ],
    [
      { x: -24, y: -12.6, z: 16.5 },
      { x: 23.2, y: -11.6, z: 16.2 },
      { x: 23.2, y: 11.6, z: 16.2 },
      { x: -24, y: 12.6, z: 16.5 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.6,
  );

  // Открытый задний кузов-пикап: тёмное рифлёное дно + окрашенные борта
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -22.5, y: -10.0, z: 16.7 },
      { x: -6.5, y: -10.0, z: 16.7 },
      { x: -6.5, y: 10.0, z: 16.7 },
      { x: -22.5, y: 10.0, z: 16.7 },
    ],
    '#1b1d24',
    '#0e0f14',
    1.1,
  );
  // Рёбра рифлёного дна пикапа
  for (const ry of [-6, -2, 2, 6]) {
    const p0 = projectLocal(t, { x: -21.8, y: ry, z: 16.9 });
    const p1 = projectLocal(t, { x: -7.2, y: ry, z: 16.9 });
    ctx.strokeStyle = '#343846';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  // Борта открытого кузова
  drawLocalBox(ctx, t, -23.6, -6.5, -12.5, -10.0, 16.5, 19.0, {
    top: palette.bodyTop,
    sideLight: palette.bodySide,
    sideDark: palette.bodyDark,
  }, 1.2);
  drawLocalBox(ctx, t, -23.6, -6.5, 10.0, 12.5, 16.5, 19.0, {
    top: palette.bodyTop,
    sideLight: palette.bodySide,
    sideDark: palette.bodyDark,
  }, 1.2);
  drawLocalBox(ctx, t, -24.0, -22.0, -12.5, 12.5, 16.5, 18.8, {
    top: palette.bodyTop,
    sideLight: palette.bodySide,
    sideDark: palette.bodyDark,
  }, 1.2);

  // Гоночная полоса и спекулярный блик на капоте
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 7.5, y: -4.2, z: 16.5 },
      { x: 22.8, y: -3.6, z: 16.4 },
      { x: 22.8, y: 3.6, z: 16.4 },
      { x: 7.5, y: 4.2, z: 16.5 },
    ],
    palette.accent,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 10, y: -9.5, z: 16.5 },
      { x: 21.5, y: -8.8, z: 16.4 },
      { x: 21.5, y: -6.2, z: 16.4 },
      { x: 10, y: -6.8, z: 16.5 },
    ],
    'rgba(255, 255, 255, 0.3)',
  );

  // Выступающий металлический воздухозаборник (supercharger) на капоте
  drawLocalBox(ctx, t, 10.5, 18.5, -4.4, 4.4, 16.4, 20.6, {
    top: '#cfd6e3',
    sideLight: '#9aa3b5',
    sideDark: '#5b6273',
  }, 1.3);
  // Красные заслонки воздухозаборника спереди
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 18.6, y: -3.3, z: 17.2 },
      { x: 18.6, y: 3.3, z: 17.2 },
      { x: 18.6, y: 3.3, z: 19.6 },
      { x: 18.6, y: -3.3, z: 19.6 },
    ],
    '#ff3b4e',
    '#14141c',
    0.9,
  );

  // Передний силовой кенгурятник / бампер
  drawLocalBox(ctx, t, 23.8, 26.2, -11.5, 11.5, 9.5, 13.0, {
    top: '#b5bdc9',
    sideLight: '#858e9e',
    sideDark: '#4a505e',
  }, 1.3);

  // Кабина пикапа со скошенным лобовым стеклом
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -6.8, y: -11.2, z: 16.4 },
      { x: 8.5, y: -10.8, z: 16.4 },
      { x: 8.5, y: 10.8, z: 16.4 },
      { x: -6.8, y: 11.2, z: 16.4 },
    ],
    [
      { x: -6.4, y: -9.5, z: 25.0 },
      { x: 4.2, y: -9.2, z: 25.0 },
      { x: 4.2, y: 9.2, z: 25.0 },
      { x: -6.4, y: 9.5, z: 25.0 },
    ],
    { top: palette.bodyTop, sideLight: palette.cabinGlass, sideDark: palette.bodyDark },
    1.5,
  );

  // Лобовое стекло с диагональным бликом
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 8.2, y: -9.4, z: 17.3 },
      { x: 8.2, y: 9.4, z: 17.3 },
      { x: 4.5, y: 8.2, z: 24.1 },
      { x: 4.5, y: -8.2, z: 24.1 },
    ],
    palette.cabinGlass,
    '#12141c',
    1.1,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 7.7, y: -6.8, z: 18.2 },
      { x: 7.7, y: -2.2, z: 18.2 },
      { x: 4.8, y: -1.5, z: 23.6 },
      { x: 4.8, y: -5.4, z: 23.6 },
    ],
    'rgba(255, 255, 255, 0.55)',
  );

  // Блик на крыше кабины
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -5.0, y: -7.5, z: 25.2 },
      { x: 2.8, y: -7.2, z: 25.2 },
      { x: 2.8, y: -4.2, z: 25.2 },
      { x: -5.0, y: -4.5, z: 25.2 },
    ],
    'rgba(255, 255, 255, 0.34)',
  );

  // Трубчатая дуга безопасности (roll bar) за кабиной + 2 прожектора на перекладине
  drawLocalTube(ctx, t, { x: -8.2, y: -10.2, z: 18.2 }, { x: -8.2, y: -9.0, z: 26.8 }, 2.6, '#b8c0cf', '#f1f5f9');
  drawLocalTube(ctx, t, { x: -8.2, y: 10.2, z: 18.2 }, { x: -8.2, y: 9.0, z: 26.8 }, 2.6, '#b8c0cf', '#f1f5f9');
  drawLocalTube(ctx, t, { x: -8.2, y: -9.0, z: 26.8 }, { x: -8.2, y: 9.0, z: 26.8 }, 2.6, '#b8c0cf', '#f1f5f9');
  // Диагональные подкосы дуги в кузов
  drawLocalTube(ctx, t, { x: -8.2, y: -9.0, z: 25.4 }, { x: -16.5, y: -9.6, z: 18.4 }, 2.0, '#8d96a8');
  drawLocalTube(ctx, t, { x: -8.2, y: 9.0, z: 25.4 }, { x: -16.5, y: 9.6, z: 18.4 }, 2.0, '#8d96a8');

  // Два прожектора на дуге безопасности
  for (const side of [-1, 1] as const) {
    const lamp = projectLocal(t, { x: -7.8, y: side * 4.5, z: 28.0 });
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, 2.9, 0, Math.PI * 2);
    ctx.fillStyle = '#181a22';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, 2.0, 0, Math.PI * 2);
    ctx.fillStyle = '#fff5a8';
    ctx.fill();
  }

  // Фары и задние габариты
  drawLights(ctx, t, 24.8, 8.2, 13.2, -24.2, 9.2, 14.0, '#fff7c2');

  // Ближние колёса поверх нижней части кузова
  for (const item of sortedWheels) {
    if (item.depth > carCenterDepth) {
      drawDetailedWheel(ctx, t, item.wheel, '#b8beca', '#525866');
    }
  }
}

// ============================================================================
// СИЛУЭТ 2: MARAUDER — приземистый хищный багги с открытой подвеской
// ============================================================================
function renderMarauder(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
): void {
  const carCenterDepth = isoDepth(t.car.pos);
  const sortedWheels = MARAUDER_WHEELS.map((wheel) => {
    const wPos = localToWorld(t, { x: wheel.lx, y: wheel.ly, z: wheel.radius * 0.78 });
    return { wheel, depth: isoDepth(wPos) };
  }).sort((a, b) => a.depth - b.depth);

  // Дальние колёса
  for (const item of sortedWheels) {
    if (item.depth <= carCenterDepth) {
      drawDetailedWheel(ctx, t, item.wheel, '#cfd5e0', palette.accent);
    }
  }

  // Открытая подвеска (трубчатые A-arms + пружины-амортизаторы) к вынесенным колёсам
  for (const side of [-1, 1] as const) {
    // Передние A-образные рычаги и стойка амортизатора
    drawLocalTube(ctx, t, { x: 18.5, y: side * 7.2, z: 5.8 }, { x: 16.5, y: side * 16.5, z: 5.6 }, 2.0, '#8d96a8', '#e2e8f0');
    drawLocalTube(ctx, t, { x: 12.0, y: side * 8.5, z: 5.8 }, { x: 16.5, y: side * 16.5, z: 5.6 }, 2.0, '#8d96a8');
    drawLocalTube(ctx, t, { x: 15.0, y: side * 7.8, z: 10.6 }, { x: 16.5, y: side * 15.2, z: 6.2 }, 2.2, palette.accent, '#ffffff');

    // Задние массивные рычаги и амортизаторы
    drawLocalTube(ctx, t, { x: -10.5, y: side * 9.8, z: 7.2 }, { x: -14.5, y: side * 17.8, z: 7.8 }, 2.4, '#8d96a8', '#e2e8f0');
    drawLocalTube(ctx, t, { x: -18.5, y: side * 9.0, z: 7.2 }, { x: -14.5, y: side * 17.8, z: 7.8 }, 2.4, '#8d96a8');
    drawLocalTube(ctx, t, { x: -13.5, y: side * 9.5, z: 13.0 }, { x: -14.5, y: side * 16.8, z: 8.4 }, 2.4, palette.accent, '#ffffff');
  }

  // Заострённый клиновидный нос (трапеция в плане + наклон вниз спереди)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: 4, y: -9.8, z: 4.2 },
      { x: 27.5, y: -4.2, z: 4.8 },
      { x: 27.5, y: 4.2, z: 4.8 },
      { x: 4, y: 9.8, z: 4.2 },
    ],
    [
      { x: 4, y: -9.2, z: 11.8 },
      { x: 26.8, y: -3.4, z: 7.8 },
      { x: 26.8, y: 3.4, z: 7.8 },
      { x: 4, y: 9.2, z: 11.8 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.6,
  );

  // Основная приземистая центральная капсула кузова
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -18.5, y: -10.6, z: 4.8 },
      { x: 6, y: -10.2, z: 4.4 },
      { x: 6, y: 10.2, z: 4.4 },
      { x: -18.5, y: 10.6, z: 4.8 },
    ],
    [
      { x: -17.5, y: -9.6, z: 12.6 },
      { x: 5.5, y: -9.4, z: 11.9 },
      { x: 5.5, y: 9.4, z: 11.9 },
      { x: -17.5, y: 9.6, z: 12.6 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.6,
  );

  // Сужающаяся гоночная полоса на клиновидном носу + блик
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 6.5, y: -3.2, z: 11.9 },
      { x: 26.2, y: -1.4, z: 8.1 },
      { x: 26.2, y: 1.4, z: 8.1 },
      { x: 6.5, y: 3.2, z: 11.9 },
    ],
    palette.accent,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 7.5, y: -6.8, z: 11.7 },
      { x: 24.5, y: -2.8, z: 8.3 },
      { x: 24.5, y: -1.8, z: 8.3 },
      { x: 7.5, y: -4.8, z: 11.7 },
    ],
    'rgba(255, 255, 255, 0.35)',
  );

  // Открытый двигатель сзади и две выхлопные трубы
  drawLocalBox(ctx, t, -21.5, -13.5, -6.8, 6.8, 8.0, 14.5, {
    top: '#8c95a6',
    sideLight: '#666e7d',
    sideDark: '#363a45',
  }, 1.3);
  for (const port of getCarExhaustLocalPorts('marauder')) {
    drawLocalTube(
      ctx,
      t,
      { x: port.x + 5, y: port.y, z: port.z - 0.8 },
      { x: port.x, y: port.y, z: port.z },
      2.6,
      '#adb5c4',
      '#f8fafc',
    );
  }

  // Обтекаемый низкий кокпит-капсула с тонированным стеклом
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -12.5, y: -7.8, z: 12.2 },
      { x: 6.5, y: -6.6, z: 11.8 },
      { x: 6.5, y: 6.6, z: 11.8 },
      { x: -12.5, y: 7.8, z: 12.2 },
    ],
    [
      { x: -10.5, y: -5.4, z: 18.8 },
      { x: 1.0, y: -4.6, z: 18.2 },
      { x: 1.0, y: 4.6, z: 18.2 },
      { x: -10.5, y: 5.4, z: 18.8 },
    ],
    { top: palette.cabinGlass, sideLight: palette.cabinGlass, sideDark: '#1b263b' },
    1.4,
  );
  // Диагональный блик на кокпите
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -8.5, y: -4.4, z: 19.0 },
      { x: 0.2, y: -3.6, z: 18.4 },
      { x: 0.2, y: -1.4, z: 18.4 },
      { x: -8.5, y: -2.0, z: 19.0 },
    ],
    'rgba(255, 255, 255, 0.55)',
  );

  // Трубчатый каркас безопасности поверх кокпита
  drawLocalTube(ctx, t, { x: -12.0, y: -7.2, z: 12.6 }, { x: -9.2, y: -5.2, z: 19.6 }, 1.8, '#d2d8e4');
  drawLocalTube(ctx, t, { x: -12.0, y: 7.2, z: 12.6 }, { x: -9.2, y: 5.2, z: 19.6 }, 1.8, '#d2d8e4');
  drawLocalTube(ctx, t, { x: -9.2, y: -5.2, z: 19.6 }, { x: -9.2, y: 5.2, z: 19.6 }, 1.8, '#d2d8e4');

  // Стойки высокого заднего антикрыла
  drawLocalTube(ctx, t, { x: -19.5, y: -6.8, z: 12.5 }, { x: -22.0, y: -6.8, z: 20.8 }, 2.1, '#393e4a');
  drawLocalTube(ctx, t, { x: -19.5, y: 6.8, z: 12.5 }, { x: -22.0, y: 6.8, z: 20.8 }, 2.1, '#393e4a');

  // Широкое антикрыло (спойлер) с боковыми шайбами
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -25.2, y: -15.5, z: 20.2 },
      { x: -19.0, y: -15.5, z: 19.6 },
      { x: -19.0, y: 15.5, z: 19.6 },
      { x: -25.2, y: 15.5, z: 20.2 },
    ],
    [
      { x: -25.2, y: -15.5, z: 22.0 },
      { x: -19.0, y: -15.5, z: 21.0 },
      { x: -19.0, y: 15.5, z: 21.0 },
      { x: -25.2, y: 15.5, z: 22.0 },
    ],
    { top: palette.accent, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.4,
  );
  // Боковые шайбы (endplates) антикрыла
  for (const side of [-1, 1] as const) {
    const sy = side * 15.8;
    drawLocalBox(ctx, t, -25.8, -18.5, sy - 0.9, sy + 0.9, 18.2, 23.4, {
      top: palette.bodyTop,
      sideLight: palette.bodySide,
      sideDark: palette.bodyDark,
    }, 1.2);
  }

  // Фары и задние габариты
  drawLights(ctx, t, 27.2, 3.2, 6.8, -21.8, 7.6, 10.6, '#d8f9ff');

  // Ближние колёса поверх нижней части корпуса
  for (const item of sortedWheels) {
    if (item.depth > carCenterDepth) {
      drawDetailedWheel(ctx, t, item.wheel, '#cfd5e0', palette.accent);
    }
  }
}

// ============================================================================
// СИЛУЭТ 3: BATTLE TRAK — тяжёлый бронированный броневик / танк на гусеницах
// ============================================================================
function drawBattleTrakTread(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
): void {
  const yInner = side < 0 ? -18.5 : 12.2;
  const yOuter = side < 0 ? -12.2 : 18.5;
  const yMid = (yInner + yOuter) * 0.5;

  // Замкнутый вытянутый гусеничный блок (скошенные передняя и задняя части)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -19.5, y: yInner, z: 1.5 },
      { x: 19.5, y: yInner, z: 1.5 },
      { x: 19.5, y: yOuter, z: 1.5 },
      { x: -19.5, y: yOuter, z: 1.5 },
    ],
    [
      { x: -23.5, y: yInner, z: 10.5 },
      { x: 23.5, y: yInner, z: 10.5 },
      { x: 23.5, y: yOuter, z: 10.5 },
      { x: -23.5, y: yOuter, z: 10.5 },
    ],
    { top: '#2b2e38', sideLight: '#23262f', sideDark: '#13151b' },
    1.5,
  );

  // Сегменты траков на верхней кромке гусеницы
  ctx.strokeStyle = '#4c5263';
  ctx.lineWidth = 1.2;
  for (let gx = -20; gx <= 20; gx += 6.5) {
    const p0 = projectLocal(t, { x: gx, y: yInner + 0.5, z: 10.7 });
    const p1 = projectLocal(t, { x: gx, y: yOuter - 0.5, z: 10.7 });
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }

  // 4 видимых стальных катка вдоль внешней стороны гусеницы
  const rollerY = side < 0 ? yInner - 0.4 : yOuter + 0.4;
  for (const rx of [-14.5, -4.8, 4.8, 14.5]) {
    const c = projectLocal(t, { x: rx, y: rollerY, z: 5.6 });
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 4.2, 3.3, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#5a6173';
    ctx.fill();
    ctx.strokeStyle = '#15171e';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(c.x, c.y, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#9aa3b5';
    ctx.fill();
  }

  // Верхний металлический бронеэкран над гусеницей
  drawLocalBox(ctx, t, -23.8, 23.8, yMid - 3.6, yMid + 3.6, 10.6, 12.6, {
    top: '#6e7687',
    sideLight: '#4e5463',
    sideDark: '#2f333e',
  }, 1.3);
}

function renderBattleTrak(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
): void {
  const leftDepth = isoDepth(localToWorld(t, { x: 0, y: -15.5, z: 6 }));
  const rightDepth = isoDepth(localToWorld(t, { x: 0, y: 15.5, z: 6 }));
  const farSide: -1 | 1 = leftDepth <= rightDepth ? -1 : 1;
  const nearSide: -1 | 1 = farSide === -1 ? 1 : -1;

  // 1. Дальняя гусеница
  drawBattleTrakTread(ctx, t, farSide);

  // 2. Тяжёлые парные выхлопные коллекторы сзади
  for (const port of getCarExhaustLocalPorts('battle_trak')) {
    drawLocalBox(ctx, t, port.x, port.x + 5.5, port.y - 2.2, port.y + 2.2, port.z - 2.2, port.z + 2.2, {
      top: '#7e8699',
      sideLight: '#5a6070',
      sideDark: '#2d313b',
    }, 1.3);
  }

  // 3. Широкий угловатый корпус из толстых скошенных бронеплит
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24.5, y: -14.8, z: 6.2 },
      { x: 23.0, y: -14.8, z: 6.2 },
      { x: 23.0, y: 14.8, z: 6.2 },
      { x: -24.5, y: 14.8, z: 6.2 },
    ],
    [
      { x: -23.0, y: -12.4, z: 17.5 },
      { x: 21.0, y: -12.0, z: 16.5 },
      { x: 21.0, y: 12.0, z: 16.5 },
      { x: -23.0, y: 12.4, z: 17.5 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.8,
  );

  // Контрастные стыки бронеплит и спекулярный блик на лобовой броне
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 8, y: -11.4, z: 16.9 },
      { x: 20.5, y: -11.2, z: 16.6 },
      { x: 20.5, y: 11.2, z: 16.6 },
      { x: 8, y: 11.4, z: 16.9 },
    ],
    palette.bodySide,
    BODY_OUTLINE,
    1.2,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 9.5, y: -9.6, z: 17.0 },
      { x: 19.2, y: -9.4, z: 16.8 },
      { x: 19.2, y: -6.2, z: 16.8 },
      { x: 9.5, y: -6.4, z: 17.0 },
    ],
    'rgba(255, 255, 255, 0.28)',
  );

  // 4. Мощный клиновидный стальной таранный отвал с шипами спереди
  drawLocalPrism(
    ctx,
    t,
    [
      { x: 22.5, y: -16.8, z: 4.0 },
      { x: 29.2, y: -14.2, z: 4.5 },
      { x: 29.2, y: 14.2, z: 4.5 },
      { x: 22.5, y: 16.8, z: 4.0 },
    ],
    [
      { x: 22.2, y: -15.2, z: 13.5 },
      { x: 25.5, y: -13.2, z: 12.5 },
      { x: 25.5, y: 13.2, z: 12.5 },
      { x: 22.2, y: 15.2, z: 13.5 },
    ],
    { top: '#9ea7b8', sideLight: '#737c8f', sideDark: '#3f4552' },
    1.6,
  );
  // Стальные шипы на переднем отвале
  for (const sy of [-10.5, -5.2, 0, 5.2, 10.5]) {
    const baseL = projectLocal(t, { x: 27.5, y: sy - 1.5, z: 6.5 });
    const baseR = projectLocal(t, { x: 27.5, y: sy + 1.5, z: 6.5 });
    const tip = projectLocal(t, { x: 32.8, y: sy, z: 7.2 });
    fillPoly(ctx, [baseL, tip, baseR], '#dce3f0', BODY_OUTLINE, 1.1);
  }

  // 5. Массивная бронированная рубка (скошенная башня)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -15.5, y: -11.0, z: 17.2 },
      { x: 10.5, y: -10.5, z: 16.8 },
      { x: 10.5, y: 10.5, z: 16.8 },
      { x: -15.5, y: 11.0, z: 17.2 },
    ],
    [
      { x: -13.5, y: -9.0, z: 24.8 },
      { x: 7.0, y: -8.6, z: 24.5 },
      { x: 7.0, y: 8.6, z: 24.5 },
      { x: -13.5, y: 9.0, z: 24.8 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.6,
  );

  // Узкая светящаяся смотровая щель (визор) на лбу рубки
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 9.6, y: -7.5, z: 19.2 },
      { x: 9.6, y: 7.5, z: 19.2 },
      { x: 8.4, y: 7.0, z: 21.8 },
      { x: 8.4, y: -7.0, z: 21.8 },
    ],
    palette.cabinGlass,
    '#0b0d12',
    1.1,
  );
  // Блик на крыше рубки
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -12.0, y: -7.5, z: 25.0 },
      { x: 5.5, y: -7.2, z: 24.7 },
      { x: 5.5, y: -4.8, z: 24.7 },
      { x: -12.0, y: -5.0, z: 25.0 },
    ],
    'rgba(255, 255, 255, 0.3)',
  );

  // 6. Спаренная ракетная пусковая установка на крыше рубки
  drawLocalBox(ctx, t, -9.5, 4.5, -5.6, 5.6, 24.8, 28.6, {
    top: '#6e7687',
    sideLight: '#4e5463',
    sideDark: '#2c303a',
  }, 1.4);
  for (const side of [-1, 1] as const) {
    drawLocalTube(
      ctx,
      t,
      { x: -6.0, y: side * 2.8, z: 27.6 },
      { x: 11.5, y: side * 2.8, z: 27.6 },
      3.0,
      '#8f98ab',
      '#e2e8f0',
    );
    const muzzle = projectLocal(t, { x: 12.2, y: side * 2.8, z: 27.6 });
    ctx.beginPath();
    ctx.arc(muzzle.x, muzzle.y, 1.9, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
  }

  // Фары и задние габариты
  drawLights(ctx, t, 23.2, 9.8, 13.8, -24.8, 11.5, 13.5, '#ffd166');

  // 7. Ближняя гусеница поверх нижней части корпуса
  drawBattleTrakTread(ctx, t, nearSide);
}

// ============================================================================
// СИЛУЭТ 4: AIR BLADE — футуристический обтекаемый ховер-истребитель
// ============================================================================
function drawAirBladeTurbine(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  side: -1 | 1,
  palette: CarColorPalette,
): void {
  const cy = side * 13.5;
  const r = 3.8;

  // Цилиндрическая/восьмигранная гондола реактивной турбины
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -24.5, y: cy - r, z: 7.4 },
      { x: 5.5, y: cy - r * 0.82, z: 7.8 },
      { x: 5.5, y: cy + r * 0.82, z: 7.8 },
      { x: -24.5, y: cy + r, z: 7.4 },
    ],
    [
      { x: -24.5, y: cy - r * 0.85, z: 14.2 },
      { x: 4.5, y: cy - r * 0.72, z: 13.8 },
      { x: 4.5, y: cy + r * 0.72, z: 13.8 },
      { x: -24.5, y: cy + r * 0.85, z: 14.2 },
    ],
    { top: '#5a6378', sideLight: '#3d4454', sideDark: '#1f232e' },
    1.5,
  );

  // Акцентная полоса и рёбра охлаждения на турбине
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -18, y: cy - 1.8, z: 14.3 },
      { x: 2, y: cy - 1.5, z: 14.0 },
      { x: 2, y: cy + 1.5, z: 14.0 },
      { x: -18, y: cy + 1.8, z: 14.3 },
    ],
    palette.accent,
  );

  // Сопло сзади с внутренним пульсирующим свечением
  const nozzle = projectLocal(t, { x: -25.2, y: cy, z: 10.6 });
  const glowPulse = 0.75 + Math.sin(t.timeSec * 14 + side) * 0.25;
  ctx.beginPath();
  ctx.ellipse(nozzle.x, nozzle.y, 4.4, 3.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#141720';
  ctx.fill();
  ctx.strokeStyle = '#7b859c';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(nozzle.x, nozzle.y, 2.7 * glowPulse, 2.1 * glowPulse, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#00f5d4';
  ctx.fill();

  // Наклонный киль-стабилизатор поверх турбины
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -23.5, y: cy - 1.3, z: 14.0 },
      { x: -10.5, y: cy - 1.3, z: 14.0 },
      { x: -10.5, y: cy + 1.3, z: 14.0 },
      { x: -23.5, y: cy + 1.3, z: 14.0 },
    ],
    [
      { x: -26.8, y: cy + side * 2.2 - 1.0, z: 23.5 },
      { x: -17.5, y: cy + side * 2.2 - 1.0, z: 22.8 },
      { x: -17.5, y: cy + side * 2.2 + 1.0, z: 22.8 },
      { x: -26.8, y: cy + side * 2.2 + 1.0, z: 23.5 },
    ],
    { top: palette.accent, sideLight: palette.bodyTop, sideDark: palette.bodyDark },
    1.4,
  );
}

function renderAirBlade(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  palette: CarColorPalette,
): void {
  const leftDepth = isoDepth(localToWorld(t, { x: -10, y: -13.5, z: 10 }));
  const rightDepth = isoDepth(localToWorld(t, { x: -10, y: 13.5, z: 10 }));
  const farSide: -1 | 1 = leftDepth <= rightDepth ? -1 : 1;
  const nearSide: -1 | 1 = farSide === -1 ? 1 : -1;

  // 1. Дальняя реактивная турбина и киль
  drawAirBladeTurbine(ctx, t, farSide, palette);

  // 2. Стреловидный дельта-образный фюзеляж (острый нос + расширение к корме)
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -22.5, y: -13.5, z: 7.2 },
      { x: 10.0, y: -9.0, z: 7.6 },
      { x: 10.0, y: 9.0, z: 7.6 },
      { x: -22.5, y: 13.5, z: 7.2 },
    ],
    [
      { x: -21.0, y: -11.0, z: 15.0 },
      { x: 9.5, y: -7.5, z: 14.2 },
      { x: 9.5, y: 7.5, z: 14.2 },
      { x: -21.0, y: 11.0, z: 15.0 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.6,
  );

  // Заострённый стреловидный носовой клин
  drawLocalPrism(
    ctx,
    t,
    [
      { x: 9.5, y: -9.0, z: 7.6 },
      { x: 30.0, y: -2.2, z: 8.6 },
      { x: 30.0, y: 2.2, z: 8.6 },
      { x: 9.5, y: 9.0, z: 7.6 },
    ],
    [
      { x: 9.2, y: -7.4, z: 14.2 },
      { x: 29.2, y: -1.4, z: 10.6 },
      { x: 29.2, y: 1.4, z: 10.6 },
      { x: 9.2, y: 7.4, z: 14.2 },
    ],
    { top: palette.bodyTop, sideLight: palette.bodySide, sideDark: palette.bodyDark },
    1.6,
  );

  // Стреловидная неоновая полоса по центру корпуса и спекулярный блик
  drawLocalQuad(
    ctx,
    t,
    [
      { x: 5.0, y: -3.2, z: 14.5 },
      { x: 28.5, y: -0.9, z: 10.9 },
      { x: 28.5, y: 0.9, z: 10.9 },
      { x: 5.0, y: 3.2, z: 14.5 },
    ],
    palette.accent,
  );
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -16.0, y: -9.2, z: 15.1 },
      { x: 24.0, y: -3.2, z: 11.6 },
      { x: 24.0, y: -2.0, z: 11.6 },
      { x: -16.0, y: -6.8, z: 15.1 },
    ],
    'rgba(255, 255, 255, 0.34)',
  );

  // Панорамный фонарь кокпита истребителя с чётким диагональным бликом
  drawLocalPrism(
    ctx,
    t,
    [
      { x: -13.0, y: -6.8, z: 14.8 },
      { x: 13.5, y: -4.2, z: 13.6 },
      { x: 13.5, y: 4.2, z: 13.6 },
      { x: -13.0, y: 6.8, z: 14.8 },
    ],
    [
      { x: -10.5, y: -4.4, z: 21.6 },
      { x: 4.5, y: -2.6, z: 20.4 },
      { x: 4.5, y: 2.6, z: 20.4 },
      { x: -10.5, y: 4.4, z: 21.6 },
    ],
    { top: palette.cabinGlass, sideLight: palette.cabinGlass, sideDark: '#16253b' },
    1.5,
  );
  // Диагональный блик на фонаре истребителя
  drawLocalQuad(
    ctx,
    t,
    [
      { x: -8.2, y: -3.6, z: 21.8 },
      { x: 3.6, y: -1.8, z: 20.6 },
      { x: 3.6, y: -0.2, z: 20.6 },
      { x: -8.2, y: -1.4, z: 21.8 },
    ],
    'rgba(255, 255, 255, 0.62)',
  );

  // Фары и задние габариты
  drawLights(ctx, t, 28.5, 2.4, 9.6, -22.2, 6.2, 11.8, '#72efdd');

  // 3. Ближняя реактивная турбина и киль
  drawAirBladeTurbine(ctx, t, nearSide, palette);
}

/**
 * Изометрический 2.5D-рендер автомобиля любого из 4 классов
 * (Dirt Devil, Marauder, Battle Trak, Air Blade) с учётом тангажа (pitch),
 * теней колёс/базы, пучков света фар, выхлопов и пламени нитро.
 */
export function renderCar(
  ctx: CanvasRenderingContext2D,
  car: Car,
  camera: Vec2,
  viewportCenter: Vec2,
  timeSec = 0,
): void {
  if (car.isDestroyed) {
    return;
  }

  const palette = CAR_COLOR_PALETTES[car.color];
  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);

  // Лёгкое усиление визуального тангажа для отличной читаемости под углом изометрии 30°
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
  };

  // 1. Тени (общая тень + контактные тени колёс/гусениц или антиграв-кольца) строго на полотне
  renderGroundShadows(ctx, transform);

  // 2. Короткий полупрозрачный пучок света фар впереди по курсу
  const beamColor =
    car.classId === 'air_blade'
      ? 'rgba(114, 239, 221, 0.14)'
      : 'rgba(255, 244, 185, 0.13)';
  const beamFrontX = car.classId === 'air_blade' ? 28 : car.classId === 'marauder' ? 26 : 24;
  const beamYOffset = car.classId === 'air_blade' ? 4.5 : car.classId === 'marauder' ? 5.0 : 8.5;
  drawHeadlightBeamsOnGround(ctx, transform, beamFrontX, beamYOffset, 34, beamColor);

  ctx.save();
  if (car.invulnerableTimer > 0) {
    const blinkLow = Math.floor(car.invulnerableTimer * 16) % 2 === 0;
    ctx.globalAlpha = blinkLow ? 0.35 : 0.95;
  }

  // 3. Определяем, находится ли корма машины ближе к камере или дальше от неё,
  // чтобы реактивное пламя нитро корректно рисовалось за или перед корпусом
  const rearDepth = isoDepth(localToWorld(transform, { x: -26, y: 0, z: 10 }));
  const centerDepth = isoDepth(car.pos);
  const flameBehindBody = rearDepth <= centerDepth;

  if (flameBehindBody) {
    renderNitroFlames(ctx, transform);
  }

  // 4. Уникальный 2.5D-силуэт выбранного класса
  if (car.classId === 'marauder') {
    renderMarauder(ctx, transform, palette);
  } else if (car.classId === 'battle_trak') {
    renderBattleTrak(ctx, transform, palette);
  } else if (car.classId === 'air_blade') {
    renderAirBlade(ctx, transform, palette);
  } else {
    renderDirtDevil(ctx, transform, palette);
  }

  if (!flameBehindBody) {
    renderNitroFlames(ctx, transform);
  }

  ctx.restore();
}
