# Task 21 — Неровности дороги: горки, спуски, бугры, ямы и гребёнка

- **Статус:** `DONE`
- **Зависимости:** `task-20-track-variety-and-offset-ramps-done.md`
- **Цель:** превратить плоское полотно трасс в живой 2.5D-рельеф с плавными горками и спусками (`elevation`), естественным отрывом на вершине холма, локальными буграми, ямами и участками гребёнки («стиральной доски»), которые физически влияют на тягу, подвеску (`SPRINGS/SUSPENSION`) и камеру, а также отчётливо читаются визуально в изометрии.

---

## 1. Затрагиваемые модули и файлы

- `src/types/game.ts` — типы `TrackBumpKind`, `TrackBumpZone`, `BumpSample`; расширение `Track` (`bumps`), `TrackProjection` (`groundSlope`), `CarStats` (`bumpDamping?`), `CarPhysicsEvents` (`crestLaunch?`, `bumpImpact?`, `washboardIntensity?`), `Pickup` (`groundZ`).
- `src/tracks/trackGeometry.ts` — плавная (сглаженная) интерполяция `groundZ` и расчёт продольного уклона `groundSlope` в `projectPointOnTrack`, функция `sampleBumpAt(pos, track)`.
- `src/tracks/chemViTracks.ts` — поддержка `BumpBlueprint` в `CircuitTrackSpec` и `buildCircuitTrack`, добавление рельефа `elevation` и зон `bumps` на 2 трассы `CHEM VI` (`chem-vi-1`, `chem-vi-2`).
- `src/tracks/draconisTracks.ts` — добавление рельефа `elevation` и зон `bumps` на 2 трассы `DRAKONIS` (`draconis-1`, `draconis-2`).
- `src/tracks/trackCatalog.ts` — добавление рельефа `elevation` и зон `bumps` на оставшиеся 12 трасс (`chem-vi-3..4`, `draconis-3..4`, `nho-1..4`, `inferno-1..4`) и расширение валидатора `validateAllCatalogTracks`.
- `src/core/GameData.ts` и `src/core/StatCalculator.ts` — расчёт `bumpDamping` (0..0.65) в зависимости от уровня апгрейда `suspension` (`SPRINGS`).
- `src/physics/carPhysics.ts` — физика уклона (`slope`), естественный отрыв на вершине горки (crest launch), физика бугров (`bump`), ям (`dip`) и гребёнки (`washboard`) с учётом `bumpDamping` подвески; полная чистота от DOM/Canvas/Audio.
- `src/physics/combatSim.ts` — адаптация полёта ракет (`missile`) к рельефу полотна (`groundZ`), чтобы ракеты не проваливались в склон на подъёме и не пролетали высоко над целью на спуске.
- `src/physics/pickupSim.ts` и `src/entities/PickupSystem.ts` — хранение и рендер `pickup.groundZ` (тень строго на высоте полотна, парение относительно `groundZ`).
- `src/entities/CarFactory.ts` — корректная инициализация `pos.z` и `groundZ` стартовых машин по `projectPointOnTrack(spawn.pos, track).groundZ`, базовое поле `bumpDamping` в `CAR_CLASS_STATS`.
- `src/tracks/TrackRenderer.ts` — читаемая визуализация рельефа:
  - боковые стенки эстакады переменной высоты до единой опорной плоскости `DECK_BASE_Z`;
  - изменение оттенка асфальта на подъёмах (чуть светлее) и спусках (чуть темнее) с сохранением батчинга;
  - отрисовка бугров, ям и гребёнки на полотне;
  - привязка трамплинов (`rampBaseZ`) и viewport culling пикапов к реальному `groundZ`.
- `src/main.ts` — подключение `screenShake` (и лёгкого звукового/тактильного отклика) при `washboardIntensity > 0` и `bumpImpact > 0` для машины игрока.
- `server/src/rooms/Room.ts` — заполнение `bumpDamping` в `buildBotStats` (совместимость авторитетной физики сервера).

> **Инвариант:** `src/physics/*` и `src/tracks/trackGeometry.ts` остаются строго DOM/Canvas/Audio-free и без изменений переиспользуются сервером (`server/src/game/RoomRaceEngine.ts`).

---

## 2. Функциональные требования

### 2.1 Типы и контракты (`src/types/game.ts`)
1. Добавить:
   ```ts
   export type TrackBumpKind = 'bump' | 'dip' | 'washboard';

   export interface TrackBumpZone {
     id: string;
     kind: TrackBumpKind;
     pos: Vec2;
     angle: number;
     length: number;
     width: number;
     amplitude: number; // высота бугра / глубина ямы / амплитуда волны гребёнки (в ед. Z)
     cycles: number;    // 1 для одиночного bump/dip, 4..8 для washboard
   }

   export interface BumpSample {
     zone: TrackBumpZone;
     progress: number;     // 0..1 вдоль зоны
     heightOffset: number; // смещение высоты полотна (+/- Z)
     slopeOffset: number;  // локальный продольный уклон dZ / dS
   }
   ```
2. Расширить существующие интерфейсы согласно `docs/ARCHITECTURE.md`:
   - `Track`: добавить `bumps: TrackBumpZone[];`
   - `TrackProjection`: добавить `groundSlope: number;`
   - `CarStats`: добавить `bumpDamping?: number;`
   - `CarPhysicsEvents`: добавить `crestLaunch?: boolean; bumpImpact?: number; washboardIntensity?: number;`
   - `Pickup`: добавить `groundZ: number;`

### 2.2 Геометрия рельефа и зон неровностей (`src/tracks/trackGeometry.ts`)
1. **Плавная интерполяция `groundZ` и уклона `groundSlope` в `projectPointOnTrack`:**
   - Высота `groundZ` вычисляется не ступенькой, а плавной интерполяцией (кубической Эрмита / Catmull-Rom по 4 последовательным узлам `pPrev`, `p0`, `p1`, `pNext` с безопасным clamp внутри `[min(p0, p1) - 2, max(p0, p1) + 2]` или линейно по густой сетке сплайна со сглаженной производной) так, чтобы не было скачков высоты на стыке сегментов.
   - Уклон `groundSlope` вычисляется как отношение перепада высоты к длине сегмента: `slope = (nextZ - prevZ) / dist` (сглаженно по соседним узлам на `bestSegmentIndex`, с защитой от деления на ноль `dist > EPSILON` и безопасным clamp `[-0.35, 0.35]`). Положительный `groundSlope > 0` соответствует подъёму вперёд по направлению `tangent`, отрицательный `< 0` — спуску.
2. **Функция `sampleBumpAt(pos: Vec2, track: Track): BumpSample | null`:**
   - Переводит `pos` в локальные координаты зоны `(localX, localY)` аналогично `sampleRampAt`.
   - Если `|localX| <= length / 2` и `|localY| <= width / 2`:
     - `progress = clamp((localX + length * 0.5) / length, 0, 1)`
     - Поперечное сглаживание по краям зоны (чтобы въезд сбоку не дёргал машину): `edgeFade = 1 - Math.pow(Math.abs(localY) / Math.max(1, width * 0.5), 4)` (или мягкое `smoothstep` на крайних 15% ширины).
     - Для `'bump'`: `heightOffset = amplitude * Math.sin(Math.PI * progress) * edgeFade`, аналитическая производная `slopeOffset = (amplitude * Math.PI / length) * Math.cos(Math.PI * progress) * edgeFade`.
     - Для `'dip'`: `heightOffset = -amplitude * Math.sin(Math.PI * progress) * edgeFade`, `slopeOffset = -(amplitude * Math.PI / length) * Math.cos(Math.PI * progress) * edgeFade`.
     - Для `'washboard'`: серия полуволн `cycles` (4..8) с огибающей `envelope = Math.sin(Math.PI * progress)`:
       - `heightOffset = amplitude * envelope * Math.sin(Math.PI * cycles * progress) * edgeFade`
       - `slopeOffset` вычисляется аналитически (или конечно-разностно с шагом `du = 0.01`).

### 2.3 Физика рельефа, отрыва на горках, бугров, ям и гребёнки (`src/physics/carPhysics.ts`)
1. **Зависимость подвески (`SPRINGS/SUSPENSION`) в `GameData.ts` / `StatCalculator.ts`:**
   - Каждый уровень апгрейда `suspension` сверх 1-го добавляет `+0.16` к `bumpDamping` (итого `0.00` на 1-м уровне → `0.64` на 5-м уровне; бонус героя `jumping` добавляет ещё `+0.08`).
   - В `stepCarPhysics` вычисляем итоговое смягчение неровностей:
     `const rawDamping = car.stats.bumpDamping ?? 0;` (clamp `0..1`, в `task-22` сюда добавится `hoverSmoothness` для `Air Blade`).
   - Коэффициент жёсткости воздействия кочек: `bumpSeverity = 1 - clamp(rawDamping, 0, 1)`.
2. **Влияние продольного уклона (`groundSlope`) на тягу:**
   - Проекция уклона вдоль направления носа машины:
     `const headingAlign = forwardX * projection.tangent.x + forwardY * projection.tangent.y;`
     `const directionalSlope = projection.groundSlope * headingAlign;`
   - На земле прикладывается продольное гравитационное ускорение:
     `forwardSpeed -= GRAVITY * directionalSlope * SLOPE_GRAVITY_FACTOR * dt;` (рекомендуемый `SLOPE_GRAVITY_FACTOR = 0.28..0.34`, чтобы подъём ощутимо «съедал» часть тяги, а спуск приятно разгонял болид, но даже стартовый `Dirt Devil` уверенно заезжал в любую горку).
   - На спуске разрешается небольшой временный перебор максимальной скорости (до `+6..8%` сверх `effectiveMaxSpeed` с плавным возвратом после выравнивания полотна).
3. **Естественный отрыв от земли на вершине горки (crest launch):**
   - Сохранять/оценивать вертикальную скорость движения вдоль полотна до текущего шага (`prevGroundZ` или `roadVzBefore = forwardSpeedBefore * prevDirectionalSlope`).
   - Если машина была на земле, двигалась быстро (`planarSpeed > car.stats.maxSpeed * 0.62`), на подъёме имела вертикальный импульс вверх (`prevVerticalVel > 35`), и на текущем шаге полотно резко пошло вниз / переломилось (`surfaceZ` ниже экстраполированной высоты `prevPosZ + prevVerticalVel * dt - 0.5 * GRAVITY * dt * dt` на величину `> GROUND_EPSILON`):
     - машина не «прилипает» принудительно к асфальту, а отрывается (`car.isAirborne = true`, `car.vel.z = clamp(prevVerticalVel * 0.92, 55, 195)`), выставляя `events.crestLaunch = true`.
   - При нормальной езде по пологому склону (без резкого перегиба или на малой скорости) машина остаётся прижатой к полотну (`car.pos.z = surfaceZ`, `car.isAirborne = false`) — никакого паразитного дребезга `isAirborne` на обычных спусках!
4. **Обработка локальных зон `bumps` (`sampleBumpAt`):**
   - К базовой высоте полотна `baseGroundZ` прибавляется `bumpSample.heightOffset` (только вне трамплина `rampSample === null`, чтобы трамплины и бугры не конфликтовали).
   - **Бугор (`'bump'`) и яма (`'dip'`):**
     - На малой скорости (`planarSpeed < car.stats.maxSpeed * 0.52`): машина просто плавно повторяет профиль (`pitch` реагирует на `bumpSample.slopeOffset`), `bumpImpact` минимален.
     - На высокой скорости (`planarSpeed >= car.stats.maxSpeed * 0.52`) и при `bumpSeverity > 0.05`:
       - при прохождении гребня бугра (`bump`, `progress` в `0.45..0.75`) или выхода из ямы (`dip`, `progress` в `0.65..0.92`) машина получает короткий вертикальный подброс `vel.z` (пропорциональный `amplitude * speedRatio * bumpSeverity`, в разумных пределах `70..165 ед/с` — заметно слабее трамплина, но даёт реальный отрыв на `0.15..0.35 с`);
       - на доли секунды снижается боковое сцепление (`effectiveLateralGrip *= 1 - 0.35 * bumpSeverity`), создавая ощущение потери контакта на кочке;
       - выставляется `events.bumpImpact = clamp(speedRatio * bumpSeverity, 0, 1)`.
   - **Гребёнка / «стиральная доска» (`'washboard'`):**
     - Пока машина едет по земле внутри зоны `'washboard'` со скоростью `planarSpeed > 65`:
       - гасит продольную скорость пропорционально `bumpSeverity`: `forwardSpeed *= Math.exp(-WASHBOARD_DRAG_RATE * bumpSeverity * dt)` (например, `WASHBOARD_DRAG_RATE = 1.15..1.45`, так что на 1-м уровне подвески скорость ощутимо падает на `15–22%`, а на 5-м уровне подвески потери минимальны `~5%`);
       - добавляет лёгкую высокочастотную вибрацию в `targetPitch` (амплитудой `±0.05 * bumpSeverity`);
       - выставляет `events.washboardIntensity = clamp(speedRatio * bumpSeverity, 0, 1)` (для мягкого `screenShake` в `src/main.ts`).
5. **Тангаж (`pitch`) на рельефе:**
   - Когда машина на земле и не на трамплине, `targetPitch` учитывает `Math.atan(directionalSlope + localBumpSlope * 0.45)` (с мягким clamp `[-0.28, 0.32]`), поэтому корпус наглядно задирает нос на подъёме и клюёт на спуске.

### 2.4 Согласованность высоты `groundZ` по всему миру
1. **`CarFactory.ts`:** в `createCar` вычислять `const startZ = projectPointOnTrack(spawn.pos, track).groundZ;` и выставлять `pos.z = startZ`, `groundZ = startZ`.
2. **`pickupSim.ts` и `PickupSystem.ts`:** в `createPickupsForTrack` заполнять `groundZ = projectPointOnTrack(spawn.pos, track).groundZ`. В `renderPickup` рисовать тень на `pickup.groundZ`, а тело и свечение на `pickup.groundZ + hoverZ`.
3. **`combatSim.ts`:** в `updateProjectilesPure` для `proj.kind === 'missile'` после шага по XY и получения `wallProj = projectPointOnTrack(...)` плавно подтягивать высоту ракеты к `wallProj.groundZ + 11` (например, `proj.pos.z += (targetZ - proj.pos.z) * Math.min(1, dt * 14)`), чтобы ракеты корректно летели вдоль холмов и попадали в соперников на подъёмах и спусках.

### 2.5 Рельеф и неровности на всех 16 трассах каталога + валидатор
1. Расширить `CircuitTrackSpec` в `src/tracks/chemViTracks.ts` опциональным полем `bumps?: readonly BumpBlueprint[]`, где:
   ```ts
   export interface BumpBlueprint {
     id: string;
     kind: TrackBumpKind;
     nodeIndex: number;
     lateralOffset?: number;
     length: number;
     width: number;
     amplitude: number;
     cycles?: number;
   }
   ```
   В `buildCircuitTrack` преобразовывать `spec.bumps ?? []` в `track.bumps: TrackBumpZone[]` с вычислением позиции/угла по `ribbon[idx]` аналогично `ramps`.
2. Проставить осмысленный плавный рельеф `elevation` (`0..42`, при этом зона старта/финиша у узлов `0` и соседних держится на `elevation: 0` для чистой стартовой решётки) и зоны `bumps` на всех 16 трассах с нарастанием сложности по планетам:
   - **CHEM VI (4 трассы):** пологие холмы (`0..24`), по `1–2` мягких `bump` / `washboard` на трассу.
   - **DRAKONIS (4 трассы):** выраженные вулканические перепады (`0..34`), по `2–3` зоны (`bump`, `dip`, `washboard`).
   - **NHO (4 трассы):** ледяные перекаты (`0..32`), по `2–3` зоны (включая `washboard` перед поворотами и `dip`).
   - **INFERNO (4 трассы):** самые динамичные горки с вершинами для отрыва (`0..42`), по `3–5` зон (`bump`, `dip`, длинные секции `washboard`), создавая выраженный стимул к прокачке подвески и покупке `Air Blade`.
3. Расширить `validateAllCatalogTracks()` в `src/tracks/trackCatalog.ts`:
   - На каждой трассе есть ненулевой рельеф (`maxElevation - minElevation >= 14`) и хотя бы `1` зона `bumps`.
   - Максимальный локальный уклон `|groundSlope|` по всем узлам `<= 0.25` (никаких «вертикальных ступенек»).
   - Все зоны `bumps` лежат вне стартовой зоны (`segmentIndex >= 6 && segmentIndex <= n - 8`), их углы находятся внутри полотна (`distanceToEdge >= 10`), и ни одна зона `bump` не перекрывается с `ramps` (проверка через `orientedBoxesOverlap2D`).
   - На планете `INFERNO` в среднем `>= 3` зоны `bumps` на трассу (включая `washboard`).

### 2.6 Визуализация рельефа и неровностей (`src/tracks/TrackRenderer.ts` и `src/main.ts`)
1. **Боковые стенки эстакады переменной высоты:**
   - В конструкторе `TrackRenderer` вычислить базовую опорную плоскость `deckBaseZ = Math.min(-DECK_THICKNESS, minElevation - DECK_THICKNESS)`.
   - В `renderTrackDeckAndSurface` нижняя кромка боковин строится на `deckBaseZ` (а не `elevation - DECK_THICKNESS`), благодаря чему на горках эстакада визуально возвышается на мощных опорах, а в низинах прижимается ниже.
   - При больших перепадах высоты (> 12 ед.) можно дополнительно рисовать вертикальные рёбра опор вдоль видимых боковин в рамках одного батча `ctx.beginPath() / stroke()`.
2. **Оттенок асфальта на подъёмах и спусках (с сохранением батчинга):**
   - В конструкторе `TrackRenderer` предвычислить 3 пары оттенков асфальта на основе `this.theme.asphaltEven` / `asphaltOdd`:
     - `uphill` (подъём: осветлить RGB на `+10..14%` — ловит верхний свет);
     - `flat` (ровный участок: базовые цвета темы);
     - `downhill` (спуск: затемнить RGB на `-10..14%` — в тени склона).
   - Уклон сегмента `i` (`b.elevation - a.elevation`) классифицирует сегмент в одну из 3 корзин (`slope > 0.03` → `uphill`, `slope < -0.03` → `downhill`, иначе `flat`).
   - Отрисовка выполняется за `<= 6` батчей (`3` корзины × `2` чётности) без создания строк/градиентов в горячем цикле.
3. **Отрисовка зон `bumps` (`renderBumps`):**
   - Рисуются на полотне после `renderTrackDeckAndSurface` и до `renderRamps` (с viewport culling по центру зоны).
   - `'bump'`: поперечный выпуклый «лежачий полицейский» / наплыв асфальта со светлой верхней кромкой и тёмной тенью позади.
   - `'dip'`: вогнутая тёмная полоса/просадка с тенью на входе и светлым откосом на выходе.
   - `'washboard'`: серия контрастных поперечных ребристых полос (светлая/тёмная пара на каждый цикл) с боковыми жёлто-тёмными предупредительными метками на краю зоны.
4. **Высота трамплинов и пикапов:**
   - В конструкторе `TrackRenderer` кэшировать `rampBaseZ: number[]` (`projectPointOnTrack(ramp.pos, track).groundZ`) и использовать `baseZ + lz` внутри `renderSingleRamp` и `renderRamps`.
   - При viewport culling пикапов в `TrackRenderer.render` передавать `pickup.groundZ` вместо `0`.
5. **Тень машины:** убедиться, что `CarRenderer` рисует тень строго на `car.groundZ` (через `projectGround`), а кузов на `car.pos.z` — особенно проверить визуальный разрыв между тенью и кузовом при отрыве на вершине горки и на буграх.
6. **Тряска камеры (`src/main.ts`):**
   - В цикле одиночной гонки для машины игрока:
     - при `physicsEvents.washboardIntensity && physicsEvents.washboardIntensity > 0.05`: `race.screenShake = Math.max(race.screenShake, 1.4 + physicsEvents.washboardIntensity * 2.6);`
     - при `physicsEvents.bumpImpact && physicsEvents.bumpImpact > 0.35`: `race.screenShake = Math.max(race.screenShake, 1.8 + physicsEvents.bumpImpact * 2.8);`
     - при `physicsEvents.crestLaunch`: воспроизвести короткий звук прыжка (`audio.playJump()`) или оставить тихим — достаточно `audio.playJump()` при сильном отрыве (`car.vel.z > 120`).

---

## 3. Критерии приёмки (Definition of Done)

- [x] `TrackProjection` возвращает плавно интерполированный `groundZ` и продольный уклон `groundSlope` без ступенек и `NaN`.
- [x] На подъёмах машина слегка теряет тягу, на спусках разгоняется быстрее, а при пролёте вершины горки на высокой скорости естественно отрывается от земли (`isAirborne = true`, `crestLaunch = true`) без трамплина.
- [x] Реализованы зоны `'bump'`, `'dip'` и `'washboard'`: бугры/ямы покачивают на малой скорости и слегка подбрасывают с кратковременным снижением сцепления на высокой; гребёнка гасит скорость и трясёт камеру (`screenShake`), причём прокачка `SPRINGS/SUSPENSION` ощутимо ослабляет оба эффекта.
- [x] На всех 16 трассах каталога есть плавный рельеф (`elevation`) и локальные зоны `bumps`, а `validateAllCatalogTracks()` возвращает `0` ошибок.
- [x] Визуал рельефа читается мгновенно: боковые стенки эстакады разной высоты, асфальт чуть светлее на подъёме и темнее на спуске, бугры/ямы/гребёнка различимы на полотне, трамплины/пикапы/ракеты/тени машин строго согласованы с `groundZ`.
- [x] Батчинг `TrackRenderer` сохранён, FPS стабилен (~60 FPS), `src/physics/*` остаётся полностью свободным от DOM/Canvas/Audio.
- [x] `npm run typecheck`, `npm run build` и сборка сервера (`cd server && npm run typecheck && npm run build`) проходят без единой ошибки и предупреждения TS (без `any` и `@ts-ignore`).

---

## 4. Проверка

1. Терминал (PowerShell / Git Bash):
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. Проверка валидатора всех 16 трасс (например, одноразовой командой через `npx tsx` из `server/` или временным запуском): убедиться, что `validateAllCatalogTracks()` возвращает пустой массив `[]`.
3. Ручная проверка в браузере (`npm run dev`):
   - Заехать на `CHEM VI` и `INFERNO`: визуально убедиться в переменной высоте стенок эстакады, изменении оттенка асфальта на горках/спусках и корректной высоте пикапов, трамплинов и ракет.
   - Разогнаться на вершине холма (например, с нитро) — убедиться, что машина отрывается от земли, а тень остаётся на склоне полотна.
   - Проехать по бугру на малой и высокой скорости, затем проехать по гребёнке на 1-м уровне `SPRINGS` (ощутимая тряска камеры и потеря скорости) и после апгрейда `SPRINGS` до 4–5 уровня (значительно мягче).

---

## Отчёт о выполнении

### Изменённые файлы
- `src/types/game.ts` — добавлены типы `TrackBumpKind`, `TrackBumpZone`, `BumpSample`; расширены `Track` (`bumps`), `TrackProjection` (`groundSlope`), `CarStats` (`bumpDamping?`), `CarPhysicsEvents` (`crestLaunch?`, `bumpImpact?`, `washboardIntensity?`) и `Pickup` (`groundZ`).
- `src/tracks/trackGeometry.ts` — реализована C1-гладкая кубическая интерполяция Эрмита для `groundZ` и аналитического продольного уклона `groundSlope` в `projectPointOnTrack`, добавлена функция `sampleBumpAt(pos, track)` с поперечным сглаживанием `edgeFade` и экспортирована `orientedBoxesOverlap2D`.
- `src/core/GameData.ts`, `src/core/StatCalculator.ts` — добавлен расчёт `bumpDamping` (от `0.00` на 1-м уровне `SPRINGS` до `0.64` на 5-м уровне + `0.08` бонус героя `jumping`, clamp `0..0.65`).
- `src/physics/carPhysics.ts` — реализована физика продольного уклона (`slope` и до `+7%` на спусках), естественного отрыва на вершинах горок (`crestLaunch`), подброса и временного снижения сцепления на буграх/ямах (`bump`/`dip`), торможения и вибрации тангажа на гребёнке (`washboard`) с учётом `bumpDamping`, без паразитного дребезга `isAirborne` на спусках.
- `src/physics/combatSim.ts` — ракеты (`missile`) плавно адаптируют высоту полёта к `groundZ + 11` вдоль рельефа.
- `src/physics/pickupSim.ts`, `src/entities/PickupSystem.ts`, `src/entities/ProjectileSystem.ts` — пикапы хранят и рендерятся с учётом `pickup.groundZ`, тень ракеты проецируется на высоту полотна под ней.
- `src/entities/CarFactory.ts` — стартовая высота машин `pos.z` и `groundZ` инициализируется по `projectPointOnTrack(spawn.pos, track).groundZ`; добавлено `bumpDamping: 0` в `CAR_CLASS_STATS`.
- `src/tracks/chemViTracks.ts`, `src/tracks/draconisTracks.ts`, `src/tracks/trackCatalog.ts` — добавлена поддержка `BumpBlueprint`, плавный рельеф `elevation` (`0..24` на CHEM VI, `0..34` на DRAKONIS, `0..32` на NHO, `0..42` на INFERNO) и локальные зоны `bumps` на всех 16 трассах; расширен валидатор `validateAllCatalogTracks()`.
- `src/tracks/TrackRenderer.ts` — боковые стенки эстакады переменной высоты до `deckBaseZ` с батчевыми вертикальными рёбрами опор, 3 пары предвычисленных оттенков асфальта (`downhill`/`flat`/`uphill`) за `<= 6` батчей, отрисовка `renderBumps` (`bump`, `dip`, `washboard`), привязка высоты трамплинов (`rampBaseZ`) и viewport culling пикапов к `groundZ`.
- `src/main.ts` — подключён `screenShake` на `washboardIntensity` / `bumpImpact` и звук прыжка при сильном `crestLaunch`.
- `server/src/rooms/Room.ts` — добавлен расчёт `bumpDamping` в `buildBotStats` для серверной физики.

### Результаты проверки
- `npm run typecheck` — `0` ошибок.
- `npm run build` — успешная production-сборка Vite (`dist/assets/index-DIAYL32C.js`, `336.25 kB`).
- `cd server && npm run typecheck && npm run build` — `0` ошибок (`dist/index.js`, `228.5 kB`).
- `validateAllCatalogTracks()` — `0` ошибок по всем 16 трассам (перепад высот `24..42`, макс. `|groundSlope| <= 0.151 <= 0.25`, `2–4` зоны `bumps` на трассу без перекрытий с трамплинами и стартовой зоной).
- Проверка физики (`tsx`): подтверждены работа `bumpDamping` (`0.00 → 0.64`), снижение потерь скорости и тряски на гребёнке при апгрейде `SPRINGS`, и чистый одиночный отрыв на вершине горки `INFERNO` (`crestLaunch = true`).
