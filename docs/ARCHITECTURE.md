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
│   └── task-09-audio-tracks-and-voice.md         # TODO (реальные MP3-треки и слой озвучки)
├── src/
│   ├── main.ts             # Точка входа, инициализация Canvas, StateMachine, AudioEngine, контроллеров и камеры
│   ├── style.css           # Стили контейнера и холста
│   ├── types/              # Общие TypeScript-интерфейсы (game.ts, index.ts)
│   ├── core/               # GameLoop.ts, InputManager.ts, StateMachine.ts, RaceProgress.ts, Announcer.ts, GameData.ts, ProfileStorage.ts, StatCalculator.ts, ChampionshipManager.ts
│   ├── physics/            # carPhysics.ts (2.5D XY+Z+pitch+нитро), carCollisions.ts (столкновения машин по массе)
│   ├── entities/           # CarFactory.ts, CarRenderer.ts, CarDamage.ts, ProjectileSystem.ts, PickupSystem.ts, ParticleSystem.ts, botAI.ts
│   ├── tracks/             # isoProjection.ts, trackGeometry.ts, chemViTracks.ts, draconisTracks.ts, TrackRenderer.ts
│   ├── audio/              # AudioEngine.ts, SfxSynth.ts, RockMusicSequencer.ts (Web Audio API)
│   └── ui/                 # RaceHudRenderer.ts, HeroPortraitRenderer.ts, AmmoIconRenderer.ts, TitleScreen.ts, HeroSelectScreen.ts, GarageScreen.ts, RaceResultsScreen.ts
├── GEMINI.md               # Always-on правила проекта для Antigravity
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
    Core --> UI["src/ui"]
    Core --> Audio["src/audio"]
    Core --> Entities["src/entities"]
    Core --> Physics["src/physics"]
    Core --> Tracks["src/tracks"]

    UI --> Types["src/types"]
    Entities --> Types
    Physics --> Types
    Tracks --> Types
    Audio --> Types

    Physics --> Tracks
    Entities --> Tracks
```

**Правила изоляции:**
1. `src/types` не импортирует ничего из других модулей.
2. `src/physics` содержит чистую симуляцию (без обращений к `CanvasRenderingContext2D`, `document`, `window` и `AudioContext`).
3. `src/tracks` разделяет данные трассы (`TrackData`, геометрия, запросы коллизий/высот) и её отрисовку (`TrackRenderer`).
4. `src/ui` отвечает за отрисовку и обработку UI-событий, мутируя состояние через чёткие коллбэки / контроллеры в `src/core`.
5. `src/audio` вызывается через события/методы (`playMissile()`, `playExplosion()`, `updateEngine(speedRatio, nitroActive)`), не храня игровую логику.

---

## 3. Игровой цикл и проекция

### 3.1 Fixed Timestep (`src/core/GameLoop.ts`)
- Фиксированный шаг симуляции: `FIXED_DT = 1 / 60` сек (~16.67 мс).
- Входящее время кадра ограничивается сверху: `frameDelta = Math.min(rawDelta, 0.05)` для защиты от «спирали смерти» при переключении вкладки.
- Накопитель `accumulator` выполняет `0..N` шагов `update(FIXED_DT)`, после чего вызывается `render(ctx)`.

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
```

### 4.2 Машины, классы, апгрейды и боезапас

```ts
export type CarClassId = 'dirt_devil' | 'marauder' | 'battle_trak' | 'air_blade';
export type CarColorId = 'red' | 'blue' | 'yellow' | 'green' | 'dark';
export type HeroId = 'jake' | 'tarquin' | 'katarina' | 'cyberhawk';

export interface CarStats {
  maxSpeed: number;        // макс. скорость (ед/с)
  acceleration: number;    // тяга разгона (ед/с²)
  turnRate: number;        // скорость поворота (рад/с)
  lateralGrip: number;     // гашение бокового скольжения (1/с)
  jumpImpulse: number;     // вертикальный импульс активного прыжка (ед/с)
  maxHp: number;           // максимальный запас прочности
  mass: number;            // масса для расчёта тарана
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

export interface TrackCheckpoint {
  index: number;
  pos: Vec2;
  normal: Vec2;            // единичный вектор направления трассы
  width: number;
}

export type TrackPropKind = 'torch' | 'barrel' | 'pipe' | 'turret';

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

export interface Track {
  id: string;
  name: string;
  planetName: string;
  totalLaps: number;
  centerline: TrackPoint[];    // замкнутый полигон центральной линии трассы
  ramps: TrackRamp[];
  checkpoints: TrackCheckpoint[];
  pickupSpawns: PickupSpawn[];
  props: TrackProp[];
  startGrid: Array<{ pos: Vec2; angle: number }>; // 4 стартовые позиции
}

export interface TrackProjection {
  closestPoint: Vec2;
  tangent: Vec2;
  inwardNormal: Vec2;       // единичный вектор возврата к осевой линии
  distanceFromCenter: number;
  halfWidth: number;
  distanceToEdge: number;   // > 0 внутри полотна, <= 0 на границе или за ней
  groundZ: number;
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

export interface CarPhysicsEvents {
  wallHit: boolean;
  wallHitSpeed: number;
  wallHitPos?: Vec3;
  wallHitNormal?: Vec2;
  rampLaunch: boolean;
  landed: boolean;
  driftIntensity: number; // 0..1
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
  planetIndex: number;     // 0 = CHEM VI, 1 = DRAKONIS ...
  planetName: string;
  division: 'B' | 'A';
  racesRun: number;
  racesTotal: number;
  score: number;
  scoreNeeded: number;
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
  soundMuted: boolean;
}
```

### 4.6 Состояние игры и машина состояний

```ts
export type GameScreenState =
  | 'Title'
  | 'SelectHero'
  | 'Garage'
  | 'Race'
  | 'RaceResults';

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
  screenShake: number;
  isPaused: boolean;
  finishDelayTimer: number | null; // таймер финишного замедления (0.8..1.2 с) перед открытием RaceResults
  results: RaceResultEntry[] | null;
}

export interface GameState {
  screen: GameScreenState;
  profile: PlayerProfile;
  race: RaceSessionState | null;
}
```

---

## 5. Контракты ключевых подсистем

- **`src/core/StateMachine.ts`, `InputManager.ts`** (`DONE`, `task-01` + `task-04`) — `StateMachine` управляет переходами `Title → SelectHero → Garage → Race → RaceResults → Garage` через зарегистрированные `ScreenHandler` (`onEnter`, `onExit`, `update`, `render`); `InputManager` обрабатывает клавиатуру (`justPressed`) и указатель/клики мыши с пересчётом координат в логическую сетку `960×540`.
- **`src/core/GameData.ts`, `ProfileStorage.ts`, `StatCalculator.ts`** (`DONE`, `task-04` + `task-08`) — единые каталоги баланса (`HEROES`, `CAR_CATALOG`, `UPGRADE_CONFIG`, `AMMO_SHOP_CONFIG`, `RACE_PRIZE_TABLE`, `BASE_RACE_AMMO`), валидируемая персистентность `PlayerProfile` в `localStorage` (`rrr_web_profile_v1`: `createDefaultProfile`, `loadProfile`, `saveProfile`, `resetProfile`, `validateProfileData`, `hasSavedProfile`, с жёстким ограничением `racesRun` в пределах `0..racesTotal`), расчёт статов/боезапаса и применение наград (`calculatePlayerCarStats`, `calculateStartingAmmo`, `applyRaceResultsToProfile`).
- **`src/ui/TitleScreen.ts`, `HeroSelectScreen.ts`, `HeroPortraitRenderer.ts`, `AmmoIconRenderer.ts`, `GarageScreen.ts`** (`DONE`, `task-04` + `task-08`) — экраны карьеры (титульник с `NEW CAREER`/`CONTINUE`, выбор из 4 пилотов с процедурными портретами, индустриальный гараж с металлическими панелями с 3D-фасками и заклёпками, подиумом-турнтейблом с прожекторами и крупным вращающимся рендером машин `2.0x`, 5 цветами, объёмными шкалами апгрейдов `1..5` и процедурными иконками узлов/боезапаса из `AmmoIconRenderer.ts`, LED-индикаторами `RACES RUN`) с поддержкой мыши и клавиатуры; транзакции выполняются через контроллеры в `src/main.ts` с автосохранением.
- **`src/core/ChampionshipManager.ts`, `src/ui/RaceResultsScreen.ts`** (`DONE`, `task-05` + `task-08`) — таблица этапов `CHAMPIONSHIP_STAGES` (`CHEM VI Div B → CHEM VI Div A → DRAKONIS Div A`), выбор/чередование трасс, масштабирование `BotAIConfig.difficulty`, нормализация и принудительная сверка лимитов серии/очков в `syncProfileStageMetadata(profile)` (исключающая переполнение `RACES RUN`), фиксация итогов (`RaceOutcomeSummary`, переходы дивизионов/планет, победа в чемпионате и повтор серии) и полноценный экран `RaceResultsScreen` с таблицей финиша, разбивкой наград и прогресс-баром дивизиона.
- **`src/physics/carPhysics.ts`** (`DONE`, `task-01` + `task-02` + `task-07`) — чистая функция `stepCarPhysics(car, controls, track, dt): CarPhysicsEvents` обновляет `(pos, vel, angle, pitch, groundZ, isAirborne)` по всем осям `X/Y/Z` (дрифт, отбойники, трамплины, наклон тангажа `pitch` на рампах и в полёте, прыжки, нитро) и возвращает события для спавна частиц, урона от шипов и звука.
- **`src/physics/carCollisions.ts`** (`DONE`, `task-03`) — чистая функция `resolveCarCollisions(cars): CarCollisionEvent[]` разрешает столкновения пар машин в плоскости XY с учётом вертикального клиренса `z` (`CAR_VERTICAL_CLEARANCE = 22`) и массы (`stats.mass`).
- **`src/entities/CarDamage.ts`, `ProjectileSystem.ts`, `PickupSystem.ts`, `ParticleSystem.ts`** (`DONE`, `task-02` + `task-07`) — боевая подсистема (ракеты, мины с `MINE_CLEARANCE_Z = 14`, урон, взрыв и респавн у последнего чекпоинта со сбросом `pitch`, пикапы `$` и `REPAIR`, частицы дрифта, взрывов, `spawnNitroFlame` из реальных портов выхлопа и `spawnDamageSmoke` при `<50%`/`<25%` HP).
- **`src/entities/CarFactory.ts`, `CarRenderer.ts`** (`DONE`, `task-01` + `task-02` + `task-03` + `task-07`) — все 4 класса машин (`dirt_devil`, `marauder`, `battle_trak`, `air_blade`), 5 палитр (`CAR_COLOR_PALETTES`), `getCarExhaustLocalPorts`, процедурный 2.5D-рендер с учётом `angle` и `pitch`, уникальной геометрией (открытый кузов-пикап и дуга безопасности, открытая подвеска и спойлер багги, гусеничная база и рубка броневика, дельта-фюзеляж с турбинами и левитацией ховера), тенями колёс/гусениц, фарами, габаритами, контрастной обводкой и бликами.
- **`src/entities/botAI.ts`** (`DONE`, `task-03`) — `BotAIController` с настройкой `BotAIConfig.difficulty` вычисляет `ControlState` для ИИ-бота по чекпоинтам с боковым смещением, притормаживанием, защитой от застревания (`> 2 с`) и боевым поведением (ракеты, мины, нитро, прыжок перед миной).
- **`src/core/RaceProgress.ts`, `src/core/Announcer.ts`** (`DONE`, `task-03` + `task-06`) — геометрически точная детекция пересечения створа чекпоинтов и стартово-финишной линии (`didCrossCheckpointGate` по отрезку `prevPos → currPos` строго в прямом направлении `d0 < 0 && d1 >= 0` в пределах ширины полотна), последовательный подсчёт кругов (`1..totalLaps`), монотонный `raceProgress`, ранжирование `1ST–4TH`, фаза финишного замедления `finishDelayTimer` (`1.0 сек`, `simDt = dt * 0.35`) с репликой `announceRaceFinish`, формирование `RaceResultEntry[]` (`PRIZE_BY_RANK`, `SCORE_BY_RANK`) и приоритетная очередь фраз комментатора `Announcer`.
- **`src/ui/RaceHudRenderer.ts`** (`DONE`, `task-03`) — гоночный HUD (`960×540`): изометрическая миникарта, 4 иконки спецсредств с зарядами, `LAPS X/4` и полоски HP/ARMOR, строка комментатора, золотые бейджи `1ST–4TH` над машинами, отсчёт `3-2-1-GO!`.
- **`src/tracks/trackGeometry.ts`** (`DONE`, `task-01` + `task-02b`) — предоставляет быстрые геометрические запросы к трассе:
  - `computeTrackSignedArea(centerline): number` и `isTrackClockwise(centerline): boolean` — проверка ориентации замкнутого контура по формуле шнурков (инвариант всех трасс: строго **по часовой стрелке на экране**, `signedArea > 0` при `det(J) > 0` и оси `Y` вниз).
  - `projectPointOnTrack(pos, track): TrackProjection` — ближайшая точка на осевой линии, расстояние до края, нормаль возврата внутрь трассы, высота полотна `groundZ`, индекс сегмента и `normalizedProgress` (`0..1`).
  - `sampleRampAt(pos, track, headingAngle?): RampSample | null` — определяет нахождение на трамплине, его высоту, уклон и совпадение направления заезда.
  - `buildTrackRibbon(centerline): TrackRibbonNode[]` — строит замкнутую ленту полотна (левую/правую кромки и сглаженные нормали) без разрывов на стыке сегментов.
- **`src/tracks/chemViTracks.ts`, `draconisTracks.ts`, `TrackRenderer.ts`** (`DONE`, `task-01` + `task-02b` + `task-05`) — общий генератор `buildCircuitTrack` с обязательной проверкой `isTrackClockwise`, 4 кольцевые трассы (`CHEM VI — Circuit 1`, `CHEM VI — Circuit 2`, `DRAKONIS — Lava Foundry`, `DRAKONIS — Obsidian Ring`) и планетарные цветовые палитры в `TrackRenderer`.
- **`src/audio/AudioEngine.ts`, `SfxSynth.ts`, `RockMusicSequencer.ts`** (`DONE`, `task-05`) — фасад Web Audio API с ленивой разблокировкой по первому жесту, `DynamicsCompressorNode`, `masterGain <= 0.35`, паузой/Mute/`visibilitychange` и безопасным no-op режимом; процедурный синтез мотора, оружия, взрывов, прыжков, пикапов и UI, а также 16-битный рок-секвенсор (lookahead scheduler, 136 BPM, режимы `race` и `garage`).
