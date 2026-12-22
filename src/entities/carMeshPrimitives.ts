import type { Car, Vec2 } from '../types/index.ts';
import { worldToIso } from '../tracks/isoProjection.ts';

export interface LocalPoint3 {
  x: number;
  y: number;
  z: number;
}

export interface WheelDef {
  lx: number;
  ly: number;
  radius: number;
  width: number;
  spokes?: number;
}

export interface CarTransform {
  car: Car;
  cosA: number;
  sinA: number;
  cosP: number;
  sinP: number;
  zBase: number;
  camera: Vec2;
  viewportCenter: Vec2;
  timeSec: number;
  wheelSegments: number;
  isShowcase: boolean;
}

export interface PrismColors {
  top: string;
  sideLight: string;
  sideMid?: string;
  sideDark: string;
  outline?: string;
}

export interface LocalDiscOptions {
  center: LocalPoint3;
  radius: number;
  normal: LocalPoint3;
  uAxis: LocalPoint3;
  vAxis: LocalPoint3;
  fillStyle: string;
  strokeStyle?: string;
  lineWidth?: number;
  segments?: number;
  cullThreshold?: number;
}

export const BODY_OUTLINE = '#090a10';

// Нормированное направление ключевого источника света (сверху-справа-спереди в изометрии)
const RAW_LIGHT_X = 0.42;
const RAW_LIGHT_Y = -0.32;
const RAW_LIGHT_Z = 0.85;
const RAW_LIGHT_LEN = Math.hypot(RAW_LIGHT_X, RAW_LIGHT_Y, RAW_LIGHT_Z);

export const LIGHT_DIR: Readonly<LocalPoint3> = {
  x: RAW_LIGHT_X / RAW_LIGHT_LEN,
  y: RAW_LIGHT_Y / RAW_LIGHT_LEN,
  z: RAW_LIGHT_Z / RAW_LIGHT_LEN,
};

const DEFAULT_DISC_SEGMENTS = 12;

/**
 * Переводит локальную точку кузова в мировые 3D-координаты с учётом тангажа (pitch) и курса (angle).
 * Положительный pitch задирает нос (+x) вверх по оси +z.
 */
export function localToWorld(t: CarTransform, local: LocalPoint3): LocalPoint3 {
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
 * Поворачивает локальную нормаль/вектор направления в мировое пространство
 * через ортогональное преобразование тангажа (вокруг Y) и курса (вокруг Z).
 */
export function localNormalToWorld(t: CarTransform, normal: LocalPoint3): LocalPoint3 {
  const px = normal.x * t.cosP - normal.z * t.sinP;
  const py = normal.y;
  const pz = normal.x * t.sinP + normal.z * t.cosP;

  return {
    x: px * t.cosA - py * t.sinA,
    y: px * t.sinA + py * t.cosA,
    z: pz,
  };
}

/**
 * Проецирует локальную точку кузова в экранную изометрию.
 */
export function projectLocal(t: CarTransform, local: LocalPoint3): Vec2 {
  const w = localToWorld(t, local);
  return worldToIso(w, t.camera, t.viewportCenter);
}

/**
 * Проецирует локальную точку строго на уровень полотна (groundZ) без наклона по тангажу.
 */
export function projectGround(t: CarTransform, lx: number, ly: number, zOffset = 0): Vec2 {
  const wx = t.car.pos.x + lx * t.cosA - ly * t.sinA;
  const wy = t.car.pos.y + lx * t.sinA + ly * t.cosA;
  return worldToIso({ x: wx, y: wy, z: t.car.groundZ + zOffset }, t.camera, t.viewportCenter);
}

/**
 * Проекция мировой нормали на точный луч ортографической камеры CAM_DIR = (1, 1, 1).
 * Положительное значение означает, что грань обращена к наблюдателю.
 */
export function facingCamera(worldNormal: LocalPoint3): number {
  return worldNormal.x + worldNormal.y + worldNormal.z;
}

/**
 * Внутренняя 3D-глубина точки вдоль луча ортографической камеры CAM_DIR = (1, 1, 1).
 * Меньшее значение находится дальше от камеры и рисуется раньше (Painter's Algorithm).
 */
export function depth3D(worldPt: LocalPoint3): number {
  return worldPt.x + worldPt.y + worldPt.z;
}

/**
 * Вычисляет косинус угла между мировой нормалью и ключевым светом LIGHT_DIR.
 */
export function dotLight(worldNormal: LocalPoint3): number {
  const len = Math.hypot(worldNormal.x, worldNormal.y, worldNormal.z);
  if (len <= 1e-6) {
    return 0;
  }
  return (
    (worldNormal.x * LIGHT_DIR.x +
      worldNormal.y * LIGHT_DIR.y +
      worldNormal.z * LIGHT_DIR.z) /
    len
  );
}

/**
 * Классифицирует колесо на дальнее (рисуется до кузова) и ближнее (поверх кузова)
 * для корректного перекрытия на всех углах 0..360°.
 */
export function isWheelBehindBody(t: CarTransform, wheel: WheelDef): boolean {
  const sideSign = wheel.ly >= 0 ? 1 : -1;
  // Проекция боковой оси колеса (0, sideSign, 0) на луч камеры (1, 1, 1)
  const sideFacing = sideSign * (t.cosA - t.sinA);
  if (Math.abs(sideFacing) > 0.08) {
    return sideFacing < 0;
  }
  // В узком секторе строгого вида спереди/сзади разделяем по продольной оси
  const longFacing = (wheel.lx >= 0 ? 1 : -1) * (t.cosA + t.sinA);
  return longFacing < 0;
}

/**
 * Рисует заполненный многоугольник по массиву экранных точек.
 */
export function fillPoly(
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
    ctx.stroke();
  }
}

/**
 * Рисует 3D-четырёхугольник в локальных координатах машины с опциональным backface culling.
 * Если cullNormal === 'auto', нормаль вычисляется как (p1 - p0) x (p3 - p0).
 * Если передан вектор cullNormal, проверяется его видимость относительно CAM_DIR = (1, 1, 1).
 */
export function drawLocalQuad(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  pts: readonly [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3],
  fillStyle: string,
  strokeStyle?: string,
  lineWidth = 1,
  cullNormal?: LocalPoint3 | 'auto',
  cullThreshold = 0.001,
): boolean {
  if (cullNormal && cullNormal !== 'auto') {
    const wNorm = localNormalToWorld(t, cullNormal);
    if (facingCamera(wNorm) <= cullThreshold) {
      return false;
    }
  }

  const w0 = localToWorld(t, pts[0]);
  const w1 = localToWorld(t, pts[1]);
  const w2 = localToWorld(t, pts[2]);
  const w3 = localToWorld(t, pts[3]);

  if (cullNormal === 'auto') {
    const e1x = w1.x - w0.x;
    const e1y = w1.y - w0.y;
    const e1z = w1.z - w0.z;
    const e2x = w3.x - w0.x;
    const e2y = w3.y - w0.y;
    const e2z = w3.z - w0.z;
    const wNorm: LocalPoint3 = {
      x: e1y * e2z - e1z * e2y,
      y: e1z * e2x - e1x * e2z,
      z: e1x * e2y - e1y * e2x,
    };
    if (facingCamera(wNorm) <= cullThreshold) {
      return false;
    }
  }

  const screenPts = [
    worldToIso(w0, t.camera, t.viewportCenter),
    worldToIso(w1, t.camera, t.viewportCenter),
    worldToIso(w2, t.camera, t.viewportCenter),
    worldToIso(w3, t.camera, t.viewportCenter),
  ];
  fillPoly(ctx, screenPts, fillStyle, strokeStyle, lineWidth);
  return true;
}

/**
 * Выбирает оттенок боковой грани призмы по направленному освещению LIGHT_DIR.
 */
function pickSideShade(worldNormal: LocalPoint3, colors: PrismColors): string {
  const ndotl = dotLight(worldNormal);
  if (colors.sideMid !== undefined) {
    if (ndotl > 0.16) {
      return colors.sideLight;
    }
    if (ndotl > -0.16) {
      return colors.sideMid;
    }
    return colors.sideDark;
  }
  return ndotl >= 0 ? colors.sideLight : colors.sideDark;
}

/**
 * Рисует произвольную 4-угольную призму / клин / трапецию по 4 нижним и 4 верхним локальным вершинам.
 * Порядок вершин против часовой стрелки при взгляде сверху (+z):
 * 0: (-x,-y), 1: (+x,-y), 2: (+x,+y), 3: (-x,+y).
 * Выполняет точное отсечение невидимых граней по CAM_DIR = (1, 1, 1) и сортировку по depth3D.
 */
export function drawLocalPrism(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  bottom: readonly [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3],
  top: readonly [LocalPoint3, LocalPoint3, LocalPoint3, LocalPoint3],
  colors: PrismColors,
  outlineWidth = 1.4,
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

  const sb = [
    worldToIso(wb[0], t.camera, t.viewportCenter),
    worldToIso(wb[1], t.camera, t.viewportCenter),
    worldToIso(wb[2], t.camera, t.viewportCenter),
    worldToIso(wb[3], t.camera, t.viewportCenter),
  ];
  const st = [
    worldToIso(wt[0], t.camera, t.viewportCenter),
    worldToIso(wt[1], t.camera, t.viewportCenter),
    worldToIso(wt[2], t.camera, t.viewportCenter),
    worldToIso(wt[3], t.camera, t.viewportCenter),
  ];

  const outline = colors.outline ?? BODY_OUTLINE;
  const visibleSides: Array<{ depth: number; pts: Vec2[]; color: string }> = [];

  for (let i = 0; i < 4; i += 1) {
    const next = (i + 1) % 4;
    const p0 = wb[i];
    const p1 = wb[next];
    const p2 = wt[next];
    const p3 = wt[i];

    // Внешняя нормаль боковой грани: (p1 - p0) x (p3 - p0)
    const e1x = p1.x - p0.x;
    const e1y = p1.y - p0.y;
    const e1z = p1.z - p0.z;

    const e2x = p3.x - p0.x;
    const e2y = p3.y - p0.y;
    const e2z = p3.z - p0.z;

    const wNorm: LocalPoint3 = {
      x: e1y * e2z - e1z * e2y,
      y: e1z * e2x - e1x * e2z,
      z: e1x * e2y - e1y * e2x,
    };

    if (facingCamera(wNorm) <= 0.001) {
      continue;
    }

    const cx = (p0.x + p1.x + p2.x + p3.x) * 0.25;
    const cy = (p0.y + p1.y + p2.y + p3.y) * 0.25;
    const cz = (p0.z + p1.z + p2.z + p3.z) * 0.25;

    visibleSides.push({
      depth: cx + cy + cz,
      pts: [sb[i], sb[next], st[next], st[i]],
      color: pickSideShade(wNorm, colors),
    });
  }

  visibleSides.sort((a, b) => a.depth - b.depth);
  for (let i = 0; i < visibleSides.length; i += 1) {
    const side = visibleSides[i];
    fillPoly(ctx, side.pts, side.color, outline, outlineWidth);
  }

  // Проверяем видимость верхней крышки по точной нормали (wt[1] - wt[0]) x (wt[3] - wt[0])
  const te1x = wt[1].x - wt[0].x;
  const te1y = wt[1].y - wt[0].y;
  const te1z = wt[1].z - wt[0].z;
  const te2x = wt[3].x - wt[0].x;
  const te2y = wt[3].y - wt[0].y;
  const te2z = wt[3].z - wt[0].z;
  const topNorm: LocalPoint3 = {
    x: te1y * te2z - te1z * te2y,
    y: te1z * te2x - te1x * te2z,
    z: te1x * te2y - te1y * te2x,
  };
  if (facingCamera(topNorm) > 0.001) {
    fillPoly(ctx, st, colors.top, outline, outlineWidth);
  }
}

/**
 * Рисует прямоугольный 3D-блок через универсальную призму.
 */
export function drawLocalBox(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  colors: PrismColors,
  outlineWidth = 1.4,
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
 * Рисует объёмную трубу / дугу безопасности / рычаг подвески / ствол между двумя локальными точками.
 */
export function drawLocalTube(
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

  // Тёмная внешняя обводка (lineCap = 'round' выставляется один раз в renderCar)
  ctx.strokeStyle = BODY_OUTLINE;
  ctx.lineWidth = thickness + 2.2;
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

  // Тонкий световой блик вдоль верхней кромки трубы (в гонке 1x субпиксельный — только в showcase)
  if (highlightColor && t.isShowcase) {
    ctx.strokeStyle = highlightColor;
    ctx.lineWidth = Math.max(0.9, thickness * 0.32);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y - 0.75);
    ctx.lineTo(pb.x, pb.y - 0.75);
    ctx.stroke();
  }
}

/**
 * Проецирует настоящую 3D-окружность в заданной локальной плоскости (uAxis, vAxis)
 * с обязательным backface culling по нормали относительно CAM_DIR = (1, 1, 1).
 * Возвращает true, если диск был виден и отрисован.
 */
export function drawLocalDisc(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  options: LocalDiscOptions,
): boolean {
  const wNorm = localNormalToWorld(t, options.normal);
  const threshold = options.cullThreshold ?? 0.02;
  if (facingCamera(wNorm) <= threshold) {
    return false;
  }

  const segs = options.segments ?? DEFAULT_DISC_SEGMENTS;
  const pts: Vec2[] = new Array(segs);
  const { center, radius, uAxis, vAxis } = options;

  for (let i = 0; i < segs; i += 1) {
    const theta = (i / segs) * Math.PI * 2;
    const c = Math.cos(theta) * radius;
    const s = Math.sin(theta) * radius;
    pts[i] = projectLocal(t, {
      x: center.x + c * uAxis.x + s * vAxis.x,
      y: center.y + c * uAxis.y + s * vAxis.y,
      z: center.z + c * uAxis.z + s * vAxis.z,
    });
  }

  fillPoly(ctx, pts, options.fillStyle, options.strokeStyle, options.lineWidth ?? 1.1);
  return true;
}

/**
 * Подбирает цвет сегмента протектора 3D-колеса с чередованием грунтозацепов и канавок.
 */
function pickTreadColor(isLug: boolean, light: number, nz: number): string {
  const topBoost = nz > 0.45 ? 0.14 : 0;
  const shade = light + topBoost;

  if (isLug) {
    if (shade > 0.46) {
      return '#414757';
    }
    if (shade > 0.14) {
      return '#313644';
    }
    if (shade > -0.22) {
      return '#232733';
    }
    return '#171a24';
  }

  if (shade > 0.35) {
    return '#1e222d';
  }
  if (shade > -0.1) {
    return '#14171f';
  }
  return '#0c0e14';
}

/**
 * Рисует геометрически корректный 3D-цилиндр колеса в изометрии:
 * - нижняя точка строго на z = 0;
 * - 14-сегментный зубастый внедорожный протектор с backface culling и сортировкой по глубине;
 * - честная видимость внешнего / внутреннего торца (внутренний торец без вывернутого наружу диска);
 * - утопленный 3D-обод, 5 вращающихся спиц и 6-гранная ступица на видимом внешнем торце.
 */
export function draw3DWheel(
  ctx: CanvasRenderingContext2D,
  t: CarTransform,
  wheel: WheelDef,
  rimColor: string,
  hubColor: string,
): void {
  const { lx, ly, radius, width } = wheel;
  const spokesCount = wheel.spokes ?? 5;
  const sideSign = ly >= 0 ? 1 : -1;
  const halfW = width * 0.5;
  const yInner = ly - sideSign * halfW;
  const yOuter = ly + sideSign * halfW;

  // Вращение протектора и спиц при движении (в покое / Гараже spinPhase = 0 для максимальной чёткости)
  const speedXY = Math.hypot(t.car.vel.x, t.car.vel.y);
  let spinPhase = 0;
  if (speedXY > 12) {
    const forwardDot = t.car.vel.x * t.cosA + t.car.vel.y * t.sinA;
    const forwardSign = forwardDot >= 0 ? 1 : -1;
    // При движении вперёд (+x) верхняя точка колеса (+z) катится в +x (угол θ убывает)
    const angularRate = Math.min(28, speedXY / Math.max(4, radius));
    spinPhase = -forwardSign * t.timeSec * angularRate * 0.55;
  }

  // Строим два 3D-кольца вершин (внутреннее и внешнее) в локальной плоскости X-Z
  const segments = t.wheelSegments;
  const innerWorld: LocalPoint3[] = new Array(segments);
  const outerWorld: LocalPoint3[] = new Array(segments);
  const innerScreen: Vec2[] = new Array(segments);
  const outerScreen: Vec2[] = new Array(segments);

  for (let k = 0; k < segments; k += 1) {
    const theta = spinPhase + (k / segments) * Math.PI * 2;
    const cx = lx + radius * Math.cos(theta);
    const cz = radius + radius * Math.sin(theta);

    const wi = localToWorld(t, { x: cx, y: yInner, z: cz });
    const wo = localToWorld(t, { x: cx, y: yOuter, z: cz });
    innerWorld[k] = wi;
    outerWorld[k] = wo;
    innerScreen[k] = worldToIso(wi, t.camera, t.viewportCenter);
    outerScreen[k] = worldToIso(wo, t.camera, t.viewportCenter);
  }

  // 1. Боковая поверхность протектора: отсечение невидимых сегментов и сортировка по depth3D
  const treadSegments: Array<{
    depth: number;
    k: number;
    next: number;
    color: string;
    isLug: boolean;
    light: number;
  }> = [];

  for (let k = 0; k < segments; k += 1) {
    const next = (k + 1) % segments;
    const thetaMid = spinPhase + ((k + 0.5) / segments) * Math.PI * 2;
    const wNorm = localNormalToWorld(t, {
      x: Math.cos(thetaMid),
      y: 0,
      z: Math.sin(thetaMid),
    });

    if (facingCamera(wNorm) <= 0.001) {
      continue;
    }

    const wi0 = innerWorld[k];
    const wi1 = innerWorld[next];
    const wo0 = outerWorld[k];
    const wo1 = outerWorld[next];
    const centerDepth =
      (wi0.x + wi1.x + wo0.x + wo1.x +
        wi0.y + wi1.y + wo0.y + wo1.y +
        wi0.z + wi1.z + wo0.z + wo1.z) *
      0.25;

    const isLug = k % 2 === 0;
    const light = dotLight(wNorm);
    treadSegments.push({
      depth: centerDepth,
      k,
      next,
      color: pickTreadColor(isLug, light, wNorm.z),
      isLug,
      light,
    });
  }

  treadSegments.sort((a, b) => a.depth - b.depth);

  for (let i = 0; i < treadSegments.length; i += 1) {
    const seg = treadSegments[i];
    const i0 = innerScreen[seg.k];
    const i1 = innerScreen[seg.next];
    const o1 = outerScreen[seg.next];
    const o0 = outerScreen[seg.k];

    // Заливка сегмента без индивидуального stroke по каждому внутреннему стыку
    fillPoly(ctx, [i0, i1, o1, o0], seg.color);
  }

  // Батчинг поперечных рисок грунтозацепов в один beginPath() + stroke()
  ctx.strokeStyle = '#0c0e14';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  let hasLugGrooves = false;
  for (let i = 0; i < treadSegments.length; i += 1) {
    const seg = treadSegments[i];
    if (!seg.isLug) {
      continue;
    }
    const i0 = innerScreen[seg.k];
    const i1 = innerScreen[seg.next];
    const o1 = outerScreen[seg.next];
    const o0 = outerScreen[seg.k];
    ctx.moveTo((i0.x + i1.x) * 0.5, (i0.y + i1.y) * 0.5);
    ctx.lineTo((o0.x + o1.x) * 0.5, (o0.y + o1.y) * 0.5);
    hasLugGrooves = true;
  }
  if (hasLugGrooves) {
    ctx.stroke();
  }

  // Светлые блики на гранях грунтозацепов — только в showcase (единым батчем)
  if (t.isShowcase) {
    ctx.strokeStyle = 'rgba(205, 215, 235, 0.25)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    let hasLugHighlights = false;
    for (let i = 0; i < treadSegments.length; i += 1) {
      const seg = treadSegments[i];
      if (!seg.isLug || seg.light <= 0.36) {
        continue;
      }
      const i0 = innerScreen[seg.k];
      const o0 = outerScreen[seg.k];
      ctx.moveTo(i0.x, i0.y);
      ctx.lineTo(o0.x, o0.y);
      hasLugHighlights = true;
    }
    if (hasLugHighlights) {
      ctx.stroke();
    }
  }

  // 2. Видимый торец колеса (внешний с диском и спицами или тёмный внутренний)
  // Проекция внешней нормали (0, sideSign, 0) на CAM_DIR = (1, 1, 1)
  const outerFacing = sideSign * (t.cosA - t.sinA);
  const showOuterCap = outerFacing >= 0;
  const visibleRing = showOuterCap ? outerScreen : innerScreen;
  const capY = showOuterCap ? yOuter : yInner;

  // Боковина шины
  fillPoly(ctx, visibleRing, showOuterCap ? '#1c1f28' : '#151820', BODY_OUTLINE, 1.35);

  // Тонкий серо-графитовый кант боковины шины
  const sidewallR = radius * 0.84;
  ctx.beginPath();
  for (let k = 0; k < segments; k += 1) {
    const theta = spinPhase + (k / segments) * Math.PI * 2;
    const pt = projectLocal(t, {
      x: lx + sidewallR * Math.cos(theta),
      y: capY,
      z: radius + sidewallR * Math.sin(theta),
    });
    if (k === 0) {
      ctx.moveTo(pt.x, pt.y);
    } else {
      ctx.lineTo(pt.x, pt.y);
    }
  }
  ctx.closePath();
  ctx.strokeStyle = showOuterCap ? '#393f4f' : '#262b36';
  ctx.lineWidth = 0.95;
  ctx.stroke();

  if (outerFacing > 0.05) {
    // Утопленный 3D-обод диска: внешняя кромка на yOuter, внутренняя полка заглублена внутрь по Y
    const rimRadius = radius * 0.58;
    const innerRimRadius = radius * 0.51;
    const yRimDeep = yOuter - sideSign * (width * 0.14);

    // Внешнее кольцо полки обода на yOuter
    const rimOuterPts: Vec2[] = new Array(segments);
    const rimDeepPts: Vec2[] = new Array(segments);
    for (let k = 0; k < segments; k += 1) {
      const theta = spinPhase + (k / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      rimOuterPts[k] = projectLocal(t, {
        x: lx + rimRadius * cosT,
        y: yOuter,
        z: radius + rimRadius * sinT,
      });
      rimDeepPts[k] = projectLocal(t, {
        x: lx + innerRimRadius * cosT,
        y: yRimDeep,
        z: radius + innerRimRadius * sinT,
      });
    }

    // Светлая металлическая полка обода + утопленная тёмная чаша диска за спицами
    fillPoly(ctx, rimOuterPts, rimColor, '#10121a', 1.15);
    fillPoly(ctx, rimDeepPts, '#1c202c', '#12151e', 0.95);

    // 5 объёмных спиц диска в 3D-плоскости утопленного обода
    const spokeCenter = projectLocal(t, { x: lx, y: yRimDeep, z: radius });
    const spokeRadius = innerRimRadius * 0.98;
    const spokeTips: Vec2[] = new Array(spokesCount);

    for (let s = 0; s < spokesCount; s += 1) {
      const a = spinPhase + (s / spokesCount) * Math.PI * 2;
      spokeTips[s] = projectLocal(t, {
        x: lx + spokeRadius * Math.cos(a),
        y: yRimDeep,
        z: radius + spokeRadius * Math.sin(a),
      });
    }

    ctx.lineCap = 'round';
    ctx.strokeStyle = '#11141c';
    ctx.lineWidth = Math.max(2.2, radius * 0.34);
    ctx.beginPath();
    for (let s = 0; s < spokesCount; s += 1) {
      ctx.moveTo(spokeCenter.x, spokeCenter.y);
      ctx.lineTo(spokeTips[s].x, spokeTips[s].y);
    }
    ctx.stroke();

    ctx.strokeStyle = rimColor;
    ctx.lineWidth = Math.max(1.5, radius * 0.22);
    ctx.beginPath();
    for (let s = 0; s < spokesCount; s += 1) {
      ctx.moveTo(spokeCenter.x, spokeCenter.y);
      ctx.lineTo(spokeTips[s].x, spokeTips[s].y);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let s = 0; s < spokesCount; s += 1) {
      ctx.moveTo(spokeCenter.x, spokeCenter.y - 0.4);
      ctx.lineTo(spokeTips[s].x, spokeTips[s].y - 0.4);
    }
    ctx.stroke();

    // Центральная 3D-ступица (6-угольник, слегка выступает из чаши диска)
    const hubRadius = radius * 0.24;
    const yHub = yRimDeep + sideSign * (width * 0.05);
    const hubPts: Vec2[] = new Array(6);
    for (let h = 0; h < 6; h += 1) {
      const a = spinPhase + (h / 6) * Math.PI * 2;
      hubPts[h] = projectLocal(t, {
        x: lx + hubRadius * Math.cos(a),
        y: yHub,
        z: radius + hubRadius * Math.sin(a),
      });
    }
    fillPoly(ctx, hubPts, hubColor, '#101219', 0.95);

    // Контрастный блик на ступице
    const hubGlint = projectLocal(t, {
      x: lx + hubRadius * 0.25,
      y: yHub + sideSign * 0.15,
      z: radius + hubRadius * 0.35,
    });
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.beginPath();
    ctx.arc(hubGlint.x, hubGlint.y, Math.max(0.9, radius * 0.11), 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Внутренний торец: тёмный тормозной барабан и ступица без вывернутых наружу спиц
    const drumRadius = radius * 0.52;
    const drumPts: Vec2[] = new Array(10);
    for (let k = 0; k < 10; k += 1) {
      const a = (k / 10) * Math.PI * 2;
      drumPts[k] = projectLocal(t, {
        x: lx + drumRadius * Math.cos(a),
        y: capY,
        z: radius + drumRadius * Math.sin(a),
      });
    }
    fillPoly(ctx, drumPts, '#242834', '#0e1017', 1.0);

    const innerHubRadius = radius * 0.22;
    const innerHubPts: Vec2[] = new Array(6);
    for (let h = 0; h < 6; h += 1) {
      const a = (h / 6) * Math.PI * 2;
      innerHubPts[h] = projectLocal(t, {
        x: lx + innerHubRadius * Math.cos(a),
        y: capY,
        z: radius + innerHubRadius * Math.sin(a),
      });
    }
    fillPoly(ctx, innerHubPts, '#181b24', '#0b0d13', 0.85);
  }
}
