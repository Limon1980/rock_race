# Архитектура проекта (ARCHITECTURE.md)

Документ описывает модульную структуру приложения, поток данных, математику изометрической проекции и обязательные TypeScript-контракты.

---

## 1. Структура каталогов

```text
/
├── docs/
│   ├── AGENTS.md           # Регламент Архитектора и Кодера
│   ├── GDD.md              # Игровой дизайн и баланс
│   └── ARCHITECTURE.md     # Архитектура и TypeScript-контракты
├── tasks/
│   ├── task-01-mvp-loop-and-track.md
│   ├── task-02-combat-and-pickups.md
│   ├── task-03-ai-and-hud.md
│   ├── task-04-hero-garage-economy.md
│   └── task-05-audio-and-progression.md
├── src/
│   ├── main.ts             # Точка входа, инициализация Canvas и App
│   ├── style.css           # Стили контейнера и холста
│   ├── types/              # Общие TypeScript-интерфейсы (создаются в task-01)
│   ├── core/               # GameLoop, InputManager, StateMachine, ProfileStorage
│   ├── physics/            # 2.5D-физика машин, дрифт, коллизии, ось Z
│   ├── entities/           # Car, BotAI, Projectile, Pickup, ParticleSystem
│   ├── tracks/             # Формат трасс, изометрия, рендер полотна и пропсов
│   ├── audio/              # Web Audio синтезатор SFX и рок-секвенсор
│   └── ui/                 # Экраны (Title, SelectHero, Garage, Results) и гоночный HUD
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
```
Глубина сортировки (Painter's Algorithm): `depth = entity.x + entity.y`.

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

- **`src/core/StateMachine.ts`** — управляет переходами `Title → SelectHero → Garage → Race → RaceResults → Garage`, вызывает `onEnter`/`onExit`/`update`/`render` активного экрана.
- **`src/physics/carPhysics.ts`** — чистая функция `stepCarPhysics(car, controls, track, dt)` обновляет `(pos, vel, angle, isAirborne)` и возвращает события (`wallHit`, `rampLaunch`, `landed`, `driftIntensity`) для спавна частиц и звука.
- **`src/tracks/trackGeometry.ts`** — предоставляет быстрые геометрические запросы к трассе:
  - `projectPointOnTrack(pos, track)` → ближайшая точка на осевой линии, расстояние до края, нормаль возврата внутрь трассы, высота полотна `groundZ` и индекс сегмента (для расчёта `raceProgress`).
  - `sampleRampAt(pos, track)` → определяет нахождение на трамплине и его высоту/наклон.
- **`src/entities/botAI.ts`** — вычисляет `ControlState` для ИИ-бота на основании следующего чекпоинта, угловой ошибки, препятствий/мин спереди и соперников на линии огня.
- **`src/audio/AudioEngine.ts`** — фасад Web Audio API с ленивой инициализацией после пользовательского жеста и безопасным no-op режимом, если Web Audio недоступен.
