import './style.css';
import type { GameState, PlayerProfile, RaceSessionState, Vec2 } from './types/index.ts';
import { GameLoop } from './core/GameLoop.ts';
import { InputManager } from './core/InputManager.ts';
import { StateMachine } from './core/StateMachine.ts';
import { createChemViCircuit1 } from './tracks/chemViTracks.ts';
import { TrackRenderer } from './tracks/TrackRenderer.ts';
import { stepCarPhysics } from './physics/carPhysics.ts';
import { createPlayerCar } from './entities/CarFactory.ts';
import { renderCar } from './entities/CarRenderer.ts';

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
 * Создаёт сессию MVP-заезда на трассе CHEM VI — Circuit 1 с машиной игрока.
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
    pickups: [],
    particles: [],
    elapsedTime: 0,
    countdownTimer: 0,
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

  // Основной экран MVP-заезда (task-01)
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

      const playerCar = race.cars[0];
      if (!playerCar) {
        return;
      }

      const controls = input.getControlState();
      const physicsEvents = stepCarPhysics(playerCar, controls, race.track, dt);
      lastDriftIntensity = physicsEvents.driftIntensity;

      if (physicsEvents.wallHit && physicsEvents.wallHitSpeed > WALL_SHAKE_THRESHOLD) {
        race.screenShake = Math.min(8, physicsEvents.wallHitSpeed * 0.025);
      }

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

      trackRenderer.render(
        context,
        race.cameraPos,
        renderCenter,
        race.elapsedTime,
        race.cars,
        renderCar,
      );

      renderMvpOverlay(context, race, lastDriftIntensity);
    },
  });

  // Прямой старт в Race для мгновенного тестирования MVP-заезда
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
 * Компактная диагностическая подпись для MVP-этапа (полноценный HUD добавится в task-03).
 */
function renderMvpOverlay(
  ctx: CanvasRenderingContext2D,
  race: RaceSessionState,
  driftIntensity: number,
): void {
  const playerCar = race.cars[0];
  const speed = playerCar ? Math.round(Math.hypot(playerCar.vel.x, playerCar.vel.y)) : 0;

  ctx.save();
  ctx.fillStyle = 'rgba(12, 11, 16, 0.72)';
  ctx.fillRect(14, 12, 260, 56);
  ctx.strokeStyle = 'rgba(255, 168, 38, 0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(14, 12, 260, 56);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = 'bold 13px "Courier New", monospace';
  ctx.fillStyle = '#ffae19';
  ctx.fillText(race.track.name, 24, 20);

  ctx.font = '12px "Courier New", monospace';
  ctx.fillStyle = '#e5e7eb';
  const driftLabel = driftIntensity > 0.15 ? '  [DRIFT]' : '';
  ctx.fillText(`SPD: ${speed}  WASD / ARROWS${driftLabel}`, 24, 42);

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
