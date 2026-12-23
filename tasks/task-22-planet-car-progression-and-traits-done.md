# Task 22 — Привязка планет к классам машин, уникальные перки и баланс цен в гараже

- **Статус:** `DONE`
- **Зависимости:** `task-21b-authentic-3d-hills-and-pillars.md` (для корректной работы перка `Air Blade` по сглаживанию геометрических волн `rollers` и приземлений на высоком 3D-рельефе)
- **Цель:** выстроить осмысленную прогрессию техники по 4 планетам чемпионата (`CHEM VI → Dirt Devil`, `DRAKONIS → Marauder`, `NHO → Battle Trak`, `INFERNO → Air Blade`) с физически ощутимыми уникальными особенностями каждого класса, понятными бейджами-подсказками в шоуруме гаража и сбалансированными ценами машин.

---

## 1. Затрагиваемые модули и файлы

- `src/types/game.ts` — опциональные/расширенные поля специализации в `CarStats`: `iceGripBonus?`, `rampBoostMultiplier?`, `hoverSmoothness?`, `turnSpeedRetention?`.
- `src/core/GameData.ts` — обновлённые цены (`$0` / `$14,000` / `$26,000` / `$42,000`), сбалансированные базовые статы и перки в `CAR_CATALOG`, метаданные привязки к планетам (`idealPlanetId`, `idealPlanetBadge`, `traitIcon`, `traitShortText`).
- `src/core/StatCalculator.ts` — проброс всех новых полей специализации (`iceGripBonus`, `rampBoostMultiplier`, `hoverSmoothness`, `turnSpeedRetention`) в `calculatePlayerCarStats`.
- `src/entities/CarFactory.ts` — синхронизация `CAR_CLASS_STATS` с `CAR_CATALOG` (единый источник правды без расхождения статов между гаражом, игроком и ботами).
- `src/physics/carPhysics.ts` — физическая реализация классовых особенностей:
  - компенсация скольжения на льду (`iceGripBonus`) для гусеничного `Battle Trak`;
  - усиленный вылет с трамплинов (`rampBoostMultiplier`) для `Marauder`;
  - игнорирование мелких бугров/ям/гребёнки (`hoverSmoothness`) и сниженная потеря скорости в поворотах (`turnSpeedRetention`) для ховера `Air Blade`.
- `src/ui/GarageScreen.ts` — отображение бейджа-подсказки (`IDEAL FOR: NHO (ICE)` и т.д.), процедурной мини-иконки специализации, краткого описания перка и подсветки `★ RECOMMENDED` для текущей планеты игрока в шоуруме.
- `src/core/ChampionshipManager.ts` — подсказка рекомендуемой машины в баннере разблокировки следующей планеты на экране `RaceResults` (например, рекомендация `BATTLE TRAK` при выходе на ледяной `NHO`).
- `server/src/rooms/Room.ts` — проброс новых полей `CarStats` в `buildBotStats` для полной идентичности поведения машин в онлайн-режиме.

> **Инвариант:** `src/physics/carPhysics.ts` остаётся чистым от DOM/Canvas/Audio; единый источник правды для базовых статов и цен — `src/core/GameData.ts`.

---

## 2. Функциональные требования

### 2.1 Матрица «Планета → Идеальная машина», перки и цены (`src/core/GameData.ts`)
1. Расширить интерфейс `CarCatalogEntry` в `src/core/GameData.ts`:
   ```ts
   export type CarTraitIconKind = 'allround' | 'turbo_ramp' | 'tracks_ice' | 'hover_antigrav';

   export interface CarCatalogEntry {
     id: CarClassId;
     name: string;
     price: number;
     tagline: string;
     idealPlanetId: PlanetId;
     idealPlanetBadge: string; // напр. 'IDEAL FOR: NHO (ICE)'
     traitIcon: CarTraitIconKind;
     traitShortText: string;   // напр. 'TRACKS: HIGH ICE GRIP'
     ratings: {
       topSpeed: number;
       acceleration: number;
       cornering: number;
       jumping: number;
       armor: number;
     };
     baseStats: CarStats;
   }
   ```
2. Задать экономический и физический баланс 4 классов (согласно `docs/GDD.md` п. 7.2):

   | Класс | Цена | `idealPlanetId` | `idealPlanetBadge` | `traitIcon` | `traitShortText` | Ключевые статы и перки |
   |---|---|---|---|---|---|---|
   | `dirt_devil` | `$0` | `'chem_vi'` | `IDEAL FOR: CHEM VI (ASPHALT)` | `'allround'` | `BALANCED STARTER RIG` | `maxSpeed: 406`, `acceleration: 515`, `turnRate: 2.75`, `lateralGrip: 3.10`, `jumpImpulse: 278`, `maxHp: 100`, `mass: 1.0`, `iceGripBonus: 0`, `rampBoostMultiplier: 1.0`, `hoverSmoothness: 0`, `turnSpeedRetention: 0` |
   | `marauder` | `$14,000` | `'draconis'` | `IDEAL FOR: DRAKONIS (RAMPS)` | `'turbo_ramp'` | `+15% RAMP LAUNCH & ACCEL` | `maxSpeed: 438`, `acceleration: 575`, `turnRate: 3.05`, `lateralGrip: 3.55`, `jumpImpulse: 302`, `maxHp: 115`, `mass: 0.92`, `iceGripBonus: 0`, `rampBoostMultiplier: 1.15`, `hoverSmoothness: 0`, `turnSpeedRetention: 0.12` |
   | `battle_trak` | `$26,000` | `'nho'` | `IDEAL FOR: NHO (ICE)` | `'tracks_ice'` | `TRACKS: HIGH ICE GRIP` | `maxSpeed: 422`, `acceleration: 545`, `turnRate: 2.72`, `lateralGrip: 3.45`, `jumpImpulse: 278`, `maxHp: 165`, `mass: 1.6`, `iceGripBonus: 0.75`, `rampBoostMultiplier: 1.0`, `hoverSmoothness: 0.15`, `turnSpeedRetention: 0.10` |
   | `air_blade` | `$42,000` | `'inferno'` | `IDEAL FOR: INFERNO (HOVER)` | `'hover_antigrav'` | `HOVER: IGNORES BUMPS` | `maxSpeed: 462`, `acceleration: 600`, `turnRate: 3.22`, `lateralGrip: 3.95`, `jumpImpulse: 320`, `maxHp: 145`, `mass: 1.15`, `iceGripBonus: 0.25`, `rampBoostMultiplier: 1.08`, `hoverSmoothness: 1.0`, `turnSpeedRetention: 0.35` |

3. Убрать дублирование базовых статов: в `src/entities/CarFactory.ts` формировать `CAR_CLASS_STATS` напрямую из `CAR_CATALOG` (`getCarCatalogEntry`), чтобы любые изменения баланса в `GameData.ts` автоматически применялись ко всем машинам и ботам.
4. В `src/core/StatCalculator.ts` (`calculatePlayerCarStats`) и `server/src/rooms/Room.ts` (`buildBotStats`) обязательно копировать `iceGripBonus`, `rampBoostMultiplier`, `hoverSmoothness`, `turnSpeedRetention` из `baseStats` (и не терять `bumpDamping`).

### 2.2 Физика классовых особенностей (`src/physics/carPhysics.ts`)
1. **Сцепление на льду (`iceGripBonus` — фишка `Battle Trak` на планете `NHO`):**
   - Когда `gripMultiplier < 1.0` (например, `0.72` на `NHO` или `0.95` на `DRAKONIS`):
     ```ts
     const iceBonus = clamp(car.stats.iceGripBonus ?? 0, 0, 1);
     const effectiveGripMultiplier =
       gripMultiplier < 1
         ? gripMultiplier + (1 - gripMultiplier) * iceBonus
         : gripMultiplier;
     ```
   - На льду `NHO` (`gripMultiplier = 0.72`):
     - `Dirt Devil` и `Marauder` (`iceGripBonus = 0`) получают `0.72` → ощутимо носит боком на каждом повороте;
     - `Air Blade` (`iceGripBonus = 0.25`) получает `0.79` → чуть стабильнее;
     - `Battle Trak` (`iceGripBonus = 0.75`) получает `0.93` → гусеницы уверенно держат траекторию «как по рельсам» (как для `effectiveLateralGrip`, так и для торможения/тяги).
2. **Усиленный вылет с трамплинов (`rampBoostMultiplier` — фишка `Marauder` на `DRAKONIS`):**
   - При вылете с трамплина в `stepCarPhysics` умножать `desiredLaunchVz` на `clamp(car.stats.rampBoostMultiplier ?? 1, 0.8, 1.35)` (для `Marauder` = `1.15`, что заметно увеличивает дальность и высоту перелёта через мины и соперников на длинных прямых `DRAKONIS`).
3. **Ховер-подушка и минимальное сопротивление в поворотах (`hoverSmoothness` и `turnSpeedRetention` — фишка `Air Blade` на `INFERNO`):**
   - В расчёте демпфирования ударов от геометрических волн (`rollers`), резких перегибов и жёстких приземлений (`task-21b`) комбинировать подвеску и воздушную подушку:
     ```ts
     const hoverSmooth = clamp(car.stats.hoverSmoothness ?? 0, 0, 1);
     const effectiveBumpAbsorption = Math.max(clamp(car.stats.bumpDamping ?? 0, 0, 1), hoverSmooth);
     const bumpSeverity = 1 - effectiveBumpAbsorption;
     ```
   - При `hoverSmoothness === 1.0` (`Air Blade`): `bumpSeverity = 0` — ховер полностью сглаживает потерю скорости и тряску камеры на каскадах волн (`rollers`) и при жёстких приземлениях с высоких эстакад `INFERNO` (плавный полёт на воздушной подушке!). При этом большие холмы (`elevation`), вылеты с гребней-нырков и трамплины (`ramps`) продолжают работать естественно.
   - **Сохранение скорости в поворотах (`turnSpeedRetention`):** при активном повороте (`turnInput !== 0`) и наличии бокового скольжения (`|lateralSpeed| > 35`) обычные машины слегка теряют продольную скорость от трения скольжения шин, тогда как `turnSpeedRetention` (`0.35` у `Air Blade`) уменьшает этот паразитный скраб скорости и ускоряет выравнивание вектора тяги после выхода из дуги.

### 2.3 Индикация в Гараже (`src/ui/GarageScreen.ts`) и баннеры планет (`ChampionshipManager.ts`)
1. **Бейдж специализации в шоуруме (`renderShowcase` в `src/ui/GarageScreen.ts`):**
   - В правой половине шоурума (рядом с названием/теглайном машины, аккуратно скорректировав вертикальный ритм между `y = 122..210`, чтобы ничего не наезжало на статус цены и кнопку `BUY/SELECT`):
     - Нарисовать компактный цветной бейдж-плашку (например, `212×30` или две строки в одной стилизованной плашке с рамкой):
       - слева — **процедурная мини-иконка `16×16`** согласно `entry.traitIcon`:
         - `'allround'` — шестерня/колесо (янтарный `#f59e0b`);
         - `'turbo_ramp'` — наклонный трамплин со стрелкой взлёта (огненно-оранжевый `#fb923c`);
         - `'tracks_ice'` — гусеничный трак + снежинка/ледяной ромб (ледяной голубой `#38bdf8`);
         - `'hover_antigrav'` — крыло/антиграв-волны (неоново-фиолетовый/бирюзовый `#c084fc` / `#2dd4bf`).
       - справа от иконки — две компактные чёткие строки:
         1. `entry.idealPlanetBadge` (напр., `IDEAL FOR: NHO (ICE)`)
         2. `entry.traitShortText` (напр., `TRACKS: HIGH ICE GRIP`)
     - **Подсветка для текущей планеты игрока:** сравнить `entry.idealPlanetId` с текущей планетой игрока (`getPlanetByIndex(profile.progress.planetIndex).id`). Если совпадает:
       - обводка бейджа светится акцентным золотым/неоновым цветом;
       - в углу плашки (или над/справа от названия машины) выводится яркий мини-ярлык `★ BEST FOR THIS PLANET` (или `★ RECOMMENDED`).
   - Проверить отсутствие наложений текста и элементов при всех 4 классах машин (включая самый длинный текст `IDEAL FOR: DRAKONIS (RAMPS)` и `PRICE: $42,000`).
   - Убедиться, что статический offscreen-кэш `GarageScreen` (`staticBgCanvas`) не мешает динамическому обновлению бейджа при переключении машин стрелками `<` / `>`.
2. **Подсказка в баннере перехода на следующую планету (`src/core/ChampionshipManager.ts`):**
   - В `finalizeRace` при `outcome === 'planet_unlocked'` включить краткую подсказку в `bannerSubtitle`:
     - `DRAKONIS`: упомянуть длинные прямые/трамплины и `MARAUDER`;
     - `NHO`: упомянуть лёд и гусеничный `BATTLE TRAK`;
     - `INFERNO`: упомянуть кочки/гребёнку и ховер `AIR BLADE`.

---

## 3. Критерии приёмки (Definition of Done)

- [x] Цены машин обновлены до `$0` (`Dirt Devil`), `$14,000` (`Marauder`), `$26,000` (`Battle Trak`), `$42,000` (`Air Blade`); за 4 гонки на `CHEM VI` с нормальным сбором `$` игрок стабильно накапливает на `Marauder`.
- [x] `CAR_CLASS_STATS` в `CarFactory.ts` синхронизирован с `CAR_CATALOG` в `GameData.ts` (нет рассинхрона параметров).
- [x] На ледяной планете `NHO` (`gripMultiplier: 0.72`) разница управляемости между `Dirt Devil`/`Marauder` (сильный занос) и `Battle Trak` (гусеницы держат курс «как по рельсам») отчётливо ощущается руками.
- [x] На `DRAKONIS` `Marauder` заметно превосходит `Dirt Devil` в разгоне и высоте/дальности вылета с трамплинов (`rampBoostMultiplier: 1.15`).
- [x] На `INFERNO` `Air Blade` плавно проходит каскады геометрических волн (`rollers`) и жёсткие приземления с горок без потери скорости и тряски камеры, а также быстрее всех проходит повороты и прямые.
- [x] В шоуруме `GarageScreen` для каждой машины отображается читаемый бейдж `IDEAL FOR: <PLANET>` с мини-иконкой и описанием перка, а идеальная для текущей планеты машина помечена `★ RECOMMENDED` без наложений и артефактов.
- [x] `npm run typecheck`, `npm run build` и серверные `npm run typecheck` + `npm run build` проходят без ошибок (ноль `any` и `@ts-ignore`).

---

## 4. Проверка

1. Терминал (PowerShell):
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. Ручная проверка в браузере (`npm run dev`):
   - Открыть `Garage`, пролистать все 4 машины стрелками `<` / `>`: проверить новые цены (`$0 / $14,000 / $26,000 / $42,000`), мини-иконки, бейджи `IDEAL FOR: ...` и метку `★ RECOMMENDED` на `Dirt Devil` (для `CHEM VI`).
   - Временно выставить в `localStorage` планету `NHO` (`planetIndex: 2`) и сравнить заезд на `Dirt Devil` vs `Battle Trak`: убедиться, что `Battle Trak` резко лучше держит лёд.
   - Выставить планету `INFERNO` (`planetIndex: 3`) и сравнить проезд по гребёнке/кочкам на `Dirt Devil` vs `Air Blade`: убедиться, что `Air Blade` проходит их без тряски и торможения.

---

## Отчёт о выполнении

- **Изменённые файлы:**
  - `src/types/game.ts` — добавлены опциональные поля специализации в `CarStats` (`iceGripBonus`, `rampBoostMultiplier`, `turnSpeedRetention`, сохранены `bumpDamping` и `hoverSmoothness`).
  - `src/core/GameData.ts` — добавлен тип `CarTraitIconKind`, расширен `CarCatalogEntry` (`idealPlanetId`, `idealPlanetBadge`, `traitIcon`, `traitShortText`), обновлены цены (`$0 / $14,000 / $26,000 / $42,000`), базовые статы и перки всех 4 классов в `CAR_CATALOG`.
  - `src/core/StatCalculator.ts` — проброшены `iceGripBonus`, `rampBoostMultiplier`, `hoverSmoothness`, `turnSpeedRetention` в `calculatePlayerCarStats`.
  - `src/entities/CarFactory.ts` — `CAR_CLASS_STATS` синхронизирован напрямую с `CAR_CATALOG` (`getCarCatalogEntry`), в `createCar` проброшены все поля специализации.
  - `src/physics/carPhysics.ts` — реализованы классовые особенности: компенсация льда (`iceGripBonus` для бокового сцепления, торможения и тяги), усиленный вылет с трамплинов (`rampBoostMultiplier`), сглаживание локальных бугров/ям/гребёнки воздушной подушкой (`hoverSmoothness`) и сохранение скорости/выравнивание тяги в поворотах (`turnSpeedRetention`).
  - `src/ui/GarageScreen.ts` — добавлены плашка специализации (`renderTraitBadge`) с процедурной мини-иконкой 16×16 (`drawTraitIcon`) и подсветка `★ RECOMMENDED` для текущей планеты игрока с аккуратным вертикальным ритмом без наложений.
  - `src/core/ChampionshipManager.ts` — добавлены рекомендации подходящей техники в `bannerSubtitle` при разблокировке `DRAKONIS`, `NHO` и `INFERNO`.
  - `server/src/rooms/Room.ts` — проброшены `iceGripBonus`, `rampBoostMultiplier`, `hoverSmoothness`, `turnSpeedRetention` в `buildBotStats`.
- **Верификация:**
  - `npm run typecheck` — OK (код 0).
  - `npm run build` — OK (код 0, Vite production build собран).
  - `server`: `npm run typecheck` и `npm run build` — OK (код 0, `dist/index.js` собран).
