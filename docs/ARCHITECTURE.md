# Архитектура проекта (ARCHITECTURE.md)

Документ описывает модульную структуру приложения, поток данных, математику изометрической проекции и обязательные TypeScript-контракты.

---

## 1. Структура каталогов

```text
/
├── .agents/
│   └── skills.json         # Мост автообнаружения скиллов Antigravity -> .gemini/skills
├── .gemini/
│   └── skills/
│       ├── architect/SKILL.md # Скилл роли Архитектор
│       └── coder/SKILL.md     # Скилл роли Кодер
├── docs/
│   ├── AGENTS.md           # Регламент Архитектора и Кодера
│   ├── GDD.md              # Игровой дизайн и баланс
│   └── ARCHITECTURE.md     # Архитектура и TypeScript-контракты
├── tasks/
│   ├── task-01-mvp-loop-and-track-done.md        # DONE
│   ├── task-02-combat-and-pickups-done.md        # DONE
│   ├── task-02b-clockwise-track-direction-done.md # DONE (направление трассы CW)
│   ├── task-03-ai-and-hud-done.md                # DONE
│   ├── task-04-hero-garage-economy-done.md       # DONE
│   ├── task-05-audio-and-progression-done.md     # DONE
│   ├── task-06-fix-finish-line-detection-done.md # DONE (пересечение отрезка финиша + задержка)
│   ├── task-07-detailed-car-models-done.md       # DONE (детализированные 2.5D-модели 4 классов)
│   ├── task-08-garage-visual-polish-done.md      # DONE (индустриальный визуал гаража + RACES RUN)
│   ├── task-09-audio-tracks-and-voice-done.md    # DONE (реальные MP3-треки и слой озвучки)
│   ├── task-10-planets-and-tracks-done.md        # DONE (4 планеты, 16 трасс, темы, физика льда, Victory)
│   ├── task-11-detailed-3d-cars-and-wheels-done.md # DONE (честные 3D-колёса, backface culling, детализация 4 классов)
│   ├── task-12-render-performance-and-stability-done.md # DONE (оптимизация Canvas 2D, offscreen-кэш, защита от белого экрана)
│   ├── task-13-backend-setup-and-mysql-done.md     # DONE (бэкенд /server, HTTP API, MySQL 8.0, Nginx, pm2 — развёрнут и проверен)
│   ├── task-14-player-auth-and-leaderboard-ui-done.md # DONE (вход по никнейму, синхронизация профиля, экран TOP RACERS)
│   ├── task-15-ws-lobby-and-rooms-done.md          # DONE (WS-сервер комнат, лобби, ?room=XXXX, автозаполнение ботами)
│   ├── task-16-authoritative-race-sync-done.md     # DONE (авторитетная 60 Гц симуляция на сервере, 20 Гц снапшоты, интерполяция)
│   ├── task-17-online-lobby-garage-access-done.md  # DONE (доступ в Гараж прямо из OnlineLobby и внутри комнаты без выхода)
│   ├── task-18-render-stability-and-optimization-done.md # DONE (фикс «чёрного экрана» после contextlost, self-healing Canvas, батчинг/culling и аудио-оптимизация)
│   ├── task-19-track-corner-smoothing-and-bot-navigation-done.md # DONE (центрипетальный сплайн, сглаживание поворотов без заломов бортов, строгий валидатор кривизны и навигация ботов по centerline)
│   ├── task-20-track-variety-and-offset-ramps-done.md # DONE (16 уникальных архетипов трасс с разными поворотами/стартами, смещённые трамплины влево/центр/вправо, arc-length чекпоинты и валидатор разнообразия)
│   ├── task-21-road-relief-and-bumps-done.md       # DONE (базовая физика рельефа elevation/slope, отрыв на горках, groundZ для пикапов/ракет)
│   ├── task-21b-authentic-3d-hills-and-pillars-done.md # DONE (3D-подъёмы/спуски/гребни-нырки/волны, колонны-опоры и 5-ступенчатая светотень)
│   ├── task-21c-smooth-camera-render-batching-and-online-sync-done.md # DONE (возврат батчинга в TrackRenderer <60 draw calls, стабильная камера без качки, O(1) проекция и серверное время интерполяции в онлайне)
│   ├── task-22-planet-car-progression-and-traits-done.md # DONE (привязка 4 планет к 4 классам машин, iceGrip/rampBoost/hoverSmoothness/turnSpeedRetention, бейджи в гараже и перебаланс цен $0/$14k/$26k/$42k)
│   ├── task-23-difficulty-levels-and-smart-bots-done.md # DONE (меню сложности EASY/NORMAL/HARD, сохранение в localStorage/MySQL, объезд/перепрыгивание мин, мягкий rubberbanding, +25% наград на HARD)
│   ├── task-23b-hard-bot-pace-rebalance-done.md    # DONE (ребаланс прохождения поворотов ботами, дистанционный lookAhead и пиковая локальная кривизна)
│   ├── task-23c-bot-career-progression-and-balance-done.md # DONE (постепенная карьерная прогрессия машин и апгрейдов ботов по планетам 1..4 и гонкам 1..4)
│   ├── task-24-figure8-overpass-tracks-done.md     # DONE (трассы-восьмёрки Figure-8 с разноуровневым мостом-эстакадой, тенью моста, 2-слойным Z-порядком и безопасной физикой/ИИ)
│   ├── task-25-fps-render-and-particle-optimization-done.md # DONE (оптимизация FPS: жёсткий лимит 140 частиц O(1), без shadowBlur, батчинг без фрагментации, frustum culling трассы и лёгкий фон/миникарта)
│   ├── task-25b-online-smoothness-and-graphics-hotfix-done.md # DONE (хотфикс: удаление ctx.clip() с тени моста, безопасный culling опор, render-кадровая интерполяция онлайна и стабильный джиттер-буфер)
│   ├── task-25c-gpu-crash-fix-and-online-prediction-done.md # DONE (CPU-растеризатор willReadFrequently на главном холсте, удаление ctx.clip в Гараже, упрощение тени моста + Client-Side Prediction 0 мс в онлайне)
│   ├── task-25d-unify-cpu-offscreen-canvases-done.md # DONE (перевод всех 9 offscreen-холстов на willReadFrequently: true, устранение GPU contextlost и белого экрана, inline favicon)
│   ├── task-25e-car-sprite-cache-and-smooth-gameloop-done.md # DONE (спрайт-кэш 3D-машин в гонке 877->24+5 draw calls, VSync-снаппинг + субкадровая интерполяция alpha в GameLoop/main, калибровка reconciliation под пинг 110 мс и FPS-индикатор F3)
│   ├── task-26-camera-stability-and-shake-cleanup-done.md # DONE (стабилизация камеры: полный запрет смещения по Z с сохранением субкадровой 2D-интерполяции, CameraRigState с плавным 2D-lerp/look-ahead и screenShake с затуханием по дистанции)
│   ├── task-27-relief-smoothing-and-straight-ramps-done.md # DONE (пологий плавный рельеф 6+ сегментов с сохранением 4 мостов Figure-8, мягкие кочки без подброса в воздух и 1–2 крупных трамплина строго на прямых)
│   ├── task-28-mobile-sega-touch-controls-done.md # DONE (мобильное сенсорное управление: виртуальный Sega-геймпад, мультитач, адаптив Landscape/Portrait, тач-меню, автогаз, fullscreen и кликабельная пауза)
│   └── task-28b-mobile-dpad-right-hand-layout.md  # TODO (переработка мобильного геймпада: 4 кнопки-стрелки D-Pad справа + 4 кнопки A/B/C/D слева с зеркальной дугой, скольжением пальца и диагоналями)
├── public/
│   └── audio/
│       ├── music/          # 6 MP3-треков гоночного саундтрека
│       └── voice/          # Реплики комментатора Ларри (.mp3/.wav)
├── server/                 # Лёгкий бэкенд (Node.js + TS + http + mysql2 + ws, отдельный package.json)
│   ├── package.json        # Изолированные зависимости сервера (mysql2, ws, dotenv; dev: tsx, esbuild, @types/node, @types/ws)
│   ├── tsconfig.json       # Строгий TS для Node.js без DOM-типов (lib: ES2022, types: node)
│   ├── ecosystem.config.cjs # Конфигурация pm2 (1 инстанс, graceful shutdown, лимит памяти 300M)
│   ├── .env.example        # Шаблон переменных окружения (PORT, DB_DRIVER, DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, DB_ALLOW_PUBLIC_KEY_RETRIEVAL)
│   ├── README.md           # Инструкция настройки MySQL/phpMyAdmin, Docker-сети, pm2 и Nginx
│   ├── sql/
│   │   └── schema.sql      # DDL-схема MySQL 8.0 (players, race_history, индексы лидерборда)
│   ├── deploy/
│   │   └── nginx-rock-race.conf # Фрагмент конфигурации Nginx (/rock_race/api/ и /rock_race/ws)
│   └── src/
│       ├── index.ts        # Точка входа HTTP + WS сервера, graceful shutdown (SIGINT/SIGTERM)
│       ├── config.ts       # Загрузка и валидация env-переменных из server/.env
│       ├── validation/     # profileValidation.ts (валидация никнейма/токена и санитизация PlayerProfile)
│       ├── db/             # repository.ts, MySqlRepository.ts (mysql2/promise), MemoryRepository.ts
│       ├── http/           # router.ts, jsonUtils.ts (лимит 32 KB), rateLimit.ts (60 req/min)
│       ├── ws/             # WsServer.ts (аутентификация по token, heartbeat ping/pong, rate limit, роутинг WS)
│       ├── rooms/          # RoomManager.ts, Room.ts (коды комнат, слоты, смена хоста, автозаполнение ботами, автоочистка)
│       └── game/           # RoomRaceEngine.ts (авторитетный 60 Гц цикл гонки, 20 Гц снапшоты, транзакционная запись в БД)
├── src/
│   ├── main.ts             # Точка входа, инициализация Canvas, StateMachine, AudioEngine, контроллеров и камеры
│   ├── style.css           # Стили контейнера, холста и ретро-оверлеев ввода
│   ├── vite-env.d.ts       # Типы Vite (import.meta.env.BASE_URL)
│   ├── types/              # Общие TypeScript-интерфейсы (game.ts, multiplayer.ts, index.ts) — shared с /server
│   ├── net/                # Клиентский сетевой слой: ApiClient.ts, WsClient.ts, OnlineRaceController.ts
│   ├── core/               # GameLoop.ts, InputManager.ts, StateMachine.ts, RaceProgress.ts, Announcer.ts, GameData.ts, ProfileStorage.ts, AuthStorage.ts, ProfileSync.ts, StatCalculator.ts, ChampionshipManager.ts
│   ├── physics/            # carPhysics.ts, carCollisions.ts, combatSim.ts, pickupSim.ts (чистая симуляция, shared с /server)
│   ├── entities/           # CarFactory.ts, carMeshPrimitives.ts, CarRenderer.ts, CarDamage.ts, ProjectileSystem.ts, PickupSystem.ts, ParticleSystem.ts, botAI.ts
│   ├── tracks/             # isoProjection.ts, trackGeometry.ts, planets.ts, trackCatalog.ts, chemViTracks.ts, draconisTracks.ts, TrackRenderer.ts
│   ├── audio/              # AudioEngine.ts, SfxSynth.ts, RockMusicSequencer.ts, MusicPlayer.ts, VoicePlayer.ts
│   └── ui/                 # RaceHudRenderer.ts, HeroPortraitRenderer.ts, AmmoIconRenderer.ts, TitleScreen.ts, HeroSelectScreen.ts, GarageScreen.ts, RaceResultsScreen.ts, VictoryScreen.ts, NicknameModal.ts, LeaderboardScreen.ts, OnlineLobbyScreen.ts, TouchControlsOverlay.ts
├── GEMINI.md               # Always-on правила проекта для Antigravity
├── README.md               # Описание проекта, управление и инструкции запуска
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 2. Граф зависимостей модулей

```mermaid
flowchart TD
    Main["src/main.ts"] --> Core["src/core"]
    Main --> Net["src/net"]
    Core --> UI["src/ui"]
    Core --> Audio["src/audio"]
    Core --> Entities["src/entities"]
    Core --> Physics["src/physics"]
    Core --> Tracks["src/tracks"]
    Net --> Types["src/types"]

    UI --> Types
    Entities --> Types
    Physics --> Types
    Tracks --> Types
    Audio --> Types

    Physics --> Tracks
    Entities --> Tracks

    Server["server/src"] --> Types
    Server --> Physics
    Server --> Tracks
    Server --> SharedCore["src/core (GameData, StatCalculator, RaceProgress)"]
    Server --> SharedEntities["src/entities (CarFactory, botAI)"]
```

**Правила изоляции:**
1. `src/types` не импортирует ничего из других модулей (полностью shared между клиентом и `/server`).
2. `src/physics` содержит чистую симуляцию (без обращений к `CanvasRenderingContext2D`, `document`, `window` и `AudioContext`), поэтому напрямую переиспользуется сервером в `server/src/game/RoomRaceEngine.ts`.
3. `src/tracks` разделяет данные трассы (`TrackData`, геометрия, каталог из 16 трасс, запросы коллизий/высот — чистые и переиспользуемые сервером) и её отрисовку (`TrackRenderer` — только клиент).
4. `src/ui` отвечает за отрисовку и обработку UI-событий, мутируя состояние через чёткие коллбэки / контроллеры в `src/core` и `src/net`.
5. `src/audio` вызывается через события/методы (`playMissile()`, `playExplosion()`, `updateEngine(speedRatio, nitroActive)`), не храня игровую логику.
6. `server/` имеет собственный изолированный `server/package.json` — фронтенд (`package.json` в корне) сохраняет инвариант **zero runtime dependencies**.
7. `server/src` **никогда не импортирует** модули с DOM/Canvas/Audio (`TrackRenderer`, `CarRenderer`, `ParticleSystem`, `src/ui/*`, `src/audio/*`).

---

## 3. Игровой цикл и проекция

### 3.1 Fixed Timestep, субкадровая интерполяция и CPU-рендер (`src/core/GameLoop.ts`, `src/main.ts`)
- Фиксированный шаг симуляции: `FIXED_DT = 1 / 60` сек (~16.67 мс), с VSync-снаппингом (`task-25e`): интервалы кадра в окне `[14.5 мс .. 18.8 мс]` привязываются ровно к `1 / 60` с (исключая «пилу» `0/2` шагов физики в кадр на 60 Гц мониторах).
- Входящее время кадра ограничивается сверху: `frameDelta = Math.min(rawDelta, 0.05)` для защиты от «спирали смерти» при переключении вкладки.
- Накопитель `accumulator` выполняет `0..N` шагов `update(FIXED_DT)`, после чего вызывает `render(interpolationAlpha)` (`alpha = clamp01(accumulator / FIXED_DT)`). Перед отрисовкой кадра `main.ts` временно интерполирует 2D-камеру (`prevCameraPos`) и машины (в одиночке — все 4, в онлайне — локально предсказанную машину по `alpha`, а 3 соперников по серверному времени) и восстанавливает точные физические координаты в `finally`. Встроен отключаемый отладочный HUD **`FPS / ms`** по клавише `F3`.
- **Стабильная 2D-камера и дистанционный `screenShake` (`task-26`):** `CameraRigState` в `src/main.ts` ведёт камеру строго по 2D-координатам `(car.pos.x, car.pos.y)` с экспоненциальным сглаживанием (`CAMERA_SMOOTHING = 5.8`) и отдельно фильтруемым, ограниченным `look-ahead` (`CAMERA_LOOKAHEAD_SEC = 0.2`, макс. длина `<= 95` ед., `rate = 4.0`, сброс при старте/респавне/уничтожении); вертикальное смещение камеры запрещено полностью (`race.cameraZ === 0` всегда). Тряска экрана (`CarDamage.ts`: `applyDistanceScreenShake`, `computeWallHitShake`, `decayScreenShake`) ограничена потолком `11 px`, быстро затухает (`28 ед/с`), срабатывает только на взрывах, попаданиях ракет, подрывах мин и жёстких ударах игрока в стену (`> 175` ед/с) с линейным затуханием по дистанции до камеры (`160..520` ед., за `>= 520` — `0`), одинаково в одиночном и онлайн-режиме.
- **Единый CPU-растеризатор Skia и защита от белого экрана (`task-12`, `task-18`, `task-25c`, `task-25d`):** главный `<canvas>` и **все** offscreen-холсты кэшей (`CarRenderer`, `TrackRenderer`, `PickupSystem`, `RaceHudRenderer`, `GarageScreen`, `AmmoIconRenderer`, `HeroPortraitRenderer`) создаются строго с `{ willReadFrequently: true }`, исключая смешанные GPU↔CPU пересылки текстур (readback) в Chromium/ANGLE, сбои драйвера (`GPU context lost`) и «белый экран». В горячих циклах рендера и в Гараже полностью запрещены `ctx.clip()` и `ctx.shadowBlur`; `#game-canvas` не использует тяжёлый CSS `box-shadow`. Дополнительно сохранён self-healing механизм пересоздания `<canvas>` (`recreateCanvas()`, задержка `450 мс`, cooldown `3 с`, лимит `5` попыток) с переподключением `InputManager` и полной инвалидацией кэшей (`invalidateAllRenderCaches()`).
- **Оптимизация рендера (`task-12`, `task-18`, `task-25`, `task-25b`, `task-25e`):**
  - `CarSpriteCache` (`CarRenderer.ts`): в гоночном режиме `'race'` предрендерит 3D-машины на offscreen-спрайты `128×128` (`48` углов × `3` состояния тангажа с LRU-лимитом `24` пакета, `willReadFrequently: true`), снижая стоимость 4 машин в кадре с `~877` draw calls до `~24` примитивов (тени, вспышки) + `4–5` вызовов `drawImage()`. В Гараже и на экране Победы сохраняется живой `'showcase'`-рендер.
  - `TrackRenderer.ts`: сегментный frustum culling (с увеличенным верхним запасом `SEGMENT_CULL_TOP_MARGIN = 260` под высокие мосты и опоры), батчинг полотна/кромок/боковин без фрагментации, 2-слойное Z-разделение на трассах-восьмёрках Figure-8 (`task-24`) с упрощённой предвычисленной тенью моста без `ctx.clip()`, offscreen-спрайт колонны-опоры и лёгкий градиентный фон планеты.
  - `ParticleSystem.ts`: жёсткий лимит `MAX_PARTICLES = 140` (`MAX_SKID_PARTICLES = 56`, `MAX_AIR_PARTICLES = 84`) с O(1) swap-remove и приоритетом взрывов/искр над дымом/следами, ноль `ctx.shadowBlur`, градиентов и `ctx.save/restore`.
  - `RaceHudRenderer.ts`: кэшированный offscreen-слой статичного контура миникарты (`136×136`, `willReadFrequently: true`).

### 3.2 Изометрическая проекция (`src/tracks/isoProjection.ts`)
Мировые координаты задаются в единицах трассы `(x, y, z)`, где `(x, y)` — плоскость трассы, `z >= 0` — высота над уровнем трассы.

Базовая проекция `~30°` (`2:1`):
```ts
export const ISO_SCALE_X = 0.866; // cos(30°) ≈ 0.866
export const ISO_SCALE_Y = 0.5;   // sin(30°) = 0.5
export const ISO_SCALE_Z = 1.0;   // вертикальный масштаб высоты прыжка

export function worldToIso(point: Vec3, camera: Vec2, viewportCenter: Vec2): Vec2 {
  const dx = point.x - camera.x;
  const dy = point.y - camera.y;
  return {
    x: viewportCenter.x + (dx - dy) * ISO_SCALE_X,
    y: viewportCenter.y + (dx + dy) * ISO_SCALE_Y - point.z * ISO_SCALE_Z,
  };
}

export function world2DToIso(
  point: Vec2,
  camera: Vec2,
  viewportCenter: Vec2,
  z = 0,
): Vec2 {
  return worldToIso({ x: point.x, y: point.y, z }, camera, viewportCenter);
}

export function isoDepth(point: Vec2 | Vec3): number {
  return point.x + point.y;
}
```
Глубина сортировки (Painter's Algorithm): `isoDepth(entity) = entity.x + entity.y` (меньшее значение рисуется раньше).

Для ортографической изометрии с параметрами `ISO_SCALE_X = 0.866`, `ISO_SCALE_Y = 0.5`, `ISO_SCALE_Z = 1.0` точный вектор направления к камере (нормаль экранной плоскости) равен `CAM_DIR = (1, 1, 1)` (смещение вдоль `(t, t, t)` даёт нулевое смещение `(ΔscreenX, ΔscreenY) = (0, 0)`). Следовательно, для честного отсечения невидимых граней (backface culling) 3D-примитивов и цилиндров колёс в `src/entities/carMeshPrimitives.ts` используется точный критерий `nx + ny + nz > 0`, а внутренняя 3D-глубина граней и узлов вдоль луча камеры равна `depth3D = x + y + z`.

---

## 4. Обязательные TypeScript-контракты

Ниже определены базовые интерфейсы, которые Кодер реализует в `src/types/game.ts` (или разбивает по файлам внутри `src/types/` с реэкспортом через `src/types/index.ts`).

### 4.1 Геометрия и ввод

```ts
export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ControlState {
  accelerate: boolean;
  brake: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  fireMissile: boolean;
  dropMine: boolean;
  useNitro: boolean;
  jump: boolean;
}

export interface VirtualDriveInput {
  accelerate: boolean;
  brake: boolean;
  turnLeft: boolean;
  turnRight: boolean;
}

export interface DpadDirectionState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export type VirtualActionKey = 'fireMissile' | 'dropMine' | 'useNitro' | 'jump';

export interface TouchControlsSettings {
  autoGas: boolean;
}

export interface TouchHudSyncState {
  ammo: CarAmmo;
  nitroActive: boolean;
  isAirborne: boolean;
  isMuted: boolean;
  isPaused: boolean;
}
```

### 4.2 Машины, классы, апгрейды и боезапас

```ts
export type CarClassId = 'dirt_devil' | 'marauder' | 'battle_trak' | 'air_blade';
export type CarColorId = 'red' | 'blue' | 'yellow' | 'green' | 'dark';
export type HeroId = 'jake' | 'tarquin' | 'katarina' | 'cyberhawk';
export type DifficultyLevel = 'easy' | 'normal' | 'hard';

export interface CarStats {
  maxSpeed: number;        // макс. скорость (ед/с)
  acceleration: number;    // тяга разгона (ед/с²)
  turnRate: number;        // скорость поворота (рад/с)
  lateralGrip: number;     // гашение бокового скольжения (1/с)
  jumpImpulse: number;     // вертикальный импульс активного прыжка (ед/с)
  maxHp: number;           // максимальный запас прочности
  mass: number;            // масса для расчёта тарана
  bumpDamping?: number;        // гашение ударов кочек и гребёнки от подвески SPRINGS (0..0.65, task-21)
  iceGripBonus?: number;       // компенсация потери сцепления на льду NHO (0..1; Battle Trak = 0.75, task-22)
  rampBoostMultiplier?: number;// множитель вылета с трамплинов (по умолчанию 1.0; Marauder = 1.15, task-22)
  hoverSmoothness?: number;    // гашение неровностей воздушной подушкой (0..1; Air Blade = 1.0, task-22)
  turnSpeedRetention?: number; // сохранение скорости при дрифте/поворотах (0..1; Air Blade выше, task-22)
}

export interface CarAmmo {
  missiles: number;
  mines: number;
  nitro: number;
  jumps: number;
}

export interface Car {
  id: string;
  name: string;
  isPlayer: boolean;
  heroId: HeroId;
  classId: CarClassId;
  color: CarColorId;

  // 2.5D-позиция и кинематика
  pos: Vec3;
  vel: Vec3;
  angle: number;           // курс в радианах (в мировой плоскости XY)
  pitch: number;           // угол наклона по тангажу в радианах (>0 нос вверх на трамплине/взлёте)
  groundZ: number;         // высота полотна под машиной
  isAirborne: boolean;

  // Характеристики и боевые параметры
  stats: CarStats;
  ammo: CarAmmo;
  hp: number;
  maxHp: number;

  // Таймеры состояний (в секундах)
  nitroTimer: number;
  fireCooldown: number;
  mineCooldown: number;
  invulnerableTimer: number;
  respawnTimer: number;
  isDestroyed: boolean;

  // Прогресс в гонке
  lap: number;                 // текущий круг (1..totalLaps)
  nextCheckpointIndex: number; // индекс следующего чекпоинта
  trackSegmentIndex?: number;  // кэш последнего сегмента centerline для O(1)-проекции и различения уровней на восьмёрке (task-21c / task-24)
  crestCooldown?: number;      // анти-дребезг таймер повторного отрыва на гребне (task-21c)
  raceProgress: number;        // монотонный скаляр прогресса для расчёта 1ST-4TH
  rank: 1 | 2 | 3 | 4;
  finished: boolean;
  finishTime: number | null;

  // Статистика заезда
  moneyCollected: number;
  kills: number;
}
```

### 4.3 Трасса (Track)

```ts
export interface TrackPoint {
  x: number;
  y: number;
  width: number;           // полуширина или полная ширина полотна в этой точке (договариваемся: полная ширина)
  elevation: number;       // базовая высота полотна (z)
}

export interface TrackRamp {
  id: string;
  pos: Vec2;               // центр рампы в мировых координатах
  angle: number;           // направление заезда (рад)
  length: number;
  width: number;
  height: number;          // максимальная высота края трамплина
  launchBoost: number;     // добавочный вертикальный импульс на вылете
}

export type TrackBumpKind = 'bump' | 'dip' | 'washboard';

export interface TrackBumpZone {
  id: string;
  kind: TrackBumpKind;     // 'bump' — бугор, 'dip' — яма/ухаб, 'washboard' — гребёнка
  pos: Vec2;               // центр зоны в мировых координатах
  angle: number;           // направление вдоль трассы (рад)
  length: number;          // длина зоны вдоль трассы
  width: number;           // ширина зоны поперёк трассы
  amplitude: number;       // высота бугра / глубина ямы / амплитуда гребёнки (в ед. Z)
  cycles: number;          // число полуволн (1 для bump/dip, 4..8 для washboard)
}

export interface BumpSample {
  zone: TrackBumpZone;
  progress: number;        // 0..1 вдоль зоны
  heightOffset: number;    // локальное смещение высоты полотна (+/- Z)
  slopeOffset: number;     // локальная добавка к продольному уклону dZ/dS
}

export interface TrackCheckpoint {
  index: number;
  pos: Vec2;
  normal: Vec2;            // единичный вектор направления трассы
  width: number;
}

export type PlanetId = 'chem_vi' | 'draconis' | 'nho' | 'inferno';

export interface PlanetVisualTheme {
  bgTop: string;
  bgMid: string;
  bgBottom: string;
  gridColor: string;
  pipeColor: string;
  deckSideFill: string;
  deckSideStroke: string;
  asphaltEven: string;
  asphaltOdd: string;
  asphaltStroke: string;
  curbAccent: string;
  curbDark: string;
  barrierOuter: string;
  barrierInner: string;
  barrierTop: string;
  centerLineColor: string;
  propAccentColor: string;
}

export interface PlanetConfig {
  id: PlanetId;
  index: 0 | 1 | 2 | 3;
  name: string;
  subtitle: string;
  division: 'B' | 'A';
  gripMultiplier: number;  // модификатор бокового сцепления (1.0 норма, 0.72 лёд NHO)
  botSkill: number;        // базовый коэффициент сложности ИИ (0.70..1.05)
  scoreNeeded: number;     // целевой счёт за серию из 4 гонок
  propPattern: readonly TrackPropKind[];
  theme: PlanetVisualTheme;
}

export type TrackPropKind =
  | 'torch'
  | 'barrel'
  | 'pipe'
  | 'turret'
  | 'crystal'
  | 'spotlight';

export interface TrackProp {
  id: string;
  kind: TrackPropKind;
  pos: Vec3;
  scale: number;
}

export type PickupKind = 'money' | 'repair';

export interface PickupSpawn {
  id: string;
  kind: PickupKind;
  pos: Vec2;
}

export interface TrackOverpassSpan {
  startIndex: number;          // начальный индекс сегмента верхнего моста (включительно)
  endIndex: number;            // конечный индекс сегмента верхнего моста (включительно)
  deckZ: number;               // базовая высота полотна моста (для 2-слойного Z-разделения)
}

export interface Track {
  id: string;
  name: string;
  planetId: PlanetId;
  planetName: string;
  gripMultiplier: number;      // физический модификатор сцепления полотна (из PlanetConfig)
  totalLaps: number;
  centerline: TrackPoint[];    // замкнутый полигон центральной линии трассы
  ramps: TrackRamp[];
  bumps: TrackBumpZone[];      // мягкие локальные зоны неровностей (task-21, task-27 — без подброса в воздух)
  checkpoints: TrackCheckpoint[];
  pickupSpawns: PickupSpawn[];
  props: TrackProp[];
  startGrid: Array<{ pos: Vec2; angle: number }>; // 4 стартовые позиции
  hasOverpass?: boolean;       // true для трасс-восьмёрок (Figure-8) с мостом-эстакадой (task-24)
  overpassSpans?: TrackOverpassSpan[]; // диапазоны сегментов верхнего моста (task-24)
}

export interface TrackProjection {
  closestPoint: Vec2;
  tangent: Vec2;
  inwardNormal: Vec2;       // единичный вектор возврата к осевой линии
  distanceFromCenter: number;
  halfWidth: number;
  distanceToEdge: number;   // > 0 внутри полотна, <= 0 на границе или за ней
  groundZ: number;          // плавно интерполированная высота полотна (elevation)
  groundSlope: number;      // продольный уклон трассы dZ / dS (>0 подъём, <0 спуск; task-21)
  segmentIndex: number;
  segmentT: number;
  normalizedProgress: number; // 0..1 вдоль круга
}

export interface RampSample {
  ramp: TrackRamp;
  progress: number;  // 0 у основания, 1 на верхнем крае вылета
  height: number;    // высота поверхности рампы в данной точке
  slope: number;     // тангенс угла подъёма (height / length)
  aligned: boolean;  // true, если объект заезжает с правильной стороны
}

export interface CarPhysicsStepOptions {
  /** Мягкий динамический множитель темпа (rubberbanding в одиночном режиме, clamp 0.92..1.08; по умолчанию 1.0). */
  paceMultiplier?: number;
}

export interface CarPhysicsEvents {
  wallHit: boolean;
  wallHitSpeed: number;
  wallHitPos?: Vec3;
  wallHitNormal?: Vec2;
  rampLaunch: boolean;
  crestLaunch?: boolean;       // отрыв от земли на вершине горки (task-21)
  landed: boolean;
  driftIntensity: number;      // 0..1
  bumpImpact?: number;         // 0..1 сила удара о кочку/яму (task-21)
  washboardIntensity?: number; // 0..1 интенсивность тряски на гребёнке для screenShake (task-21)
  jumped?: boolean;
  nitroActivated?: boolean;
  outOfJumpCharges?: boolean;
  outOfNitroCharges?: boolean;
}
```

### 4.4 Снаряды, пикапы и частицы

```ts
export type ProjectileKind = 'missile' | 'mine';

export interface Projectile {
  id: string;
  kind: ProjectileKind;
  ownerId: string;
  pos: Vec3;
  vel: Vec3;
  angle: number;
  radius: number;
  damage: number;
  ttl: number;             // оставшееся время жизни (сек)
  armDelay: number;        // задержка активации (для мин, чтобы не задеть владельца)
  active: boolean;
}

export interface Pickup {
  id: string;
  spawnId: string;
  kind: PickupKind;
  pos: Vec2;
  groundZ: number;         // высота полотна в точке спавна пикапа (task-21)
  radius: number;
  value: number;           // $500 для money или доля/очки HP для repair
  active: boolean;
  respawnOnLap: number;    // номер круга, на котором пикап снова станет активным
}

export type ParticleKind = 'smoke' | 'flame' | 'explosion' | 'spark' | 'skid';

export interface Particle {
  kind: ParticleKind;
  pos: Vec3;
  vel: Vec3;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}
```

### 4.5 Герои, профиль игрока и прогресс (`localStorage`)

```ts
export interface HeroDefinition {
  id: HeroId;
  name: string;
  homeworld: string;
  bonuses: {
    acceleration: number;  // +0 или +1
    topSpeed: number;
    cornering: number;
    jumping: number;
    armor: number;
  };
  accentColor: string;
}

export interface GarageUpgrades {
  engine: number;          // уровень 1..5
  tires: number;           // уровень 1..5
  suspension: number;      // уровень 1..5
  armor: number;           // уровень 1..5
}

export interface DivisionProgress {
  planetIndex: number;     // 0 = CHEM VI, 1 = DRAKONIS, 2 = NHO, 3 = INFERNO
  planetName: string;
  division: 'B' | 'A';
  racesRun: number;
  racesTotal: number;      // 4 уникальные трассы на каждой планете
  score: number;
  scoreNeeded: number;
}

export interface CareerStats {
  totalScore: number;
  totalMoneyEarned: number;
  totalKills: number;
  totalRaces: number;
  totalWins: number;
}

export interface PlayerProfile {
  version: number;
  heroId: HeroId;
  money: number;
  ownedCars: CarClassId[];
  activeCar: CarClassId;
  carColor: CarColorId;
  upgradesByCar: Record<CarClassId, GarageUpgrades>;
  ammoStock: CarAmmo;
  progress: DivisionProgress;
  careerStats: CareerStats;
  difficulty: DifficultyLevel; // 'easy' | 'normal' | 'hard' (по умолчанию 'normal', task-23)
  soundMuted: boolean;
}
```

### 4.6 Состояние игры и машина состояний

```ts
export type GameScreenState =
  | 'Title'
  | 'SelectHero'
  | 'Garage'
  | 'Leaderboard'
  | 'OnlineLobby'
  | 'Race'
  | 'RaceResults'
  | 'Victory';

export type VoiceEvent =
  | 'carnage'
  | 'lights-up'
  | 'mines'
  | 'last-lap'
  | 'ouch'
  | 'finish';

export interface AnnouncerMessage {
  text: string;
  subtext?: string;
  ttl: number;
  priority: number;
}

export interface RaceResultEntry {
  carId: string;
  name: string;
  isPlayer: boolean;
  rank: 1 | 2 | 3 | 4;
  prizeMoney: number;
  pickupMoney: number;
  killBonus: number;
  kills: number;
  scoreEarned: number;
  finishTime: number | null;
}

export interface RaceSessionState {
  track: Track;
  cars: Car[];
  projectiles: Projectile[];
  pickups: Pickup[];
  particles: Particle[];
  elapsedTime: number;
  countdownTimer: number;      // 3..2..1..GO перед стартом
  announcer: AnnouncerMessage | null;
  cameraPos: Vec2;
  cameraZ?: number;            // фиксированно 0 в гонке (камера никогда не прыгает по оси Z, task-26; поле оставлено опциональным для совместимости)
  screenShake: number;
  isPaused: boolean;
  finishDelayTimer: number | null; // таймер финишного замедления (0.8..1.2 с) перед открытием RaceResults
  results: RaceResultEntry[] | null;
}

export interface GameState {
  screen: GameScreenState;
  profile: PlayerProfile;
  auth?: AuthSession | null;
  race: RaceSessionState | null;
}
```

---

## 5. Контракты ключевых подсистем

- **`src/core/GameLoop.ts`, `StateMachine.ts`, `InputManager.ts`** (`DONE`, `task-01` + `task-04` + `task-10` + `task-12` + `task-14` + `task-25e` + `task-28`; уточнение D-Pad `TODO` в `task-28b`) — `GameLoop` (60 Гц с VSync-снаппингом `[14.5..18.8 мс] -> 1/60 с`, передачей субкадрового `interpolationAlpha` в `render(alpha)`, `try/catch/finally` с троттлингом логов и сбросом `accumulator`), `StateMachine` управляет переходами `Title → SelectHero → Garage / Leaderboard / OnlineLobby → Race → RaceResults / Victory → Garage / OnlineLobby` через зарегистрированные `ScreenHandler` (`onEnter`, `onExit`, `update`, `render`); `InputManager` обрабатывает клавиатуру (`justPressed`), колесо прокрутки (`getWheelDelta`), указатель/клики мыши и тача (`Pointer Events`) в логической сетке `960×540`, объединяет виртуальный сенсорный ввод (`setVirtualDriveState`, `triggerVirtualAction`, `clearVirtualControls`, чистые функции 4-стрелочного D-Pad `resolveDpadPointToDirections` и `mapDpadDirectionsToDriveState`) с клавиатурой в единый `ControlState` и автоматически отключает перехват хоткеев при фокусе в `<input>`/`<textarea>` (`isTextInputFocused()`).
- **`src/ui/TouchControlsOverlay.ts`** (`DONE` в `task-28`; доработка `TODO` в `task-28b`) — легковесный DOM/CSS-оверлей мобильного сенсорного Sega-геймпада поверх вьюпорта (нулевая нагрузка на CPU-растеризатор Canvas и независимость от `recreateCanvas()`): автоопределение сенсорных устройств (`(pointer: coarse)` / `pointerType === 'touch'`, override `?touch=1`/`?touch=0`), **слева** — блок из 4 круглых кнопок `A` (Ракета) / `B` (Мина) / `C` (Прыжок) / `D` (Нитро) в 2 ряда (2×2 с зеркальной дугой под левый большой палец, SVG-иконками и живыми счётчиками зарядов без лишних DOM-мутаций), **справа** — крестовина из 4 кнопок-стрелок (`▲ GAS`, `▼ BRK`, `◄`, `►`) под правый большой палец с единым мультитач-захватом (`Map<pointerId, point>` + `setPointerCapture`), скольжением пальца и диагональными секторами, служебная мини-панель (`AUTO GAS` с сохранением в `localStorage` под ключом `rrr_touch_settings_v1`, `NEXT TRACK`, `AUDIO`, `PAUSE`, `FULLSCREEN`), лёгкая вибрация `navigator.vibrate` (с безопасным fallback) и адаптивная раскладка Landscape (полупрозрачный оверлей по краям с `safe-area-inset`) / Portrait (игровая консоль под холстом без перекрытия трассы).
- **`src/core/GameData.ts`, `ProfileStorage.ts`, `AuthStorage.ts`, `ProfileSync.ts`, `StatCalculator.ts`** (`DONE`, `task-04` + `task-08` + `task-10` + `task-14` + `task-21` + `task-22` + `task-23`) — единые каталоги баланса (`HEROES`, `CAR_CATALOG` с ценами `$0 / $14k / $26k / $42k`, метаданными специализации по планетам `idealPlanetId`/`idealPlanetBadge`/`traitIcon`/`traitShortText` и перками `iceGripBonus`/`rampBoostMultiplier`/`hoverSmoothness`/`turnSpeedRetention`, `DIFFICULTY_CONFIG` для `easy`/`normal`/`hard`, `UPGRADE_CONFIG` с `bumpDamping` на `SPRINGS`, `AMMO_SHOP_CONFIG`, `RACE_PRIZE_TABLE`, `BASE_RACE_AMMO`), валидируемая персистентность `PlayerProfile` (включая `difficulty`, ключ `rrr_web_profile_v1`) и `AuthSession` (`rrr_web_auth_v1`) в `localStorage`, оркестратор `ProfileSync` (автологин через `GET /api/auth/me`, регистрация с переносом локального профиля, debounced `400 мс` и немедленная синхронизация `PUT /api/profile` с отказоустойчивым офлайн-fallback и сохранением `careerStats` при `NEW CAREER`), расчёт статов/боезапаса и применение наград (`calculatePlayerCarStats`, `calculateStartingAmmo`, `applyRaceResultsToProfile`).
- **`src/ui/TitleScreen.ts`, `HeroSelectScreen.ts`, `HeroPortraitRenderer.ts`, `AmmoIconRenderer.ts`, `GarageScreen.ts`, `NicknameModal.ts`, `LeaderboardScreen.ts`** (`DONE`, `task-04` + `task-08` + `task-10` + `task-11` + `task-12` + `task-14` + `task-15` + `task-17` + `task-18` + `task-22` + `task-23` + `task-25c` + `task-25d`) — экраны карьеры и мета-прогресса: титульник (`CONTINUE CAREER`, `NEW CAREER`, `ONLINE RACE`, `TOP RACERS`, переключатель сложности `EASY / NORMAL / HARD` с подписью `+25% $ & SCORE`, бейдж пилота с `ONLINE`/`OFFLINE` и `SIGN IN`), выбор из 4 пилотов с дублированием переключателя сложности, индустриальный гараж с offscreen-кэшем статического фона (`willReadFrequently: true`), полностью без `ctx.clip()` и `ctx.shadowBlur`, лёгкими 2-слойными динамическими заклёпками, кэшированными иконками `AmmoIconRenderer` (`48×48`, `willReadFrequently: true`, `invalidateAmmoIconCache()`) и статическими основами портретов `HeroPortraitRenderer` (`120×120`, `willReadFrequently: true`, `invalidateHeroPortraitCache()`), 3D-витриной `'showcase'`, цветными бейджами специализации `IDEAL FOR: <PLANET>` с процедурными мини-иконками и подсветкой `★ RECOMMENDED` для текущей планеты, кнопками `TOP RACERS`/`ONLINE RACE` и режимом возврата в онлайн-комнату (`RETURN TO ROOM XXXX` / `BACK TO LOBBY`), ретро-оверлей ввода никнейма `NicknameModal` (`3–16` симв., `PLAY` / `PLAY OFFLINE`, поддержка заголовка инвайта `?room=XXXX`) и Canvas-экран `LeaderboardScreen` (топ-20 по `SCORE`/`WINS`/`KILLS`/`PLANET`, постраничный вывод 1–10 / 11–20, подсветка Топ-3 и текущего игрока, закреплённая строка `YOUR POSITION` при месте `> 20`, `REFRESH` и `BACK`).
- **`src/core/ChampionshipManager.ts`, `src/ui/RaceResultsScreen.ts`, `src/ui/VictoryScreen.ts`** (`DONE`, `task-05` + `task-08` + `task-10` + `task-11` + `task-12` + `task-16` + `task-22` + `task-23`) — 4 этапа чемпионата (`CHEM VI → DRAKONIS → NHO → INFERNO`, по `4` уникальные трассы на планете = `16` гонок), последовательный выбор трасс `1 → 4`, масштабирование `BotAIConfig.difficulty` через `PlanetConfig.botSkill`, подведение итогов серии строго по завершении 4-й гонки с рекомендацией идеального класса техники в баннере разблокировки новой планеты, `RaceResultsScreen` (для карьеры с баннером перехода/повтора и бейджем `HARD BONUS: +25% $ & SCORE`, а также для онлайн-заездов с блоком `ONLINE REWARDS ADDED TO LEADERBOARD` и кнопками `RETURN TO LOBBY` / `BACK TO GARAGE`) и финальный экран `VictoryScreen`.
- **`src/physics/carPhysics.ts`, `carCollisions.ts`, `combatSim.ts`, `pickupSim.ts`** (`DONE`, `task-01` + `task-02` + `task-03` + `task-07` + `task-10` + `task-16` + `task-21` + `task-21b` + `task-21c` + `task-22` + `task-23` + `task-24` + `task-27`) — полностью чистая DOM/Canvas/Audio-free симуляция, переиспользуемая напрямую клиентом и сервером: 2.5D-физика движения `stepCarPhysics(car, controls, track, dt, stepOptions?)` (дрифт, планетарный `gripMultiplier` + гусеничная компенсация льда `iceGripBonus`, пологие уклоны `groundSlope`, передача `currentZ` в `projectPointOnTrack` для безошибочного разделения уровней на мостах Figure-8, устойчивое прижатие на съездах моста `GROUND_SNAP_MAX_DROP = 14.0`, мягкая физика кочек `bumps`/`washboard` без подброса в воздух и без авто-вылетов на гребнях — только мягкое гашение скорости с компенсацией `SPRINGS` `bumpDamping`/`hoverSmoothness`, уменьшенное визуальное смещение `0.45×`, потеря сцепления `<= 0.10` и плавный микро-тангаж `0.22×`, усиление трамплинов `rampBoostMultiplier`, сохранение скорости в дуге `turnSpeedRetention`, мягкий `paceMultiplier` для одиночного rubberbanding, отбойники, `pitch`, прыжки, нитро), столкновения машин по массе `resolveCarCollisions` (`CAR_VERTICAL_CLEARANCE = 22` — машины на мосту и под мостом не сталкиваются), боевая симуляция `combatSim.ts` (ракеты и мины с проверкой `Z`-клиренса на мостах и обновлением `car.trackSegmentIndex` при респавне) и симуляция пикапов `pickupSim.ts` (с `pickup.groundZ` и проверкой `Z`).
- **`src/entities/CarDamage.ts`, `ProjectileSystem.ts`, `PickupSystem.ts`, `ParticleSystem.ts`** (`DONE`, `task-02` + `task-07` + `task-12` + `task-16` + `task-18` + `task-21` + `task-25` + `task-25d` + `task-26`) — клиентские обёртки и рендер боевой подсистемы (делегируют расчёты `combatSim.ts` и `pickupSim.ts`, добавляя локальный спавн частиц, единую дистанционную систему `screenShake` в `CarDamage.ts` — `applyDistanceScreenShake`, `computeWallHitShake`, `decayScreenShake`, потолок `11 px`, затухание `28 ед/с`, дистанция `160..520`, порог стены `WALL_SHAKE_THRESHOLD = 175`, viewport culling следов шин/частиц/пикапов/снарядов, рендер пикапов на высоте `pickup.groundZ` с offscreen-спрайтами свечения `64×64` на `{ willReadFrequently: true }` + `invalidatePickupGlowCache()` и `ParticleSystem.ts` с жёстким лимитом `140` частиц O(1), без `shadowBlur`, градиентов и `save/restore` в горячем цикле).
- **`src/entities/CarFactory.ts`, `carMeshPrimitives.ts`, `CarRenderer.ts`** (`DONE`, `task-01` + `task-02` + `task-03` + `task-07` + `task-10` + `task-11` + `task-12` + `task-18` + `task-21` + `task-21c` + `task-22` + `task-23` + `task-23c` + `task-25d` + `task-25e`) — все 4 класса машин (`dirt_devil`, `marauder`, `battle_trak`, `air_blade`), единый источник базовых статов из `CAR_CATALOG`, 5 палитр (`CAR_COLOR_PALETTES`), инициализация стартовой высоты `groundZ` и `trackSegmentIndex`, карьерная прогрессия классов и апгрейдов ИИ-ботов по планете, номеру гонки и `DifficultyLevel`, `getCarExhaustLocalPorts`, библиотека 3D-примитивов `carMeshPrimitives.ts` (адаптивные 3D-цилиндры колёс, backface culling по `CAM_DIR = (1, 1, 1)` и 4-ступенчатое направленное освещение), спрайт-кэш `CarSpriteCache` (`48` углов × `3` тангажа, `128×128`, `willReadFrequently: true`, LRU `24` пакета) для гоночного режима `'race'` (при живом 3D `'showcase'` в Гараже/Победе), viewport culling, дульные вспышки, offscreen-спрайт антиграв-свечения (`willReadFrequently: true`, `invalidateCarRendererCache()`), тени строго на `car.groundZ`.
- **`src/entities/botAI.ts`** (`DONE`, `task-03` + `task-19` + `task-21c` + `task-23` + `task-23b` + `task-24`) — `BotAIController` с настройкой `BotAIConfig` (`difficulty`, `preset: 'easy' | 'normal' | 'hard'`, `enableRubberbanding`) вычисляет `ControlState` и `computeRubberbandScale(car, race)`: `O(1)`-проекция через `car.trackSegmentIndex` и `car.pos.z` (безопасна на перекрёстке Figure-8), дистанционный `lookAhead` и пиковая кривизна для уверенного прохождения поворотов, прогресс-детектор застревания, боевое поведение с масштабированием агрессии ракет и активным минированием лидера, объезд/перепрыгивание мин спереди (с учётом `Z`-уровня); переиспользуется сервером (без rubberbanding) для автозаполнения слотов в онлайн-комнатах.
- **`src/core/RaceProgress.ts`, `src/core/Announcer.ts`** (`DONE`, `task-03` + `task-06` + `task-10` + `task-23` + `task-24`) — геометрически точная детекция пересечения створа чекпоинтов и стартово-финишной линии (`didCrossCheckpointGate`), последовательный подсчёт кругов (`1..totalLaps`), монотонный `raceProgress` (с передачей `currentZ` на восьмёрках), ранжирование `1ST–4TH`, фаза финишного замедления `finishDelayTimer`, формирование `RaceResultEntry[]` с опциональным `rewardMultiplier` (`+25%` к `prizeMoney` и `scoreEarned` на `HARD` в одиночке) и приоритетная очередь фраз комментатора `Announcer`.
- **`src/ui/RaceHudRenderer.ts`** (`DONE`, `task-03` + `task-09` + `task-16` + `task-25` + `task-25d`) — гоночный HUD (`960×540`): кэшированная на offscreen-холсте (`willReadFrequently: true`) изометрическая миникарта с 4 точками машин, 4 иконки спецсредств с зарядами, `LAPS X/4` и полоски HP/ARMOR, строка комментатора, золотые бейджи `1ST–4TH` (с никнеймами игроков в онлайн-режиме), отсчёт `3-2-1-GO!`, тост названия трека `♪ TRACK: <TITLE>`, кнопка `AUDIO: ON/OFF [M]`, а также онлайн-расширения (`ONLINE | XXms`, баннер ожидания финиша `FINISHED — WAITING FOR RACERS...`, оверлей выхода `LEAVE ONLINE RACE?`).
- **`src/tracks/trackGeometry.ts`** (`DONE`, `task-01` + `task-02b` + `task-19` + `task-20` + `task-21` + `task-21b` + `task-21c` + `task-24` + `task-27`) — предоставляет быстрые геометрические запросы к трассе:
  - `computeTrackSignedArea(centerline): number` и `isTrackClockwise(centerline): boolean` — проверка ориентации замкнутого контура по формуле шнурков (строго CW для 12 обычных колец; на 4 восьмёрках Figure-8 `hasOverpass: true` одна петля CW, вторая CCW).
  - `projectPointOnTrack(pos, track, options?): TrackProjection` — `O(1)` локальный поиск по `hintSegmentIndex` (окно `±18` сегментов с безопасным fallback на полный проход и 3D-приоритетом по `currentZ` для мостов Figure-8), `C1`-гладкая кубическая интерполяция Эрмита высоты `groundZ` и продольного уклона `groundSlope`, расстояние до края, нормаль возврата внутрь трассы и `normalizedProgress` (`0..1`).
  - `sampleRampAt(pos, track, headingAngle?): RampSample | null` — определяет нахождение на трамплине, его высоту, уклон и совпадение направления заезда.
  - `buildTrackRibbon(centerline): TrackRibbonNode[]` — строит замкнутую ленту полотна (левую/правую кромки и сглаженные нормали) без разрывов на стыке сегментов.
  - `segmentsIntersect2D(a1, a2, b1, b2): boolean` и `analyzeTrackRibbonGeometry(centerline, barrierOffset = TRACK_BARRIER_OFFSET, options?): TrackRibbonMetrics` — чистый геометрический анализ сжатия/заломов кромок, локального радиуса кривизны (`R / halfWidth`) и самопересечений внешнего контура левого/правого отбойников (`TRACK_BARRIER_OFFSET = 12`) с поддержкой `minVerticalClearance` на мостах Figure-8.
  - `RampLateralZone`, `TrackDiversityMetrics` и `analyzeTrackDiversityMetrics(track): TrackDiversityMetrics` — чистый расчёт длины круга, стартового угла, суммарных правых/левых поворотов, соотношения сторон, зон поперечного смещения трамплинов (`left` / `center` / `right`), прямолинейности прямого окна трамплина `rampMaxStraightTurnDeg` (`-4..+10` сегментов), запаса 4 углов и 3 точек баллистической зоны приземления (`120 / 180 / 240` ед. вперёд с `hintSegmentIndex`/`currentZ`) до борта, а также проверка непересечения расширенных прямоугольников трамплинов через 2D SAT.
- **`src/tracks/planets.ts`, `trackCatalog.ts`, `chemViTracks.ts`, `draconisTracks.ts`, `TrackRenderer.ts`** (`DONE`, `task-01` + `task-02b` + `task-05` + `task-10` + `task-12` + `task-18` + `task-19` + `task-20` + `task-21` + `task-21b` + `task-21c` + `task-24` + `task-25` + `task-25b` + `task-25c` + `task-25d` + `task-27`) — конфигурации 4 планет (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO`), генератор `buildCircuitTrack` на центрипетальном Catmull-Rom сплайне (`SPLINE_SUBDIVISIONS = 14`) с C1-гладкими 3D-профилями рельефа `ElevationFeature`, 3-проходным циклическим сглаживателем `smoothTrackElevations` (6+ сегментов) с защитой стартовой зоны и мостов/нижнего проезда Figure-8, каталог из 16 уникальных трасс (по `1–2` крупных трамплина строго на прямых `<= 16°` с зоной приземления `>= 28` до `240` ед. и `|groundSlope| <= 0.08`; 12 обычных колец с пологим рельефом `22..56` ед. / `|groundSlope| <= 0.18`; 4 трассы-восьмёрки `chem-vi-4`, `draconis-3`, `nho-4`, `inferno-3` с мостами `deckZ = 90..100`, просветом `>= 72`, уклонами заездов `<= 0.26` и внемостовыми `<= 0.18`) с расширенным валидатором `validateAllCatalogTracks` (`0` ошибок) и высокопроизводительный батчированный рендер `TrackRenderer` (сегментный frustum culling, смягчённая светотень `asphaltByShade` `0.84×..1.16×` и `barrierTopByShade` `0.88×..1.12×`, `CREASE_SLOPE_DELTA = 0.14`, 2-слойная отрисовка моста поверх нижних машин/частиц, предвычисленная тень моста без `ctx.clip()`, плоские `Float32Array`-буферы, offscreen-спрайты колонны-опоры и свечения пропсов на `{ willReadFrequently: true }`, `invalidateCache()` при `contextrestored`).
- **`src/audio/AudioEngine.ts`, `SfxSynth.ts`, `RockMusicSequencer.ts`, `MusicPlayer.ts`, `VoicePlayer.ts`** (`DONE`, `task-05` + `task-09` + `task-18`) — фасад гибридной аудиосистемы с ленивой разблокировкой по первому жесту (фильтрация `event.repeat` и ранний выход в `unlock()` при активном `AudioContext` и отсутствии `pendingPlay`), `DynamicsCompressorNode`, `masterGain <= 0.35`, паузой/Mute/`visibilitychange` и безопасным no-op режимом:
  - `SfxSynth.ts` — процедурный синтез мотора (с троттлингом `updateEngine` до ~20 Гц и `cancelScheduledValues`), оружия, взрывов, прыжков, нитро, пикапов и UI;
  - `RockMusicSequencer.ts` — 16-битный процедурный рок-секвенсор (136 BPM) с постоянной переиспользуемой гитарной шиной (`WaveShaperNode` + `BiquadFilterNode`) и автоотключением отработавших узлов (`onended` `.disconnect()`) для экранов `Garage` / `RaceResults` / `Victory` и fallback для `Race`, если MP3 недоступны;
  - `MusicPlayer.ts` — плеер гоночного MP3-плейлиста (`public/audio/music/` через `import.meta.env.BASE_URL`, `hasPendingPlay()`), автопереход по `ended`, ручное переключение (`nextTrack()`), пауза/резюм и плавный `ducking` (`-30%`) при репликах комментатора;
  - `VoicePlayer.ts` — озвучка комментатора Ларри (`playVoice(event: VoiceEvent)` из `public/audio/voice/`) с приоритетами, защитой от наложения и cooldowns.
- **`src/types/multiplayer.ts`, `server/src/*`** (`DONE`, `task-13` + `task-15` + `task-16` + `task-21` + `task-22` + `task-23` + `task-24` + `task-25c`) — общие DOM-free сетевые контракты и изолированный Node.js-бэкенд:
  - HTTP API и БД (`task-13`, `task-23`): `config.ts`, `validation/profileValidation.ts` (включая `sanitizeDifficulty`), `PlayerRepository` (`MySqlRepository` на `mysql2/promise` с авто-DDL, идемпотентной миграцией колонки `difficulty` и транзакционным `recordOnlineRaceResults` + `MemoryRepository`), `http/router.ts` (`/api/health`, `/api/auth/register`, `/api/auth/me`, `/api/profile`, `/api/leaderboard`), `jsonUtils.ts` (`32 KB`), `rateLimit.ts` (`60 req/min`);
  - WebSocket и комнаты (`task-15`, `task-22`, `task-25c`): `ws/WsServer.ts` (`/ws`, `maxPayload: 16 KB`, авторизация по `token` за 10 с, heartbeat `ping/pong` 25 с, rate limit `120 msg/sec`), `rooms/RoomManager.ts` (коды из 4 однозначных символов, `MAX_ROOMS = 50`, janitor 30 с / TTL 30 мин), `rooms/Room.ts` (4 слота, смена хоста, выбор из 16 трасс, автозаполнение `BotAI` с пробросом всех перков `CarStats`);
  - авторитетная гонка (`task-16`, `task-21c`, `task-24`, `task-25c`, `task-27`): `game/RoomRaceEngine.ts` (фиксированный цикл 60 Гц поверх обновлённых `src/physics/*` и `src/tracks/*` с `O(1)`-проекцией, пологим рельефом, мягкими кочками и поддержкой Figure-8, защёлка одиночных команд `input` и возврат `lastInputSeq` в `CarSnapshot` для Client-Side Prediction, подмена отключившихся игроков `BotAI`, рассылка `race_snapshot` 20 Гц + `race_events`, 15-секундный таймер финиша, транзакционная запись наград и `race_history` в MySQL).
- **`src/net/ApiClient.ts`, `WsClient.ts`, `OnlineRaceController.ts`, `src/ui/OnlineLobbyScreen.ts`** (`DONE`, `task-14` + `task-15` + `task-16` + `task-17` + `task-18` + `task-21c` + `task-25b` + `task-25c` + `task-25e` + `task-26`) — клиентский сетевой стек и онлайн-лобби: типизированные HTTP (`./api/`) и WebSocket (`./ws`) клиенты с автологином и измерением `pingMs`, экран `OnlineLobbyScreen` (`CREATE ROOM`, `JOIN BY CODE`, `COPY INVITE LINK` с `?room=XXXX`, выбор трассы хостом, статусы `READY`, автозаполнение ботами, переход в `GarageScreen` без выхода из комнаты) и контроллер `OnlineRaceController`:
  - **Client-Side Prediction + Server Reconciliation (`task-25c`, `task-25e`)** для машины игрока: локальный `stepCarPhysics` на 60 Гц (отклик управления `0 мс`), очередь неподтверждённых вводов `pendingInputs`, сверка по `lastInputSeq` при приходе снапшота с мягкой подтяжкой, откалиброванной под пинг `80–150 мс` (`RECONCILE_SOFT_DIST = 7.5`, `RECONCILE_BLEND_FACTOR = 0.16..0.28`, сдвиг `prevLocalPos` без рывка субкадрового `alpha`);
  - **Интерполяция 3 соперников и единый `screenShake` (`task-25b`, `task-26`)**: расчёт в `interpolateForRender(nowMs, alpha)` строго по `snapshot.serverTime` с плавным EMA-смещением часов `clockOffsetMs`, буфером `INTERP_DELAY_MS = 100 мс` / `MAX_SNAPSHOT_BUFFER = 12`, сглаживанием переходов интерполяция↔экстраполяция (`visualOffset`), проекцией `groundZ` с защитой от перескока уровня на мостах Figure-8, нулевыми покадровыми аллокациями, отправкой `input` edge + 30 Гц, локальными частицами, SFX, репликами Ларри и синхронизированными с одиночкой правилами `screenShake` (`applyDistanceScreenShake`, `WALL_SHAKE_THRESHOLD = 175`, `0` тряски от `car_collision` и закадровых взрывов ботов).

---

## 6. Развёртывание (Production)

Проект развёрнут и работает на сервере `n8robot.ru` как статический SPA/Canvas-бандл под подпутём `/rock_race/` + лёгкий Node.js-бэкенд (HTTP API + WebSocket) под управлением `pm2` с базой данных MySQL 8.0:

| Параметр | Значение |
|---|---|
| Публичный URL | `https://n8robot.ru/rock_race/` |
| HTTP API (прокси Nginx) | `https://n8robot.ru/rock_race/api/*` → `http://127.0.0.1:3001/api/*` *(развёрнуто и проверено: `/api/health` → `{"ok":true,"db":"mysql","rooms":0}`)* |
| WebSocket (прокси Nginx) | `wss://n8robot.ru/rock_race/ws` → `http://127.0.0.1:3001/ws` *(реализовано в `task-15`/`task-16`, `WsServer` + `RoomRaceEngine`)* |
| Сервер (SSH) | `user2@82.202.141.21` (владелец каталога `user2:user2`) |
| Директория репозитория | `/var/www/html/rock_race` |
| Раздаваемая статика | `/var/www/html/rock_race/dist/` |
| Процесс бэкенда | `pm2` (`rock-race-server`, `server/dist/index.js`, порт `127.0.0.1:3001`, 1 инстанс, `max_memory_restart: 300M`) |
| База данных | Существующий MySQL 8.0.44: БД `rock_race` (`utf8mb4_unicode_ci`) и выделенный пользователь `rock_race` (управление через phpMyAdmin) |
| Конфигурация Nginx | `/etc/nginx/sites-enabled/n8n` (блоки из `server/deploy/nginx-rock-race.conf`) |

### Архитектурные инварианты деплоя
1. **Относительный `base: './'` в `vite.config.ts` и trailing slash в Nginx:** правило `location = /rock_race { return 301 /rock_race/; }` гарантирует завершающий слэш в URL. Благодаря этому все относительные пути бандла, медиафайлов (`${import.meta.env.BASE_URL}audio/...`), HTTP API (`./api/...`) и WebSocket (`./ws`) разрешаются строго внутри `/rock_race/` и одинаково работают как на локальном Vite dev-сервере, так и на `https://n8robot.ru/rock_race/`.
2. **Изоляция медиафайлов и секретов от Git:** `public/audio/*` и `server/.env` находятся в `.gitignore`. Учётные данные MySQL задаются строго через `server/.env` (отдельный пользователь `rock_race` с правами только на БД `rock_race`; для MySQL 8 `caching_sha2_password` без TLS по `127.0.0.1` используется `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true`).
3. **Отказоустойчивость аудио и офлайн-режим:** при отсутствии медиафайлов клиент переключается на встроенный `RockMusicSequencer` и Web Audio SFX; при временной недоступности бэкенда карьера продолжает работать локально через `localStorage` без блокировки игры.

---

## 7. Серверная архитектура, БД MySQL и сетевой протокол

### 7.1 Выбор СУБД: MySQL 8.0 (`mysql2/promise`) vs SQLite

На сервере `n8robot.ru` уже постоянно работает **MySQL Community Server 8.0.44** (в Docker-контейнере с веб-интерфейсом **phpMyAdmin 5.2.3**, где уже размещены соседние проекты `block_puzzle` и `foodai`). Поэтому в качестве основной продакшн-СУБД выбрана **MySQL 8.0** через драйвер `mysql2/promise`:

- **Нулевые накладные расходы по RAM:** демон MySQL уже запущен; отдельный движок не нужен.
- **Отсутствие нативной компиляции (`node-gyp`):** `mysql2` написан на чистом JS (в отличие от `better-sqlite3`, требующего C++-компилятор на сервере и ломающегося при смене ABI Node.js).
- **Готовая админ-панель phpMyAdmin:** мгновенный просмотр рейтинга, профилей, истории заездов, модерация никнеймов и резервные копии SQL.
- **Корректная конкурентность:** пул соединений и строчные блокировки InnoDB исключают ошибки блокировки файла при одновременном сохранении нескольких профилей и финише нескольких онлайн-комнат.
- **Удобство локальной разработки:** слой БД скрыт за интерфейсом `PlayerRepository` (`MySqlRepository` по умолчанию при `DB_DRIVER=mysql` и лёгкий `MemoryRepository` при `DB_DRIVER=memory` для автономного локального запуска без установки MySQL на Windows).

> **Сетевой нюанс Docker на VPS:** контейнер `mysql:3306` работает в Docker-сети (на скриншоте `172.18.0.3`). Перед запуском `pm2` на хосте проверяется, проброшен ли порт `3306` на `127.0.0.1:3306` (или указывается IP контейнера / проброшенный порт в `server/.env` через `DB_HOST` и `DB_PORT`).

### 7.2 Схема базы данных MySQL (`server/sql/schema.sql`)

Кодировка БД: `CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` (InnoDB). При использовании `utf8mb4_unicode_ci` уникальный индекс по `nickname` автоматически регистронезависим (`Racer` и `racer` считаются одним именем).

```sql
CREATE DATABASE IF NOT EXISTS rock_race
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE rock_race;

CREATE TABLE IF NOT EXISTS players (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nickname           VARCHAR(16) NOT NULL,
  token              CHAR(64) NOT NULL,
  hero_id            VARCHAR(24) NOT NULL DEFAULT 'jake',
  money              INT UNSIGNED NOT NULL DEFAULT 0,
  active_car         VARCHAR(24) NOT NULL DEFAULT 'dirt_devil',
  car_color          VARCHAR(16) NOT NULL DEFAULT 'red',
  owned_cars_json    JSON NOT NULL,
  upgrades_json      JSON NOT NULL,
  ammo_json          JSON NOT NULL,
  planet_index       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  division           CHAR(1) NOT NULL DEFAULT 'B',
  races_run          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  score              INT UNSIGNED NOT NULL DEFAULT 0,
  total_score        INT UNSIGNED NOT NULL DEFAULT 0,
  total_money_earned INT UNSIGNED NOT NULL DEFAULT 0,
  total_races        INT UNSIGNED NOT NULL DEFAULT 0,
  total_wins         INT UNSIGNED NOT NULL DEFAULT 0,
  total_kills        INT UNSIGNED NOT NULL DEFAULT 0,
  sound_muted        TINYINT(1) NOT NULL DEFAULT 0,
  created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_players_nickname (nickname),
  UNIQUE KEY uq_players_token (token),
  INDEX idx_players_leaderboard (total_score DESC, total_wins DESC, total_kills DESC, id ASC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS race_history (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_code      VARCHAR(8) NULL,
  mode           ENUM('single', 'online') NOT NULL DEFAULT 'online',
  track_id       VARCHAR(32) NOT NULL,
  planet_index   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  player_id      INT UNSIGNED NOT NULL,
  rank_pos       TINYINT UNSIGNED NOT NULL,
  score_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  money_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  kills          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  finish_time_ms INT UNSIGNED NULL,
  finished_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_race_history_player
    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  INDEX idx_race_history_player (player_id, finished_at DESC),
  INDEX idx_race_history_finished (finished_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

> **Почему в таблице `players` разделены `score` и `total_score`:** `score` хранит очки текущей 4-гоночной серии на планете (`profile.progress.score`, которые обнуляются при переходе на следующую планету), а `total_score` хранит накопительный карьерный и онлайн-рейтинг (`profile.careerStats.totalScore`), по которому строится таблица лидеров `TOP RACERS`.

### 7.3 HTTP REST API (`/api/*`)

Авторизация передаётся в заголовке `Authorization: Bearer <64-hex-token>`. Ограничение размера тела запроса — `<= 32 KB`, in-memory rate limit по IP — `60 req/min`.

| Метод и путь | Авторизация | Назначение |
|---|---|---|
| `GET /api/health` | — | Проверка работоспособности сервера, статуса БД (`mysql`/`memory`), числа активных комнат и `uptimeSec`. |
| `POST /api/auth/register` | — | Создание игрока по `nickname` (`3–16` символов, `/^[A-Za-zА-Яа-яЁё0-9 _-]{3,16}$/`), опциональный перенос локального `initialProfile`. Возвращает `{ playerId, nickname, token, profile }` (`201`) либо `409 NICKNAME_TAKEN`. |
| `GET /api/auth/me` | Bearer | Автологин по сохранённому токену. Возвращает `{ playerId, nickname, profile, rank }` или `401`. |
| `PUT /api/profile` | Bearer | Валидируемое сохранение `PlayerProfile` (покупки в гараже, выбор героя/машины/цвета, итоги одиночных гонок). Возвращает `{ ok: true, profile, updatedAt }`. |
| `GET /api/leaderboard?limit=20` | Optional Bearer | Топ-20 игроков (`limit` ограничивается `1..50`) по `(total_score DESC, total_wins DESC, total_kills DESC, id ASC)` + строка текущего игрока (`currentPlayer`) с его глобальным местом, даже если он вне топ-20. |

### 7.4 Общие сетевые TypeScript-контракты (`src/types/multiplayer.ts`)

Все типы ниже размещаются в `src/types/multiplayer.ts` и реэкспортируются из `src/types/index.ts`. Они не зависят от DOM/Node и используются одновременно клиентом (`src/net/`, `src/ui/`) и сервером (`server/src/`).

```ts
export interface AuthSession {
  playerId: number;
  nickname: string;
  token: string;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: number;
  nickname: string;
  heroId: HeroId;
  activeCar: CarClassId;
  score: number;       // total_score
  wins: number;        // total_wins
  kills: number;       // total_kills
  planetIndex: number; // 0..3
  planetName: string;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  currentPlayer: LeaderboardEntry | null;
  totalPlayers: number;
}

export type RoomPhase = 'waiting' | 'countdown' | 'racing' | 'finished';

export interface RoomSlotSnapshot {
  slotIndex: 0 | 1 | 2 | 3;
  kind: 'human' | 'bot' | 'empty';
  playerId: number | null;
  nickname: string;
  heroId: HeroId;
  activeCar: CarClassId;
  carColor: CarColorId;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
}

export interface RoomSnapshot {
  code: string;               // 4 символа, например 'R7K2'
  phase: RoomPhase;
  hostPlayerId: number;
  planetIndex: 0 | 1 | 2 | 3;
  trackIndex: 0 | 1 | 2 | 3;
  trackId: string;
  trackName: string;
  slots: [RoomSlotSnapshot, RoomSlotSnapshot, RoomSlotSnapshot, RoomSlotSnapshot];
}

export interface OnlineRaceInit {
  roomCode: string;
  planetIndex: 0 | 1 | 2 | 3;
  trackIndex: 0 | 1 | 2 | 3;
  trackId: string;
  localCarId: string;
  cars: Array<{
    id: string;
    playerId: number | null;
    name: string;
    isBot: boolean;
    heroId: HeroId;
    classId: CarClassId;
    color: CarColorId;
    maxHp: number;
    stats: CarStats;
  }>;
}

export interface CarSnapshot {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  angle: number;
  pitch: number;
  groundZ: number;
  isAirborne: boolean;
  hp: number;
  nitroTimer: number;
  fireCooldown: number;
  invulnerableTimer: number;
  respawnTimer: number;
  isDestroyed: boolean;
  lap: number;
  nextCheckpointIndex: number;
  rank: 1 | 2 | 3 | 4;
  finished: boolean;
  finishTime: number | null;
  kills: number;
  moneyCollected: number;
  ammo: CarAmmo;
  lastInputSeq?: number; // последний обработанный сервером seq ввода для Client-Side Prediction (task-25c)
}

export interface ProjectileSnapshot {
  id: string;
  kind: ProjectileKind;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  angle: number;
  armDelay: number;
  ttl: number;
}

export interface RaceSnapshot {
  tick: number;
  serverTime: number;
  elapsedTime: number;
  countdownTimer: number;
  finishGraceTimer: number | null;
  cars: CarSnapshot[];
  projectiles: ProjectileSnapshot[];
  pickupStates: boolean[];
}

export type OnlineRaceEvent =
  | { kind: 'countdown_tick'; digit: 3 | 2 | 1 | 0 }
  | { kind: 'car_fired_missile'; carId: string }
  | { kind: 'car_dropped_mine'; carId: string }
  | { kind: 'car_nitro'; carId: string }
  | { kind: 'car_jump'; carId: string; isRamp: boolean }
  | { kind: 'wall_hit'; carId: string; speed: number; pos: Vec3; normal: Vec2; destroyed: boolean; damage: number }
  | { kind: 'car_collision'; carAId: string; carBId: string; impactSpeed: number; pos: Vec3; normal: Vec2 }
  | { kind: 'projectile_hit'; projKind: ProjectileKind; attackerCarId: string; targetCarId?: string; pos: Vec3; targetDestroyed: boolean }
  | { kind: 'pickup_collected'; carId: string; pickupKind: PickupKind; pos: Vec2; groundZ: number }
  | { kind: 'lap_completed'; carId: string; newLap: number; isFinalLap: boolean }
  | { kind: 'car_finished'; carId: string; rank: 1 | 2 | 3 | 4; finishTime: number }
  | { kind: 'car_respawned'; carId: string }
  | { kind: 'lead_changed'; carId: string; name: string };

export interface OnlineRaceResultEntry extends RaceResultEntry {
  playerId: number | null;
  isBot: boolean;
  classId: CarClassId;
}

export type WsErrorCode =
  | 'UNAUTHORIZED'
  | 'INVALID_MESSAGE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_IN_RACE'
  | 'NOT_HOST'
  | 'NOT_ALL_READY'
  | 'MAX_ROOMS_REACHED'
  | 'RATE_LIMITED';

export type ClientWsMessage =
  | { type: 'auth'; token: string }
  | { type: 'create_room'; planetIndex?: number; trackIndex?: number }
  | { type: 'join_room'; roomCode: string }
  | { type: 'leave_room' }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'select_track'; planetIndex: number; trackIndex: number }
  | { type: 'sync_loadout'; heroId: HeroId; activeCar: CarClassId; carColor: CarColorId }
  | { type: 'start_race' }
  | { type: 'return_to_lobby' }
  | { type: 'input'; seq: number; controls: ControlState }
  | { type: 'ping'; clientTime: number };

export type ServerWsMessage =
  | { type: 'auth_ok'; playerId: number; nickname: string }
  | { type: 'error'; code: WsErrorCode; message: string }
  | { type: 'room_state'; room: RoomSnapshot }
  | { type: 'race_start'; init: OnlineRaceInit }
  | { type: 'race_snapshot'; snapshot: RaceSnapshot }
  | { type: 'race_events'; events: OnlineRaceEvent[] }
  | { type: 'race_finished'; results: OnlineRaceResultEntry[]; updatedProfile?: PlayerProfile }
  | { type: 'pong'; clientTime: number; serverTime: number };
```

### 7.5 Сетевая модель авторитетного сервера и клиентской интерполяции

```mermaid
sequenceDiagram
    participant C1 as Клиент 1 (Хост)
    participant S as Node.js Сервер (WS + 60 Гц Sim)
    participant C2 as Клиент 2
    participant DB as MySQL 8.0

    C1->>S: auth(token) -> create_room()
    S-->>C1: room_state(code="R7K2")
    C2->>S: auth(token) -> join_room("R7K2") -> set_ready(true)
    S-->>C1: room_state (2 игрока + 2 слота под ботов)
    S-->>C2: room_state (2 игрока + 2 слота под ботов)
    C1->>S: start_race()
    S-->>C1: race_start(4 машины: 2 игрока + 2 BotAI)
    S-->>C2: race_start(4 машины: 2 игрока + 2 BotAI)
    loop Гонка: сервер 60 Гц, снапшоты 20 Гц
        C1->>S: input(ControlState, seq) [edge + 20 Гц]
        C2->>S: input(ControlState, seq) [edge + 20 Гц]
        S-->>C1: race_snapshot (20 Гц) + race_events
        S-->>C2: race_snapshot (20 Гц) + race_events
    end
    S->>DB: Транзакция: обновить players + вставить race_history
    S-->>C1: race_finished(results, updatedProfile)
    S-->>C2: race_finished(results, updatedProfile)
```

**Ключевые архитектурные гарантии мультиплеера:**
1. **Единая физика без дублирования:** сервер напрямую вызывает `stepCarPhysics`, `resolveCarCollisions`, `updateRaceProgress`, `BotAIController` и извлечённые DOM-free модули `src/physics/combatSim.ts` + `src/physics/pickupSim.ts` (используемые также одиночным режимом).
2. **Надёжная обработка одиночных действий (`fireMissile`, `dropMine`, `useNitro`, `jump`):** клиент защёлкивает (latch) одиночное нажатие до отправки очередного `input`-пакета и отправляет пакет немедленно; сервер хранит непрерывные кнопки (`accelerate`, `brake`, `turnLeft`, `turnRight`) как состояние, а одиночные команды — в одноразовом буфере, который потребляется ровно на одном тике 60 Гц (исключаются как пропуски, так и двойные выстрелы).
3. **Компактность трафика:** числа в `CarSnapshot`/`ProjectileSnapshot` округляются (`pos`/`vel` до `0.1`, углы до `0.001`), пикапы передаются битовым массивом `pickupStates: boolean[]`, частицы не симулируются на сервере и не передаются по сети (генерируются локально клиентом из `race_snapshot` и `race_events`).
4. **Client-Side Prediction и плавная интерполяция соперников (`task-25b`, `task-25c`, `task-25e`):** локальная машина игрока предсказывается напрямую на клиенте с частотой `60 Гц` (отклик управления `0 мс`, `input` отправляется по edge + 30 Гц) и мягко сверяется с авторитетным сервером по `CarSnapshot.lastInputSeq` (откалибровано под пинг `80–150 мс`). Три соперника интерполируются на каждом кадре рендера по серверным меткам `snapshot.serverTime` (EMA-смещение часов `clockOffsetMs`, буфер `INTERP_DELAY_MS = 100 мс` / `MAX_SNAPSHOT_BUFFER = 12`, защита уровней Figure-8 при ограниченной экстраполяции `<= 100 мс` и сглаживание переходов без скачков).
5. **Защита от утечек памяти и CPU:** пустые комнаты уничтожаются немедленно (или через `15 сек` после разрыва связи последнего игрока в гонке), фоновый сборщик каждые `30 сек` удаляет простаивающие комнаты (`> 30 мин`), лимит одновременных комнат `MAX_ROOMS = 50`, heartbeat `ping/pong` каждые `25 сек` завершает «подвисшие» сокеты.
6. **Безопасность ввода в DOM-оверлеях:** `InputManager` игнорирует перехват клавиш и `preventDefault()`, пока фокус находится в `<input>`/`<textarea>` (для ввода никнейма и кода комнаты).
7. **Сборка сервера без конфликтов модулей:** `server/package.json` использует `tsc -p tsconfig.json --noEmit` для строгой проверки типов (без DOM-типов) и `esbuild` (`--bundle --platform=node --format=esm --packages=external`) для сборки единого `server/dist/index.js`, включающего переиспользуемые чистые модули из `../src/`.
