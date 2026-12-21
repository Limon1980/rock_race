import type { Car, Projectile, RaceSessionState, Vec2 } from '../types/index.ts';
import { world2DToIso, worldToIso } from '../tracks/isoProjection.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';
import { applyDamage } from './CarDamage.ts';
import { spawnExplosion, spawnMissileTrail } from './ParticleSystem.ts';

export const MISSILE_DAMAGE = 32;
export const MINE_DAMAGE = 32;
export const MINE_ARM_DELAY = 0.25;
export const MINE_CLEARANCE_Z = 14;

const CAR_HIT_RADIUS = 20;
const MISSILE_COOLDOWN = 0.35;
const MINE_COOLDOWN = 0.45;
const MISSILE_BASE_SPEED = 780;
const MISSILE_TTL = 2.4;
const MINE_TTL = 26;
const MISSILE_RADIUS = 10;
const MINE_RADIUS = 15;
const MISSILE_KNOCKBACK = 170;

let nextProjectileSeq = 1;

export type WeaponFireResult = 'fired' | 'cooldown' | 'out_of_charges' | 'blocked';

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
  if (car.isDestroyed) {
    return 'blocked';
  }
  if (car.fireCooldown > 0) {
    return 'cooldown';
  }
  if (car.ammo.missiles <= 0) {
    return 'out_of_charges';
  }

  car.ammo.missiles -= 1;
  car.fireCooldown = MISSILE_COOLDOWN;

  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);
  const planarSpeed = Math.hypot(car.vel.x, car.vel.y);
  const speed = Math.max(MISSILE_BASE_SPEED, planarSpeed + 420);

  const projectile: Projectile = {
    id: `proj-${nextProjectileSeq++}`,
    kind: 'missile',
    ownerId: car.id,
    pos: {
      x: car.pos.x + cosA * 30,
      y: car.pos.y + sinA * 30,
      z: car.pos.z + 11,
    },
    vel: {
      x: cosA * speed,
      y: sinA * speed,
      z: 0,
    },
    angle: car.angle,
    radius: MISSILE_RADIUS,
    damage: MISSILE_DAMAGE,
    ttl: MISSILE_TTL,
    armDelay: 0,
    active: true,
  };

  race.projectiles.push(projectile);
  return 'fired';
}

/**
 * Сбрасывает наземную мину позади кормы машины с задержкой взведения armDelay.
 */
export function tryDropMine(car: Car, race: RaceSessionState): WeaponFireResult {
  if (car.isDestroyed) {
    return 'blocked';
  }
  if (car.mineCooldown > 0) {
    return 'cooldown';
  }
  if (car.ammo.mines <= 0) {
    return 'out_of_charges';
  }

  car.ammo.mines -= 1;
  car.mineCooldown = MINE_COOLDOWN;

  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);
  const dropX = car.pos.x - cosA * 30;
  const dropY = car.pos.y - sinA * 30;
  const projection = projectPointOnTrack({ x: dropX, y: dropY }, race.track);

  const projectile: Projectile = {
    id: `proj-${nextProjectileSeq++}`,
    kind: 'mine',
    ownerId: car.id,
    pos: {
      x: dropX,
      y: dropY,
      z: projection.groundZ,
    },
    vel: { x: 0, y: 0, z: 0 },
    angle: car.angle,
    radius: MINE_RADIUS,
    damage: MINE_DAMAGE,
    ttl: MINE_TTL,
    armDelay: MINE_ARM_DELAY,
    active: true,
  };

  race.projectiles.push(projectile);
  return 'fired';
}

/**
 * Обновляет полёт ракет, взведение мин и проверяет попадания в стены и машины.
 */
export function updateProjectiles(
  race: RaceSessionState,
  dt: number,
): ProjectileHitEvent[] {
  const events: ProjectileHitEvent[] = [];
  if (!Number.isFinite(dt) || dt <= 0) {
    return events;
  }

  for (const proj of race.projectiles) {
    if (!proj.active) {
      continue;
    }

    proj.ttl -= dt;
    if (proj.armDelay > 0) {
      proj.armDelay = Math.max(0, proj.armDelay - dt);
    }

    if (proj.ttl <= 0) {
      proj.active = false;
      continue;
    }

    if (proj.kind === 'missile') {
      proj.pos.x += proj.vel.x * dt;
      proj.pos.y += proj.vel.y * dt;
      proj.pos.z += proj.vel.z * dt;

      spawnMissileTrail(race.particles, proj);

      // Столкновение ракеты с отбойником
      const wallProj = projectPointOnTrack({ x: proj.pos.x, y: proj.pos.y }, race.track);
      if (wallProj.distanceToEdge <= 5) {
        spawnExplosion(race.particles, proj.pos, 0.9);
        race.screenShake = Math.max(race.screenShake, 4.5);
        proj.active = false;
        events.push({
          kind: 'missile',
          attackerCarId: proj.ownerId,
          targetDestroyed: false,
        });
        continue;
      }

      // Попадание ракеты в машину-цель
      const attacker = race.cars.find((c) => c.id === proj.ownerId);
      for (const target of race.cars) {
        if (target.isDestroyed || target.id === proj.ownerId) {
          continue;
        }

        const dx = target.pos.x - proj.pos.x;
        const dy = target.pos.y - proj.pos.y;
        const hitDist = CAR_HIT_RADIUS + proj.radius;
        const dz = Math.abs(target.pos.z + 10 - proj.pos.z);

        if (dx * dx + dy * dy <= hitDist * hitDist && dz <= 24) {
          const result = applyDamage(target, proj.damage, race, attacker);

          // Лёгкий импульс толчка цели вдоль вектора полёта ракеты
          if (!target.isDestroyed) {
            const impulse = MISSILE_KNOCKBACK / Math.max(0.5, target.stats.mass);
            target.vel.x += Math.cos(proj.angle) * impulse;
            target.vel.y += Math.sin(proj.angle) * impulse;
          }

          spawnExplosion(race.particles, proj.pos, 1.15);
          race.screenShake = Math.max(race.screenShake, 7);
          proj.active = false;
          events.push({
            kind: 'missile',
            targetCarId: target.id,
            attackerCarId: proj.ownerId,
            targetDestroyed: result.destroyed,
          });
          break;
        }
      }
      continue;
    }

    // Логика наземной мины (детонирует только после armDelay и при наезде на земле)
    if (proj.armDelay > 0) {
      continue;
    }

    const attacker = race.cars.find((c) => c.id === proj.ownerId);
    for (const target of race.cars) {
      if (target.isDestroyed) {
        continue;
      }

      const dx = target.pos.x - proj.pos.x;
      const dy = target.pos.y - proj.pos.y;
      const triggerDist = CAR_HIT_RADIUS + proj.radius;
      if (dx * dx + dy * dy > triggerDist * triggerDist) {
        continue;
      }

      // Ключевая механика 2.5D: при высоте >= 14 над полотном мина безопасно перелетается
      const clearanceZ = target.pos.z - proj.pos.z;
      if (clearanceZ >= MINE_CLEARANCE_Z) {
        continue;
      }

      const result = applyDamage(target, proj.damage, race, attacker);
      if (!target.isDestroyed) {
        // Сильное замедление и небольшой подброс при подрыве на мине
        target.vel.x *= 0.42;
        target.vel.y *= 0.42;
        target.vel.z = Math.max(target.vel.z, 95);
        target.isAirborne = true;
      }

      spawnExplosion(race.particles, proj.pos, 1.25);
      race.screenShake = Math.max(race.screenShake, 8.5);
      proj.active = false;
      events.push({
        kind: 'mine',
        targetCarId: target.id,
        attackerCarId: proj.ownerId,
        targetDestroyed: result.destroyed,
      });
      break;
    }
  }

  // Очищаем неактивные снаряды
  for (let i = race.projectiles.length - 1; i >= 0; i -= 1) {
    if (!race.projectiles[i].active) {
      race.projectiles.splice(i, 1);
    }
  }

  return events;
}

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
    const isArmed = proj.armDelay <= 0;
    const blinkOn = Math.floor(timeSec * 10) % 2 === 0;

    ctx.save();
    // Тень под миной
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

    // Металлические шипы по кругу
    ctx.strokeStyle = '#cfd4de';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(screen.x + Math.cos(a) * 6, screen.y + Math.sin(a) * 3.2);
      ctx.lineTo(screen.x + Math.cos(a) * 12, screen.y + Math.sin(a) * 6.4);
      ctx.stroke();
    }

    // Индикатор взведения в центре
    ctx.fillStyle = isArmed
      ? (blinkOn ? '#ff2a2a' : '#8c1414')
      : '#f4c430';
    ctx.beginPath();
    ctx.arc(screen.x, screen.y - 1.5, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Рендер ракеты в полёте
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
  const shadow = world2DToIso(proj.pos, camera, viewportCenter, 0);

  ctx.save();
  // Тень ракеты на полотне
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
  ctx.restore();
}
