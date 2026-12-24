import type { Car, Particle, ParticleKind, PickupKind, Projectile, Vec2, Vec3 } from '../types/index.ts';
import { ISO_SCALE_X, ISO_SCALE_Y, ISO_SCALE_Z } from '../tracks/isoProjection.ts';
import { getCarExhaustLocalPorts } from './CarRenderer.ts';

// Жёсткий потолок частиц на сцену для стабильных 60 FPS на встроенных GPU
const MAX_PARTICLES = 140;
const SPARK_GRAVITY = 420;
const DRIFT_SPAWN_INTERVAL = 3;
const PARTICLE_CULL_MARGIN = 36;
const SKID_ALPHA_LEVELS = [0.18, 0.32, 0.45] as const;

// Счётчик тиков дрифта на машину (WeakMap не удерживает завершённые гонки в памяти)
const driftTickByCar = new WeakMap<Car, number>();

// Переиспользуемые плоские буферы координат (sx, sy, w, h) для батчинга следов шин в <= 3 draw calls
const skidBucketCoords: [number[], number[], number[]] = [[], [], []];

function isLowPriorityParticle(kind: ParticleKind): boolean {
  return kind === 'skid' || kind === 'smoke';
}

/**
 * Добавляет частицу в пул с жёстким лимитом MAX_PARTICLES = 140 без O(N)-сдвига Array.shift().
 * Боевые эффекты (explosion/flame/spark) имеют приоритет и никогда не вытесняются следами/дымом дрифта.
 */
function pushParticle(particles: Particle[], particle: Particle): void {
  const len = particles.length;
  if (len < MAX_PARTICLES) {
    particles.push(particle);
    return;
  }

  let oldestLowIdx = -1;
  let oldestLowLife = Number.POSITIVE_INFINITY;
  let oldestAnyIdx = -1;
  let oldestAnyLife = Number.POSITIVE_INFINITY;

  for (let i = 0; i < len; i += 1) {
    const existing = particles[i];
    if (existing.life < oldestAnyLife) {
      oldestAnyLife = existing.life;
      oldestAnyIdx = i;
    }
    if (isLowPriorityParticle(existing.kind) && existing.life < oldestLowLife) {
      oldestLowLife = existing.life;
      oldestLowIdx = i;
    }
  }

  // Низкоприоритетные частицы дрифта вытесняют только старейший skid/smoke или пропускаются
  if (isLowPriorityParticle(particle.kind)) {
    if (oldestLowIdx >= 0) {
      particles[oldestLowIdx] = particle;
    }
    return;
  }

  // Боевые частицы (explosion/flame/spark) сначала вытесняют старейший skid/smoke, иначе — старейшую частицу
  const victimIdx = oldestLowIdx >= 0 ? oldestLowIdx : oldestAnyIdx;
  if (victimIdx >= 0) {
    particles[victimIdx] = particle;
  }
}

/**
 * Генерирует следы шин и облачка дыма из-под задних колёс при дрифте.
 * Спавн прорежен до 1 раза в 3 тика (~20 Гц), чтобы 4 дрифтующие машины не исчерпывали лимит пула.
 */
export function spawnDriftParticles(
  particles: Particle[],
  car: Car,
  driftIntensity: number,
): void {
  if (driftIntensity <= 0.1 || car.isAirborne || car.isDestroyed) {
    return;
  }

  const nextTick = (driftTickByCar.get(car) ?? 0) + 1;
  driftTickByCar.set(car, nextTick);
  if (nextTick % DRIFT_SPAWN_INTERVAL !== 0) {
    return;
  }

  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);
  const smokeWheelSide: -1 | 1 = ((nextTick / DRIFT_SPAWN_INTERVAL) & 1) === 0 ? -1 : 1;

  for (const side of [-1, 1] as const) {
    const lx = -14;
    const ly = side * 15;
    const wx = car.pos.x + lx * cosA - ly * sinA;
    const wy = car.pos.y + lx * sinA + ly * cosA;

    // Чёрный след шины на полотне (укороченный TTL 0.85 с)
    pushParticle(particles, {
      kind: 'skid',
      pos: { x: wx, y: wy, z: car.groundZ + 0.4 },
      vel: { x: 0, y: 0, z: 0 },
      size: 4.5 + driftIntensity * 2.5,
      color: '#111116',
      alpha: Math.min(0.45, 0.22 + driftIntensity * 0.25),
      life: 0.85,
      maxLife: 0.85,
    });

    // Дым из-под одного заднего колеса по очереди (компактный TTL 0.35..0.48 с)
    if (side === smokeWheelSide && Math.random() < 0.42 + driftIntensity * 0.45) {
      const smokeLife = 0.35 + Math.random() * 0.13;
      pushParticle(particles, {
        kind: 'smoke',
        pos: {
          x: wx + (Math.random() - 0.5) * 4,
          y: wy + (Math.random() - 0.5) * 4,
          z: car.groundZ + 4,
        },
        vel: {
          x: (Math.random() - 0.5) * 28 - cosA * 18,
          y: (Math.random() - 0.5) * 28 - sinA * 18,
          z: 18 + Math.random() * 18,
        },
        size: 4.8 + Math.random() * 3.2 + driftIntensity * 2.5,
        color: '#b8bcc8',
        alpha: 0.46,
        life: smokeLife,
        maxLife: 0.48,
      });
    }
  }
}

/**
 * Переводит локальную точку на машине в мировые 3D-координаты с учётом тангажа (pitch) и курса (angle).
 */
function carLocalToWorld(car: Car, lx: number, ly: number, lz: number): Vec3 {
  const pitch = Number.isFinite(car.pitch) ? car.pitch : 0;
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);

  const px = lx * cosP - lz * sinP;
  const pz = lx * sinP + lz * cosP;

  return {
    x: car.pos.x + px * cosA - ly * sinA,
    y: car.pos.y + px * sinA + ly * cosA,
    z: car.pos.z + pz,
  };
}

/**
 * Генерирует форсажное пламя точно из координат выхлопных сопел/турбин класса при активном нитро.
 * Для Air Blade используется голубое/бирюзовое пламя, для остальных — оранжево-жёлтое.
 */
export function spawnNitroFlame(particles: Particle[], car: Car): void {
  if (car.nitroTimer <= 0 || car.isDestroyed) {
    return;
  }

  const cosA = Math.cos(car.angle);
  const sinA = Math.sin(car.angle);
  const ports = getCarExhaustLocalPorts(car.classId);
  const isHover = car.classId === 'air_blade';

  for (const port of ports) {
    const worldPort = carLocalToWorld(car, port.x, port.y, port.z);
    const isHotCore = Math.random() < 0.45;
    const color = isHover
      ? isHotCore
        ? '#e0fbff'
        : '#00d4ff'
      : isHotCore
        ? '#fff08a'
        : '#ff6a00';

    pushParticle(particles, {
      kind: 'flame',
      pos: worldPort,
      vel: {
        x: -cosA * (165 + Math.random() * 95) + (Math.random() - 0.5) * 28,
        y: -sinA * (165 + Math.random() * 95) + (Math.random() - 0.5) * 28,
        z: 8 + Math.random() * 14,
      },
      size: isHotCore ? 5.2 : 8.2,
      color,
      alpha: 0.92,
      life: 0.16 + Math.random() * 0.1,
      maxLife: 0.26,
    });
  }
}

/**
 * Генерирует дым повреждений (и редкие искры/угольки при критическом уроне < 25% HP)
 * из выхлопа / моторного отсека при падении здоровья машины ниже 50%.
 */
export function spawnDamageSmoke(particles: Particle[], car: Car, dt: number): void {
  if (car.isDestroyed || !Number.isFinite(dt) || dt <= 0 || car.maxHp <= 0) {
    return;
  }

  const hpRatio = car.hp / car.maxHp;
  if (hpRatio >= 0.5) {
    return;
  }

  const isCritical = hpRatio < 0.25;
  const smokeChance = Math.min(1, (isCritical ? 24 : 11) * dt);

  if (Math.random() < smokeChance) {
    const ports = getCarExhaustLocalPorts(car.classId);
    const useEngineBay = Math.random() < 0.55;
    const origin = useEngineBay
      ? carLocalToWorld(car, car.classId === 'marauder' ? -15 : 10, (Math.random() - 0.5) * 6, 15)
      : (() => {
          const port = ports[Math.floor(Math.random() * ports.length)] ?? { x: -24, y: 0, z: 10 };
          return carLocalToWorld(car, port.x, port.y, port.z);
        })();

    const cosA = Math.cos(car.angle);
    const sinA = Math.sin(car.angle);
    const maxLife = (isCritical ? 0.55 : 0.44) + Math.random() * 0.25;

    pushParticle(particles, {
      kind: 'smoke',
      pos: {
        x: origin.x + (Math.random() - 0.5) * 4,
        y: origin.y + (Math.random() - 0.5) * 4,
        z: origin.z + 2,
      },
      vel: {
        x: -cosA * 22 + (Math.random() - 0.5) * 26,
        y: -sinA * 22 + (Math.random() - 0.5) * 26,
        z: (isCritical ? 32 : 24) + Math.random() * 20,
      },
      size: (isCritical ? 6.8 : 5.2) + Math.random() * 3.5,
      color: isCritical
        ? Math.random() < 0.55
          ? '#2c2d36'
          : '#434552'
        : '#7f8494',
      alpha: isCritical ? 0.68 : 0.5,
      life: maxLife,
      maxLife,
    });
  }

  // При критическом уроне (< 25% HP) периодически вылетают редкие искры/угольки
  if (isCritical && Math.random() < Math.min(1, 7.5 * dt)) {
    const engineOrigin = carLocalToWorld(
      car,
      car.classId === 'marauder' ? -14 : 11,
      (Math.random() - 0.5) * 8,
      15,
    );
    const angle = Math.random() * Math.PI * 2;
    const speed = 45 + Math.random() * 75;
    pushParticle(particles, {
      kind: 'spark',
      pos: engineOrigin,
      vel: {
        x: Math.cos(angle) * speed,
        y: Math.sin(angle) * speed,
        z: 65 + Math.random() * 70,
      },
      size: 2.3 + Math.random() * 1.3,
      color: Math.random() < 0.5 ? '#ffbe0b' : '#ff6b1a',
      alpha: 1,
      life: 0.24 + Math.random() * 0.16,
      maxLife: 0.4,
    });
  }
}

/**
 * Генерирует сноп искр при ударе о шипастые отбойники.
 */
export function spawnSparks(
  particles: Particle[],
  pos: Vec3,
  normal: Vec2,
  intensity = 1,
): void {
  const count = Math.min(18, Math.max(5, Math.round(7 * intensity)));
  for (let i = 0; i < count; i += 1) {
    const spreadAngle = Math.atan2(normal.y, normal.x) + (Math.random() - 0.5) * 1.4;
    const speed = 90 + Math.random() * 190 * Math.min(1.8, intensity);
    pushParticle(particles, {
      kind: 'spark',
      pos: { x: pos.x, y: pos.y, z: pos.z + Math.random() * 4 },
      vel: {
        x: Math.cos(spreadAngle) * speed,
        y: Math.sin(spreadAngle) * speed,
        z: 70 + Math.random() * 110,
      },
      size: 2.2 + Math.random() * 1.6,
      color: i % 2 === 0 ? '#ffe680' : '#ff981a',
      alpha: 1,
      life: 0.25 + Math.random() * 0.2,
      maxLife: 0.45,
    });
  }
}

/**
 * Генерирует дымовой и огненный шлейф за летящей ракетой.
 */
export function spawnMissileTrail(particles: Particle[], projectile: Projectile): void {
  const cosA = Math.cos(projectile.angle);
  const sinA = Math.sin(projectile.angle);
  const tailX = projectile.pos.x - cosA * 10;
  const tailY = projectile.pos.y - sinA * 10;

  pushParticle(particles, {
    kind: 'flame',
    pos: { x: tailX, y: tailY, z: projectile.pos.z },
    vel: {
      x: -cosA * 40 + (Math.random() - 0.5) * 20,
      y: -sinA * 40 + (Math.random() - 0.5) * 20,
      z: (Math.random() - 0.5) * 12,
    },
    size: 4.5,
    color: '#ffb703',
    alpha: 0.9,
    life: 0.12,
    maxLife: 0.12,
  });

  if (Math.random() < 0.75) {
    pushParticle(particles, {
      kind: 'smoke',
      pos: { x: tailX, y: tailY, z: projectile.pos.z },
      vel: {
        x: (Math.random() - 0.5) * 24,
        y: (Math.random() - 0.5) * 24,
        z: 14 + Math.random() * 14,
      },
      size: 5 + Math.random() * 3,
      color: '#9ea3b0',
      alpha: 0.55,
      life: 0.35 + Math.random() * 0.15,
      maxLife: 0.5,
    });
  }
}

/**
 * Генерирует многослойный взрыв (вспышка, огненные клубы, дым, искры).
 */
export function spawnExplosion(particles: Particle[], pos: Vec3, scale = 1): void {
  const fireCount = Math.max(4, Math.round(9 * scale));
  const smokeCount = Math.max(3, Math.round(6 * scale));
  const sparkCount = Math.max(4, Math.round(8 * scale));

  // Яркая центральная вспышка
  pushParticle(particles, {
    kind: 'explosion',
    pos: { x: pos.x, y: pos.y, z: pos.z + 8 },
    vel: { x: 0, y: 0, z: 12 },
    size: 20 * scale,
    color: '#fff7c2',
    alpha: 1,
    life: 0.18,
    maxLife: 0.18,
  });

  // Огненные клубы взрыва
  for (let i = 0; i < fireCount; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (25 + Math.random() * 115) * scale;
    const colors = ['#ff4800', '#ff7b00', '#ffbe0b'];
    const color = colors[i % colors.length];
    const maxLife = 0.28 + Math.random() * 0.28;

    pushParticle(particles, {
      kind: 'explosion',
      pos: {
        x: pos.x + (Math.random() - 0.5) * 14 * scale,
        y: pos.y + (Math.random() - 0.5) * 14 * scale,
        z: pos.z + 4 + Math.random() * 10,
      },
      vel: {
        x: Math.cos(angle) * speed,
        y: Math.sin(angle) * speed,
        z: 35 + Math.random() * 85 * scale,
      },
      size: (9 + Math.random() * 9) * scale,
      color,
      alpha: 0.95,
      life: maxLife,
      maxLife,
    });
  }

  // Тёмный дым после взрыва
  for (let i = 0; i < smokeCount; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (15 + Math.random() * 60) * scale;
    const maxLife = 0.55 + Math.random() * 0.4;

    pushParticle(particles, {
      kind: 'smoke',
      pos: {
        x: pos.x + (Math.random() - 0.5) * 18 * scale,
        y: pos.y + (Math.random() - 0.5) * 18 * scale,
        z: pos.z + 10,
      },
      vel: {
        x: Math.cos(angle) * speed,
        y: Math.sin(angle) * speed,
        z: 28 + Math.random() * 48,
      },
      size: (10 + Math.random() * 8) * scale,
      color: i % 2 === 0 ? '#3e3f48' : '#575966',
      alpha: 0.65,
      life: maxLife,
      maxLife,
    });
  }

  // Разлетающиеся искры
  for (let i = 0; i < sparkCount; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (95 + Math.random() * 180) * scale;
    const maxLife = 0.35 + Math.random() * 0.3;

    pushParticle(particles, {
      kind: 'spark',
      pos: { x: pos.x, y: pos.y, z: pos.z + 8 },
      vel: {
        x: Math.cos(angle) * speed,
        y: Math.sin(angle) * speed,
        z: 100 + Math.random() * 150 * scale,
      },
      size: 2.5 + Math.random() * 1.5,
      color: i % 2 === 0 ? '#fff3a1' : '#ff9f1c',
      alpha: 1,
      life: maxLife,
      maxLife,
    });
  }
}

/**
 * Генерирует короткую вспышку искр при подборе пикапа ($ или ремонт).
 */
export function spawnPickupBurst(
  particles: Particle[],
  pos: Vec2,
  groundZ: number,
  kind: PickupKind,
): void {
  const colorA = kind === 'money' ? '#ffd166' : '#4ef2b8';
  const colorB = kind === 'money' ? '#fff3b0' : '#9bf6ff';

  for (let i = 0; i < 10; i += 1) {
    const angle = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
    const speed = 55 + Math.random() * 65;
    pushParticle(particles, {
      kind: 'spark',
      pos: { x: pos.x, y: pos.y, z: groundZ + 12 },
      vel: {
        x: Math.cos(angle) * speed,
        y: Math.sin(angle) * speed,
        z: 60 + Math.random() * 75,
      },
      size: 3.2,
      color: i % 2 === 0 ? colorA : colorB,
      alpha: 1,
      life: 0.38,
      maxLife: 0.38,
    });
  }
}

/**
 * Обновляет физику и время жизни всех частиц, удаляя истекшие за O(1) (swap-and-pop).
 */
export function updateParticles(particles: Particle[], dt: number): void {
  if (!Number.isFinite(dt) || dt <= 0) {
    return;
  }

  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const p = particles[i];
    p.life -= dt;

    if (p.life <= 0) {
      const last = particles.length - 1;
      if (i !== last) {
        particles[i] = particles[last];
      }
      particles.pop();
      continue;
    }

    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    p.pos.z += p.vel.z * dt;

    if (p.kind === 'spark') {
      p.vel.z -= SPARK_GRAVITY * dt;
      if (p.pos.z < 0) {
        p.pos.z = 0;
        p.vel.z = -p.vel.z * 0.35;
        p.vel.x *= 0.65;
        p.vel.y *= 0.65;
      }
    } else if (p.kind === 'smoke') {
      p.vel.x *= Math.exp(-2.2 * dt);
      p.vel.y *= Math.exp(-2.2 * dt);
      p.size += 11 * dt;
    } else if (p.kind === 'explosion') {
      p.vel.x *= Math.exp(-3.4 * dt);
      p.vel.y *= Math.exp(-3.4 * dt);
      p.size += 14 * dt;
    } else if (p.kind === 'flame') {
      p.size = Math.max(1.5, p.size - 16 * dt);
    }

    const lifeRatio = Math.max(0, Math.min(1, p.life / Math.max(0.01, p.maxLife)));
    if (p.kind === 'skid') {
      p.alpha = lifeRatio * 0.45;
    } else if (p.kind === 'smoke') {
      p.alpha = lifeRatio * 0.55;
    } else {
      p.alpha = lifeRatio;
    }
  }
}

/**
 * Рисует следы шин (skid) непосредственно на дорожном полотне батчами по 3 уровням прозрачности
 * (максимум 3 draw calls вместо 50–120 ellipse, без ctx.save()/restore() и аллокаций Vec2).
 * Опциональные границы [minZ, maxZ) разделяют нижний и верхний слои моста-восьмёрки.
 */
export function renderGroundSkids(
  ctx: CanvasRenderingContext2D,
  particles: readonly Particle[],
  camera: Vec2,
  viewportCenter: Vec2,
  minZ = Number.NEGATIVE_INFINITY,
  maxZ = Number.POSITIVE_INFINITY,
): void {
  const minX = -PARTICLE_CULL_MARGIN;
  const maxX = ctx.canvas.width + PARTICLE_CULL_MARGIN;
  const minY = -PARTICLE_CULL_MARGIN;
  const maxY = ctx.canvas.height + PARTICLE_CULL_MARGIN;

  const camX = camera.x;
  const camY = camera.y;
  const vpX = viewportCenter.x;
  const vpY = viewportCenter.y;

  const b0 = skidBucketCoords[0];
  const b1 = skidBucketCoords[1];
  const b2 = skidBucketCoords[2];
  b0.length = 0;
  b1.length = 0;
  b2.length = 0;

  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    if (p.kind !== 'skid' || p.size <= 0.1 || !Number.isFinite(p.size)) {
      continue;
    }
    if (p.pos.z < minZ || p.pos.z >= maxZ) {
      continue;
    }

    const dx = p.pos.x - camX;
    const dy = p.pos.y - camY;
    const sx = vpX + (dx - dy) * ISO_SCALE_X;
    const sy = vpY + (dx + dy) * ISO_SCALE_Y - p.pos.z * ISO_SCALE_Z;
    if (sx < minX || sx > maxX || sy < minY || sy > maxY) {
      continue;
    }

    const w = p.size * 1.9;
    const h = p.size * 1.05;
    const bucket = p.alpha < 0.25 ? b0 : p.alpha < 0.38 ? b1 : b2;
    bucket.push(sx - w * 0.5, sy - h * 0.5, w, h);
  }

  if (b0.length === 0 && b1.length === 0 && b2.length === 0) {
    return;
  }

  const prevAlpha = ctx.globalAlpha;
  ctx.fillStyle = '#111116';

  for (let b = 0; b < 3; b += 1) {
    const coords = skidBucketCoords[b];
    if (coords.length === 0) {
      continue;
    }
    ctx.globalAlpha = prevAlpha * SKID_ALPHA_LEVELS[b];
    ctx.beginPath();
    for (let k = 0; k < coords.length; k += 4) {
      ctx.rect(coords[k], coords[k + 1], coords[k + 2], coords[k + 3]);
    }
    ctx.fill();
  }

  ctx.globalAlpha = prevAlpha;
}

/**
 * Рисует все воздушные частицы (дым, пламя, взрывы, искры) единым лёгким проходом
 * после твёрдой геометрии, чтобы не дробить батчи отбойников в TrackRenderer.
 * Работает без ctx.save()/restore(), без размытия теней, градиентов и обводок.
 */
export function renderAirParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly Particle[],
  camera: Vec2,
  viewportCenter: Vec2,
  minZ = Number.NEGATIVE_INFINITY,
  maxZ = Number.POSITIVE_INFINITY,
): void {
  const len = particles.length;
  if (len === 0) {
    return;
  }

  const minX = -PARTICLE_CULL_MARGIN;
  const maxX = ctx.canvas.width + PARTICLE_CULL_MARGIN;
  const minY = -PARTICLE_CULL_MARGIN;
  const maxY = ctx.canvas.height + PARTICLE_CULL_MARGIN;

  const camX = camera.x;
  const camY = camera.y;
  const vpX = viewportCenter.x;
  const vpY = viewportCenter.y;

  const prevAlpha = ctx.globalAlpha;
  let lastColor = '';

  for (let i = 0; i < len; i += 1) {
    const p = particles[i];
    if (p.kind === 'skid' || p.size <= 0.1 || !Number.isFinite(p.size)) {
      continue;
    }
    if (p.pos.z < minZ || p.pos.z >= maxZ) {
      continue;
    }

    const dx = p.pos.x - camX;
    const dy = p.pos.y - camY;
    const sx = vpX + (dx - dy) * ISO_SCALE_X;
    const sy = vpY + (dx + dy) * ISO_SCALE_Y - p.pos.z * ISO_SCALE_Z;
    if (sx < minX || sx > maxX || sy < minY || sy > maxY) {
      continue;
    }

    const alpha = p.alpha <= 0 ? 0 : p.alpha >= 1 ? 1 : p.alpha;
    if (alpha <= 0.01) {
      continue;
    }

    ctx.globalAlpha = prevAlpha * alpha;
    if (p.color !== lastColor) {
      ctx.fillStyle = p.color;
      lastColor = p.color;
    }

    if (p.kind === 'spark') {
      const half = p.size * 0.5;
      ctx.fillRect(sx - half, sy - half, p.size, p.size);
    } else if (p.kind === 'flame' || p.size <= 6) {
      const side = Math.max(2, p.size * 1.7);
      const half = side * 0.5;
      ctx.fillRect(sx - half, sy - half, side, side);
    } else {
      ctx.beginPath();
      ctx.arc(sx, sy, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.globalAlpha = prevAlpha;
}

/**
 * Рисует одну воздушную частицу (дым, пламя, взрыв, искра) в изометрической проекции.
 * Сохранена для обратной совместимости; для основного гоночного рендера используется renderAirParticles().
 */
export function renderParticle(
  ctx: CanvasRenderingContext2D,
  particle: Particle,
  camera: Vec2,
  viewportCenter: Vec2,
): void {
  if (particle.kind === 'skid' || particle.size <= 0.1 || !Number.isFinite(particle.size)) {
    return;
  }

  const dx = particle.pos.x - camera.x;
  const dy = particle.pos.y - camera.y;
  const sx = viewportCenter.x + (dx - dy) * ISO_SCALE_X;
  const sy = viewportCenter.y + (dx + dy) * ISO_SCALE_Y - particle.pos.z * ISO_SCALE_Z;
  if (
    sx < -PARTICLE_CULL_MARGIN ||
    sx > ctx.canvas.width + PARTICLE_CULL_MARGIN ||
    sy < -PARTICLE_CULL_MARGIN ||
    sy > ctx.canvas.height + PARTICLE_CULL_MARGIN
  ) {
    return;
  }

  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * Math.max(0, Math.min(1, particle.alpha));
  ctx.fillStyle = particle.color;

  if (particle.kind === 'spark') {
    const half = particle.size * 0.5;
    ctx.fillRect(sx - half, sy - half, particle.size, particle.size);
  } else if (particle.kind === 'flame' || particle.size <= 6) {
    const side = Math.max(2, particle.size * 1.7);
    const half = side * 0.5;
    ctx.fillRect(sx - half, sy - half, side, side);
  } else {
    ctx.beginPath();
    ctx.arc(sx, sy, particle.size, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = prevAlpha;
}
