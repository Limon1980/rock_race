# Task 23 — Уровни сложности (`EASY` / `NORMAL` / `HARD`), усиление ботов и мягкий rubberbanding

- **Статус:** `DONE`
- **Зависимости:** `task-20-track-variety-and-offset-ramps-done.md` (рекомендуется выполнять после `task-21` и `task-22`, чтобы использовать актуальный `PlayerProfile` и `CarStats`)
- **Цель:** добавить выбор уровня сложности (`EASY` / `NORMAL` / `HARD`) на экранах `Title` и `SelectHero` с сохранением в профиль, существенно оживить и усилить ИИ ботов (темп, прохождение шпилек, агрессия ракет/мин, объезд и перепрыгивание мин), ввести мягкий rubberbanding в одиночном режиме и начислять `+25%` к призовым деньгам и `SCORE` на `HARD`.

---

## 1. Затрагиваемые модули и файлы

- `src/types/game.ts` — тип `DifficultyLevel = 'easy' | 'normal' | 'hard'`, поле `difficulty: DifficultyLevel` в `PlayerProfile`, интерфейс `CarPhysicsStepOptions` (`paceMultiplier?`).
- `src/core/GameData.ts` — каталог `DIFFICULTY_ORDER`, `DIFFICULTY_CONFIG` (единые множители скорости/разгона, точности поворотов, агрессии оружия, реакции на мины, rubberbanding и бонуса наград).
- `src/core/ProfileStorage.ts` — дефолт `difficulty: 'normal'` и безопасная валидация/санитизация в `validateProfileData`.
- `src/physics/carPhysics.ts` — опциональный параметр `stepOptions?: CarPhysicsStepOptions` в `stepCarPhysics` для чистого применения `paceMultiplier` (clamp `0.92..1.08`) без мутации `car.stats`.
- `src/entities/CarFactory.ts` — учёт `profile.difficulty` (через `DIFFICULTY_CONFIG`) в `createRaceCars` для масштабирования скорости, разгона и сцепления ботов относительно класса/планеты.
- `src/entities/botAI.ts` — расширение `BotAIConfig` (`preset?: DifficultyLevel`, `enableRubberbanding?: boolean`), улучшение прохождения поворотов и апексов на `HARD`, масштабирование агрессии ракет и сброса мин лидером, объезд/прыжок через мины спереди, метод `computeRubberbandScale(car, race)`.
- `src/core/RaceProgress.ts` — поддержка `rewardMultiplier` в `buildRaceResults(race, options?)` для бонуса `+25%` к `prizeMoney` и `scoreEarned` на `HARD`.
- `src/ui/TitleScreen.ts` — компактный 3-позиционный переключатель `DIFFICULTY: EASY | NORMAL | HARD` (мышь + клавиатура) с отображением бонуса `+25% $ & SCORE` для `HARD`.
- `src/ui/HeroSelectScreen.ts` — выбор/подтверждение сложности при старте новой карьеры, передача `(heroId, difficulty)` в `onConfirmHero`.
- `src/ui/RaceResultsScreen.ts` — отображение бейджа `HARD +25% BONUS` рядом с наградами в одиночном заезде на сложности `HARD`.
- `src/main.ts` — связывание переключателя сложности с `state.profile.difficulty`, сохранение в `localStorage`/`ProfileSync`, передача `preset` + `enableRubberbanding: true` в `BotAIController`, `paceMultiplier` в `stepCarPhysics` и `rewardMultiplier` в `buildRaceResults` (только для одиночной карьеры).
- `server/src/validation/profileValidation.ts`, `server/src/db/MySqlRepository.ts`, `server/sql/schema.sql` — валидация и сохранение `PlayerProfile.difficulty` на сервере (с безопасной идемпотентной миграцией колонки `difficulty` в `MySqlRepository.initSchema()`).

> **Инвариант онлайн-режима:** в мультиплеере (`server/src/game/RoomRaceEngine.ts`) `enableRubberbanding` всегда `false`, `preset` остаётся `'normal'` (с масштабированием только по `planet.botSkill`), а `rewardMultiplier` всегда `1.0`, чтобы не нарушать честность PvP и таблицы лидеров.

---

## 2. Функциональные требования

### 2.1 Типы и конфигурация сложности (`src/types/game.ts`, `src/core/GameData.ts`)
1. В `src/types/game.ts`:
   ```ts
   export type DifficultyLevel = 'easy' | 'normal' | 'hard';

   export interface CarPhysicsStepOptions {
     /** Динамический множитель скорости/разгона для мягкого rubberbanding (clamp 0.92..1.08; по умолчанию 1.0). */
     paceMultiplier?: number;
   }
   ```
   Добавить `difficulty: DifficultyLevel;` в `PlayerProfile`.
2. В `src/core/GameData.ts` определить единую таблицу `DIFFICULTY_CONFIG: Record<DifficultyLevel, DifficultyPreset>`:
   ```ts
   export type BotMineReactionMode = 'low' | 'jump' | 'evade_or_jump';

   export interface DifficultyPreset {
     id: DifficultyLevel;
     label: string;
     description: string;
     accentColor: string;
     botSpeedScale: number;        // множитель скорости и разгона ботов
     botGripScale: number;         // множитель сцепления/поворачиваемости ботов
     corneringPrecision: number;   // точность оценки кривизны и раннего торможения
     weaponAggression: number;     // частота стрельбы ракетами и сброса мин
     mineReaction: BotMineReactionMode;
     rubberbandMaxBoost: number;   // макс. доп. ускорение отстающих ботов (0..0.08)
     rubberbandMaxSlowdown: number;// макс. притормаживание уехавших лидеров (0..0.06)
     rewardMultiplier: number;     // множитель prizeMoney и scoreEarned
   }
   ```
   Конкретные значения пресетов:
   - **`easy`**: `botSpeedScale: 0.85`, `botGripScale: 0.92`, `corneringPrecision: 0.78`, `weaponAggression: 0.60`, `mineReaction: 'low'`, `rubberbandMaxBoost: 0.00`, `rubberbandMaxSlowdown: 0.06`, `rewardMultiplier: 1.00`, `accentColor: '#4ade80'`, `description: 'RELAXED BOTS • STANDARD REWARDS'`.
   - **`normal`**: `botSpeedScale: 0.96`, `botGripScale: 1.00`, `corneringPrecision: 0.96`, `weaponAggression: 1.00`, `mineReaction: 'jump'`, `rubberbandMaxBoost: 0.05`, `rubberbandMaxSlowdown: 0.04`, `rewardMultiplier: 1.00`, `accentColor: '#fbbf24'`, `description: 'BALANCED CHALLENGE • STANDARD REWARDS'`.
   - **`hard`**: `botSpeedScale: 1.05`, `botGripScale: 1.08`, `corneringPrecision: 1.15`, `weaponAggression: 1.45`, `mineReaction: 'evade_or_jump'`, `rubberbandMaxBoost: 0.08`, `rubberbandMaxSlowdown: 0.00`, `rewardMultiplier: 1.25`, `accentColor: '#f87171'`, `description: 'SMART AGGRESSIVE BOTS • +25% $ & SCORE'`.

### 2.2 Валидация и персистентность (`ProfileStorage.ts` + `/server/`)
1. `ProfileStorage.ts`: `createDefaultProfile(heroId = 'jake', difficulty: DifficultyLevel = 'normal')`, хелпер `isDifficultyLevel(value)` (валидирует `'easy' | 'normal' | 'hard'`, fallback `'normal'`). Старые сохранения из `localStorage` без поля `difficulty` автоматически и безопасно получают `'normal'`.
2. `server/src/validation/profileValidation.ts`: добавить `sanitizeDifficulty(raw)` и сохранять `difficulty` в `createDefaultServerProfile` и `sanitizePlayerProfile`.
3. `server/src/db/MySqlRepository.ts` и `server/sql/schema.sql`:
   - Добавить колонку `difficulty VARCHAR(12) NOT NULL DEFAULT 'normal'` в `schema.sql` и `CREATE_PLAYERS_TABLE_SQL`.
   - В `initSchema()` выполнить идемпотентную проверку через `INFORMATION_SCHEMA.COLUMNS`: если колонки `difficulty` в таблице `players` ещё нет — выполнить `ALTER TABLE players ADD COLUMN difficulty VARCHAR(12) NOT NULL DEFAULT 'normal' AFTER sound_muted`.
   - Читать/записывать `difficulty` в `rowToPlayerRecord`, `createPlayer` и `updateProfile`.

### 2.3 Меню выбора сложности (`TitleScreen.ts`, `HeroSelectScreen.ts`, `main.ts`)
1. **`TitleScreen.ts`:**
   - Добавить коллбэк `onChangeDifficulty: (difficulty: DifficultyLevel) => void` в `TitleScreenCallbacks`.
   - Разместить стилизованный компактный переключатель `DIFFICULTY: [ EASY ] [ NORMAL ] [ HARD ]` на титульном экране (аккуратно вписать в вертикальную сетку `960×540` между плашкой сохранения и кнопками или под кнопкой `TOP RACERS` выше нижней подсказки — так, чтобы ничего не перекрывало логотип, 4 основные кнопки и нижний бар управления!).
   - Поддержать выбор кликом мыши по любой из 3 кнопок, а также переключение стрелками `ArrowLeft`/`ArrowRight` (или `A`/`D`) с клавиатуры.
   - При выборе `HARD` рядом/под переключателем подсвечивать `+25% $ & SCORE`.
   - В `main.ts` при изменении сложности на `Title` обновлять `state.profile.difficulty` (и, если профиль уже сохранён в `localStorage`, сразу сохранять через `saveProfile` + `profileSync.scheduleProfileSync`, а также синхронизировать `titleScreen.refreshSavedProfile()`).
2. **`HeroSelectScreen.ts`:**
   - Добавить компактный переключатель `DIFFICULTY: [ EASY ] [ NORMAL ] [ HARD ]` между табличкой бонусов героя и кнопкой `CONFIRM DRIVER` (или скорректировать отступы портрета/таблички на 12–16 px, чтобы все элементы дышали и не пересекались).
   - Инициализировать выбранную сложность из `state.profile.difficulty` в `onEnter`.
   - Поддержать клик мышью и переключение клавишами `ArrowUp`/`ArrowDown` (или `Q`/`E` / клик), при этом `ArrowLeft`/`ArrowRight` продолжают переключать героев.
   - Обновить коллбэк `onConfirmHero: (heroId: HeroId, difficulty: DifficultyLevel) => void` и передавать `difficulty` в `createDefaultProfile(heroId, difficulty)` в `main.ts`.

### 2.4 Масштабирование ботов и чистый `paceMultiplier` (`CarFactory.ts`, `carPhysics.ts`)
1. **`CarFactory.ts` (`createRaceCars`):**
   - Добавить опциональный параметр `difficulty: DifficultyLevel = 'normal'` (или читать `profile.difficulty`).
   - Итоговый коэффициент темпа ботов комбинирует планетарный `botSkill` и пресет сложности `DIFFICULTY_CONFIG[difficulty].botSpeedScale`:
     - например, `planetFactor = 0.90 + (effectiveSkill - 0.70) * 0.34` (от `0.90` на `CHEM VI` до `1.02` на `INFERNO`);
     - `baseBotScale = clamp(preset.botSpeedScale * planetFactor, 0.76, 1.14)`.
   - Помимо `maxSpeed` и `acceleration`, масштабировать `turnRate` и `lateralGrip` ботов на `preset.botGripScale` (чтобы на `HARD` боты уверенно держали шпильки без постоянных вылетов в отбойник).
   - Для 3 ботов сохранить лёгкий разброс темпа `[+0.02, 0, -0.02]`, чтобы пелотон не ехал идеально склеенным блоком.
2. **`carPhysics.ts` (`stepCarPhysics`):**
   - Добавить опциональный 5-й аргумент `stepOptions?: CarPhysicsStepOptions`.
   - Вычислить `const paceScale = Number.isFinite(stepOptions?.paceMultiplier) ? clamp(stepOptions.paceMultiplier!, 0.92, 1.08) : 1.0;`
   - Умножить `effectiveAccel` и `effectiveMaxSpeed` на `paceScale` (не мутируя `car.stats`!).

### 2.5 Усиление интеллекта ботов и мягкий rubberbanding (`src/entities/botAI.ts`)
1. Расширить `BotAIConfig`:
   ```ts
   export interface BotAIConfig {
     difficulty: number;            // планетарный botSkill (0.70..1.05)
     preset?: DifficultyLevel;      // 'easy' | 'normal' | 'hard' (по умолчанию 'normal')
     enableRubberbanding?: boolean; // true в одиночке, false в онлайне (по умолчанию false)
   }
   ```
2. **Точность поворотов и дрифт:**
   - На `HARD` (`corneringPrecision = 1.15`):
     - расширить горизонт оценки кривизны до `1..15` узлов (чтобы заранее сбрасывать скорость перед резкой шпилькой);
     - определять направление предстоящего поворота (знаковый суммарный поворот `signedCurvature`) и при входе в крутой поворот плавно смещать `effectiveLane` к **внутреннему апексу** (с безопасным запасом от борта `>= 38 ед.`), вместо того чтобы сносить к внешнему отбойнику;
     - точнее дозировать торможение перед шпильками (`brake = true` заранее, если текущая скорость существенно выше `cornerTargetSpeed`), сводя к минимуму удары в борта.
   - На `EASY` (`corneringPrecision = 0.78`): чуть более поздняя реакция на поворот и шире допуск по углу `turnDeadzone` (`~0.11` вместо `0.06` на `HARD`).
3. **Агрессия оружия (`weaponAggression`):**
   - Кулдаун принятия боевых решений `combatCooldown` делится на `weaponAggression` (на `HARD` боты стреляют ощутимо чаще, на `EASY` — реже).
   - **Ракеты:** на `HARD` добавить лёгкое линейное упреждение по скорости цели (`leadTime ~ 0.12..0.20 с`) при проверке попадания игрока/соперника в конус стрельбы и увеличить дальность прицела.
   - **Мины лидера:**
     - Когда бот едет **первым (`car.rank === 1`)** или впереди ближайшего соперника (на расстоянии `45..260` ед. позади в конусе `±0.65 рад`), на `HARD` он активно сбрасывает мины по курсу преследователя (и даже при `rank === 1` может сбросить тактическую мину на узком участке перед входом в поворот, если `car.ammo.mines > 0` и сзади едет соперник в пределах `320` ед.).
     - На `EASY` мины сбрасываются заметно реже и только в упор (`< 140` ед.).
4. **Реакция на мины спереди (`mineReaction`):**
   - Заменить булеву `hasMineAhead` на `findMineAhead(bot, race): { forwardDist: number; signedLateral: number } | null` (дистанция сканирования до `165` ед. на `HARD`, `120` на `NORMAL`).
   - В зависимости от `preset.mineReaction`:
     - **`'low'` (`EASY`):** прыжок перед миной срабатывает редко (детерминированная или вероятностная реакция ~25%, чтобы боты на лёгком уровне иногда подрывались).
     - **`'jump'` (`NORMAL`):** если есть `car.ammo.jumps > 0` и мина впереди в `26..118` ед. — `jump = true`.
     - **`'evade_or_jump'` (`HARD`):**
       - если мина замечена заранее (`forwardDist > 75`) и на трассе есть свободное место сбоку от мины (выбрать сторону от мины к центру полотна с запасом от борта `>= 36 ед.`) — задать временный приоритетный `evadeLaneOffset` (хранится в `BotRuntimeState` с коротким таймером `0.55 с`), чтобы **объехать** мину, не тратя заряд прыжка;
       - если объехать невозможно (коридор узкий, мина слишком близко `forwardDist <= 95` и `|signedLateral| <= 32`) — перепрыгнуть её через `jump = true` (если есть заряд).
5. **Мягкий rubberbanding (`computeRubberbandScale(car: Car, race: RaceSessionState): number`):**
   - Если `!this.enableRubberbanding` или `car.isPlayer` или `car.finished` — возвращает `1.0`.
   - Находит машину игрока `playerCar = race.cars.find(c => c.isPlayer)`. Если её нет или `playerCar.finished` — возвращает `1.0`.
   - Вычисляет разницу прогресса в чекпоинтах: `const gap = playerCar.raceProgress - car.raceProgress;` (где 1 полный круг = `track.checkpoints.length`, обычно `8`; полкруга = `4.0`).
   - Если `gap > 1.8` (игрок уехал далеко вперёд) и `preset.rubberbandMaxBoost > 0`:
     - плавный `t = smoothstep((gap - 1.8) / 2.7)` (выходит на максимум около `4.5` чекпоинтов ≈ полкруга);
     - возвращает `1 + preset.rubberbandMaxBoost * t` (`+5%` на `NORMAL`, `+8%` на `HARD`).
   - Если `gap < -2.2` (бот-лидер сильно оторвался от игрока) и `preset.rubberbandMaxSlowdown > 0`:
     - плавный `t = smoothstep((-gap - 2.2) / 2.8)`;
     - возвращает `1 - preset.rubberbandMaxSlowdown * t` (`-4%` на `NORMAL`, `-6%` на `EASY`, на `HARD` `0%`).
   - Возвращаемое значение всегда в `[0.92, 1.08]`.

### 2.6 Бонус `+25%` к наградам на `HARD` (`RaceProgress.ts`, `RaceResultsScreen.ts`, `main.ts`)
1. В `src/core/RaceProgress.ts` расширить сигнатуру:
   ```ts
   export interface BuildRaceResultsOptions {
     rewardMultiplier?: number; // по умолчанию 1.0; на HARD в одиночке = 1.25
   }

   export function buildRaceResults(
     race: RaceSessionState,
     options?: BuildRaceResultsOptions,
   ): RaceResultEntry[]
   ```
   - Для `prizeMoney` и `scoreEarned` применять `multiplier = clamp(options?.rewardMultiplier ?? 1, 1, 2)` (например, округляя до целого или кратного 5/10: `Math.round(PRIZE_BY_RANK[rank] * multiplier)`, `Math.round(SCORE_BY_RANK[rank] * multiplier)` → на 1-м месте `$4,000 → $5,000`, `400 → 500`; на 2-м `$2,500 → $3,125`, `250 → 313`; на 3-м `$1,500 → $1,875`, `150 → 188`; на 4-м `$800 → $1,000`, `50 → 63`).
   - `pickupMoney` и `killBonus` остаются без множителя (как точная сумма собранного на трассе).
2. В `src/main.ts` при завершении одиночного заезда передавать `{ rewardMultiplier: DIFFICULTY_CONFIG[gameState.profile.difficulty].rewardMultiplier }` в `buildRaceResults`, а также передавать `difficulty: gameState.profile.difficulty` в `raceResultsScreen.setResultsData(...)`.
3. В `src/ui/RaceResultsScreen.ts` при `!isOnline && difficulty === 'hard'` отображать яркий компактный бейдж `HARD BONUS: +25% $ & SCORE` рядом с блоком наград.

---

## 3. Критерии приёмки (Definition of Done)

- [x] На экранах `Title` и `SelectHero` работает переключатель `EASY / NORMAL / HARD` (клик мышью и клавиатура), без наложений на существующие кнопки и подсказки.
- [x] Выбранная сложность сохраняется в `PlayerProfile.difficulty` (`localStorage` + валидация и MySQL на сервере с безопасной миграцией); старые профили без поля `difficulty` корректно загружаются как `'normal'`.
- [x] Разница между `EASY`, `NORMAL` и `HARD` чётко ощущается в гонке:
  - на `EASY` боты едут медленнее (`0.85×`) и реже атакуют;
  - на `HARD` боты быстрее (`1.05×`), заранее тормозят перед шпильками, режут апекс, активно стреляют ракетами, минируют трассу будучи лидером, а также объезжают или перепрыгивают мины игрока спереди.
- [x] Мягкий rubberbanding работает только в одиночном режиме (в пределах `+5%..+8%` / `-4%..-6%`), не вызывает резких телепортов/рывков и полностью отключён в онлайне.
- [x] На сложности `HARD` в одиночном заезде призовые `prizeMoney` и очки `scoreEarned` увеличены на `+25%`, и на экране `RaceResults` отображается пометка `HARD BONUS +25%`.
- [x] `npm run typecheck`, `npm run build` и серверные `npm run typecheck` + `npm run build` проходят без единой ошибки (без `any` и `@ts-ignore`).

---

## 4. Проверка

1. Терминал (PowerShell):
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. Ручная проверка в браузере (`npm run dev`):
   - На `Title` переключить сложность `EASY → NORMAL → HARD`, перезагрузить страницу — убедиться, что выбранная сложность сохранилась (если есть профиль) и корректно подтягивается в `SelectHero` при `NEW CAREER`.
   - Запустить заезд на `EASY`: убедиться, что боты ощутимо спокойнее и проще обгоняются.
   - Запустить заезд на `HARD`:
     - оценить темп ботов и прохождение шпилек (минимум ударов в отбойник);
     - сбросить мину прямо перед ботом на широком участке — увидеть объезд смещением полосы или своевременный прыжок;
     - финишировать 1-м и проверить на экране `RaceResults`, что начислено `$5,000` призовых и `+500 SCORE` + отображён бейдж `HARD BONUS +25%`.
   - Проверить, что в онлайн-лобби/гонке (при наличии локального сервера) игра по-прежнему стартует и работает без ошибок валидации профиля.


---

## Отчёт о выполнении

### Изменённые файлы
- `src/types/game.ts` — добавлены тип `DifficultyLevel`, интерфейс `CarPhysicsStepOptions` (`paceMultiplier?`) и поле `difficulty` в `PlayerProfile`.
- `src/core/GameData.ts` — добавлены `BotMineReactionMode`, `DifficultyPreset`, `DIFFICULTY_ORDER`, `DIFFICULTY_CONFIG` (`easy` / `normal` / `hard`) и хелпер `getDifficultyPreset`.
- `src/core/ProfileStorage.ts` — добавлен хелпер `isDifficultyLevel`, дефолт `'normal'` в `createDefaultProfile(heroId, difficulty)` и безопасная санитизация в `validateProfileData`.
- `src/physics/carPhysics.ts` — добавлен опциональный 5-й аргумент `stepOptions?: CarPhysicsStepOptions` в `stepCarPhysics` с clamp `paceMultiplier` в `[0.92, 1.08]` без мутации `car.stats`.
- `src/entities/CarFactory.ts` — добавлена поддержка `gripScale` и учёт `DIFFICULTY_CONFIG[difficulty]` (`botSpeedScale` + `botGripScale` + `planetFactor`) в `createRaceCars`.
- `src/entities/botAI.ts` — расширен `BotAIConfig` (`preset`, `enableRubberbanding`), реализованы знаковая кривизна и вход по внутреннему апексу на `HARD`, раннее торможение перед шпильками, масштабирование агрессии ракет (с упреждением цели) и тактического минирования лидером, метод `findMineAhead` с реакциями `'low' | 'jump' | 'evade_or_jump'` (объезд смещением полосы или прыжок), а также плавный `computeRubberbandScale`.
- `src/core/RaceProgress.ts` — добавлена опция `BuildRaceResultsOptions.rewardMultiplier` в `buildRaceResults` для `+25%` к `prizeMoney` и `scoreEarned` (без изменения `pickupMoney` и `killBonus`).
- `src/ui/TitleScreen.ts` — добавлен компактный переключатель `DIFFICULTY: EASY | NORMAL | HARD` (клик мышью + `Left/Right` / `A/D`) с описанием и подсветкой `+25% $ & SCORE` для `HARD`.
- `src/ui/HeroSelectScreen.ts` — добавлен выбор сложности (`Up/Down` / `Q/E` / мышь) с передачей `(heroId, difficulty)` в `onConfirmHero`.
- `src/ui/RaceResultsScreen.ts` — добавлен бейдж `HARD +25%` и пометка `HARD BONUS: +25% $ & SCORE` в одиночном заезде на `HARD`.
- `src/main.ts` — интеграция выбора сложности с `state.profile`, сохранением и синхронизацией, передача `preset` + `enableRubberbanding: true` в `BotAIController`, `paceMultiplier` в `stepCarPhysics` и `rewardMultiplier` в `buildRaceResults` (инвариант онлайна в `RoomRaceEngine` сохранён).
- `server/src/validation/profileValidation.ts`, `server/sql/schema.sql`, `server/src/db/MySqlRepository.ts` — валидация `sanitizeDifficulty`, колонка `difficulty VARCHAR(12) NOT NULL DEFAULT 'normal'`, идемпотентная миграция через `INFORMATION_SCHEMA.COLUMNS` в `MySqlRepository.init()` и чтение/запись поля.

### Результаты верификации
- `npm run typecheck` — `0` ошибок.
- `npm run build` — успешная сборка Vite (`dist/assets/index-CybazUFu.js`).
- `cd server; npm run typecheck; npm run build` — `0` ошибок, успешная сборка `server/dist/index.js`.
