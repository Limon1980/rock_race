import type { Car, Projectile, Track, Vec3 } from '../types/index.ts';
import { projectPointOnTrack } from '../tracks/trackGeometry.ts';

export const RESPAWN_DURATION = 1.8;
export const INVULNERABLE_DURATION = 1.5;
export const KILL_BONUS_MONEY = 500;

export const MISSILE_DAMAGE = 32;
export const MINE_DAMAGE = 32;
export const MINE_ARM_DELAY = 0.25;
export const MINE_CLEARANCE_Z = 14;

export const CAR_HIT_RADIUS = 20;
export const MISSILE_COOLDOWN = 0.35;
export const MINE_COOLDOWN = 0.45;
export const MISSILE_BASE_SPEED = 780;
export const MISSILE_TTL = 2.4;
export const MINE_TTL = 26;
export const MISSILE_RADIUS = 10;
export const MINE_RADIUS = 15;
export const MISSILE_KNOCKBACK = 170;

const SPIKE_DAMAGE_SPEED_THRESHOLD = 145;
const SPIKE_DAMAGE_SCALE = 0.065;
const SPIKE_DAMAGE_MIN = 4;
const SPIKE_DAMAGE_MAX = 14;

export interface DamageResult {
  damaged: boolean;
  destroyed: boolean;
  amount: number;
}

export type WeaponFireResult = 'fired' | 'cooldown' | 'out_of_charges' | 'blocked';

export interface ProjectileHitDetail {
  kind: 'missile' | 'mine';
  attackerCarId: string;
  targetCarId?: string;
  pos: Vec3;
  targetDestroyed: boolean;
  hitWall: boolean;
}

/**
 * Чистая функция применения урона к машине (без DOM/частиц).
 * При падении HP до 0 помечает машину уничтоженной, начисляет фраг и бонус атакующему.
 */
export function applyDamagePure(
  car: Car,
  amount: number,
  attackerCar?: Car,
): DamageResult {
  if (car.isDestroyed || car.invulnerableTimer > 0 || !Number.isFinite(amount) || amount <= 0) {
    return { damaged: false, destroyed: false, amount: 0 };
  }

  const applied = Math.max(1, Math.round(amount));
  car.hp = Math.max(0, car.hp - applied);

  if (car.hp <= 0) {
    car.isDestroyed = true;
    car.respawnTimer = RESPAWN_DURATION;
    car.vel.x = 0;
    car.vel.y = 0;
    car.vel.z = 0;
    car.pitch = 0;
    car.nitroTimer = 0;
    car.isAirborne = false;

    if (attackerCar && attackerCar.id !== car.id) {
      attackerCar.kills += 1;
      attackerCar.moneyCollected += KILL_BONUS_MONEY;
    }

    return { damaged: true, destroyed: true, amount: applied };
  }

  return { damaged: true, destroyed: false, amount: applied };
}

/**
 * Чистая функция начисления микро-урона от шипов отбойников.
 */
export function applyWallSpikeDamagePure(
  car: Car,
  wallHitSpeed: number,
): DamageResult {
  if (!Number.isFinite(wallHitSpeed) || wallHitSpeed < SPIKE_DAMAGE_SPEED_THRESHOLD) {
    return { damaged: false, destroyed: false, amount: 0 };
  }

  // Более бронированные машины (апгрейд ARMOR / тяжёлый корпус) получают меньше урона от шипов
  const armorMitigation = Math.max(0.5, 1 - Math.max(0, car.maxHp - 100) * 0.003);
  const rawDamage =
    ((wallHitSpeed - SPIKE_DAMAGE_SPEED_THRESHOLD) * SPIKE_DAMAGE_SCALE + SPIKE_DAMAGE_MIN) *
    armorMitigation;
  const clampedDamage = Math.min(SPIKE_DAMAGE_MAX, Math.max(2, Math.round(rawDamage)));
  return applyDamagePure(car, clampedDamage);
}

/**
 * Обновляет боевые кулдауны, неуязвимость и респавн уничтоженной машины
 * в центре полотна у последнего пройденного чекпоинта.
 */
export function updateCarTimersAndRespawnPure(
  car: Car,
  track: Track,
  dt: number,
): boolean {
  if (!Number.isFinite(dt) || dt <= 0) {
    return false;
  }

  if (car.fireCooldown > 0) {
    car.fireCooldown = Math.max(0, car.fireCooldown - dt);
  }
  if (car.mineCooldown > 0) {
    car.mineCooldown = Math.max(0, car.mineCooldown - dt);
  }
  if (car.invulnerableTimer > 0) {
    car.invulnerableTimer = Math.max(0, car.invulnerableTimer - dt);
  }

  if (!car.isDestroyed) {
    return false;
  }

  car.respawnTimer -= dt;
  if (car.respawnTimer > 0) {
    return false;
  }

  const checkpoints = track.checkpoints;
  let spawnX = track.startGrid[0]?.pos.x ?? 0;
  let spawnY = track.startGrid[0]?.pos.y ?? 0;
  let spawnAngle = track.startGrid[0]?.angle ?? 0;
  let spawnHintSegment: number | undefined;
  let spawnExpectedZ: number | undefined;

  if (checkpoints.length > 0) {
    const lastPassedIndex =
      (car.nextCheckpointIndex - 1 + checkpoints.length) % checkpoints.length;
    const cp = checkpoints[lastPassedIndex];
    spawnX = cp.pos.x;
    spawnY = cp.pos.y;
    spawnAngle = Math.atan2(cp.normal.y, cp.normal.x);

    // На трассах-восьмёрках однозначно определяем сегмент и высоту чекпоинта по направлению створа cp.normal
    const pts = track.centerline;
    const n = pts.length;
    if (n >= 2) {
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < n; i += 1) {
        const p0 = pts[i];
        const p1 = pts[i + 1 < n ? i + 1 : 0];
        const sx = p1.x - p0.x;
        const sy = p1.y - p0.y;
        const sLen = Math.hypot(sx, sy);
        if (sLen > 1e-4) {
          const align = (sx * cp.normal.x + sy * cp.normal.y) / sLen;
          if (align < 0.45) {
            continue;
          }
        }
        const dx = p0.x - spawnX;
        const dy = p0.y - spawnY;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          spawnHintSegment = i;
          spawnExpectedZ = p0.elevation;
        }
      }
    }
  }

  const projection = projectPointOnTrack({ x: spawnX, y: spawnY }, track, {
    hintSegmentIndex: spawnHintSegment,
    currentZ: spawnExpectedZ,
  });
  car.pos.x = projection.closestPoint.x;
  car.pos.y = projection.closestPoint.y;
  car.pos.z = projection.groundZ;
  car.groundZ = projection.groundZ;
  car.trackSegmentIndex = projection.segmentIndex;
  car.crestCooldown = 0;
  car.vel.x = 0;
  car.vel.y = 0;
  car.vel.z = 0;
  car.angle = spawnAngle;
  car.pitch = 0;
  car.isAirborne = false;

  car.hp = car.maxHp;
  car.isDestroyed = false;
  car.respawnTimer = 0;
  car.invulnerableTimer = INVULNERABLE_DURATION;

  return true;
}

/**
 * Выпускает ракету с носа машины вдоль её текущего курса angle (DOM-free).
 */
export function tryFireMissilePure(
  car: Car,
  projectiles: Projectile[],
  nextId: () => string,
): WeaponFireResult {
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
    id: nextId(),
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
    trackSegmentIndex: car.trackSegmentIndex,
  };

  projectiles.push(projectile);
  return 'fired';
}

/**
 * Сбрасывает наземную мину позади кормы машины с задержкой взведения armDelay (DOM-free).
 */
export function tryDropMinePure(
  car: Car,
  track: Track,
  projectiles: Projectile[],
  nextId: () => string,
): WeaponFireResult {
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
  const projection = projectPointOnTrack({ x: dropX, y: dropY }, track, {
    hintSegmentIndex: car.trackSegmentIndex,
    currentZ: car.pos.z,
  });

  const projectile: Projectile = {
    id: nextId(),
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
    trackSegmentIndex: projection.segmentIndex,
  };

  projectiles.push(projectile);
  return 'fired';
}

/**
 * Чистое обновление полёта ракет, взведения мин и детекция попаданий в стены и машины.
 * Возвращает список детальных событий попаданий/взрывов с мировыми координатами.
 */
export function updateProjectilesPure(
  cars: Car[],
  projectiles: Projectile[],
  track: Track,
  dt: number,
): ProjectileHitDetail[] {
  const events: ProjectileHitDetail[] = [];
  if (!Number.isFinite(dt) || dt <= 0) {
    return events;
  }

  for (const proj of projectiles) {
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

      // Столкновение ракеты с отбойником и адаптация высоты полёта к рельефу полотна
      // Передаём trackSegmentIndex и currentZ, чтобы ракета под мостом не врезалась в борт верхнего моста
      const wallProj = projectPointOnTrack({ x: proj.pos.x, y: proj.pos.y }, track, {
        hintSegmentIndex: proj.trackSegmentIndex,
        currentZ: proj.pos.z,
      });
      proj.trackSegmentIndex = wallProj.segmentIndex;
      const targetZ = wallProj.groundZ + 11;
      proj.pos.z += (targetZ - proj.pos.z) * Math.min(1, dt * 14);
      if (wallProj.distanceToEdge <= 5) {
        proj.active = false;
        events.push({
          kind: 'missile',
          attackerCarId: proj.ownerId,
          pos: { x: proj.pos.x, y: proj.pos.y, z: proj.pos.z },
          targetDestroyed: false,
          hitWall: true,
        });
        continue;
      }

      // Попадание ракеты в машину-цель
      const attacker = cars.find((c) => c.id === proj.ownerId);
      for (const target of cars) {
        if (target.isDestroyed || target.id === proj.ownerId) {
          continue;
        }

        const dx = target.pos.x - proj.pos.x;
        const dy = target.pos.y - proj.pos.y;
        const hitDist = CAR_HIT_RADIUS + proj.radius;
        const dz = Math.abs(target.pos.z + 10 - proj.pos.z);

        if (dx * dx + dy * dy <= hitDist * hitDist && dz <= 24) {
          const result = applyDamagePure(target, proj.damage, attacker);

          // Лёгкий импульс толчка цели вдоль вектора полёта ракеты
          if (!target.isDestroyed) {
            const impulse = MISSILE_KNOCKBACK / Math.max(0.5, target.stats.mass);
            target.vel.x += Math.cos(proj.angle) * impulse;
            target.vel.y += Math.sin(proj.angle) * impulse;
          }

          proj.active = false;
          events.push({
            kind: 'missile',
            attackerCarId: proj.ownerId,
            targetCarId: target.id,
            pos: { x: proj.pos.x, y: proj.pos.y, z: proj.pos.z },
            targetDestroyed: result.destroyed,
            hitWall: false,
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

    const attacker = cars.find((c) => c.id === proj.ownerId);
    for (const target of cars) {
      if (target.isDestroyed) {
        continue;
      }

      const dx = target.pos.x - proj.pos.x;
      const dy = target.pos.y - proj.pos.y;
      const triggerDist = CAR_HIT_RADIUS + proj.radius;
      if (dx * dx + dy * dy > triggerDist * triggerDist) {
        continue;
      }

      // Ключевая механика 2.5D и разноуровневого моста:
      // при высоте >= 14 над миной она перелетается, а машина ПОД мостом (<= -18) не задевает мину НА мосту
      const clearanceZ = target.pos.z - proj.pos.z;
      if (clearanceZ >= MINE_CLEARANCE_Z || clearanceZ <= -18) {
        continue;
      }

      const result = applyDamagePure(target, proj.damage, attacker);
      if (!target.isDestroyed) {
        // Сильное замедление и небольшой подброс при подрыве на мине
        target.vel.x *= 0.42;
        target.vel.y *= 0.42;
        target.vel.z = Math.max(target.vel.z, 95);
        target.isAirborne = true;
      }

      proj.active = false;
      events.push({
        kind: 'mine',
        attackerCarId: proj.ownerId,
        targetCarId: target.id,
        pos: { x: proj.pos.x, y: proj.pos.y, z: proj.pos.z },
        targetDestroyed: result.destroyed,
        hitWall: false,
      });
      break;
    }
  }

  // Очищаем неактивные снаряды
  for (let i = projectiles.length - 1; i >= 0; i -= 1) {
    if (!projectiles[i].active) {
      projectiles.splice(i, 1);
    }
  }

  return events;
}
