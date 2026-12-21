import './style.css';
import type {
  Car,
  GameState,
  PlayerProfile,
  RaceSessionState,
  Vec2,
} from './types/index.ts';
import { GameLoop } from './core/GameLoop.ts';
import { InputManager } from './core/InputManager.ts';
import { StateMachine } from './core/StateMachine.ts';
import { Announcer } from './core/Announcer.ts';
import {
  buildRaceResults,
  initRaceProgress,
  updateRaceProgress,
} from './core/RaceProgress.ts';
import { createChemViCircuit1 } from './tracks/chemViTracks.ts';
import { isoDepth } from './tracks/isoProjection.ts';
import { TrackRenderer, type DepthRenderable } from './tracks/TrackRenderer.ts';
import { stepCarPhysics } from './physics/carPhysics.ts';
import { resolveCarCollisions } from './physics/carCollisions.ts';
import { createRaceCars } from './entities/CarFactory.ts';
import { renderCar } from './entities/CarRenderer.ts';
import { BotAIController } from './entities/botAI.ts';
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
import { RaceHudRenderer } from './ui/RaceHudRenderer.ts';

/**
 * Базовое логическое разрешение игрового холста (16:9).
 */
export const CANVAS_WIDTH = 960;
export const CANVAS_HEIGHT = 540;

const CAMERA_SMOOTHING = 6.5;
const CAMERA_LOOKAHEAD_SEC = 0.24;
const WALL_SHAKE_THRESHOLD = 110;
const START_COUNTDOWN_SEC = 3.0;
const GO_BANNER_DURATION = 0.75;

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
 * Создаёт полноценную сессию заезда на 4 машины (1 игрок + 3 ИИ-бота) на CHEM VI — Circuit 1.
 */
function createRaceSession(profile: PlayerProfile): RaceSessionState {
  const track = createChemViCircuit1();
  const cars = createRaceCars(track, profile);
  initRaceProgress(cars, track);

  const playerCar = cars[0];

  return {
    track,
    cars,
    projectiles: [],
    pickups: createPickupsForTrack(track),
    particles: [],
    elapsedTime: 0,
    countdownTimer: START_COUNTDOWN_SEC,
    announcer: null,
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
  let hudRenderer: RaceHudRenderer | null = null;
  let botAI: BotAIController = new BotAIController();
  const announcer = new Announcer();
  let goBannerTimer = 0;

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

  // Основной экран заезда (4 машины, ИИ, столкновения, круги/позиции, ретро-HUD)
  stateMachine.register('Race', {
    onEnter: (gameState) => {
      const race = createRaceSession(gameState.profile);
      gameState.race = race;
      trackRenderer = new TrackRenderer(race.track);
      hudRenderer = new RaceHudRenderer(race.track);
      botAI = new BotAIController({
        difficulty: gameState.profile.progress.division === 'A' ? 1.08 : 0.94,
      });
      announcer.reset();
      goBannerTimer = 0;
    },
    update: (gameState, dt) => {
      const race = gameState.race;
      if (!race) {
        return;
      }

      // Рестарт заезда по Enter или R после финиша
      if (race.results !== null) {
        if (input.wasAnyJustPressed(['Enter', 'KeyR'])) {
          stateMachine.transitionTo('Race');
        }
        return;
      }

      if (input.wasAnyJustPressed(['Escape', 'KeyP'])) {
        race.isPaused = !race.isPaused;
      }

      if (race.isPaused) {
        return;
      }

      const playerCar = race.cars.find((c) => c.isPlayer) ?? race.cars[0];
      if (!playerCar) {
        return;
      }

      // Стартовый отсчёт 3 — 2 — 1 — GO! перед разблокировкой управления
      if (race.countdownTimer > 0) {
        race.countdownTimer = Math.max(0, race.countdownTimer - dt);
        race.elapsedTime += dt;
        if (race.countdownTimer <= 0) {
          goBannerTimer = GO_BANNER_DURATION;
          announcer.announceStart();
        }
        race.announcer = announcer.update(dt);
        updateCamera(race, playerCar, dt);
        return;
      }

      if (goBannerTimer > 0) {
        goBannerTimer = Math.max(0, goBannerTimer - dt);
      }

      race.elapsedTime += dt;

      // 1. Обновление всех 4 машин (таймеры, ввод игрока/ИИ, физика 2.5D, оружие, частицы)
      for (const car of race.cars) {
        const respawned = updateCarTimersAndRespawn(car, race, dt);
        if (respawned && car.isPlayer) {
          announcer.announce(`${car.name} BACK IN ACTION!`, { ttl: 1.8, priority: 2 });
        }

        if (car.isDestroyed) {
          continue;
        }

        const controls = car.isPlayer
          ? input.getControlState()
          : botAI.computeControls(car, race, dt);

        const physicsEvents = stepCarPhysics(car, controls, race.track, dt);

        if (car.isPlayer && (physicsEvents.outOfJumpCharges || physicsEvents.outOfNitroCharges)) {
          announcer.announceOutOfCharges();
        }

        // Выстрел ракетой вперёд
        if (controls.fireMissile) {
          const missileRes = tryFireMissile(car, race);
          if (car.isPlayer && missileRes === 'out_of_charges') {
            announcer.announceOutOfCharges();
          }
        }

        // Сброс мины назад
        if (controls.dropMine) {
          const mineRes = tryDropMine(car, race);
          if (car.isPlayer && mineRes === 'out_of_charges') {
            announcer.announceOutOfCharges();
          }
        }

        // Эффекты дрифта и нитро
        spawnDriftParticles(race.particles, car, physicsEvents.driftIntensity);
        spawnNitroFlame(race.particles, car);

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
          if (car.isPlayer && physicsEvents.wallHitSpeed > WALL_SHAKE_THRESHOLD) {
            race.screenShake = Math.max(
              race.screenShake,
              Math.min(8, physicsEvents.wallHitSpeed * 0.025),
            );
          }
          const spikeDmg = applyWallSpikeDamage(car, physicsEvents.wallHitSpeed, race);
          if (spikeDmg.destroyed && car.isPlayer) {
            announcer.announceWrecked(car.name);
          }
        }
      }

      // 2. Столкновения машина-с-машиной с обменом импульсом по массе и искрами
      const carCollisions = resolveCarCollisions(race.cars);
      for (const col of carCollisions) {
        if (col.impactSpeed > 55) {
          spawnSparks(
            race.particles,
            col.contactPos,
            col.normal,
            Math.min(1.6, col.impactSpeed / 150),
          );
          if (col.carAId === playerCar.id || col.carBId === playerCar.id) {
            race.screenShake = Math.max(
              race.screenShake,
              Math.min(6, col.impactSpeed * 0.022),
            );
          }
        }
      }

      // 3. Обновление снарядов (ракеты и мины) и реакции комментатора
      const hitEvents = updateProjectiles(race, dt);
      for (const hit of hitEvents) {
        if (!hit.targetCarId) {
          continue;
        }
        const attacker = race.cars.find((c) => c.id === hit.attackerCarId);
        const target = race.cars.find((c) => c.id === hit.targetCarId);

        if (hit.targetDestroyed && target) {
          if (attacker && attacker.id !== target.id) {
            announcer.announceLightsHimUp(attacker.name, true);
          } else {
            announcer.announceWrecked(target.name);
          }
        } else if (attacker && attacker.isPlayer && target && !target.isPlayer) {
          announcer.announceLightsHimUp(attacker.name, false);
        }
      }

      // 4. Подбор пикапов ($ и ремкомплекты)
      const pickedEvents = updatePickups(race);
      for (const ev of pickedEvents) {
        if (ev.carId === playerCar.id) {
          announcer.announcePickup(ev.kind);
        }
      }

      // 5. Трекинг чекпоинтов, кругов, позиций 1ST..4TH и респавн пикапов на новом круге
      const progressEvents = updateRaceProgress(race);

      if (progressEvents.lapCompleted.length > 0) {
        respawnPickupsForLap(race.pickups, progressEvents.highestLapReached);

        for (const lapEv of progressEvents.lapCompleted) {
          if (lapEv.car.isPlayer && lapEv.isFinalLap) {
            announcer.announceFinalLap();
          }
        }
      }

      if (progressEvents.newLeader) {
        announcer.announceLeadChange(progressEvents.newLeader.name);
      }

      if (progressEvents.playerFinished) {
        race.results = buildRaceResults(race);
      }

      // 6. Обновление частиц, комментатора, тряски и камеры
      updateParticles(race.particles, dt);
      race.announcer = announcer.update(dt);

      if (race.screenShake > 0) {
        race.screenShake = Math.max(0, race.screenShake - dt * 24);
      }

      updateCamera(race, playerCar, dt);
    },
    render: (gameState, context) => {
      const race = gameState.race;
      if (!race || !trackRenderer || !hudRenderer) {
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

      hudRenderer.render(
        context,
        race,
        CANVAS_WIDTH,
        CANVAS_HEIGHT,
        renderCenter,
        goBannerTimer,
      );
    },
  });

  // Прямой старт в Race для тестирования полноценного 4-кругового заезда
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
 * Плавное слежение камеры за машиной игрока с лёгким упреждением по вектору скорости.
 */
function updateCamera(race: RaceSessionState, playerCar: Car, dt: number): void {
  const targetCamX = playerCar.pos.x + playerCar.vel.x * CAMERA_LOOKAHEAD_SEC;
  const targetCamY = playerCar.pos.y + playerCar.vel.y * CAMERA_LOOKAHEAD_SEC;
  const lerpAlpha = 1 - Math.exp(-CAMERA_SMOOTHING * dt);

  race.cameraPos.x += (targetCamX - race.cameraPos.x) * lerpAlpha;
  race.cameraPos.y += (targetCamY - race.cameraPos.y) * lerpAlpha;
}

try {
  bootstrap();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[Bootstrap Error]', message);
}
