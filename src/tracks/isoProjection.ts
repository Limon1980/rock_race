import type { Vec2, Vec3 } from '../types/index.ts';

/**
 * Параметры изометрической проекции (~30°, соотношение осей ~2:1).
 */
export const ISO_SCALE_X = 0.866; // cos(30°)
export const ISO_SCALE_Y = 0.5;   // sin(30°)
export const ISO_SCALE_Z = 1.0;   // вертикальный масштаб оси высоты Z

/**
 * Проецирует 3D-точку мирового пространства (x, y, z) в экранные координаты Canvas.
 */
export function worldToIso(point: Vec3, camera: Vec2, viewportCenter: Vec2): Vec2 {
  const dx = point.x - camera.x;
  const dy = point.y - camera.y;
  return {
    x: viewportCenter.x + (dx - dy) * ISO_SCALE_X,
    y: viewportCenter.y + (dx + dy) * ISO_SCALE_Y - point.z * ISO_SCALE_Z,
  };
}

/**
 * Удобная обёртка для 2D-точек трассы с опциональной высотой z.
 */
export function world2DToIso(
  point: Vec2,
  camera: Vec2,
  viewportCenter: Vec2,
  z = 0,
): Vec2 {
  return worldToIso({ x: point.x, y: point.y, z }, camera, viewportCenter);
}

/**
 * Изометрическая глубина для сортировки Painter's Algorithm (меньше -> рисуется раньше).
 */
export function isoDepth(point: Vec2 | Vec3): number {
  return point.x + point.y;
}
