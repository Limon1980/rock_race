import type { Car, Projectile, RaceSessionState, Vec2 } from '../types/index.ts';
import { world2DToIso, worldToIso } from '../tracks/isoProjection.ts';
import {
  MINE_ARM_DELAY,
  MINE_CLEARANCE_Z,
  MINE_DAMAGE,
  MISSILE_DAMAGE,
  tryDropMinePure,
  tryFireMissilePure,
  updateProjectilesPure,
  type WeaponFireResult,
} from '../physics/combatSim.ts';
import { spawnExplosion, spawnMissileTrail } from './ParticleSystem.ts';
import {
  applyDistanceScreenShake,
  SCREEN_SHAKE_CAR_EXPLOSION,
  SCREEN_SHAKE_MINE_HIT,
  SCREEN_SHAKE_MISSILE_HIT,
  SCREEN_SHAKE_MISSILE_WALL,
} from './CarDamage.ts';

export { MINE_ARM_DELAY, MINE_CLEARANCE_Z, MINE_DAMAGE, MISSILE_DAMAGE };
export type { WeaponFireResult };

let nextProjectileSeq = 1;

function nextLocalProjectileId(): string {
  return `proj-${nextProjectileSeq++}`;
}

export interface ProjectileHitEvent {
  kind: 'missile' | 'mine';
  targetCarId?: string;
  attackerCarId: string;
  targetDestroyed: boolean;
}

/**
 * Выпускает ракету с носа машины вдоль её текущего курса angle.
 */
export function tryFireMissile(car: Car, race: RaceSessionState): WeaponFireResult {
  return tryFireMissilePure(car, race.projectiles, nextLocalProjectileId);
}

/**
 * Сбрасывает наземную мину позади кормы машины с задержкой взведения armDelay.
 */
export function tryDropMine(car: Car, race: RaceSessionState): WeaponFireResult {
  return tryDropMinePure(car, race.track, race.projectiles, nextLocalProjectileId);
}

/**
 * Обновляет полёт ракет, взведение мин и проверяет попадания в стены и машины.
 */
export function updateProjectiles(
  race: RaceSessionState,
  dt: number,
): ProjectileHitEvent[] {
  const details = updateProjectilesPure(race.cars, race.projectiles, race.track, dt);

  // Огненный шлейф для всех активных ракет в полёте
  for (const proj of race.projectiles) {
    if (proj.active && proj.kind === 'missile') {
      spawnMissileTrail(race.particles, proj);
    }
  }

  const events: ProjectileHitEvent[] = [];
  for (const hit of details) {
    const target = hit.targetCarId
      ? race.cars.find((c) => c.id === hit.targetCarId)
      : undefined;
    const isDirectPlayerHit = Boolean(target?.isPlayer);

    if (hit.hitWall) {
      spawnExplosion(race.particles, hit.pos, 0.9);
      applyDistanceScreenShake(race, hit.pos, SCREEN_SHAKE_MISSILE_WALL, false);
    } else if (hit.kind === 'missile') {
      spawnExplosion(race.particles, hit.pos, 1.15);
      applyDistanceScreenShake(race, hit.pos, SCREEN_SHAKE_MISSILE_HIT, isDirectPlayerHit);
    } else {
      spawnExplosion(race.particles, hit.pos, 1.25);
      applyDistanceScreenShake(race, hit.pos, SCREEN_SHAKE_MINE_HIT, isDirectPlayerHit);
    }

    if (hit.targetDestroyed && target) {
      spawnExplosion(race.particles, target.pos, 1.75);
      applyDistanceScreenShake(race, target.pos, SCREEN_SHAKE_CAR_EXPLOSION, target.isPlayer);
    }

    events.push({
      kind: hit.kind,
      targetCarId: hit.targetCarId,
      attackerCarId: hit.attackerCarId,
      targetDestroyed: hit.targetDestroyed,
    });
  }

  return events;
}

const PROJECTILE_CULL_MARGIN = 64;

/**
 * Отрисовывает снаряд (ракету в полёте или шипастую мину на полотне) в изометрии.
 */
export function renderProjectile(
  ctx: CanvasRenderingContext2D,
  proj: Projectile,
  camera: Vec2,
  viewportCenter: Vec2,
  timeSec: number,
): void {
  if (!proj.active) {
    return;
  }

  if (proj.kind === 'mine') {
    const screen = worldToIso(proj.pos, camera, viewportCenter);
    if (
      screen.x < -PROJECTILE_CULL_MARGIN ||
      screen.x > ctx.canvas.width + PROJECTILE_CULL_MARGIN ||
      screen.y < -PROJECTILE_CULL_MARGIN ||
      screen.y > ctx.canvas.height + PROJECTILE_CULL_MARGIN
    ) {
      return;
    }
    const isArmed = proj.armDelay <= 0;
    const blinkOn = Math.floor(timeSec * 10) % 2 === 0;

    // Тень под миной (без ctx.save()/restore())
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(screen.x, screen.y + 2, 12, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Корпус шипастой мины
    ctx.fillStyle = '#3a3d47';
    ctx.strokeStyle = '#15161b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(screen.x, screen.y, 10, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Металлические шипы по кругу (единый батч)
    ctx.strokeStyle = '#cfd4de';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      ctx.moveTo(screen.x + cosA * 6, screen.y + sinA * 3.2);
      ctx.lineTo(screen.x + cosA * 12, screen.y + sinA * 6.4);
    }
    ctx.stroke();

    // Индикатор взведения в центре
    ctx.fillStyle = isArmed
      ? (blinkOn ? '#ff2a2a' : '#8c1414')
      : '#f4c430';
    ctx.beginPath();
    ctx.arc(screen.x, screen.y - 1.5, 3, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Рендер ракеты в полёте (тень проецируется на полотно под ракетой)
  const missileShadowZ = Math.max(0, proj.pos.z - 11);
  const shadow = world2DToIso(proj.pos, camera, viewportCenter, missileShadowZ);
  if (
    shadow.x < -PROJECTILE_CULL_MARGIN ||
    shadow.x > ctx.canvas.width + PROJECTILE_CULL_MARGIN ||
    shadow.y < -PROJECTILE_CULL_MARGIN ||
    shadow.y > ctx.canvas.height + PROJECTILE_CULL_MARGIN
  ) {
    return;
  }
  const cosA = Math.cos(proj.angle);
  const sinA = Math.sin(proj.angle);
  const nose = worldToIso(
    { x: proj.pos.x + cosA * 11, y: proj.pos.y + sinA * 11, z: proj.pos.z },
    camera,
    viewportCenter,
  );
  const tail = worldToIso(
    { x: proj.pos.x - cosA * 11, y: proj.pos.y - sinA * 11, z: proj.pos.z },
    camera,
    viewportCenter,
  );

  // Тень ракеты на полотне (без ctx.save()/restore())
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.beginPath();
  ctx.ellipse(shadow.x, shadow.y, 7, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Металлический корпус ракеты
  ctx.strokeStyle = '#e2e6ef';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  ctx.lineTo(nose.x, nose.y);
  ctx.stroke();
  ctx.lineCap = 'butt';

  // Красная боеголовка
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  ctx.arc(nose.x, nose.y, 3.2, 0, Math.PI * 2);
  ctx.fill();

  // Яркое сопло
  ctx.fillStyle = '#ffe066';
  ctx.beginPath();
  ctx.arc(tail.x, tail.y, 3.0, 0, Math.PI * 2);
  ctx.fill();
}
