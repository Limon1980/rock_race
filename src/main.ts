import './style.css';
import type {
  Car,
  GameState,
  PlayerProfile,
  RaceSessionState,
  Track,
  Vec2,
} from './types/index.ts';
import { GameLoop } from './core/GameLoop.ts';
import { InputManager } from './core/InputManager.ts';
import { StateMachine } from './core/StateMachine.ts';
import { createChemViCircuit1 } from './tracks/chemViTracks.ts';
import { isoDepth } from './tracks/isoProjection.ts';
import { TrackRenderer, type DepthRenderable } from './tracks/TrackRenderer.ts';
import { stepCarPhysics } from './physics/carPhysics.ts';
import { createPlayerCar } from './entities/CarFactory.ts';
import { renderCar } from './entities/CarRenderer.ts';
import {
  applyWallSpikeDamage,
  updateCarTimersAndRespawn,
} from './entities/CarDamage.ts';
import {
  renderGroundSkids,
  renderParticle,
  spawnDriftParticles,
  spawnNitroFlame,
  spawnSparks,
  updateParticles,
} from './entities/ParticleSystem.ts';
import {
  renderProjectile,
  tryDropMine,
  tryFireMissile,
  updateProjectiles,
} from './entities/ProjectileSystem.ts';
import {
  createPickupsForTrack,
  renderPickup,
  respawnPickupsForLap,
  updatePickups,
} from './entities/PickupSystem.ts';

/**
 * Базовое логическое разрешение игрового холста (16:9).
 */
export const CANVAS_WIDTH = 960;
export const CANVAS_HEIGHT = 540;

const CAMERA_SMOOTHING = 6.5;
const CAMERA_LOOKAHEAD_SEC = 0.24;
const WALL_SHAKE_THRESHOLD = 110;

/**
 * Создаёт дефолтный профиль игрока (полноценное сохранение добавится в task-04/05).
 */
function createDefaultProfile(): PlayerProfile {
  const defaultUpgrades = { engine: 1, tires: 1, suspension: 1, armor: 1 };
  return {
    version: 1,
    heroId: 'jake',
    money: 0,
    ownedCars: ['dirt_devil'],
    activeCar: 'dirt_devil',
    carColor: 'red',
    upgradesByCar: {
      dirt_devil: { ...defaultUpgrades },
      marauder: { ...defaultUpgrades },
      battle_trak: { ...defaultUpgrades },
      air_blade: { ...defaultUpgrades },
    },
    ammoStock: {
      missiles: 3,
      mines: 2,
      nitro: 2,
      jumps: 2,
    },
    progress: {
      planetIndex: 0,
      planetName: 'CHEM VI',
      division: 'B',
      racesRun: 0,
      racesTotal: 4,
      score: 0,
      scoreNeeded: 1200,
    },
    soundMuted: false,
  };
}

/**
 * Выводит короткое сообщение комментатора с учётом приоритета.
 */
function pushAnnouncer(
  race: RaceSessionState,
  text: string,
  ttl = 2.0,
  priority = 1,
  subtext?: string,
): void {
  if (race.announcer && race.announcer.priority > priority && race.announcer.ttl > 0.4) {
    return;
  }
  race.announcer = { text, subtext, ttl, priority };
}

/**
 * Отслеживает прохождение чекпоинтов и смену круга для респавна машины и пикапов.
 * Возвращает true, если машина только что завершила круг.
 */
function updateCarCheckpoints(car: Car, track: Track): boolean {
  const checkpoints = track.checkpoints;
  if (checkpoints.length === 0 || car.isDestroyed) {
    return false;
  }

  const nextCp = checkpoints[car.nextCheckpointIndex % checkpoints.length];
  const dx = car.pos.x - nextCp.pos.x;
  const dy = car.pos.y - nextCp.pos.y;
  const triggerRadius = Math.max(90, nextCp.width * 0.65);

  if (dx * dx + dy * dy <= triggerRadius * triggerRadius) {
    const passedIndex = car.nextCheckpointIndex;
    car.nextCheckpointIndex = (car.nextCheckpointIndex + 1) % checkpoints.length;

    // Пересечение финишного чекпоинта 0 завершает круг
    if (passedIndex === 0) {
      car.lap += 1;
      return true;
    }
  }

  return false;
}

/**
 * Создаёт сессию заезда на трассе CHEM VI — Circuit 1 с пикапами и боевой системой.
 */
function createMvpRaceSession(profile: PlayerProfile): RaceSessionState {
  const track = createChemViCircuit1();
  const playerCar = createPlayerCar(track, {
    heroId: profile.heroId,
    classId: profile.activeCar,
    color: profile.carColor,
    gridIndex: 0,
  });

  return {
    track,
    cars: [playerCar],
    projectiles: [],
    pickups: createPickupsForTrack(track),
    particles: [],
    elapsedTime: 0,
    countdownTimer: 0,
    announcer: {
      text: 'LET THE CARNAGE BEGIN!',
      ttl: 2.2,
      priority: 2,
    },
    cameraPos: { x: playerCar.pos.x, y: playerCar.pos.y },
    screenShake: 0,
    isPaused: false,
    results: null,
  };
}

/**
 * Точка входа приложения: инициализирует Canvas, InputManager, StateMachine и GameLoop.
 */
function bootstrap(): void {
  const canvas = document.getElementById('game-canvas');
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('Не найден элемент <canvas id="game-canvas"> в index.html');
  }

  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Браузер не поддерживает 2D-контекст HTML5 Canvas');
  }

  const input = new InputManager(window);
  const profile = createDefaultProfile();
  const state: GameState = {
    screen: 'Race',
    profile,
    race: null,
  };

  let trackRenderer: TrackRenderer | null = null;
  let lastDriftIntensity = 0;

  const viewportCenter: Vec2 = {
    x: CANVAS_WIDTH * 0.5,
    y: CANVAS_HEIGHT * 0.5,
  };

  const stateMachine = new StateMachine(state);

  // Каркас экрана Title (быстрый переход в Race по Enter/Space)
  stateMachine.register('Title', {
    update: (_gameState, _dt) => {
      if (input.wasAnyJustPressed(['Enter', 'Space'])) {
        stateMachine.transitionTo('Race');
      }
    },
    render: (_gameState, context) => {
      context.fillStyle = '#141116';
      context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#ff9d1c';
      context.font = 'bold 44px "Courier New", monospace';
      context.fillText("ROCK N' ROLL RACING", CANVAS_WIDTH * 0.5, CANVAS_HEIGHT * 0.44);
      context.fillStyle = '#e8e8e8';
      context.font = 'bold 18px "Courier New", monospace';
      context.fillText('PRESS ENTER OR SPACE TO RACE', CANVAS_WIDTH * 0.5, CANVAS_HEIGHT * 0.56);
    },
  });

  // Основной экран заезда (физика 2.5D + боёвка + пикапы + частицы)
  stateMachine.register('Race', {
    onEnter: (gameState) => {
      gameState.race = createMvpRaceSession(gameState.profile);
      trackRenderer = new TrackRenderer(gameState.race.track);
      lastDriftIntensity = 0;
    },
    update: (gameState, dt) => {
      const race = gameState.race;
      if (!race) {
        return;
      }

      if (input.wasAnyJustPressed(['Escape', 'KeyP'])) {
        race.isPaused = !race.isPaused;
      }

      if (race.isPaused) {
        return;
      }

      race.elapsedTime += dt;

      if (race.announcer) {
        race.announcer.ttl -= dt;
        if (race.announcer.ttl <= 0) {
          race.announcer = null;
        }
      }

      const playerCar = race.cars[0];
      if (!playerCar) {
        return;
      }

      // Тестовая клавиша R: принудительный респавн пикапов на трассе для проверки механики
      if (input.wasJustPressed('KeyR')) {
        respawnPickupsForLap(race.pickups, playerCar.lap, true);
        pushAnnouncer(race, 'PICKUPS RESPAWNED', 1.6, 1);
      }

      // Таймеры кулдаунов, неуязвимости и респавн после взрыва
      const respawned = updateCarTimersAndRespawn(playerCar, race, dt);
      if (respawned) {
        pushAnnouncer(race, `${playerCar.name} BACK IN ACTION!`, 1.6, 2);
      }

      if (!playerCar.isDestroyed) {
        const controls = input.getControlState();
        const physicsEvents = stepCarPhysics(playerCar, controls, race.track, dt);
        lastDriftIntensity = physicsEvents.driftIntensity;

        if (physicsEvents.outOfJumpCharges || physicsEvents.outOfNitroCharges) {
          pushAnnouncer(race, 'OUT OF CHARGES', 1.6, 1);
        }

        // Выстрел ракетой вперёд
        if (controls.fireMissile) {
          const missileRes = tryFireMissile(playerCar, race);
          if (missileRes === 'out_of_charges') {
            pushAnnouncer(race, 'OUT OF CHARGES', 1.6, 1);
          }
        }

        // Сброс мины назад
        if (controls.dropMine) {
          const mineRes = tryDropMine(playerCar, race);
          if (mineRes === 'out_of_charges') {
            pushAnnouncer(race, 'OUT OF CHARGES', 1.6, 1);
          }
        }

        // Эффекты дрифта и нитро
        spawnDriftParticles(race.particles, playerCar, physicsEvents.driftIntensity);
        spawnNitroFlame(race.particles, playerCar);

        // Искры, тряска камеры и микро-урон при сильном ударе о шипастый отбойник
        if (physicsEvents.wallHit) {
          if (physicsEvents.wallHitPos && physicsEvents.wallHitNormal) {
            spawnSparks(
              race.particles,
              physicsEvents.wallHitPos,
              physicsEvents.wallHitNormal,
              physicsEvents.wallHitSpeed / 160,
            );
          }
          if (physicsEvents.wallHitSpeed > WALL_SHAKE_THRESHOLD) {
            race.screenShake = Math.max(
              race.screenShake,
              Math.min(8, physicsEvents.wallHitSpeed * 0.025),
            );
          }
          const spikeDmg = applyWallSpikeDamage(playerCar, physicsEvents.wallHitSpeed, race);
          if (spikeDmg.destroyed) {
            pushAnnouncer(race, `${playerCar.name} WRECKED!`, 2.0, 3);
          }
        }

        // Прогресс чекпоинтов и респавн пикапов на новом круге
        const completedLap = updateCarCheckpoints(playerCar, race.track);
        if (completedLap) {
          respawnPickupsForLap(race.pickups, playerCar.lap);
          const lapText = playerCar.lap >= race.track.totalLaps
            ? 'FINAL LAP!'
            : `LAP ${playerCar.lap}/${race.track.totalLaps}`;
          pushAnnouncer(race, lapText, 2.0, 2);
        }
      } else {
        lastDriftIntensity = 0;
      }

      // Обновление снарядов (ракеты и мины)
      const hitEvents = updateProjectiles(race, dt);
      for (const hit of hitEvents) {
        if (hit.targetDestroyed && hit.targetCarId === playerCar.id) {
          pushAnnouncer(race, `${playerCar.name} WRECKED!`, 2.0, 3);
        }
      }

      // Подбор пикапов ($ и ремкомплекты)
      const pickedEvents = updatePickups(race);
      for (const ev of pickedEvents) {
        if (ev.carId === playerCar.id) {
          pushAnnouncer(
            race,
            ev.kind === 'money' ? 'MONEY POWERUP' : 'ARMOR POWERUP',
            1.8,
            2,
          );
        }
      }

      // Обновление всех частиц
      updateParticles(race.particles, dt);

      if (race.screenShake > 0) {
        race.screenShake = Math.max(0, race.screenShake - dt * 24);
      }

      // Плавное слежение камеры с лёгким упреждением по вектору скорости
      const targetCamX = playerCar.pos.x + playerCar.vel.x * CAMERA_LOOKAHEAD_SEC;
      const targetCamY = playerCar.pos.y + playerCar.vel.y * CAMERA_LOOKAHEAD_SEC;
      const lerpAlpha = 1 - Math.exp(-CAMERA_SMOOTHING * dt);

      race.cameraPos.x += (targetCamX - race.cameraPos.x) * lerpAlpha;
      race.cameraPos.y += (targetCamY - race.cameraPos.y) * lerpAlpha;
    },
    render: (gameState, context) => {
      const race = gameState.race;
      if (!race || !trackRenderer) {
        return;
      }

      const shakeX = race.screenShake > 0
        ? (Math.random() - 0.5) * 2 * race.screenShake
        : 0;
      const shakeY = race.screenShake > 0
        ? (Math.random() - 0.5) * 2 * race.screenShake
        : 0;

      const renderCenter: Vec2 = {
        x: viewportCenter.x + shakeX,
        y: viewportCenter.y + shakeY,
      };

      // Собираем пикапы, снаряды и воздушные частицы в общую очередь сортировки глубины
      const depthItems: DepthRenderable[] = [];

      for (const pickup of race.pickups) {
        if (pickup.active) {
          depthItems.push({
            depth: isoDepth(pickup.pos),
            draw: () => renderPickup(context, pickup, race.cameraPos, renderCenter, race.elapsedTime),
          });
        }
      }

      for (const proj of race.projectiles) {
        if (proj.active) {
          const zBias = proj.kind === 'missile' ? 4 + proj.pos.z * 0.15 : -1;
          depthItems.push({
            depth: isoDepth(proj.pos) + zBias,
            draw: () => renderProjectile(context, proj, race.cameraPos, renderCenter, race.elapsedTime),
          });
        }
      }

      for (const particle of race.particles) {
        if (particle.kind !== 'skid') {
          depthItems.push({
            depth: isoDepth(particle.pos) + particle.pos.z * 0.15 + 2,
            draw: () => renderParticle(context, particle, race.cameraPos, renderCenter),
          });
        }
      }

      trackRenderer.render(
        context,
        race.cameraPos,
        renderCenter,
        race.elapsedTime,
        race.cars,
        renderCar,
        {
          renderGroundLayer: (c, cam, center) => renderGroundSkids(c, race.particles, cam, center),
          depthItems,
        },
      );

      renderMvpOverlay(context, race, lastDriftIntensity);
    },
  });

  // Прямой старт в Race для мгновенного тестирования заезда
  stateMachine.start('Race');

  const gameLoop = new GameLoop({
    update: (dt) => {
      stateMachine.update(dt);
      input.flushJustPressed();
    },
    render: () => {
      stateMachine.render(ctx);
    },
  });

  gameLoop.start();
}

/**
 * Компактная диагностическая панель этапа task-02 (полноценный HUD добавится в task-03).
 */
function renderMvpOverlay(
  ctx: CanvasRenderingContext2D,
  race: RaceSessionState,
  driftIntensity: number,
): void {
  const playerCar = race.cars[0];
  const speed = playerCar ? Math.round(Math.hypot(playerCar.vel.x, playerCar.vel.y)) : 0;
  const altitude = playerCar ? Math.round(Math.max(0, playerCar.pos.z - playerCar.groundZ)) : 0;

  ctx.save();
  ctx.fillStyle = 'rgba(12, 11, 16, 0.78)';
  ctx.fillRect(14, 12, 344, 92);
  ctx.strokeStyle = 'rgba(255, 168, 38, 0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(14, 12, 344, 92);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = 'bold 13px "Courier New", monospace';
  ctx.fillStyle = '#ffae19';
  const lapStr = playerCar ? `LAP ${playerCar.lap}/${race.track.totalLaps}` : '';
  ctx.fillText(`${race.track.name}  |  ${lapStr}`, 24, 19);

  if (playerCar) {
    const hpRatio = Math.max(0, Math.min(1, playerCar.hp / Math.max(1, playerCar.maxHp)));
    const hpColor = hpRatio > 0.5 ? '#38d39f' : hpRatio > 0.25 ? '#ffbe0b' : '#ff4d4d';

    // Полоска HP
    ctx.fillStyle = '#262730';
    ctx.fillRect(24, 38, 120, 10);
    ctx.fillStyle = hpColor;
    ctx.fillRect(24, 38, Math.round(120 * hpRatio), 10);
    ctx.strokeStyle = '#111116';
    ctx.strokeRect(24, 38, 120, 10);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#f1f2f6';
    ctx.fillText(
      `HP:${playerCar.hp}/${playerCar.maxHp}  $${playerCar.moneyCollected}  Z:${altitude}`,
      152,
      37,
    );

    ctx.font = '12px "Courier New", monospace';
    ctx.fillStyle = '#ffd166';
    ctx.fillText(
      `MSL:${playerCar.ammo.missiles}  MINE:${playerCar.ammo.mines}  NTR:${playerCar.ammo.nitro}  JMP:${playerCar.ammo.jumps}`,
      24,
      56,
    );

    const flags: string[] = [];
    if (playerCar.isDestroyed) {
      flags.push(`RESPAWN ${playerCar.respawnTimer.toFixed(1)}s`);
    } else {
      if (playerCar.nitroTimer > 0) flags.push('NITRO');
      if (playerCar.isAirborne) flags.push('AIR');
      if (playerCar.invulnerableTimer > 0) flags.push('INVULN');
      if (driftIntensity > 0.15) flags.push('DRIFT');
    }

    ctx.fillStyle = '#c8cdd8';
    ctx.fillText(
      `SPD:${speed} ${flags.length > 0 ? `[${flags.join(' ')}]` : ''}`,
      24,
      74,
    );
  }

  // Компактная подсказка по клавишам внизу экрана
  ctx.fillStyle = 'rgba(12, 11, 16, 0.72)';
  ctx.fillRect(14, CANVAS_HEIGHT - 32, 540, 22);
  ctx.font = '11px "Courier New", monospace';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(
    'SPACE/J: MISSILE | SHIFT/K: MINE | E/L: NITRO | Q/C: JUMP | R: RESPAWN PICKUPS',
    22,
    CANVAS_HEIGHT - 26,
  );

  // Временная строка комментатора по центру сверху
  if (race.announcer) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 22px "Courier New", monospace';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0e0c10';
    ctx.strokeText(race.announcer.text, CANVAS_WIDTH * 0.5, 22);
    ctx.fillStyle = '#ffcb3d';
    ctx.fillText(race.announcer.text, CANVAS_WIDTH * 0.5, 22);
  }

  if (race.isPaused) {
    ctx.fillStyle = 'rgba(10, 10, 14, 0.62)';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffae19';
    ctx.font = 'bold 36px "Courier New", monospace';
    ctx.fillText('PAUSED', CANVAS_WIDTH * 0.5, CANVAS_HEIGHT * 0.48);
    ctx.fillStyle = '#e5e7eb';
    ctx.font = '15px "Courier New", monospace';
    ctx.fillText('PRESS ESC OR P TO RESUME', CANVAS_WIDTH * 0.5, CANVAS_HEIGHT * 0.56);
  }
  ctx.restore();
}

try {
  bootstrap();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[Bootstrap Error]', message);
}
