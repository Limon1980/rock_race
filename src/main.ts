import './style.css';
import type {
  Car,
  CarClassId,
  CarColorId,
  ControlState,
  DifficultyLevel,
  GameState,
  HeroId,
  OnlineRaceInit,
  OnlineRaceResultEntry,
  PlayerProfile,
  RaceSessionState,
  Track,
  Vec2,
} from './types/index.ts';
import { AudioEngine } from './audio/AudioEngine.ts';
import { GameLoop } from './core/GameLoop.ts';
import { InputManager } from './core/InputManager.ts';
import { StateMachine } from './core/StateMachine.ts';
import { Announcer } from './core/Announcer.ts';
import { ChampionshipManager, type RaceOutcomeSummary } from './core/ChampionshipManager.ts';
import { ProfileSync } from './core/ProfileSync.ts';
import { ApiClient } from './net/ApiClient.ts';
import { WsClient } from './net/WsClient.ts';
import { OnlineRaceController } from './net/OnlineRaceController.ts';
import {
  AMMO_SHOP_CONFIG,
  DIFFICULTY_CONFIG,
  getCarCatalogEntry,
  getUpgradeCost,
  UPGRADE_CONFIG,
  type AmmoKey,
  type UpgradeKey,
} from './core/GameData.ts';
import {
  createDefaultProfile,
  hasSavedProfile,
  loadProfile,
  resetProfile,
  saveProfile,
} from './core/ProfileStorage.ts';
import {
  calculatePlayerCarStats,
  calculateStartingAmmo,
} from './core/StatCalculator.ts';
import {
  buildRaceResults,
  initRaceProgress,
  updateRaceProgress,
} from './core/RaceProgress.ts';
import { TrackRenderer, invalidateTrackGlowCache } from './tracks/TrackRenderer.ts';
import { stepCarPhysics } from './physics/carPhysics.ts';
import { resolveCarCollisions } from './physics/carCollisions.ts';
import { createRaceCars } from './entities/CarFactory.ts';
import { invalidateCarRendererCache, renderCar } from './entities/CarRenderer.ts';
import { BotAIController } from './entities/botAI.ts';
import {
  applyDistanceScreenShake,
  applyWallSpikeDamage,
  computeWallHitShake,
  decayScreenShake,
  SCREEN_SHAKE_MAX,
  updateCarTimersAndRespawn,
  WALL_SHAKE_THRESHOLD,
} from './entities/CarDamage.ts';
import {
  renderAirParticles,
  renderGroundSkids,
  spawnDamageSmoke,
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
  invalidatePickupGlowCache,
  renderPickup,
  respawnPickupsForLap,
  updatePickups,
} from './entities/PickupSystem.ts';
import {
  RaceHudRenderer,
  type HudButtonRect,
  type TrackToastState,
} from './ui/RaceHudRenderer.ts';
import { TouchControlsOverlay } from './ui/TouchControlsOverlay.ts';
import { invalidateAmmoIconCache } from './ui/AmmoIconRenderer.ts';
import { invalidateHeroPortraitCache } from './ui/HeroPortraitRenderer.ts';
import { TitleScreen } from './ui/TitleScreen.ts';
import { HeroSelectScreen } from './ui/HeroSelectScreen.ts';
import { GarageScreen, type GarageActionResult } from './ui/GarageScreen.ts';
import { RaceResultsScreen } from './ui/RaceResultsScreen.ts';
import { VictoryScreen } from './ui/VictoryScreen.ts';
import { NicknameModal } from './ui/NicknameModal.ts';
import {
  LeaderboardScreen,
  type LeaderboardReturnScreen,
} from './ui/LeaderboardScreen.ts';
import {
  OnlineLobbyScreen,
  type OnlineLobbyReturnScreen,
} from './ui/OnlineLobbyScreen.ts';

/**
 * Базовое логическое разрешение игрового холста (16:9).
 */
export const CANVAS_WIDTH = 960;
export const CANVAS_HEIGHT = 540;

const CAMERA_SMOOTHING = 5.8;
const CAMERA_LOOKAHEAD_SEC = 0.2;
const CAMERA_LOOKAHEAD_MAX_DIST = 95;
const CAMERA_LOOKAHEAD_SMOOTHING = 4.0;
const START_COUNTDOWN_SEC = 3.0;
const GO_BANNER_DURATION = 0.75;
const FINISH_DELAY_SEC = 1.0;
const FINISH_SLOWMO_SCALE = 0.35;
const TRACK_TOAST_DURATION_SEC = 2.4;
const INTERP_TELEPORT_DIST_SQ = 160 * 160;

interface CameraRigState {
  lookAheadX: number;
  lookAheadY: number;
  lastTargetX: number;
  lastTargetY: number;
  hasLastTarget: boolean;
}

function resetCameraLookAhead(rig: CameraRigState): void {
  rig.lookAheadX = 0;
  rig.lookAheadY = 0;
}

function resetCameraRig(rig: CameraRigState, initialPos?: Vec2): void {
  rig.lookAheadX = 0;
  rig.lookAheadY = 0;
  if (initialPos && Number.isFinite(initialPos.x) && Number.isFinite(initialPos.y)) {
    rig.lastTargetX = initialPos.x;
    rig.lastTargetY = initialPos.y;
    rig.hasLastTarget = true;
  } else {
    rig.lastTargetX = 0;
    rig.lastTargetY = 0;
    rig.hasLastTarget = false;
  }
}

// Параметры self-healing восстановления Canvas 2D при потере GPU-контекста
const CONTEXT_LOST_RECREATE_DELAY_MS = 450;
const CANVAS_RECREATE_COOLDOWN_MS = 3000;
const CANVAS_MAX_RECREATE_ATTEMPTS = 5;
const CANVAS_HEALTHY_RESET_MS = 10000;

interface CarVisualSnapshot {
  x: number;
  y: number;
  z: number;
  groundZ: number;
  angle: number;
  pitch: number;
}

/**
 * Приводит разность углов к кратчайшей дуге в диапазоне [-PI, PI].
 */
function normalizeAngleDelta(delta: number): number {
  let result = delta;
  while (result > Math.PI) {
    result -= Math.PI * 2;
  }
  while (result < -Math.PI) {
    result += Math.PI * 2;
  }
  return result;
}

/**
 * Копирует визуальные координаты машин в переиспользуемую Map без лишних аллокаций.
 */
function captureCarVisuals(cars: readonly Car[], target: Map<string, CarVisualSnapshot>): void {
  for (let i = 0; i < cars.length; i += 1) {
    const car = cars[i];
    const existing = target.get(car.id);
    if (existing) {
      existing.x = car.pos.x;
      existing.y = car.pos.y;
      existing.z = car.pos.z;
      existing.groundZ = car.groundZ;
      existing.angle = car.angle;
      existing.pitch = car.pitch;
    } else {
      target.set(car.id, {
        x: car.pos.x,
        y: car.pos.y,
        z: car.pos.z,
        groundZ: car.groundZ,
        angle: car.angle,
        pitch: car.pitch,
      });
    }
  }
}

/**
 * Восстанавливает точные физические координаты машин из снимка после субкадрового рендера.
 */
function restoreCarVisuals(cars: readonly Car[], saved: Map<string, CarVisualSnapshot>): void {
  for (let i = 0; i < cars.length; i += 1) {
    const car = cars[i];
    const snap = saved.get(car.id);
    if (!snap) {
      continue;
    }
    car.pos.x = snap.x;
    car.pos.y = snap.y;
    car.pos.z = snap.z;
    car.groundZ = snap.groundZ;
    car.angle = snap.angle;
    car.pitch = snap.pitch;
  }
}

/**
 * Рисует компактный полупрозрачный диагностический бейдж FPS / ms в правом нижнем углу (F3).
 */
function renderFpsOverlay(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  fps: number,
  frameWorkMs: number,
): void {
  const label = `FPS: ${fps} | ${frameWorkMs.toFixed(1)}ms`;
  const boxW = 132;
  const boxH = 20;
  // Размещаем чуть выше кнопки Mute в правом нижнем углу HUD, чтобы не перекрывать клики по ней
  const boxX = canvasWidth - boxW - 14;
  const boxY = canvasHeight - 56;

  ctx.save();
  ctx.fillStyle = 'rgba(10, 12, 18, 0.72)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1;
  ctx.fillRect(boxX, boxY, boxW, boxH);
  ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);

  ctx.font = 'bold 11px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fps >= 55 ? '#86efac' : fps >= 40 ? '#fde047' : '#fca5a5';
  ctx.fillText(label, boxX + boxW * 0.5, boxY + boxH * 0.5 + 0.5);
  ctx.restore();
}

/**
 * Нейтральное управление для плавного выката машины игрока после пересечения финишной черты.
 */
const FINISHED_COAST_CONTROLS: ControlState = {
  accelerate: false,
  brake: false,
  turnLeft: false,
  turnRight: false,
  fireMissile: false,
  dropMine: false,
  useNitro: false,
  jump: false,
};

/**
 * Создаёт полноценную сессию заезда на 4 машины (1 игрок + 3 ИИ-бота) на выбранной трассе
 * с учётом актуального профиля игрока (класс машины, апгрейды, бонусы героя и боезапас).
 */
function createRaceSession(
  profile: PlayerProfile,
  track: Track,
  botSkill: number,
): RaceSessionState {
  const playerStats = calculatePlayerCarStats(profile);
  const playerAmmo = calculateStartingAmmo(profile.ammoStock);
  const cars = createRaceCars(
    track,
    profile,
    playerStats,
    playerAmmo,
    botSkill,
    profile.difficulty,
  );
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
    cameraZ: 0,
    screenShake: 0,
    isPaused: false,
    finishDelayTimer: null,
    results: null,
  };
}

/**
 * Контроллеры экономики гаража — валидируют покупки, не допускают ухода в минус,
 * немедленно сохраняют профиль в localStorage и планируют фоновую синхронизацию с сервером.
 */
function handleSelectOrBuyCar(
  profile: PlayerProfile,
  classId: CarClassId,
  audio: AudioEngine,
  profileSync: ProfileSync,
): GarageActionResult {
  const entry = getCarCatalogEntry(classId);
  if (profile.activeCar === classId) {
    audio.playUiClick();
    return { ok: true, message: `${entry.name} IS ALREADY EQUIPPED` };
  }

  if (profile.ownedCars.includes(classId)) {
    profile.activeCar = classId;
    saveProfile(profile);
    profileSync.scheduleProfileSync(profile);
    audio.playUiClick();
    return { ok: true, message: `${entry.name} EQUIPPED!` };
  }

  if (profile.money < entry.price) {
    audio.playUiClick();
    return {
      ok: false,
      message: `NEED $${entry.price.toLocaleString('en-US')} TO BUY ${entry.name}!`,
    };
  }

  profile.money -= entry.price;
  profile.ownedCars.push(classId);
  profile.activeCar = classId;
  saveProfile(profile);
  profileSync.scheduleProfileSync(profile);
  audio.playPurchase();
  return { ok: true, message: `PURCHASED ${entry.name}!` };
}

function handleSelectColor(
  profile: PlayerProfile,
  color: CarColorId,
  audio: AudioEngine,
  profileSync: ProfileSync,
): GarageActionResult {
  profile.carColor = color;
  saveProfile(profile);
  profileSync.scheduleProfileSync(profile);
  audio.playUiClick();
  return { ok: true, message: `PAINT COLOR SET TO ${color.toUpperCase()}!` };
}

function handleBuyUpgrade(
  profile: PlayerProfile,
  key: UpgradeKey,
  audio: AudioEngine,
  profileSync: ProfileSync,
): GarageActionResult {
  const upgrades = profile.upgradesByCar[profile.activeCar];
  const cfg = UPGRADE_CONFIG[key];
  const currentLevel = upgrades[key];
  const cost = getUpgradeCost(key, currentLevel);

  if (cost === null) {
    audio.playUiClick();
    return { ok: false, message: `${cfg.label} IS ALREADY AT MAX LEVEL!` };
  }
  if (profile.money < cost) {
    audio.playUiClick();
    return {
      ok: false,
      message: `NOT ENOUGH MONEY FOR ${cfg.label} ($${cost.toLocaleString('en-US')})!`,
    };
  }

  profile.money -= cost;
  upgrades[key] = currentLevel + 1;
  saveProfile(profile);
  profileSync.scheduleProfileSync(profile);
  audio.playPurchase();
  return { ok: true, message: `${cfg.label} UPGRADED TO LEVEL ${upgrades[key]}!` };
}

function handleBuyAmmo(
  profile: PlayerProfile,
  key: AmmoKey,
  audio: AudioEngine,
  profileSync: ProfileSync,
): GarageActionResult {
  const cfg = AMMO_SHOP_CONFIG[key];
  const current = profile.ammoStock[key];

  if (current >= cfg.maxLimit) {
    audio.playUiClick();
    return { ok: false, message: `${cfg.label} STOCK IS ALREADY FULL!` };
  }
  if (profile.money < cfg.cost) {
    audio.playUiClick();
    return {
      ok: false,
      message: `NOT ENOUGH MONEY FOR ${cfg.label} ($${cfg.cost.toLocaleString('en-US')})!`,
    };
  }

  profile.money -= cfg.cost;
  profile.ammoStock[key] = Math.min(cfg.maxLimit, current + cfg.packSize);
  saveProfile(profile);
  profileSync.scheduleProfileSync(profile);
  audio.playPurchase();
  return {
    ok: true,
    message: `${cfg.label} RESTOCKED (${profile.ammoStock[key]}/${cfg.maxLimit})!`,
  };
}

/**
 * Точка входа приложения: инициализирует Canvas, InputManager, AudioEngine,
 * ChampionshipManager, StateMachine и GameLoop.
 */
function bootstrap(): void {
  const initialCanvas = document.getElementById('game-canvas');
  if (!(initialCanvas instanceof HTMLCanvasElement)) {
    throw new Error('Не найден элемент <canvas id="game-canvas"> в index.html');
  }

  let canvas: HTMLCanvasElement = initialCanvas;
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;

  // Программный 2D-растеризатор Skia (willReadFrequently: true) для 960×540
  // полностью исключает краши GPU-процесса Chromium ANGLE D3D11 и белые вспышки вкладки
  const initialCtx = canvas.getContext('2d', { willReadFrequently: true });
  if (!initialCtx) {
    throw new Error('Браузер не поддерживает 2D-контекст HTML5 Canvas');
  }
  let ctx: CanvasRenderingContext2D = initialCtx;

  let contextLostFlag = false;
  let simulatedContextLoss = false;
  let contextLostSinceMs: number | null = null;
  let lastRecreateAttemptMs = -Infinity;
  let recreateAttempts = 0;
  let healthyRenderSinceMs: number | null = null;

  const input = new InputManager(window);
  input.attachCanvas(canvas, CANVAS_WIDTH, CANVAS_HEIGHT);

  const championship = new ChampionshipManager();
  const initialProfile = loadProfile() ?? createDefaultProfile();
  championship.syncProfileStageMetadata(initialProfile);

  // Сохраняем код комнаты из ?room=XXXX (если есть) для автовхода в онлайн-лобби
  const urlParams = new URLSearchParams(window.location.search);
  const rawRoomCode = urlParams.get('room')?.trim().toUpperCase() ?? '';
  let pendingRoomCode: string | null = /^[A-Z0-9]{4}$/.test(rawRoomCode) ? rawRoomCode : null;
  let openLobbyAfterAuthFrom: OnlineLobbyReturnScreen | null = null;

  const audio = new AudioEngine(initialProfile.soundMuted);

  // Ленивая разблокировка AudioContext по первому жесту пользователя (включая тач на iOS/Android)
  const handleUserGesture = (event: Event): void => {
    if (event instanceof KeyboardEvent && event.repeat) {
      return;
    }
    audio.unlock();
  };
  window.addEventListener('keydown', handleUserGesture, { passive: true });
  window.addEventListener('mousedown', handleUserGesture, { passive: true });
  window.addEventListener('pointerdown', handleUserGesture, { passive: true });
  window.addEventListener('touchstart', handleUserGesture, { passive: true });

  const apiClient = new ApiClient();
  const wsClient = new WsClient();

  const state: GameState = {
    screen: 'Title',
    profile: initialProfile,
    auth: null,
    race: null,
  };

  const profileSync = new ProfileSync(apiClient, {
    onStatusChange: (_status, session) => {
      state.auth = session;
    },
  });
  state.auth = profileSync.getSession();

  let pendingOnlineInit: OnlineRaceInit | null = null;
  let onlineRaceController: OnlineRaceController | null = null;
  let onlineLeavePromptOpen = false;
  let lastRaceWasOnline = false;

  // При сворачивании вкладки мгновенно глушим звук и сбрасываем тач; паузу ставим только в сингле
  document.addEventListener('visibilitychange', () => {
    const hidden = document.hidden;
    audio.setDocumentHidden(hidden);
    if (hidden) {
      touchControls.resetAllControls();
    }
    if (
      hidden &&
      state.screen === 'Race' &&
      state.race &&
      state.race.results === null &&
      onlineRaceController === null
    ) {
      state.race.isPaused = true;
      audio.setPaused(true);
      touchControls.hide();
    }
  });

  const toggleSoundMute = (): boolean => {
    audio.unlock();
    const muted = audio.toggleMute();
    state.profile.soundMuted = muted;
    if (hasSavedProfile() || state.screen !== 'Title') {
      saveProfile(state.profile);
      profileSync.scheduleProfileSync(state.profile);
    }
    if (!muted) {
      audio.playUiClick();
    }
    return muted;
  };

  // Виртуальный сенсорный Sega-геймпад (активируется на touch-устройствах или по ?touch=1)
  const touchControls = new TouchControlsOverlay(input, {
    onUserGesture: () => {
      audio.unlock();
    },
    onToggleMute: () => {
      toggleSoundMute();
    },
    onNextTrack: () => {
      audio.unlock();
      audio.nextTrack();
    },
    onPause: () => {
      if (state.screen !== 'Race' || !state.race || state.race.results !== null) {
        return;
      }
      audio.unlock();
      audio.playUiClick();
      if (onlineRaceController !== null) {
        onlineLeavePromptOpen = !onlineLeavePromptOpen;
        if (onlineLeavePromptOpen) {
          touchControls.hide();
          input.clearAll();
        }
      } else {
        state.race.isPaused = !state.race.isPaused;
        audio.setPaused(state.race.isPaused);
        if (state.race.isPaused) {
          touchControls.hide();
          input.clearAll();
        }
      }
    },
  });

  const isPointInHudRect = (pt: Vec2 | null, rect: HudButtonRect): boolean =>
    pt !== null &&
    pt.x >= rect.x &&
    pt.x <= rect.x + rect.w &&
    pt.y >= rect.y &&
    pt.y <= rect.y + rect.h;

  let trackRenderer: TrackRenderer | null = null;
  let hudRenderer: RaceHudRenderer | null = null;
  let botAI: BotAIController = new BotAIController();
  const announcer = new Announcer();
  let goBannerTimer = 0;
  let lastCountdownDigit = 0;
  let trackToast: TrackToastState | null = null;

  // Субкадровая интерполяция позиций машин и камеры по alpha из GameLoop (без аллокаций на кадр)
  const prevCarVisuals = new Map<string, CarVisualSnapshot>();
  const savedCarVisuals = new Map<string, CarVisualSnapshot>();
  const prevCameraPos: Vec2 = { x: 0, y: 0 };
  const cameraRig: CameraRigState = {
    lookAheadX: 0,
    lookAheadY: 0,
    lastTargetX: 0,
    lastTargetY: 0,
    hasLastTarget: false,
  };
  let hasPrevRaceVisuals = false;
  let currentRenderAlpha = 1;

  // Диагностический счётчик FPS / времени кадра (переключается по F3, по умолчанию выключен)
  let fpsOverlayEnabled = false;
  let lastRenderFrameMs = 0;
  let emaFrameIntervalMs = 1000 / 60;
  let emaFrameWorkMs = 4.0;
  let pendingUpdateWorkMs = 0;

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.code === 'F3' && !event.repeat && !nicknameModal.isOpen()) {
      event.preventDefault();
      fpsOverlayEnabled = !fpsOverlayEnabled;
    }
  });

  const syncPrevCameraVisuals = (race: RaceSessionState): void => {
    prevCameraPos.x = race.cameraPos.x;
    prevCameraPos.y = race.cameraPos.y;
    race.cameraZ = 0;
    hasPrevRaceVisuals = true;
  };

  const syncPrevRaceVisuals = (race: RaceSessionState): void => {
    syncPrevCameraVisuals(race);
    captureCarVisuals(race.cars, prevCarVisuals);
  };

  audio.setOnTrackChange((title) => {
    if (state.screen === 'Race') {
      trackToast = { title, ttl: TRACK_TOAST_DURATION_SEC };
    }
  });

  const viewportCenter: Vec2 = {
    x: CANVAS_WIDTH * 0.5,
    y: CANVAS_HEIGHT * 0.5,
  };

  const stateMachine = new StateMachine(state);

  let titleScreen: TitleScreen;
  let garageScreen: GarageScreen;

  // Экран онлайн-лобби (OnlineLobby)
  const onlineLobbyScreen = new OnlineLobbyScreen(
    input,
    wsClient,
    {
      onBack: (returnScreen) => {
        if (returnScreen === 'Garage') {
          garageScreen.setOnlineLobbyContext(null);
        }
        stateMachine.transitionTo(returnScreen);
      },
      onOpenGarage: (roomCode) => {
        garageScreen.setOnlineLobbyContext({ roomCode });
        stateMachine.transitionTo('Garage');
      },
      onUiClick: () => audio.playUiClick(),
      onRaceStart: (init) => {
        audio.unlock();
        garageScreen.setOnlineLobbyContext(null);
        pendingOnlineInit = init;
        stateMachine.transitionTo('Race');
      },
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  const openOnlineLobby = (from: OnlineLobbyReturnScreen, roomCode?: string | null): void => {
    audio.unlock();
    audio.playUiClick();
    if (!state.auth) {
      openLobbyAfterAuthFrom = from;
      if (roomCode) {
        pendingRoomCode = roomCode;
      }
      input.clearAll();
      const customTitle = pendingRoomCode
        ? `JOINING ROOM ${pendingRoomCode} — ENTER CALLSIGN`
        : 'SIGN IN TO PLAY ONLINE';
      nicknameModal.show('', '', customTitle);
      return;
    }
    openLobbyAfterAuthFrom = null;
    onlineLobbyScreen.setReturnScreen(from);
    if (roomCode) {
      onlineLobbyScreen.setPendingJoinCode(roomCode);
    }
    stateMachine.transitionTo('OnlineLobby');
  };

  // Оверлей быстрого входа по никнейму (3–16 символов) поверх Canvas
  const nicknameModal = new NicknameModal({
    onSubmitNickname: async (nickname: string) => {
      audio.unlock();
      const localProfile = hasSavedProfile() ? state.profile : undefined;
      const registered = await profileSync.registerNickname(nickname, localProfile);
      state.auth = registered.session;
      championship.syncProfileStageMetadata(registered.profile);
      state.profile = registered.profile;
      audio.setMuted(registered.profile.soundMuted);
      titleScreen.refreshSavedProfile();
      audio.playPurchase();

      // Если пользователь пришёл по ссылке ?room=XXXX или нажал ONLINE RACE — сразу открываем лобби
      if (pendingRoomCode) {
        const code = pendingRoomCode;
        pendingRoomCode = null;
        openLobbyAfterAuthFrom = null;
        onlineLobbyScreen.setReturnScreen('Title');
        onlineLobbyScreen.setPendingJoinCode(code);
        stateMachine.transitionTo('OnlineLobby');
      } else if (openLobbyAfterAuthFrom) {
        const from = openLobbyAfterAuthFrom;
        openLobbyAfterAuthFrom = null;
        onlineLobbyScreen.setReturnScreen(from);
        stateMachine.transitionTo('OnlineLobby');
      }
    },
    onPlayOffline: () => {
      pendingRoomCode = null;
      openLobbyAfterAuthFrom = null;
      input.clearAll();
    },
    onUiClick: () => {
      audio.unlock();
      audio.playUiClick();
    },
  });

  // Экран рейтинга TOP RACERS (Leaderboard)
  const leaderboardScreen = new LeaderboardScreen(
    input,
    apiClient,
    {
      onBack: (returnScreen) => {
        stateMachine.transitionTo(returnScreen);
      },
      onUiClick: () => audio.playUiClick(),
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  const openLeaderboard = (from: LeaderboardReturnScreen): void => {
    audio.unlock();
    audio.playUiClick();
    leaderboardScreen.setReturnScreen(from);
    stateMachine.transitionTo('Leaderboard');
  };

  // 1. Титульный экран (Title)
  titleScreen = new TitleScreen(
    input,
    {
      onNewCareer: () => {
        audio.unlock();
        audio.playUiClick();
        stateMachine.transitionTo('SelectHero');
      },
      onContinue: (savedProfile: PlayerProfile) => {
        audio.unlock();
        audio.playUiClick();
        championship.syncProfileStageMetadata(savedProfile);
        state.profile = savedProfile;
        audio.setMuted(savedProfile.soundMuted);
        garageScreen.setOnlineLobbyContext(null);
        stateMachine.transitionTo('Garage');
      },
      onOpenOnlineLobby: () => openOnlineLobby('Title'),
      onOpenLeaderboard: () => openLeaderboard('Title'),
      onOpenSignIn: () => {
        audio.unlock();
        audio.playUiClick();
        input.clearAll();
        nicknameModal.show();
      },
      onChangeDifficulty: (difficulty: DifficultyLevel) => {
        audio.unlock();
        audio.playUiClick();
        state.profile.difficulty = difficulty;
        if (hasSavedProfile()) {
          saveProfile(state.profile);
          profileSync.scheduleProfileSync(state.profile);
          titleScreen.refreshSavedProfile();
        }
      },
      getSyncStatus: () => profileSync.getStatus(),
      isModalOpen: () => nicknameModal.isOpen(),
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  stateMachine.register('Title', {
    onEnter: () => {
      audio.stopEngine();
      audio.stopMusic();
      titleScreen.onEnter();
    },
    onExit: () => titleScreen.onExit(),
    update: (gameState, dt) => titleScreen.update(gameState, dt),
    render: (gameState, context) => titleScreen.render(gameState, context),
  });

  stateMachine.register('Leaderboard', {
    onEnter: (gameState) => {
      audio.stopEngine();
      leaderboardScreen.onEnter(gameState);
    },
    onExit: () => leaderboardScreen.onExit(),
    update: (gameState, dt) => leaderboardScreen.update(gameState, dt),
    render: (gameState, context) => leaderboardScreen.render(gameState, context),
  });

  stateMachine.register('OnlineLobby', {
    onEnter: (gameState) => {
      audio.stopEngine();
      audio.setPaused(false);
      audio.startMusic('garage');
      onlineLobbyScreen.onEnter(gameState);
    },
    onExit: () => onlineLobbyScreen.onExit(),
    update: (gameState, dt) => onlineLobbyScreen.update(gameState, dt),
    render: (gameState, context) => onlineLobbyScreen.render(gameState, context),
  });

  // 2. Экран выбора пилота (SelectHero)
  const heroSelectScreen = new HeroSelectScreen(
    input,
    {
      onConfirmHero: (heroId: HeroId, difficulty: DifficultyLevel) => {
        audio.unlock();
        audio.playPurchase();
        // При старте новой карьеры сохраняем накопительный рейтинг (careerStats)
        const preservedStats = { ...state.profile.careerStats };
        const freshProfile = createDefaultProfile(heroId, difficulty);
        freshProfile.careerStats = preservedStats;
        freshProfile.soundMuted = audio.isMuted();
        championship.syncProfileStageMetadata(freshProfile);
        state.profile = freshProfile;
        saveProfile(state.profile);
        void profileSync.syncProfileNow(state.profile);
        garageScreen.setOnlineLobbyContext(null);
        stateMachine.transitionTo('Garage');
      },
      onBack: () => {
        audio.playUiClick();
        stateMachine.transitionTo('Title');
      },
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  stateMachine.register('SelectHero', {
    onEnter: (gameState) => heroSelectScreen.onEnter(gameState),
    onExit: () => heroSelectScreen.onExit(),
    update: (gameState, dt) => heroSelectScreen.update(gameState, dt),
    render: (gameState, context) => heroSelectScreen.render(gameState, context),
  });

  // 3. Экран гаража и экономики (Garage)
  garageScreen = new GarageScreen(
    input,
    {
      onSelectOrBuyCar: (classId) => handleSelectOrBuyCar(state.profile, classId, audio, profileSync),
      onSelectColor: (color) => handleSelectColor(state.profile, color, audio, profileSync),
      onBuyUpgrade: (key) => handleBuyUpgrade(state.profile, key, audio, profileSync),
      onBuyAmmo: (key) => handleBuyAmmo(state.profile, key, audio, profileSync),
      onStartRace: () => {
        audio.unlock();
        stateMachine.transitionTo('Race');
      },
      onOpenOnlineLobby: () => openOnlineLobby('Garage'),
      onReturnToOnlineLobby: () => {
        garageScreen.setOnlineLobbyContext(null);
        stateMachine.transitionTo('OnlineLobby');
        // Сначала гарантированно сохраняем профиль в MySQL, затем обновляем лоадаут в комнате
        void profileSync.syncProfileNow(state.profile).finally(() => {
          onlineLobbyScreen.syncCurrentLoadout(state);
        });
      },
      onBackToTitle: () => {
        stateMachine.transitionTo('Title');
      },
      onOpenLeaderboard: () => openLeaderboard('Garage'),
      onToggleMute: () => toggleSoundMute(),
      isMuted: () => audio.isMuted(),
      getNextTrackLabel: () => championship.getNextTrackLabel(state.profile),
      onUiClick: () => audio.playUiClick(),
      isModalOpen: () => nicknameModal.isOpen(),
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  stateMachine.register('Garage', {
    onEnter: (gameState) => {
      championship.syncProfileStageMetadata(gameState.profile);
      audio.stopEngine();
      audio.setPaused(false);
      audio.startMusic('garage');
      garageScreen.onEnter(gameState);
    },
    onExit: () => garageScreen.onExit(),
    update: (gameState, dt) => garageScreen.update(gameState, dt),
    render: (gameState, context) => garageScreen.render(gameState, context),
  });

  const startFreshCareer = (): void => {
    const muted = audio.isMuted();
    const preservedDifficulty = state.profile.difficulty;
    // Сохраняем учётную запись, выбранную сложность и накопительные careerStats, сбрасывая прогресс кампании
    const preservedStats = { ...state.profile.careerStats };
    resetProfile();
    const freshProfile = createDefaultProfile('jake', preservedDifficulty);
    freshProfile.careerStats = preservedStats;
    freshProfile.soundMuted = muted;
    championship.syncProfileStageMetadata(freshProfile);
    state.profile = freshProfile;
    saveProfile(state.profile);
    void profileSync.syncProfileNow(state.profile);
    stateMachine.transitionTo('SelectHero');
  };

  // 4. Экран результатов заезда (RaceResults)
  const raceResultsScreen = new RaceResultsScreen(
    input,
    {
      onContinueToGarage: () => {
        if (lastRaceWasOnline) {
          wsClient.send({ type: 'leave_room' });
          onlineLobbyScreen.clearRoomState();
          lastRaceWasOnline = false;
        }
        garageScreen.setOnlineLobbyContext(null);
        stateMachine.transitionTo('Garage');
      },
      onReturnToLobby: () => {
        lastRaceWasOnline = false;
        wsClient.send({ type: 'return_to_lobby' });
        stateMachine.transitionTo('OnlineLobby');
      },
      onStartNewCareer: () => {
        lastRaceWasOnline = false;
        startFreshCareer();
      },
      onUiClick: () => audio.playUiClick(),
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  stateMachine.register('RaceResults', {
    onEnter: () => {
      audio.stopEngine();
      audio.setPaused(false);
      audio.startMusic('garage');
      raceResultsScreen.onEnter();
    },
    onExit: () => raceResultsScreen.onExit(),
    update: (gameState, dt) => raceResultsScreen.update(gameState, dt),
    render: (gameState, context) => raceResultsScreen.render(gameState, context),
  });

  // 5. Финальный экран победы в чемпионате (Victory)
  const victoryScreen = new VictoryScreen(
    input,
    {
      onNewCareer: () => {
        startFreshCareer();
      },
      onContinueToGarage: () => {
        garageScreen.setOnlineLobbyContext(null);
        stateMachine.transitionTo('Garage');
      },
      onUiClick: () => audio.playUiClick(),
    },
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
  );

  stateMachine.register('Victory', {
    onEnter: (gameState) => {
      audio.stopEngine();
      audio.setPaused(false);
      audio.startMusic('garage');
      victoryScreen.onEnter(gameState);
    },
    onExit: () => victoryScreen.onExit(),
    update: (gameState, dt) => victoryScreen.update(gameState, dt),
    render: (gameState, context) => victoryScreen.render(gameState, context),
  });

  // 6. Основной экран заезда (Race) — поддерживает одиночный и онлайн-режим
  stateMachine.register('Race', {
    onEnter: (gameState) => {
      onlineRaceController?.dispose();
      onlineRaceController = null;
      onlineLeavePromptOpen = false;

      // Онлайн-режим: авторитетная симуляция на сервере + интерполяция на клиенте
      if (pendingOnlineInit !== null) {
        const init = pendingOnlineInit;
        pendingOnlineInit = null;
        lastRaceWasOnline = true;

        announcer.reset();
        goBannerTimer = 0;
        trackToast = null;
        input.setPointerCursor(false);

        const controller = new OnlineRaceController(init, wsClient, input, audio, announcer, {
          onRaceFinished: (results: OnlineRaceResultEntry[], updatedProfile?: PlayerProfile) => {
            if (updatedProfile) {
              championship.syncProfileStageMetadata(updatedProfile);
              gameState.profile = updatedProfile;
              saveProfile(gameState.profile);
              titleScreen.refreshSavedProfile();
            }

            const carClassesByCarId: Record<string, CarClassId> = {};
            for (const entry of results) {
              carClassesByCarId[entry.carId] = entry.classId;
            }

            const playerResult = results.find((r) => r.isPlayer) ?? results[0];
            const totalEarnedMoney = playerResult
              ? playerResult.prizeMoney + playerResult.pickupMoney + playerResult.killBonus
              : 0;

            const summary: RaceOutcomeSummary = {
              outcome: 'continue',
              completedTrackName: controller.race.track.name,
              totalEarnedMoney,
              scoreEarned: playerResult?.scoreEarned ?? 0,
              stageProgressSnapshot: { ...gameState.profile.progress },
              nextProgress: { ...gameState.profile.progress },
              bannerTitle: playerResult?.rank === 1 ? 'ONLINE VICTORY!' : null,
              bannerSubtitle:
                playerResult?.rank === 1 ? 'YOU DOMINATED THE ARENA!' : null,
            };

            raceResultsScreen.setResultsData({
              results,
              carClassesByCarId,
              summary,
              isOnline: true,
              roomCode: init.roomCode,
            });
            stateMachine.transitionTo('RaceResults');
          },
          onConnectionLost: (reason: string) => {
            lastRaceWasOnline = false;
            onlineLobbyScreen.clearRoomState();
            onlineLobbyScreen.showBanner(`CONNECTION LOST: ${reason.toUpperCase()}`, true, 5.0);
            stateMachine.transitionTo('OnlineLobby');
          },
        });

        onlineRaceController = controller;
        gameState.race = controller.race;
        prevCarVisuals.clear();
        savedCarVisuals.clear();
        resetCameraRig(cameraRig, controller.race.cameraPos);
        syncPrevCameraVisuals(controller.race);
        trackRenderer = new TrackRenderer(controller.race.track, controller.planet.theme);
        hudRenderer = new RaceHudRenderer(controller.race.track);

        audio.setPaused(false);
        audio.prepareNextRaceTrack();
        audio.startMusic('race');
        return;
      }

      // Одиночный режим карьеры
      lastRaceWasOnline = false;
      const planet = championship.getCurrentPlanet(gameState.profile);
      const track = championship.createTrackForNextRace(gameState.profile);
      const race = createRaceSession(gameState.profile, track, planet.botSkill);
      gameState.race = race;
      prevCarVisuals.clear();
      savedCarVisuals.clear();
      resetCameraRig(cameraRig, race.cameraPos);
      syncPrevRaceVisuals(race);
      trackRenderer = new TrackRenderer(race.track, planet.theme);
      hudRenderer = new RaceHudRenderer(race.track);
      botAI = new BotAIController({
        difficulty: planet.botSkill,
        preset: gameState.profile.difficulty,
        enableRubberbanding: true,
      });
      announcer.reset();
      goBannerTimer = 0;
      lastCountdownDigit = Math.ceil(START_COUNTDOWN_SEC);
      trackToast = null;
      input.setPointerCursor(false);

      audio.setPaused(false);
      audio.prepareNextRaceTrack();
      audio.startMusic('race');
      audio.playCountdown(false);
    },
    onExit: () => {
      touchControls.hide();
      input.clearVirtualControls();
      onlineRaceController?.dispose();
      onlineRaceController = null;
      onlineLeavePromptOpen = false;
      trackToast = null;
      prevCarVisuals.clear();
      savedCarVisuals.clear();
      resetCameraRig(cameraRig);
      hasPrevRaceVisuals = false;
      audio.stopVoice();
      audio.stopEngine();
      audio.setPaused(false);
      input.setPointerCursor(false);
    },
    update: (gameState, dt) => {
      const race = gameState.race;
      if (!race || !hudRenderer) {
        touchControls.hide();
        return;
      }

      const isTouchActive = touchControls.isTouchEnabled();
      const pointer = input.getPointerPosition();
      const click = input.getPointerClick();

      const leaveOnlineToGarage = (): void => {
        touchControls.hide();
        wsClient.send({ type: 'leave_room' });
        onlineLobbyScreen.clearRoomState();
        lastRaceWasOnline = false;
        garageScreen.setOnlineLobbyContext(null);
        audio.playUiClick();
        stateMachine.transitionTo('Garage');
      };

      const exitSingleToGarage = (): void => {
        touchControls.hide();
        audio.playUiClick();
        audio.stopEngine();
        audio.setPaused(false);
        garageScreen.setOnlineLobbyContext(null);
        stateMachine.transitionTo('Garage');
      };

      // Ветка онлайн-заезда: серверная физика не ставится на паузу
      if (onlineRaceController !== null) {
        if (input.wasAnyJustPressed(['Escape', 'KeyP'])) {
          onlineLeavePromptOpen = !onlineLeavePromptOpen;
          if (onlineLeavePromptOpen) {
            touchControls.hide();
          }
        }

        if (onlineLeavePromptOpen) {
          const leaveButtons = hudRenderer.getOnlineLeaveOverlayButtons(
            CANVAS_WIDTH,
            CANVAS_HEIGHT,
          );
          const overResume = isPointInHudRect(pointer, leaveButtons.resume);
          const overLeave = isPointInHudRect(pointer, leaveButtons.leaveToGarage);
          input.setPointerCursor(overResume || overLeave);

          if (isPointInHudRect(click, leaveButtons.resume)) {
            audio.playUiClick();
            onlineLeavePromptOpen = false;
          } else if (
            isPointInHudRect(click, leaveButtons.leaveToGarage) ||
            input.wasJustPressed('Enter')
          ) {
            leaveOnlineToGarage();
            return;
          }
        } else if (!isTouchActive) {
          const muteRect = hudRenderer.getMuteButtonRect(CANVAS_WIDTH, CANVAS_HEIGHT);
          input.setPointerCursor(isPointInHudRect(pointer, muteRect));
          if (isPointInHudRect(click, muteRect)) {
            toggleSoundMute();
          }
        } else {
          input.setPointerCursor(false);
        }

        const localCar = onlineRaceController.getLocalCar();
        const allowOnlineTouch =
          !nicknameModal.isOpen() &&
          !onlineLeavePromptOpen &&
          race.results === null &&
          !localCar.finished;
        touchControls.setRaceOverlayAllowed(allowOnlineTouch);
        if (isTouchActive) {
          touchControls.syncRaceState({
            ammo: localCar.ammo,
            nitroActive: localCar.nitroTimer > 0,
            isAirborne: localCar.isAirborne,
            isMuted: audio.isMuted(),
            isPaused: onlineLeavePromptOpen,
          });
        }

        if (input.wasJustPressed('KeyN')) {
          audio.unlock();
          audio.nextTrack();
        }

        if (trackToast) {
          trackToast.ttl = Math.max(0, trackToast.ttl - dt);
          if (trackToast.ttl <= 0) {
            trackToast = null;
          }
        }

        syncPrevCameraVisuals(race);
        onlineRaceController.update(dt, onlineLeavePromptOpen);
        // Следим камерой за локально предсказанной машиной на 60 Гц без двойной сетевой задержки
        updateCamera(race, onlineRaceController.getLocalCar(), dt, cameraRig);
        return;
      }

      if (input.wasAnyJustPressed(['Escape', 'KeyP'])) {
        race.isPaused = !race.isPaused;
        audio.setPaused(race.isPaused);
        if (race.isPaused) {
          touchControls.hide();
        }
      }

      if (race.isPaused) {
        touchControls.setRaceOverlayAllowed(false);
        const pauseButtons = hudRenderer.getPauseOverlayButtons(CANVAS_WIDTH, CANVAS_HEIGHT);
        const overResume = isPointInHudRect(pointer, pauseButtons.resume);
        const overExit = isPointInHudRect(pointer, pauseButtons.exitToGarage);
        input.setPointerCursor(overResume || overExit);

        if (isPointInHudRect(click, pauseButtons.resume)) {
          audio.playUiClick();
          race.isPaused = false;
          audio.setPaused(false);
        } else if (isPointInHudRect(click, pauseButtons.exitToGarage)) {
          exitSingleToGarage();
          return;
        }
      } else if (!isTouchActive) {
        const muteRect = hudRenderer.getMuteButtonRect(CANVAS_WIDTH, CANVAS_HEIGHT);
        input.setPointerCursor(isPointInHudRect(pointer, muteRect));
        if (isPointInHudRect(click, muteRect)) {
          toggleSoundMute();
        }
      } else {
        input.setPointerCursor(false);
      }

      const allowSingleTouch =
        !nicknameModal.isOpen() &&
        !race.isPaused &&
        race.results === null &&
        race.finishDelayTimer === null;
      touchControls.setRaceOverlayAllowed(allowSingleTouch);

      const singlePlayerCar = race.cars.find((c) => c.isPlayer) ?? race.cars[0];
      if (singlePlayerCar && isTouchActive) {
        touchControls.syncRaceState({
          ammo: singlePlayerCar.ammo,
          nitroActive: singlePlayerCar.nitroTimer > 0,
          isAirborne: singlePlayerCar.isAirborne,
          isMuted: audio.isMuted(),
          isPaused: race.isPaused,
        });
      }

      if (race.isPaused || race.results !== null) {
        syncPrevRaceVisuals(race);
        return;
      }

      // Фиксируем предыдущее состояние камеры и всех машин до шага физики для субкадровой интерполяции
      syncPrevRaceVisuals(race);

      if (input.wasJustPressed('KeyN')) {
        audio.unlock();
        audio.nextTrack();
      }

      if (trackToast) {
        trackToast.ttl = Math.max(0, trackToast.ttl - dt);
        if (trackToast.ttl <= 0) {
          trackToast = null;
        }
      }

      const playerCar = race.cars.find((c) => c.isPlayer) ?? race.cars[0];
      if (!playerCar) {
        return;
      }

      // Стартовый отсчёт 3 — 2 — 1 — GO! перед разблокировкой управления
      if (race.countdownTimer > 0) {
        race.countdownTimer = Math.max(0, race.countdownTimer - dt);
        race.elapsedTime += dt;

        const currentDigit = Math.ceil(race.countdownTimer);
        if (currentDigit > 0 && currentDigit < lastCountdownDigit) {
          lastCountdownDigit = currentDigit;
          audio.playCountdown(false);
        }

        if (race.countdownTimer <= 0) {
          goBannerTimer = GO_BANNER_DURATION;
          audio.playCountdown(true);
          announcer.announceStart();
          audio.playVoice('carnage');
        }

        audio.updateEngine(0.06, false, false, true);
        race.announcer = announcer.update(dt);
        updateCamera(race, playerCar, dt, cameraRig);
        return;
      }

      if (goBannerTimer > 0) {
        goBannerTimer = Math.max(0, goBannerTimer - dt);
      }

      // В фазе финишного замедления симулируем мир в слоу-мо (simDt),
      // а таймер задержки, комментатора и камеру обновляем по реальному dt.
      const isFinishSlowmo = race.finishDelayTimer !== null;
      const simDt = isFinishSlowmo ? dt * FINISH_SLOWMO_SCALE : dt;

      race.elapsedTime += simDt;

      // 1. Обновление всех 4 машин (таймеры, ввод игрока/ИИ, физика 2.5D, оружие, частицы)
      const prevPositions = new Map<string, Vec2>();
      for (const car of race.cars) {
        const respawned = updateCarTimersAndRespawn(car, race, simDt);
        if (respawned && car.isPlayer) {
          resetCameraLookAhead(cameraRig);
          announcer.announce(`${car.name} BACK IN ACTION!`, { ttl: 1.8, priority: 2 });
        }

        // Снимаем позицию ПОСЛЕ возможного респавна и ДО шага физики,
        // чтобы телепорт после взрыва не образовывал ложный отрезок пересечения створа
        prevPositions.set(car.id, { x: car.pos.x, y: car.pos.y });

        if (car.isDestroyed) {
          continue;
        }

        const controls = car.isPlayer
          ? (isFinishSlowmo || car.finished ? FINISHED_COAST_CONTROLS : input.getControlState())
          : botAI.computeControls(car, race, simDt);

        const paceMultiplier = car.isPlayer ? 1.0 : botAI.computeRubberbandScale(car, race);
        const physicsEvents = stepCarPhysics(car, controls, race.track, simDt, {
          paceMultiplier,
        });

        if (car.isPlayer && !isFinishSlowmo) {
          if (physicsEvents.jumped || physicsEvents.rampLaunch) {
            audio.playJump();
          } else if (physicsEvents.crestLaunch && car.vel.z > 120) {
            audio.playJump();
          }
          if (physicsEvents.nitroActivated) {
            audio.playNitro();
          }
          if (physicsEvents.outOfJumpCharges || physicsEvents.outOfNitroCharges) {
            announcer.announceOutOfCharges();
          }
        }

        // Выстрел ракетой вперёд
        if (controls.fireMissile) {
          const missileRes = tryFireMissile(car, race);
          if (missileRes === 'fired') {
            audio.playMissile();
          } else if (car.isPlayer && missileRes === 'out_of_charges') {
            announcer.announceOutOfCharges();
          }
        }

        // Сброс мины назад
        if (controls.dropMine) {
          const mineRes = tryDropMine(car, race);
          if (mineRes === 'fired') {
            audio.playMineDrop();
            if (car.isPlayer) {
              audio.playVoice('mines');
            }
          } else if (car.isPlayer && mineRes === 'out_of_charges') {
            announcer.announceOutOfCharges();
          }
        }

        // Эффекты дрифта, нитро и дыма повреждений
        spawnDriftParticles(race.particles, car, physicsEvents.driftIntensity);
        spawnNitroFlame(race.particles, car);
        spawnDamageSmoke(race.particles, car, simDt);

        // Искры, тряска камеры (только сильный удар игрока > 175) и микро-урон при ударе о шипастый отбойник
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
            applyDistanceScreenShake(
              race,
              physicsEvents.wallHitPos ?? car.pos,
              computeWallHitShake(physicsEvents.wallHitSpeed),
              true,
            );
          }
          const spikeDmg = applyWallSpikeDamage(car, physicsEvents.wallHitSpeed, race);
          if (spikeDmg.destroyed) {
            audio.playExplosion(1.35);
            if (car.isPlayer) {
              announcer.announceWrecked(car.name);
              audio.playVoice('ouch');
            }
          } else if (car.isPlayer && spikeDmg.amount >= 8) {
            audio.playVoice('ouch');
          }
        }
      }

      // 2. Столкновения машина-с-машиной с обменом импульсом по массе и искрами (без паразитной тряски камеры)
      const carCollisions = resolveCarCollisions(race.cars);
      for (const col of carCollisions) {
        if (col.impactSpeed > 55) {
          spawnSparks(
            race.particles,
            col.contactPos,
            col.normal,
            Math.min(1.6, col.impactSpeed / 150),
          );
        }
      }

      // 3. Обновление снарядов (ракеты и мины), SFX взрывов и реакции комментатора
      const hitEvents = updateProjectiles(race, simDt);
      for (const hit of hitEvents) {
        audio.playExplosion(hit.targetDestroyed ? 1.45 : 0.85);
        if (!hit.targetCarId) {
          continue;
        }
        const attacker = race.cars.find((c) => c.id === hit.attackerCarId);
        const target = race.cars.find((c) => c.id === hit.targetCarId);

        if (hit.targetDestroyed && target) {
          if (attacker && attacker.id !== target.id) {
            announcer.announceLightsHimUp(attacker.name, true);
            if (attacker.isPlayer && !target.isPlayer) {
              audio.playVoice('lights-up');
            } else if (target.isPlayer) {
              audio.playVoice('ouch');
            }
          } else {
            announcer.announceWrecked(target.name);
            if (target.isPlayer) {
              audio.playVoice('ouch');
            }
          }
        } else if (attacker && attacker.isPlayer && target && !target.isPlayer) {
          announcer.announceLightsHimUp(attacker.name, false);
          audio.playVoice('lights-up');
        } else if (target && target.isPlayer && (!attacker || attacker.id !== target.id)) {
          audio.playVoice('ouch');
        }
      }

      // 4. Подбор пикапов ($ и ремкомплекты)
      if (!isFinishSlowmo) {
        const pickedEvents = updatePickups(race);
        for (const ev of pickedEvents) {
          if (ev.carId === playerCar.id) {
            audio.playPickup(ev.kind);
            announcer.announcePickup(ev.kind);
          }
        }
      }

      // 5. Трекинг чекпоинтов, кругов, позиций 1ST..4TH и респавн пикапов на новом круге
      const progressEvents = updateRaceProgress(race, prevPositions);

      if (progressEvents.lapCompleted.length > 0) {
        respawnPickupsForLap(race.pickups, progressEvents.highestLapReached);

        for (const lapEv of progressEvents.lapCompleted) {
          if (lapEv.car.isPlayer && lapEv.isFinalLap) {
            announcer.announceFinalLap();
            audio.playVoice('last-lap');
          }
        }
      }

      if (progressEvents.newLeader && !isFinishSlowmo) {
        announcer.announceLeadChange(progressEvents.newLeader.name);
      }

      // 6. Запуск эффекта финишного замедления при пересечении игроком финишной черты
      if (
        progressEvents.playerFinished &&
        race.finishDelayTimer === null &&
        race.results === null
      ) {
        race.finishDelayTimer = FINISH_DELAY_SEC;
        // Защита от взрыва машины игрока во время эффектного выката за клетчатой линией
        playerCar.invulnerableTimer = Math.max(
          playerCar.invulnerableTimer,
          FINISH_DELAY_SEC + 0.5,
        );
        announcer.announceRaceFinish(playerCar.name, playerCar.rank);
        audio.playVoice('finish');
      }

      // 7. Обновление звука двигателя игрока (с плавным спадом оборотов в фазе финишного выката)
      const planarSpeed = Math.hypot(playerCar.vel.x, playerCar.vel.y);
      const speedRatio = planarSpeed / Math.max(1, playerCar.stats.maxSpeed);
      if (race.finishDelayTimer !== null) {
        const coastFactor = Math.max(0, Math.min(1, race.finishDelayTimer / FINISH_DELAY_SEC));
        audio.updateEngine(
          speedRatio * coastFactor * 0.65,
          false,
          playerCar.isAirborne,
          !playerCar.isDestroyed,
        );
      } else {
        audio.updateEngine(
          speedRatio,
          playerCar.nitroTimer > 0,
          playerCar.isAirborne,
          !playerCar.isDestroyed,
        );
      }

      // 8. Таймер финишного замедления: по завершении фиксируем результаты ровно один раз
      if (race.finishDelayTimer !== null) {
        race.finishDelayTimer = Math.max(0, race.finishDelayTimer - dt);
        if (race.finishDelayTimer <= 0 && race.results === null) {
          audio.stopEngine();
          const rewardMultiplier = DIFFICULTY_CONFIG[gameState.profile.difficulty].rewardMultiplier;
          const results = buildRaceResults(race, { rewardMultiplier });
          race.results = results;

          const playerResult = results.find((entry) => entry.isPlayer) ?? results[0];
          const summary = championship.finalizeRace(
            gameState.profile,
            playerResult,
            playerCar.ammo,
            race.track.name,
          );
          void profileSync.syncProfileNow(gameState.profile);

          const carClassesByCarId: Record<string, CarClassId> = {};
          for (const car of race.cars) {
            carClassesByCarId[car.id] = car.classId;
          }

          if (summary.outcome === 'championship_won') {
            victoryScreen.setVictoryData({ summary });
            stateMachine.transitionTo('Victory');
            return;
          }

          raceResultsScreen.setResultsData({
            results,
            carClassesByCarId,
            summary,
            difficulty: gameState.profile.difficulty,
          });

          stateMachine.transitionTo('RaceResults');
          return;
        }
      }

      // 9. Обновление частиц, комментатора, тряски и камеры
      updateParticles(race.particles, simDt);
      race.announcer = announcer.update(dt);
      decayScreenShake(race, dt);
      updateCamera(race, playerCar, dt, cameraRig);
    },
    render: (gameState, context) => {
      const race = gameState.race;
      if (!race || !trackRenderer || !hudRenderer) {
        return;
      }

      const alpha = Number.isFinite(currentRenderAlpha)
        ? Math.max(0, Math.min(1, currentRenderAlpha))
        : 1;
      const onlineCtrl = onlineRaceController;

      // Сохраняем точные физические 2D-координаты камеры (и машин в одиночном режиме) до субкадровой подстановки
      const savedCamX = race.cameraPos.x;
      const savedCamY = race.cameraPos.y;
      race.cameraZ = 0;

      if (onlineCtrl !== null) {
        // В онлайн-режиме интерполируем 3 соперников по серверному времени и локальную машину по alpha
        onlineCtrl.interpolateForRender(performance.now(), alpha);
      } else {
        captureCarVisuals(race.cars, savedCarVisuals);
      }

      // Временно подставляем интерполированные 2D-координаты камеры и машин на время отрисовки кадра
      if (hasPrevRaceVisuals) {
        const camDx = savedCamX - prevCameraPos.x;
        const camDy = savedCamY - prevCameraPos.y;
        if (camDx * camDx + camDy * camDy <= INTERP_TELEPORT_DIST_SQ) {
          race.cameraPos.x = prevCameraPos.x + camDx * alpha;
          race.cameraPos.y = prevCameraPos.y + camDy * alpha;
        }

        if (onlineCtrl === null) {
          for (let i = 0; i < race.cars.length; i += 1) {
            const car = race.cars[i];
            if (car.isDestroyed) {
              continue;
            }
            const prev = prevCarVisuals.get(car.id);
            if (!prev) {
              continue;
            }
            const dx = car.pos.x - prev.x;
            const dy = car.pos.y - prev.y;
            // Защита от интерполяции через телепорт при респавне
            if (dx * dx + dy * dy > INTERP_TELEPORT_DIST_SQ) {
              continue;
            }
            car.pos.x = prev.x + dx * alpha;
            car.pos.y = prev.y + dy * alpha;
            car.pos.z = prev.z + (car.pos.z - prev.z) * alpha;
            car.groundZ = prev.groundZ + (car.groundZ - prev.groundZ) * alpha;
            car.angle = prev.angle + normalizeAngleDelta(car.angle - prev.angle) * alpha;
            car.pitch = prev.pitch + (car.pitch - prev.pitch) * alpha;
          }
        }
      }

      try {
        const clampedShake =
          Number.isFinite(race.screenShake) && race.screenShake > 0
            ? Math.min(SCREEN_SHAKE_MAX, race.screenShake)
            : 0;
        const shakeX = clampedShake > 0 ? (Math.random() - 0.5) * 2 * clampedShake : 0;
        const shakeY = clampedShake > 0 ? (Math.random() - 0.5) * 2 * clampedShake : 0;

        // Камера никогда не смещается по оси Z — в воздух поднимается только сама машина над тенью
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
          {
            renderGroundLayer: (c, cam, center, minZ, maxZ) =>
              renderGroundSkids(c, race.particles, cam, center, minZ, maxZ),
            pickups: race.pickups,
            renderPickupFn: renderPickup,
            projectiles: race.projectiles,
            renderProjectileFn: renderProjectile,
            particles: race.particles,
            renderAirParticlesFn: renderAirParticles,
          },
        );

        hudRenderer.render(
          context,
          race,
          CANVAS_WIDTH,
          CANVAS_HEIGHT,
          renderCenter,
          onlineRaceController ? onlineRaceController.getGoBannerTimer() : goBannerTimer,
          audio.isMuted(),
          trackToast,
          onlineRaceController
            ? {
                isOnline: true,
                pingMs: wsClient.getPingMs(),
                localFinished: onlineRaceController.getLocalCar().finished,
                finishGraceTimer: onlineRaceController.getFinishGraceTimer(),
                leavePromptOpen: onlineLeavePromptOpen,
              }
            : undefined,
          touchControls.isTouchEnabled(),
          input.getPointerPosition(),
        );
      } finally {
        // Всегда восстанавливаем точные физические координаты, чтобы симуляция не искажалась
        race.cameraPos.x = savedCamX;
        race.cameraPos.y = savedCamY;
        race.cameraZ = 0;
        if (onlineCtrl !== null) {
          onlineCtrl.restoreLocalCarAfterRender();
        } else {
          restoreCarVisuals(race.cars, savedCarVisuals);
        }
      }
    },
  });

  // Единая инвалидация всех 8 offscreen/градиентных кэшей при восстановлении или пересоздании Canvas
  const invalidateAllRenderCaches = (): void => {
    trackRenderer?.invalidateCache();
    hudRenderer?.invalidateCache();
    garageScreen.invalidateCache();
    invalidateTrackGlowCache();
    invalidatePickupGlowCache();
    invalidateCarRendererCache();
    invalidateAmmoIconCache();
    invalidateHeroPortraitCache();
  };

  const handleContextLost = (event: Event): void => {
    contextLostFlag = true;
    simulatedContextLoss = !event.isTrusted;
    if (contextLostSinceMs === null) {
      contextLostSinceMs = performance.now();
    }
    healthyRenderSinceMs = null;
    console.warn('[Canvas] GPU context lost — waiting for restore or self-heal');
  };

  const handleContextRestored = (): void => {
    contextLostFlag = false;
    simulatedContextLoss = false;
    contextLostSinceMs = null;
    invalidateAllRenderCaches();
    console.info('[Canvas] GPU context restored — caches invalidated, resuming render');
  };

  const attachCanvasContextListeners = (target: HTMLCanvasElement): void => {
    target.addEventListener('contextlost', handleContextLost);
    target.addEventListener('contextrestored', handleContextRestored);
  };

  const detachCanvasContextListeners = (target: HTMLCanvasElement): void => {
    target.removeEventListener('contextlost', handleContextLost);
    target.removeEventListener('contextrestored', handleContextRestored);
  };

  /**
   * Автоматически пересоздаёт элемент <canvas> и 2D-контекст, если браузер не прислал contextrestored.
   */
  const recreateCanvas = (nowMs: number): boolean => {
    if (
      recreateAttempts >= CANVAS_MAX_RECREATE_ATTEMPTS ||
      nowMs - lastRecreateAttemptMs < CANVAS_RECREATE_COOLDOWN_MS
    ) {
      return false;
    }

    lastRecreateAttemptMs = nowMs;
    recreateAttempts += 1;

    const oldCanvas = canvas;
    detachCanvasContextListeners(oldCanvas);

    const newCanvas = document.createElement('canvas');
    newCanvas.id = 'game-canvas';
    newCanvas.width = CANVAS_WIDTH;
    newCanvas.height = CANVAS_HEIGHT;
    newCanvas.style.backgroundColor = '#121216';
    const ariaLabel = oldCanvas.getAttribute('aria-label');
    if (ariaLabel !== null) {
      newCanvas.setAttribute('aria-label', ariaLabel);
    }
    if (oldCanvas.className) {
      newCanvas.className = oldCanvas.className;
    }

    oldCanvas.replaceWith(newCanvas);

    const newCtx = newCanvas.getContext('2d', { willReadFrequently: true });
    if (!newCtx) {
      attachCanvasContextListeners(newCanvas);
      canvas = newCanvas;
      console.error('[Canvas] Failed to acquire 2D context on recreated canvas');
      return false;
    }

    canvas = newCanvas;
    ctx = newCtx;
    input.attachCanvas(newCanvas, CANVAS_WIDTH, CANVAS_HEIGHT);
    attachCanvasContextListeners(newCanvas);
    invalidateAllRenderCaches();
    contextLostFlag = false;
    simulatedContextLoss = false;
    contextLostSinceMs = null;
    healthyRenderSinceMs = nowMs;
    console.info(
      `[Canvas] Self-healed canvas (attempt ${recreateAttempts}/${CANVAS_MAX_RECREATE_ATTEMPTS})`,
    );
    return true;
  };

  attachCanvasContextListeners(canvas);

  // Запуск с титульного экрана: Title -> SelectHero -> Garage -> Race -> RaceResults -> Garage
  stateMachine.start('Title');

  // Фоновый автологин по токену и гидратация профиля с сервера без блокировки старта игры
  void profileSync.bootstrapAuthAndProfile().then((authResult) => {
    state.auth = authResult.session;

    if (authResult.status === 'online' && authResult.profile) {
      const safeToHydrate =
        state.screen === 'Title' ||
        state.screen === 'Garage' ||
        state.screen === 'Leaderboard' ||
        state.screen === 'OnlineLobby';
      if (safeToHydrate) {
        championship.syncProfileStageMetadata(authResult.profile);
        state.profile = authResult.profile;
        audio.setMuted(authResult.profile.soundMuted);
        titleScreen.refreshSavedProfile();
      }
      // Автопереход по ссылке-приглашению ?room=XXXX после успешного автологина
      if (pendingRoomCode && state.screen === 'Title') {
        const code = pendingRoomCode;
        pendingRoomCode = null;
        onlineLobbyScreen.setReturnScreen('Title');
        onlineLobbyScreen.setPendingJoinCode(code);
        stateMachine.transitionTo('OnlineLobby');
      }
    } else if (
      authResult.status === 'needs_auth' &&
      state.screen === 'Title' &&
      !nicknameModal.isOpen()
    ) {
      input.clearAll();
      const customTitle = pendingRoomCode
        ? `JOINING ROOM ${pendingRoomCode} — ENTER CALLSIGN`
        : undefined;
      nicknameModal.show('', '', customTitle);
    }
  });

  const gameLoop = new GameLoop({
    update: (dt) => {
      const updateStartMs = performance.now();
      if (!nicknameModal.isOpen() && input.wasJustPressed('KeyM')) {
        toggleSoundMute();
      }
      stateMachine.update(dt);
      input.flushJustPressed();
      pendingUpdateWorkMs += performance.now() - updateStartMs;
    },
    render: (alpha) => {
      currentRenderAlpha = alpha;
      const nowMs = performance.now();
      if (lastRenderFrameMs > 0) {
        const intervalMs = nowMs - lastRenderFrameMs;
        if (intervalMs >= 1 && intervalMs <= 250) {
          emaFrameIntervalMs += (intervalMs - emaFrameIntervalMs) * 0.1;
        }
      }
      lastRenderFrameMs = nowMs;

      const contextCurrentlyLost =
        simulatedContextLoss ||
        (typeof ctx.isContextLost === 'function' ? ctx.isContextLost() : contextLostFlag);

      // Если событие contextlost приходило, но нативный контекст уже восстановлен — сразу возвращаем рендер
      if (contextLostFlag && !contextCurrentlyLost) {
        contextLostFlag = false;
        simulatedContextLoss = false;
        contextLostSinceMs = null;
        invalidateAllRenderCaches();
      }

      if (contextCurrentlyLost) {
        pendingUpdateWorkMs = 0;
        healthyRenderSinceMs = null;
        if (contextLostSinceMs === null) {
          contextLostSinceMs = nowMs;
        }
        if (nowMs - contextLostSinceMs >= CONTEXT_LOST_RECREATE_DELAY_MS) {
          const recovered = recreateCanvas(nowMs);
          if (!recovered) {
            return;
          }
        } else {
          return;
        }
      }

      if (healthyRenderSinceMs === null) {
        healthyRenderSinceMs = nowMs;
      } else if (recreateAttempts > 0 && nowMs - healthyRenderSinceMs >= CANVAS_HEALTHY_RESET_MS) {
        recreateAttempts = 0;
      }

      // Сбрасываем базовое состояние контекста, чтобы ни один экран не протёк параметрами в следующий кадр
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = 1;
      ctx.save();
      try {
        stateMachine.render(ctx);
      } catch (err) {
        if (typeof ctx.reset === 'function') {
          ctx.reset();
        }
        throw err;
      } finally {
        ctx.restore();
      }

      const workMs = Math.min(100, pendingUpdateWorkMs + (performance.now() - nowMs));
      pendingUpdateWorkMs = 0;
      emaFrameWorkMs += (workMs - emaFrameWorkMs) * 0.12;

      if (fpsOverlayEnabled) {
        const displayFps = Math.max(1, Math.min(999, Math.round(1000 / emaFrameIntervalMs)));
        renderFpsOverlay(ctx, CANVAS_WIDTH, CANVAS_HEIGHT, displayFps, emaFrameWorkMs);
      }
    },
  });

  gameLoop.start();
}

/**
 * Абсолютно стабильное 2D-слежение камеры строго за точкой (playerCar.pos.x, playerCar.pos.y)
 * с отдельно сглаженным и ограниченным упреждением (look-ahead) и полным запретом смещения по оси Z.
 */
function updateCamera(
  race: RaceSessionState,
  playerCar: Car,
  dt: number,
  cameraRig: CameraRigState,
): void {
  // Камера никогда не смещается по оси Z — в воздух над тенью поднимается только сама машина
  race.cameraZ = 0;

  if (!Number.isFinite(playerCar.pos.x) || !Number.isFinite(playerCar.pos.y)) {
    return;
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.05, dt) : 0;

  if (!Number.isFinite(race.cameraPos.x) || !Number.isFinite(race.cameraPos.y)) {
    race.cameraPos.x = playerCar.pos.x;
    race.cameraPos.y = playerCar.pos.y;
    resetCameraRig(cameraRig, race.cameraPos);
  }

  // При респавне, телепорте или уничтожении машины сбрасываем сглаженное упреждение в (0, 0)
  if (cameraRig.hasLastTarget) {
    const jumpDx = playerCar.pos.x - cameraRig.lastTargetX;
    const jumpDy = playerCar.pos.y - cameraRig.lastTargetY;
    if (jumpDx * jumpDx + jumpDy * jumpDy > INTERP_TELEPORT_DIST_SQ) {
      resetCameraLookAhead(cameraRig);
    }
  }
  cameraRig.lastTargetX = playerCar.pos.x;
  cameraRig.lastTargetY = playerCar.pos.y;
  cameraRig.hasLastTarget = true;

  let desiredLookX = 0;
  let desiredLookY = 0;

  if (playerCar.isDestroyed) {
    resetCameraLookAhead(cameraRig);
  } else if (race.countdownTimer <= 0) {
    const vx = Number.isFinite(playerCar.vel.x) ? playerCar.vel.x : 0;
    const vy = Number.isFinite(playerCar.vel.y) ? playerCar.vel.y : 0;
    let rawLookX = vx * CAMERA_LOOKAHEAD_SEC;
    let rawLookY = vy * CAMERA_LOOKAHEAD_SEC;
    const rawLen = Math.hypot(rawLookX, rawLookY);
    if (rawLen > CAMERA_LOOKAHEAD_MAX_DIST && rawLen > 0) {
      const scale = CAMERA_LOOKAHEAD_MAX_DIST / rawLen;
      rawLookX *= scale;
      rawLookY *= scale;
    }
    desiredLookX = rawLookX;
    desiredLookY = rawLookY;
  }

  // Отдельный мягкий экспоненциальный фильтр вектора упреждения гасит рывки скорости при отскоках и сверке
  if (!Number.isFinite(cameraRig.lookAheadX)) {
    cameraRig.lookAheadX = 0;
  }
  if (!Number.isFinite(cameraRig.lookAheadY)) {
    cameraRig.lookAheadY = 0;
  }
  const lookAlpha = 1 - Math.exp(-CAMERA_LOOKAHEAD_SMOOTHING * safeDt);
  cameraRig.lookAheadX += (desiredLookX - cameraRig.lookAheadX) * lookAlpha;
  cameraRig.lookAheadY += (desiredLookY - cameraRig.lookAheadY) * lookAlpha;

  const smoothedLookLen = Math.hypot(cameraRig.lookAheadX, cameraRig.lookAheadY);
  if (smoothedLookLen > CAMERA_LOOKAHEAD_MAX_DIST && smoothedLookLen > 0) {
    const clampScale = CAMERA_LOOKAHEAD_MAX_DIST / smoothedLookLen;
    cameraRig.lookAheadX *= clampScale;
    cameraRig.lookAheadY *= clampScale;
  }

  const targetCamX = playerCar.pos.x + cameraRig.lookAheadX;
  const targetCamY = playerCar.pos.y + cameraRig.lookAheadY;
  const lerpAlpha = 1 - Math.exp(-CAMERA_SMOOTHING * safeDt);

  race.cameraPos.x += (targetCamX - race.cameraPos.x) * lerpAlpha;
  race.cameraPos.y += (targetCamY - race.cameraPos.y) * lerpAlpha;
}

try {
  bootstrap();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[Bootstrap Error]', message);
}
