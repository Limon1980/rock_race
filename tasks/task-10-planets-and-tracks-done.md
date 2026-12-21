# Задача: task-10-planets-and-tracks

**Статус:** DONE
**Исполнитель:** Кодер
**Зависимости:** `task-08-garage-visual-polish-done.md`, `task-09-audio-tracks-and-voice-done.md`

---

## Цель

Расширить игру до полноценного чемпионата из **4 планет по 4 уникальные трассы (16 гонок всего)** с индивидуальными визуальными темами и пропсами, планетарным модификатором сцепления (заметное скольжение на льду `NHO`), нарастающей сложностью ИИ и финальным экраном победы **`Victory`** после прохождения 4-й трассы на `INFERNO`.

---

## Затрагиваемые модули и файлы

- `src/types/game.ts` (и реэкспорт в `src/types/index.ts`) — добавить `PlanetId`, `PlanetVisualTheme`, `PlanetConfig`, `CareerStats`; расширить `TrackPropKind` (`'crystal' | 'spotlight'`), `Track` (`planetId`, `gripMultiplier`), `PlayerProfile` (`careerStats`), `RaceResultEntry` (`kills`), `GameScreenState` (`'Victory'`).
- `src/tracks/planets.ts` *(новый файл)* — конфигурации 4 планет (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO`) с визуальной палитрой, пропсами, `gripMultiplier`, `botSkill`, `scoreNeeded` и хелперами доступа (`getPlanetByIndex`, `getPlanetById`, `getPlanetByName`).
- `src/tracks/trackCatalog.ts` *(новый файл)* — база из 16 уникальных кольцевых трасс (по 4 на каждую планету) на базе `buildCircuitTrack`, метаданные трасс (`TrackCatalogEntry`), хелперы `getTracksForPlanet(planetId)` и `createTrackForPlanet(planetIndex, trackIndex)`, а также валидатор целостности всех 16 трасс.
- `src/tracks/chemViTracks.ts`, `src/tracks/draconisTracks.ts` — обновить `buildCircuitTrack` (передача `planetId` и `gripMultiplier`, безопасный паттерн пропсов по планете, стартовые декорации по теме вместо жёстких факелов на ледяной/неоновой планете) и сохранить обратную совместимость существующих экспортов (или делегировать в `trackCatalog.ts`).
- `src/tracks/TrackRenderer.ts` — принимать `PlanetVisualTheme` из `planets.ts` (вместо захардкоженных 2 тем), использовать все цвета темы (фон, сетка, каналы/трубы, боковины, полотно, кромка, отбойники, осевая разметка) и реализовать процедурный рендер новых пропсов `'crystal'` (для `NHO`) и `'spotlight'` (для `INFERNO`), а также тематическую окраску акцентов пропсов.
- `src/physics/carPhysics.ts` — применять `track.gripMultiplier` к боковому сцеплению и сопротивлению скольжению (оставаясь чистым модулем без DOM/Canvas/Audio).
- `src/entities/CarFactory.ts` — масштабировать базовую скорость ИИ-ботов с учётом `botSkill` текущей планеты.
- `src/core/RaceProgress.ts` — заполнять поле `kills` в `buildRaceResults`.
- `src/core/ProfileStorage.ts` — инициализировать и валидировать `careerStats` с обратной совместимостью для старых сохранений в `localStorage` (`rrr_web_profile_v1`), ограничить `planetIndex` в `0..3` и `racesTotal = 4`.
- `src/core/StatCalculator.ts` — аккумулировать `careerStats` (`totalScore`, `totalMoneyEarned`, `totalKills`, `totalRaces`, `totalWins`) в `applyRaceResultsToProfile`.
- `src/core/ChampionshipManager.ts` — перевести сетку этапов на 4 планеты из `PLANETS` (`racesTotal = 4` на каждой, по 4 уникальные трассы), переводить на следующую планету / финал **строго по завершении 4-й гонки серии**, возвращать метку формата `CHEM VI — TRACK 2/4` и название трассы.
- `src/ui/GarageScreen.ts` — отображать в верхней консоли текущую планету и номер трассы в формате `<PLANET> — TRACK X/4` (например, `CHEM VI — TRACK 2/4`), а на кнопке `START RACE >>` — название предстоящей трассы.
- `src/ui/RaceResultsScreen.ts` — корректно отображать итоги серии 4 гонок и заметный баннер перехода на следующую планету (или повтора серии при недоборе очков).
- `src/ui/VictoryScreen.ts` *(новый файл)* — финальный экран победы в чемпионате (процедурный кубок с анимацией, портрет и болид победителя, `totalScore`, `totalMoneyEarned`, `totalKills`, бейджи 4 покорённых планет, кнопка `NEW CAREER` с полным сбросом прогресса и опциональная кнопка `GARAGE (FREE RACE)`).
- `src/main.ts` — зарегистрировать экран `'Victory'` в `StateMachine`, передавать `planet.theme` в `TrackRenderer` и `planet.botSkill` в `BotAIController` и `createRaceCars`, после 4-й гонки на `INFERNO` при `outcome === 'championship_won'` открывать экран `'Victory'`, подключить `resetProfile()` для кнопки `NEW CAREER`.

---

## 1. Контракты типов (`src/types/game.ts`)

Добавить и реэкспортировать в `src/types/index.ts` строго по `docs/ARCHITECTURE.md`:

1. `PlanetId = 'chem_vi' | 'draconis' | 'nho' | 'inferno'`
2. `PlanetVisualTheme` (17 строковых полей палитры: `bgTop`, `bgMid`, `bgBottom`, `gridColor`, `pipeColor`, `deckSideFill`, `deckSideStroke`, `asphaltEven`, `asphaltOdd`, `asphaltStroke`, `curbAccent`, `curbDark`, `barrierOuter`, `barrierInner`, `barrierTop`, `centerLineColor`, `propAccentColor`).
3. `PlanetConfig`:
   - `id: PlanetId`, `index: 0 | 1 | 2 | 3`, `name: string`, `subtitle: string`, `division: 'B' | 'A'`, `gripMultiplier: number`, `botSkill: number`, `scoreNeeded: number`, `propPattern: readonly TrackPropKind[]`, `theme: PlanetVisualTheme`.
4. `TrackPropKind = 'torch' | 'barrel' | 'pipe' | 'turret' | 'crystal' | 'spotlight'`.
5. В `Track` добавить обязательные поля:
   - `planetId: PlanetId;`
   - `gripMultiplier: number;`
6. Добавить `CareerStats` и поле `careerStats: CareerStats` в `PlayerProfile`.
7. В `RaceResultEntry` добавить `kills: number`.
8. Расширить `GameScreenState`: добавить `'Victory'`.

---

## 2. Темы планет (`src/tracks/planets.ts`)

Экспортировать `PLANETS: readonly PlanetConfig[]` (ровно 4 элемента в порядке прохождения) и хелперы `getPlanetByIndex(index: number): PlanetConfig`, `getPlanetById(id: PlanetId): PlanetConfig`, `getPlanetByName(name: string): PlanetConfig` (все с безопасным fallback на `PLANETS[0]`):

| `index` | `id` | `name` | Визуальный стиль и палитра | `propPattern` | `division` | `gripMultiplier` | `botSkill` | `scoreNeeded` |
|---|---|---|---|---|---|---|---|---|
| `0` | `'chem_vi'` | `'CHEM VI'` | Индустриальная: тёмно-серый асфальт (`#2f3038`/`#2a2b33`), жёлто-чёрные бордюры (`#e8b017`), стальные отбойники, коричневато-серый фон с трубами | `['torch', 'barrel', 'pipe', 'torch', 'barrel', 'turret']` | `'B'` | `1.0` | `0.70` | `800` |
| `1` | `'draconis'` | `'DRAKONIS'` | Вулканическая: тёмный базальт (`#2b2429`/`#251f24`), оранжево-красные отбойники и кромки (`#ff6a1a`), багрово-лавовый фон с огненными каналами | `['torch', 'turret', 'torch', 'pipe', 'torch', 'barrel']` | `'B'` | `0.95` | `0.85` | `950` |
| `2` | `'nho'` | `'NHO'` | Ледяная: сине-серое обледенелое полотно (`#384c63`/`#2f4156`), ледяные голубые кромки (`#38bdf8`) и светло-синие отбойники (`#4d6b8a`/`#7da6cc`), глубокий арктический синий фон со светящимися трещинами/линиями | `['crystal', 'turret', 'crystal', 'pipe', 'crystal', 'turret']` | `'A'` | `0.72` | `0.95` | `1100` |
| `3` | `'inferno'` | `'INFERNO'` | Финал / космодром: тёмная сталь (`#232533`/`#1d1f2b`), контрастные неоновые оранжево-фиолетовые полосы (`curbAccent: '#ff5e1a'`, `curbDark: '#3b1254'`, `barrierTop: '#a855f7'`, `pipeColor: 'rgba(168, 85, 247, 0.36)'`), тёмный космический фон | `['spotlight', 'turret', 'spotlight', 'pipe', 'spotlight', 'turret']` | `'A'` | `1.0` | `1.05` | `1200` |

### 2.1 Тематический рендер в `src/tracks/TrackRenderer.ts`
- Конструктор: `constructor(track: Track, theme?: PlanetVisualTheme)` — если `theme` не передана, берётся `getPlanetById(track.planetId).theme`.
- Убрать захардкоженные `CHEM_VI_THEME`, `DRAKONIS_THEME` и `getThemeForPlanet` из `TrackRenderer.ts`.
- Использовать `this.theme.centerLineColor` для центральной разметки полотна (например, голубой ледяной отблеск на `NHO`, неоновый фиолетово-оранжевый акцент на `INFERNO`).
- Реализовать процедурный рендер двух новых пропсов в `renderProp`:
  - `'crystal'` (`NHO`): группа из 2–3 гранёных полупрозрачных голубых/бирюзовых ледяных кристаллов с бликами граней, тенью у основания и мягким холодным свечением (лёгкая пульсация от `timeSec`).
  - `'spotlight'` (`INFERNO`): стальная мачта прожектора космодрома с анимированным вращающимся/качающимся полупрозрачным неоновым лучом света (оранжевый или фиолетовый в зависимости от позиции пропса) и светящейся лампой.
- В `buildCircuitTrack` стартовые знаковые пропсы у узла `0` ставить с учётом планеты: `'torch'` для `CHEM VI` / `DRAKONIS`, `'crystal'` для `NHO`, `'spotlight'` для `INFERNO`.

---

## 3. База из 16 трасс (`src/tracks/trackCatalog.ts`)

Создать **по 4 уникальные замкнутые трассы на каждую планету (итого 16)**, все по `4` круга (`totalLaps: 4`), построенные через `buildCircuitTrack`:

1. **`CHEM VI` (4 трассы):**
   - `chem-vi-1` — `CHEM VI — Circuit 1` (сохранить проверенную трассу из `chemViTracks.ts`: 2 трамплина, 6 пикапов).
   - `chem-vi-2` — `CHEM VI — Circuit 2` (сохранить проверенную трассу из `chemViTracks.ts`: 2 трамплина, 6 пикапов).
   - `chem-vi-3` — `CHEM VI — Refinery Loop` (новый контур: скоростной северный участок + суженный опасный коридор шириной `206–214` + S-шикана, 3 трамплина, 7 пикапов).
   - `chem-vi-4` — `CHEM VI — Smelter Gauntlet` (новый контур: вытянутый овал с техничной внутренней вставкой, перепадами ширины `210..260`, 3 трамплина, 7 пикапов).
2. **`DRAKONIS` (4 трассы):**
   - `draconis-1` — `DRAKONIS — Lava Foundry` (сохранить из `draconisTracks.ts`: 3 трамплина, 6 пикапов).
   - `draconis-2` — `DRAKONIS — Obsidian Ring` (сохранить из `draconisTracks.ts`: 2 трамплина, 6 пикапов).
   - `draconis-3` — `DRAKONIS — Magma Gorge` (новый контур: узкий лавовый перешеек `200–212`, резкие перекладки, 3 трамплина, 7 пикапов).
   - `draconis-4` — `DRAKONIS — Caldera Sprint` (новый контур: крупная боевая трасса с 4 трамплинами на прямых и 8 пикапами).
3. **`NHO` (4 трассы):**
   - `nho-1` — `NHO — Glacier Oval` (новый контур: широкие ледяные дуги `248–268` для адаптации к заносу на льду, 2 трамплина, 6 пикапов).
   - `nho-2` — `NHO — Cryo Chicane` (новый контур: двойная S-перекладка, сужение на выходе `214`, 3 трамплина, 7 пикапов).
   - `nho-3` — `NHO — Frostbite Ridge` (новый контур: асимметричный контур со скоростным прогоном и крутой западной шпилькой, 3 трамплина, 7 пикапов).
   - `nho-4` — `NHO — Polar Vortex` (новый контур: сложный извилистый ледяной трек с чередованием широких и узких `210` секций, 3 трамплина, 8 пикапов).
4. **`INFERNO` (4 трассы):**
   - `inferno-1` — `INFERNO — Starport Alpha` (новый контур: скоростной техно-трек с длинными прямыми для нитро, 3 трамплина, 7 пикапов).
   - `inferno-2` — `INFERNO — Neon Overdrive` (новый контур: быстрые перекладки и узкие шиканы `202–212`, 3 трамплина, 7 пикапов).
   - `inferno-3` — `INFERNO — Orbital Reactor` (новый контур: динамичная боевая арена с 4 трамплинами и богатым набором пикапов `8` шт.).
   - `inferno-4` — `INFERNO — Final Horizon` (новый контур: гранд-финал — длинный техничный контур с 4 трамплинами, опасными узкими участками `204` и 8 пикапами).

### 3.1 Обязательные геометрические инварианты всех 16 трасс
Для **каждой** из 16 трасс гарантировать:
1. Строгий обход **по часовой стрелке на экране**: `isTrackClockwise(centerline) === true` (проверяется внутри `buildCircuitTrack`).
2. **Отсутствие самопересечений и наложений полотна:** расстояние между любыми несмежными узлами `centerline` (с разницей индексов `> 12` по модулю длины кольца) строго больше суммы их полуширин плюс запас безопасности (`>= halfWidthA + halfWidthB + 40`).
3. **Корректная стартовая решётка:** ширина полотна у узлов `0` и `totalNodes - 2` не меньше `224` (чтобы 4 машины в ряд с `lateralOffset: -75, -25, +25, +75` гарантированно стояли внутри полотна без касания бортов).
4. **Безопасные трамплины и пикапы:**
   - Ни один трамплин не перекрывает стартовую линию и решётку (рекомендуемый отступ `nodeIndex >= 6` и `<= totalNodes - 8`).
   - Все `pickupSpawns` лежат строго внутри полотна (`Math.abs(lateralOffset) <= halfWidth - 40`), а их `nodeIndex` валидны.
   - На каждой трассе есть оба типа пикапов (`money` и `repair`) и минимум `2` трамплина.
5. **Разнообразие:** все 16 трасс имеют уникальные `id`, `name` и заметно отличающиеся формы `centerline` (овалы, S-шиканы, асимметричные шпильки, боевые кольца), ширины опасных участков, позиции трамплинов и пикапов.

---

## 4. Физика сцепления и масштабирование ИИ

### 4.1 Физика льда и покрытия (`src/physics/carPhysics.ts`)
- В `stepCarPhysics(car, controls, track, dt)` считывать `track.gripMultiplier` с безопасным fallback (`1.0`, если значение не конечно или `<= 0`, с clamp в `[0.35, 1.5]`).
- Применять `gripMultiplier` в наземной фазе движения:
  - `effectiveLateralGrip = Math.max(0.1, car.stats.lateralGrip * gripMultiplier)` → `lateralDecay = Math.exp(-effectiveLateralGrip * dt)`.
  - `effectiveRollingDrag = ROLLING_DRAG * gripMultiplier` и `effectiveLinearFriction = LINEAR_FRICTION * gripMultiplier` (на льду `NHO` машина ощутимо дольше скользит накатом и шире уходит в контролируемый занос).
- Инвариант чистоты: `src/physics/carPhysics.ts` по-прежнему не импортирует DOM, Canvas, UI, Audio и `planets.ts` (читает только `track.gripMultiplier`).

### 4.2 Нарастающая сложность ИИ (`src/core/ChampionshipManager.ts`, `src/entities/CarFactory.ts`, `src/main.ts`)
- `ChampionshipManager.getBotDifficulty(profile)` возвращает `planet.botSkill`:
  - `CHEM VI`: `0.70`
  - `DRAKONIS`: `0.85`
  - `NHO`: `0.95`
  - `INFERNO`: `1.05`
- Передавать `botSkill` в `BotAIController({ difficulty: botSkill })` и в `createRaceCars(track, profile, playerStats, playerAmmo, botSkill)`.
- В `createRaceCars` масштабировать скоростной коэффициент ботов плавно от `botSkill` (вместо старого бинарного `division === 'A' ? 0.99 : 0.91`):
  - `baseBotSpeedScale = Math.max(0.84, Math.min(1.06, 0.86 + (botSkill - 0.70) * 0.48))`
    (даёт: `CHEM VI ≈ 0.86`, `DRAKONIS ≈ 0.93`, `NHO ≈ 0.98`, `INFERNO ≈ 1.03`, плюс разброс трёх ботов `+0.02 / 0 / -0.02`).

---

## 5. Прогрессия, статистика карьеры, Гараж и экран `Victory`

### 5.1 Профиль и `CareerStats` (`src/core/ProfileStorage.ts`, `src/core/StatCalculator.ts`, `src/core/RaceProgress.ts`)
- В `createDefaultProfile` задавать:
  - `progress`: `planetIndex: 0`, `planetName: 'CHEM VI'`, `division: 'B'`, `racesRun: 0`, `racesTotal: 4`, `score: 0`, `scoreNeeded: 800`.
  - `careerStats`: `{ totalScore: 0, totalMoneyEarned: 0, totalKills: 0, totalRaces: 0, totalWins: 0 }`.
- В `validateProfileData`:
  - Валидировать `careerStats` с fallback `0` для каждого поля (старые сохранения из `task-08`/`task-09` без `careerStats` загружаются без сброса профиля!).
  - В `sanitizeProgress`: `planetIndex` ограничивать `0..3`, `racesTotal` приводить к `4`, `racesRun` к `0..4`.
- В `buildRaceResults` (`src/core/RaceProgress.ts`) сохранять `kills: car.kills` в каждом `RaceResultEntry`.
- В `applyRaceResultsToProfile` (`src/core/StatCalculator.ts`) увеличивать `profile.careerStats`:
  - `totalScore += Math.max(0, playerResult.scoreEarned)`
  - `totalMoneyEarned += totalEarned`
  - `totalKills += Math.max(0, playerResult.kills)`
  - `totalRaces += 1`
  - `totalWins += playerResult.rank === 1 ? 1 : 0`

### 5.2 Логика чемпионата (`src/core/ChampionshipManager.ts`)
- Сформировать `CHAMPIONSHIP_STAGES` (4 этапа — по одному на каждую планету из `PLANETS`, у каждого `racesTotal = 4` и массив из 4 уникальных трасс этой планеты из `trackCatalog.ts`).
- `createTrackForNextRace(profile)`: выбирает трассу по индексу `Math.min(3, Math.max(0, profile.progress.racesRun))` (строго последовательное прохождение трасс 1 → 2 → 3 → 4 на планете).
- `getNextTrackProgressLabel(profile)` → возвращает строку формата `${planet.name} — TRACK ${trackNumber}/4` (например, `CHEM VI — TRACK 2/4`, где `trackNumber = Math.min(4, Math.max(0, profile.progress.racesRun) + 1)`).
- `getNextTrackLabel(profile)` → возвращает короткое название предстоящей трассы (например, `CIRCUIT 2`, `GLACIER OVAL`, `FINAL HORIZON`) для подписи на кнопке `START RACE >>`.
- `syncProfileStageMetadata(profile)`:
  - Приводит `planetIndex`, `planetName`, `division`, `racesTotal = 4`, `scoreNeeded` в соответствие с `CHAMPIONSHIP_STAGES[stageIndex]`.
  - **Не** переводит игрока на следующую планету раньше 4-й гонки (`racesRun < 4`)!
  - Только если загруженный профиль оказался с `racesRun >= 4`: при `score >= scoreNeeded` и `planetIndex < 3` переводит на `planetIndex + 1`, иначе сбрасывает `racesRun = 0, score = 0` на текущей планете.
- `finalizeRace(profile, playerResult, remainingAmmo, completedTrackName)`:
  - Вызывает `applyRaceResultsToProfile`.
  - Если `profile.progress.racesRun < currentStage.racesTotal` (гонки 1, 2, 3): `outcome = 'continue'`, баннеров перехода нет.
  - Если `profile.progress.racesRun >= currentStage.racesTotal` (завершена **4-я гонка на планете**):
    - Если `profile.progress.score >= currentStage.scoreNeeded`:
      - Если `currentStage.planetIndex < 3`: переводит на следующую планету (`planetIndex + 1`, `racesRun = 0`, `score = 0`, обновляет `planetName`, `division`, `scoreNeeded`), устанавливает `outcome = 'planet_unlocked'`, `bannerTitle = 'PLANET CLEARED! NEXT PLANET: <NEXT_NAME>'`, `bannerSubtitle` с кратким описанием новой планеты (для `NHO` упомянуть скользкий лёд!).
      - Если `currentStage.planetIndex === 3` (`INFERNO`): устанавливает `outcome = 'championship_won'`, `bannerTitle = 'GALACTIC CHAMPIONSHIP WON!'`, `bannerSubtitle = 'ALL 4 PLANETS AND 16 TRACKS CONQUERED!'`, сбрасывает `racesRun = 0, score = 0` (на случай возврата в Free Race).
    - Иначе (`score < currentStage.scoreNeeded`): `outcome = 'series_failed'`, сбрасывает `racesRun = 0, score = 0` на текущей планете (сохраняя деньги, машины и апгрейды), показывает баннер с нужным количеством очков и предложением повторить серию.

### 5.3 Отображение в Гараже (`src/ui/GarageScreen.ts`)
- В верхней консоли прогресса (блок `x: 452, y: 24, w: 200, h: 52`):
  - Первая строка: **`${prog.planetName} — TRACK ${nextTrackNum}/${safeRacesTotal}`** (например, `CHEM VI — TRACK 2/4`, `NHO — TRACK 3/4`).
  - Вторая строка: `PLANET ${prog.planetIndex + 1}/4` (или `RACES: ${clampedRacesRun}/${safeRacesTotal}`) + 4 LED-индикатора пройденных гонок.
- На кнопке `START RACE >>`: в `subLabel` выводить название следующей трассы (например, `4 LAPS  |  CIRCUIT 2`).
- Убедиться, что все названия планет (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO`) и трасс аккуратно помещаются в отведённые прямоугольники без обрезки и наложения.

### 5.4 Экран финала игры `Victory` (`src/ui/VictoryScreen.ts` и `src/main.ts`)
- Создать новый экран `VictoryScreen` (Canvas `960×540`) с поддержкой мыши и клавиатуры (`ArrowLeft`/`ArrowRight`/`A`/`D` + `Enter`/`Space`):
  - Торжественный ретро-индустриальный фон с анимированными золотыми искрами/конфетти и светящимися лучами.
  - Процедурно нарисованный **золотой чемпионский кубок** в центральной левой/верхней зоне (чаша с градиентным бликом, две ручки, постамент с табличкой `CHAMPION`, анимированное сияние).
  - Портрет победителя (`renderHeroPortrait`) + вращающаяся модель его активного болида (`renderCar`).
  - Заголовок `GALACTIC CHAMPION!` и подзаголовок `<HERO NAME> CONQUERED ALL 4 PLANETS!`.
  - Сводная таблица карьеры (из `profile.careerStats`):
    - **TOTAL SCORE:** `careerStats.totalScore`
    - **TOTAL EARNED:** `$careerStats.totalMoneyEarned` (плюс текущий баланс `$profile.money`)
    - **RIVALS DESTROYED:** `careerStats.totalKills`
    - **RACES / 1ST PLACES:** `${careerStats.totalRaces} / ${careerStats.totalWins}`
    - Строка из 4 тематических бейджей покорённых планет (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO` с цветными акцентами каждой планеты).
  - Кнопки внизу экрана:
    - **`NEW CAREER`** (основная, в фокусе по умолчанию) — вызывает `resetProfile()`, создаёт чистый профиль (сохраняя `soundMuted`) и переводит в `SelectHero`.
    - **`GARAGE (FREE RACE)`** (вторичная) — возвращает в `Garage` для свободных заездов на прокачанной машине.
- В `src/main.ts`:
  - Зарегистрировать состояние `'Victory'` в `StateMachine` (`onEnter`: `audio.stopEngine()`, `audio.setPaused(false)`, `audio.startMusic('garage')`, `victoryScreen.onEnter(gameState)`).
  - По окончании финишного замедления (`race.finishDelayTimer <= 0`):
    - Если `summary.outcome === 'championship_won'` → передать данные в `victoryScreen.setVictoryData(...)` и перейти в `stateMachine.transitionTo('Victory')`!
    - Иначе → как раньше, открыть `RaceResults`.

---

## 6. Критерии приёмки (Definition of Done)

- [x] Все новые и обновлённые контракты добавлены в `src/types/game.ts` и реэкспортированы в `src/types/index.ts`; отсутствуют `any`, `@ts-ignore`, `@ts-nocheck`.
- [x] Создан `src/tracks/planets.ts` с 4 планетами (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO`), их палитрами, `propPattern`, `gripMultiplier` (`1.0`, `0.95`, `0.72`, `1.0`) и `botSkill` (`0.7`, `0.85`, `0.95`, `1.05`).
- [x] Создан `src/tracks/trackCatalog.ts` с 16 уникальными замкнутыми трассами (по 4 на каждую планету); все 16 трасс проходят валидацию: `isTrackClockwise === true`, нет самопересечений полотна, стартовая решётка, трамплины, 8 чекпоинтов и пикапы валидны.
- [x] `TrackRenderer` использует тему текущей планеты из `planets.ts` и визуально меняет полотно, фон, кромки, отбойники и пропсы (включая рендер `'crystal'` на `NHO` и `'spotlight'` на `INFERNO`).
- [x] `src/physics/carPhysics.ts` учитывает `track.gripMultiplier` и остаётся полностью чистым от DOM/Canvas/Audio; на `NHO` (`0.72`) заметно усиливается скольжение и занос в поворотах.
- [x] Сложность ИИ (`BotAIController` и темп машин в `CarFactory`) нарастает от `CHEM VI` (`0.7`) к `INFERNO` (`1.05`).
- [x] `ChampionshipManager` ведёт чемпионат из 4 планет × 4 гонки (`racesTotal = 4`); переход на следующую планету происходит по завершении 4-й гонки при `score >= scoreNeeded` с баннером на `RaceResults` (при недоборе — повтор серии с сохранением денег/машины).
- [x] В Гараже чётко выводится текущая планета и номер трассы (`CHEM VI — TRACK 2/4` и аналогично для остальных планет) и название предстоящей трассы.
- [x] После завершения 4-й трассы на `INFERNO` (с набором очков) открывается новый экран **`Victory`** с процедурным кубком, итоговым счётом, заработанными деньгами, сбитыми соперниками и работающей кнопкой `NEW CAREER` (сброс `localStorage` и старт новой карьеры).
- [x] Старые сохранения в `localStorage` без `careerStats` загружаются без ошибок (безопасная миграция/валидация в `ProfileStorage.ts`).
- [x] `npm run typecheck` и `npm run build` завершаются с кодом `0`.

---

## 7. Команды проверки и ручной сценарий

```powershell
npm run typecheck
npm run build
npm run dev
```

**Проверка геометрии всех 16 трасс (обязательно выполнить Кодеру перед сдачей):**
- Запустить проверку валидатора трасс (например, одноразовой командой Node/TypeScript или временным скриптом, не оставляя мусорных файлов в репо), убедившись, что все 16 трасс строятся без исключений, имеют `isTrackClockwise === true`, `totalLaps === 4`, `checkpoints.length === 8`, `startGrid.length === 4` и не имеют самопересечений полотна.

**Сценарий ручной проверки в браузере:**
1. Начать новую карьеру → в Гараже убедиться, что отображается `CHEM VI — TRACK 1/4`.
2. Проехать 1-ю гонку на `CHEM VI` → вернуться в Гараж → убедиться, что отображается `CHEM VI — TRACK 2/4` и запускается 2-я трасса.
3. Проверить визуальные темы и физику всех 4 планет (можно пройти или переключить `planetIndex` в DevTools → `localStorage.getItem('rrr_web_profile_v1')`):
   - `planetIndex: 0` (`CHEM VI`) — серый асфальт, жёлтые кромки, факелы/трубы, стандартное сцепление.
   - `planetIndex: 1` (`DRAKONIS`) — тёмный базальт, красно-оранжевые отбойники, лавовый фон.
   - `planetIndex: 2` (`NHO`) — сине-серое полотно, голубые кристаллы/вышки, ощутимо более сильный занос на поворотах.
   - `planetIndex: 3` (`INFERNO`) — сталь, неоновые оранжево-фиолетовые полосы, прожекторы с лучами, более быстрые и агрессивные боты.
4. Проверить переход между планетами: выставить `planetIndex: 0, racesRun: 3, score: 800`, завершить 4-ю гонку на `CHEM VI` → на `RaceResults` виден баннер перехода на `DRAKONIS`, в Гараже отображается `DRAKONIS — TRACK 1/4`.
5. Проверить экран `Victory`: выставить `planetIndex: 3, racesRun: 3, score: 1200`, завершить 4-ю гонку на `INFERNO` → после финишного замедления открывается экран **`Victory`** с кубком и статистикой карьеры; нажать `NEW CAREER` → прогресс сбрасывается и открывается выбор героя (`SelectHero`).


---

## Отчёт о выполнении

### Созданные файлы
- `src/tracks/planets.ts` — конфигурации 4 планет (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO`) с визуальными палитрами (`PlanetVisualTheme`), `propPattern`, `gripMultiplier`, `botSkill`, `scoreNeeded` и хелперами доступа (`getPlanetByIndex`, `getPlanetById`, `getPlanetByName`).
- `src/tracks/trackCatalog.ts` — каталог из 16 уникальных кольцевых трасс (по 4 на каждую планету), хелперы `getTracksForPlanet` / `createTrackForPlanet` и валидатор целостности `validateAllCatalogTracks`.
- `src/ui/VictoryScreen.ts` — финальный экран победы чемпионата с процедурным золотым кубком, анимированными лучами и искрами, портретом и вращающимся болидом чемпиона, накопительной статистикой `CareerStats`, бейджами 4 покорённых планет и кнопками `NEW CAREER` / `GARAGE (FREE RACE)`.

### Изменённые файлы
- `src/types/game.ts` — добавлены `PlanetId`, `PlanetVisualTheme`, `PlanetConfig`, `CareerStats`; расширены `TrackPropKind`, `Track`, `PlayerProfile`, `RaceResultEntry`, `GameScreenState`.
- `src/tracks/chemViTracks.ts`, `src/tracks/draconisTracks.ts` — обновлена `buildCircuitTrack` (поддержка `planetId`, `gripMultiplier`, тематических пропсов и стартовых декораций по планете).
- `src/tracks/TrackRenderer.ts` — переход на `PlanetVisualTheme` из `planets.ts`, тематическая центральная разметка и акценты, процедурный рендер `'crystal'` (для `NHO`) и `'spotlight'` (для `INFERNO`).
- `src/physics/carPhysics.ts` — применён `track.gripMultiplier` к боковому сцеплению, `ROLLING_DRAG` и `LINEAR_FRICTION` (чистая физика без DOM/Canvas/Audio).
- `src/entities/CarFactory.ts` — плавное масштабирование темпа ботов от `botSkill` планеты.
- `src/core/RaceProgress.ts` — добавлено заполнение `kills` в `buildRaceResults`.
- `src/core/ProfileStorage.ts` — инициализация и обратно совместимая валидация `careerStats`, ограничение `planetIndex` в `0..3` и `racesTotal = 4`.
- `src/core/StatCalculator.ts` — аккумулирование `careerStats` (`totalScore`, `totalMoneyEarned`, `totalKills`, `totalRaces`, `totalWins`).
- `src/core/ChampionshipManager.ts` — сетка чемпионата из 4 планет × 4 уникальные трассы (16 гонок), переходы строго после 4-й гонки серии, `getNextTrackProgressLabel` и `getNextTrackLabel`.
- `src/ui/GarageScreen.ts`, `src/ui/RaceResultsScreen.ts` — отображение `<PLANET> — TRACK X/4`, `PLANET X/4`, названия следующей трассы и итогов серии 4 гонок.
- `src/main.ts` — регистрация состояния `'Victory'`, передача `planet.theme` и `planet.botSkill`, переход в `Victory` при `championship_won`, сброс прогресса через `resetProfile()` по кнопке `NEW CAREER`.

### Результаты проверок
- `npm run typecheck` — успешно (код `0`).
- `npm run build` — успешно (код `0`, Vite production bundle собран за 784 ms).
- `validateAllCatalogTracks()` — все 16 трасс прошли валидацию без ошибок (`isTrackClockwise === true`, отсутствие самопересечений/наложений, стартовая решётка `>= 224`, 4 круга, 8 чекпоинтов, 4 стартовые позиции, валидные трамплины и пикапы).
