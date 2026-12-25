/**
 * Базовые TypeScript-контракты проекта Rock n' Roll Racing (Browser Remake).
 * Строго соответствует спецификации в docs/ARCHITECTURE.md.
 */

import type { AuthSession } from './multiplayer.ts';

// ============================================================================
// 4.1 Геометрия и ввод
// ============================================================================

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

// ============================================================================
// 4.2 Машины, классы, апгрейды и боезапас
// ============================================================================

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
  bumpDamping?: number;        // гашение ударов кочек и волн от подвески SPRINGS (0..0.65)
  iceGripBonus?: number;       // компенсация скольжения на льду (0..1; Battle Trak = 0.75)
  rampBoostMultiplier?: number;// множитель вылета с трамплинов (0.8..1.35; Marauder = 1.15)
  hoverSmoothness?: number;    // гашение неровностей воздушной подушкой (0..1; Air Blade = 1.0)
  turnSpeedRetention?: number; // сохранение скорости в поворотах при дрифте (0..1; Air Blade = 0.35)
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
  angle: number;       // курс в радианах (в мировой плоскости XY)
  pitch: number;       // угол наклона по тангажу в радианах (>0 нос вверх на трамплине/взлёте)
  groundZ: number;     // высота полотна под машиной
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
  trackSegmentIndex?: number;  // кэш последнего сегмента centerline для O(1)-проекции
  crestCooldown?: number;      // анти-дребезг таймер повторного отрыва на гребне (сек)
  raceProgress: number;        // монотонный скаляр прогресса для расчёта 1ST-4TH
  rank: 1 | 2 | 3 | 4;
  finished: boolean;
  finishTime: number | null;

  // Статистика заезда
  moneyCollected: number;
  kills: number;
}

// ============================================================================
// 4.3 Трасса (Track) и геометрические запросы
// ============================================================================

export interface TrackPoint {
  x: number;
  y: number;
  width: number;     // полная ширина полотна в этой точке
  elevation: number; // базовая высота полотна (z)
}

export interface TrackRamp {
  id: string;
  pos: Vec2;           // центр рампы в мировых координатах
  angle: number;       // направление заезда (рад)
  length: number;
  width: number;
  height: number;      // максимальная высота края трамплина
  launchBoost: number; // добавочный вертикальный импульс на вылете
}

export type TrackBumpKind = 'bump' | 'dip' | 'washboard';

export interface TrackBumpZone {
  id: string;
  kind: TrackBumpKind; // 'bump' — бугор, 'dip' — яма/ухаб, 'washboard' — гребёнка
  pos: Vec2;           // центр зоны в мировых координатах
  angle: number;       // направление вдоль трассы (рад)
  length: number;      // длина зоны вдоль трассы
  width: number;       // ширина зоны поперёк трассы
  amplitude: number;   // высота бугра / глубина ямы / амплитуда волны гребёнки (в ед. Z)
  cycles: number;      // 1 для одиночного bump/dip, 4..8 для washboard
}

export interface BumpSample {
  zone: TrackBumpZone;
  progress: number;     // 0..1 вдоль зоны
  heightOffset: number; // смещение высоты полотна (+/- Z)
  slopeOffset: number;  // локальный продольный уклон dZ / dS
}

export interface TrackCheckpoint {
  index: number;
  pos: Vec2;
  normal: Vec2; // единичный вектор направления трассы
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
  gripMultiplier: number; // модификатор бокового сцепления (1.0 норма, 0.72 лёд NHO)
  botSkill: number;       // базовый коэффициент сложности ИИ (0.70..1.05)
  scoreNeeded: number;    // целевой счёт за серию из 4 гонок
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
  startIndex: number; // начальный индекс сегмента верхнего моста (включительно)
  endIndex: number;   // конечный индекс сегмента верхнего моста (включительно)
  deckZ: number;      // базовая высота полотна моста (обычно 85..100)
}

export interface Track {
  id: string;
  name: string;
  planetId: PlanetId;
  planetName: string;
  gripMultiplier: number; // физический модификатор сцепления полотна (из PlanetConfig)
  totalLaps: number;
  centerline: TrackPoint[];
  ramps: TrackRamp[];
  bumps: TrackBumpZone[]; // локальные зоны неровностей (бугры, ямы, гребёнка)
  checkpoints: TrackCheckpoint[];
  pickupSpawns: PickupSpawn[];
  props: TrackProp[];
  startGrid: Array<{ pos: Vec2; angle: number }>; // 4 стартовые позиции
  hasOverpass?: boolean;              // true для трасс-восьмёрок (Figure-8) с мостом-эстакадой
  overpassSpans?: TrackOverpassSpan[]; // диапазоны сегментов верхнего моста
}

export interface TrackProjection {
  closestPoint: Vec2;
  tangent: Vec2;
  inwardNormal: Vec2;       // единичный вектор возврата к осевой линии
  distanceFromCenter: number;
  halfWidth: number;
  distanceToEdge: number;   // > 0 внутри полотна, <= 0 на границе или за ней
  groundZ: number;          // плавно интерполированная высота полотна (elevation)
  groundSlope: number;      // продольный уклон трассы dZ / dS (>0 подъём, <0 спуск)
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
  /** Динамический множитель скорости/разгона для мягкого rubberbanding (clamp 0.92..1.08; по умолчанию 1.0). */
  paceMultiplier?: number;
}

export interface CarPhysicsEvents {
  wallHit: boolean;
  wallHitSpeed: number;
  wallHitPos?: Vec3;
  wallHitNormal?: Vec2;
  rampLaunch: boolean;
  crestLaunch?: boolean;       // естественный отрыв на вершине горки
  landed: boolean;
  driftIntensity: number;      // 0..1
  bumpImpact?: number;         // 0..1 сила удара о кочку/яму
  washboardIntensity?: number; // 0..1 интенсивность тряски на гребёнке
  jumped?: boolean;
  nitroActivated?: boolean;
  outOfJumpCharges?: boolean;
  outOfNitroCharges?: boolean;
}

// ============================================================================
// 4.4 Снаряды, пикапы и частицы
// ============================================================================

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
  ttl: number;      // оставшееся время жизни (сек)
  armDelay: number; // задержка активации (для мин)
  active: boolean;
  trackSegmentIndex?: number; // кэш сегмента трассы для корректного полёта под/на мосту восьмёрки
}

export interface Pickup {
  id: string;
  spawnId: string;
  kind: PickupKind;
  pos: Vec2;
  groundZ: number;      // высота полотна в точке спавна пикапа
  radius: number;
  value: number;        // $500 для money или очки HP для repair
  active: boolean;
  respawnOnLap: number; // номер круга, на котором пикап снова станет активным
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

// ============================================================================
// 4.5 Герои, профиль игрока и прогресс (localStorage)
// ============================================================================

export interface HeroDefinition {
  id: HeroId;
  name: string;
  homeworld: string;
  bonuses: {
    acceleration: number;
    topSpeed: number;
    cornering: number;
    jumping: number;
    armor: number;
  };
  accentColor: string;
}

export interface GarageUpgrades {
  engine: number;     // уровень 1..5
  tires: number;      // уровень 1..5
  suspension: number; // уровень 1..5
  armor: number;      // уровень 1..5
}

export interface DivisionProgress {
  planetIndex: number; // 0 = CHEM VI, 1 = DRAKONIS, 2 = NHO, 3 = INFERNO
  planetName: string;
  division: 'B' | 'A';
  racesRun: number;
  racesTotal: number;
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
  difficulty: DifficultyLevel;
  soundMuted: boolean;
}

// ============================================================================
// 4.6 Состояние игры и машина состояний
// ============================================================================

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
  countdownTimer: number; // 3..2..1..GO перед стартом
  announcer: AnnouncerMessage | null;
  cameraPos: Vec2;
  cameraZ?: number; // фиксированно 0 в гонке (камера никогда не смещается по оси Z; поле оставлено опциональным для совместимости)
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
