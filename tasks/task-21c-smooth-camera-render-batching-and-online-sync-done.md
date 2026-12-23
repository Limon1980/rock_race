# Task 21c — Устранение рывков и лагов: батчинг рендера, стабильная камера, сглаживание физики и сетевая интерполяция

- **Статус:** `DONE`
- **Зависимости:** `task-21b-authentic-3d-hills-and-pillars-done.md`
- **Приоритет:** **ВЫСОКИЙ** (выполнить сразу перед `task-22` / `task-23` / `task-24`)
- **Цель:** полностью устранить рывки, дёрганье и сетевые задержки, появившиеся после `task-21` и `task-21b`, вернув шёлковые 60 FPS в одиночной игре и плавный отклик в онлайн-режиме при сохранении 3D-горок, спусков, колонн-опор и 5-ступенчатой светотени.

---

## 1. Подтверждённые первопричины проблем (из аудита кода)

1. **Регрессия производительности в `TrackRenderer.ts` (`task-21b`):**
   - `renderTrackDeckAndSurface()` перешёл с батчинга (`~8` draw calls) на поштучный рендер каждого из `65–85` видимых сегментов (`7` draw calls × `75` сегментов ≈ `525` draw calls только на полотно + `~600` draw calls на выросшие в `1.4×` отбойники = **`> 1100` draw calls на кадр**) + сотни временных объектов `{ x, y }` на кадр → просадки FPS и GC-фризы.
2. **Агрессивная качка камеры `cameraZ` и паразитный `screenShake` (`src/main.ts` + `carPhysics.ts`):**
   - `cameraZ = playerCar.groundZ * 0.75` с быстрым `exp(-5.0 * dt)` таскает всю дорогу вверх-вниз на каждой горке/волне, создавая ощущение дёрганья (хотя в `960×540` от центра `y = 270` до нижнего края HUD `y = 78` есть `192 px` запаса, и даже на вершине `+105` машина остаётся ниже HUD!).
   - В `src/main.ts` `race.screenShake = Math.max(race.screenShake, 2.0)` срабатывает на **каждом** приземлении и на каждом `bumpImpact > 0.25`.
   - В `carPhysics.ts` формулы `slopeDrop / dt` и `slopeChange / dt` (умножение дискретного шума уклона на `60`!) вызывают ложные пики на обычной езде по горкам — машина то резко тормозится (`ROLLER_DRAG_RATE`), то делает серию микро-подскоков `crestLaunch` → `landed` → `screenShake`.
3. **Сетевые рывки и «въезд под склон» в `OnlineRaceController.ts`:**
   - Временная шкала интерполяции опирается на локальный `receivedAtMs = performance.now()`, а не на `snapshot.serverTime`. При TCP/WS-склейке двух пакетов (`span = 2..5 мс`) машина рывком проскакивает 50 мс пути за 1 кадр, а потом 90 мс экстраполируется.
   - `INTERP_DELAY_MS = 70` мс при частоте снапшотов `50` мс (`20 Гц`) даёт запас всего `20` мс, поэтому на реальной сети клиент постоянно проваливается в экстраполяцию `applyCarSnapshotDirect`.
   - В `applyCarSnapshotDirect` экстраполируются `(x, y)`, но `groundZ` и `pos.z` **замирают** (т.к. на земле `snap.vz === 0`). На крутой горке машина въезжает под асфальт на `8–12 px`, а при приходе нового снапшота резко телепортируется вверх — и дёргает `cameraZ`!
   - На каждом кадре 60 Гц создаётся `new Map()` и новый массив `projectiles`.
4. **Линейный поиск `projectPointOnTrack` (`O(N)` на `~200` узлах):** вызывается 2 раза за шаг физики + в `botAI` + для каждой ракеты (на клиенте и на сервере `60 Гц`).

---

## 2. Затрагиваемые модули и файлы

- `src/types/game.ts` — опциональные поля `trackSegmentIndex?: number` и `crestCooldown?: number` в `Car`.
- `src/tracks/trackGeometry.ts` — быстрый локальный поиск в `projectPointOnTrack(pos, track, options?)` по `hintSegmentIndex` (`O(1)` вместо `O(N)` с безопасным fallback на полный проход), оптимизация без лишних аллокаций.
- `src/tracks/TrackRenderer.ts` — восстановление высокопроизводительного батчинга (`< 45` draw calls на всю трассу вместо `> 1100`), переиспользуемые буферы экранных координат, сохранение 3D-колонн, 5-ступенчатой светотени и линий перегибов; оптимизация отбойников (объединение смежных сегментов или шаг рендера, исключающий 600 draw calls).
- `src/physics/carPhysics.ts` — устранение дребезга `crestLaunch` (`crestCooldown = 0.35 с`, уборка шумного `slopeDrop / dt` и `slopeChange / dt`), плавная работа на горках/волнах без резких рывков скорости, обновление `car.trackSegmentIndex`.
- `src/entities/botAI.ts` и `src/entities/CarFactory.ts` — передача `car.trackSegmentIndex` в `projectPointOnTrack` (инициализация на старте и обновление при респавне в `combatSim.ts`).
- `src/main.ts` — стабильная камера как в оригинале 1994 года (убрать вертикальную качку `cameraZ` на горках — фиксированный `cameraZ = 0` или сверхмягкий ограничитель только при экстремальной высоте `z > 95`, убрать `screenShake` на обычных приземлениях и волнах).
- `src/net/OnlineRaceController.ts` — перевод буфера интерполяции на `snapshot.serverTime` с плавной подстройкой смещения часов (`clockOffsetMs`), адаптивный/комфортный `INTERP_DELAY_MS = 95` мс (`MAX_SNAPSHOT_BUFFER = 10`), корректная проекция `groundZ` по трассе во время экстраполяции (`applyCarSnapshotDirect`) и устранение покадровых аллокаций `new Map` / `projectiles`.
- `server/src/game/RoomRaceEngine.ts` — переиспользование `O(1)`-проекции (автоматически через `stepCarPhysics` и `botAI`), защита от дрейфа `setInterval` и проверка синхронной пересборки `server/dist/index.js`.

> **Инвариант:** `src/physics/*` и `src/tracks/trackGeometry.ts` остаются строго DOM/Canvas/Audio-free; протокол WebSocket (`src/types/multiplayer.ts`) обратно совместим.

---

## 3. Функциональные требования

### 3.1 Возврат батчинга в `TrackRenderer.ts` (цель: < 60 draw calls на кадр и стабильные 60 FPS)
1. **Предвычисленный буфер экранных координат видимых узлов (0 лишних аллокаций `{ x, y }` в горячем цикле):**
   - Выделить в конструкторе `TrackRenderer` плоские `Float32Array` для экранных координат узлов (лево верх/низ, право верх/низ, центр, внутренние кромки) или заполнять их в одном проходе по `visibleSegmentIndices`, не создавая по 10 временных объектов `Vec2` на каждый сегмент!
2. **Умный батчинг полотна с сохранением 3D-колонн и 5-ступенчатой светотени:**
   - На обычных кольцевых трассах (где ветви не перекрывают друг друга, `dist >= halfWidthA + halfWidthB + 40`, гарантировано валидатором!) **НЕ нужно** рисовать каждый сегмент отдельным `beginPath/fill/stroke`!
   - Восстановить батчинг `renderTrackDeckAndSurface`:
     - **Шаг 1 (Колонны-опоры):** отсортировать только видимые индексы колонн (`i % PILLAR_NODE_STEP === 0`, их на экране всего `15–25` шт.!) по `segmentDepths[i]` и нарисовать через `drawImage(pillarSprite, ...)` — всего `~15–25` быстрых `drawImage`.
     - **Шаг 2 (Торец плиты эстакады + нижняя кайма):** **1 батч** `beginPath/fill/stroke` для всех видимых торцов ближней стороны + **1 батч** `stroke` для всех металлических каёмок.
     - **Шаг 3 (Асфальт с 5-ступенчатой светотенью):** группировка по `(shadeBucket 0..4, parity 0..1)` — максимум `10` батчей `fill` (на практике на экране одновременно видно 2–4 корзины → **`4–6` draw calls** вместо 150!). Убрать поштучный `stroke()` на каждой плите или рисовать швы одним общим `stroke` на корзину (ещё лучше — без `stroke` на асфальте вообще, за счёт чередования `even`/`odd` плиты и так идеально разделены!).
     - **Шаг 4 (Кромки безопасности):** **2 батча** (`curbAccent` и `curbDark`) — 2 draw calls вместо 75!
     - **Шаг 5 (Центральная разметка + линии рёбер перегибов):** **1 батч** для разметки, **1 батч** для светлых гребней и **1 батч** для тёмных лощин — 3 draw calls!
   - Итого весь слой полотна + колонны сокращается с **`~525` draw calls до `~30–35` draw calls**!
3. **Оптимизация рендера отбойников (`renderBarrierSegment`):**
   - В `renderBarrierSegment` сейчас на каждый из 150 видимых полусегментов вызывается `drawPolygon` 4 раза (включая шип) = 600 draw calls.
   - Сократить лишние вызовы: рисовать шипы на каждый `3`-й сегмент (при `SPLINE_SUBDIVISIONS = 14` это тот же визуальный шаг, что раньше был на каждый 2-й при `10`!), и объединять `outer` + `inner` + `top` без избыточных смен `lineWidth`/`strokeStyle` (а дальнюю сторону отбойника, если её внешняя стенка скрыта внутренней, вообще отсекать по знаку `outerDepth <= innerDepth` — не рисовать невидимую заднюю грань отбойника!).

### 3.2 Стабильная камера как в оригинале 1994 года (`src/main.ts`, `OnlineRaceController.ts`)
1. **Убрать вертикальную качку `cameraZ` на горках и волнах:**
   - В `updateCamera` (`src/main.ts`) и в конструкторе `OnlineRaceController` **убрать** слежение `targetCamZ = playerCar.groundZ * 0.75`!
   - Установить `race.cameraZ = 0` (или максимум мягкий аварийный потолок только если машина физически подлетает выше `z > 130`: `const excessZ = Math.max(0, playerCar.pos.z - 130); targetCamZ = Math.min(28, excessZ * 0.45)` с плавным `rate = 2.5`). На всех обычных горках `0..110` и стандартных прыжках камера остаётся **абсолютно стабильной по вертикали** — дорога перестанет «прыгать» под машиной, а подъёмы, спуски и вылеты с гребней станут читаться так же спокойно и монолитно, как в оригинале 1994 года!
2. **Очистить `screenShake` от ложных срабатываний (`src/main.ts`):**
   - Убрать `if (physicsEvents.landed) race.screenShake = Math.max(race.screenShake, 2.0);` — обычные приземления после горок и прыжков НЕ должны дёргать экран!
   - Оставить `screenShake` только для:
     - взрывов ракет/мин и уничтожения машин;
     - сильных столкновений машин и ударов о шипастый отбойник (`wallHitSpeed > 110`);
     - действительно жёсткого удара подвески после огромного падения (`physicsEvents.bumpImpact > 0.75` с мягкой амплитудой `<= 1.6`).

### 3.3 Устранение дёрганья физики рельефа и O(1)-проекция (`carPhysics.ts`, `trackGeometry.ts`, `combatSim.ts`, `botAI.ts`)
1. **Быстрый локальный поиск в `projectPointOnTrack` (`src/tracks/trackGeometry.ts`):**
   - Добавить опциональный 3-й аргумент:
     ```ts
     export interface TrackProjectionOptions {
       hintSegmentIndex?: number;
       currentZ?: number;
       searchWindow?: number; // по умолчанию 18 сегментов в каждую сторону
     }
     export function projectPointOnTrack(
       pos: Vec2,
       track: Track,
       options?: TrackProjectionOptions,
     ): TrackProjection
     ```
   - Если `hintSegmentIndex` задан и валиден (`0 <= hint < count`): сначала просматриваем только окно `[hint - window .. hint + window]` по модулю `count` (`37` сегментов вместо `210` — ускорение в **~5.5×**!). Если найденный лучший сегмент лежит строго внутри окна и расстояние `bestDistSq <= (halfWidth + 90)^2`, сразу возвращаем результат; иначе выполняем полный проход как безопасный fallback.
   - В `Car` сохранять `car.trackSegmentIndex = projection.segmentIndex` в `createCar`, `stepCarPhysics` и `updateCarTimersAndRespawnPure`; передавать `{ hintSegmentIndex: car.trackSegmentIndex, currentZ: car.pos.z }` в `stepCarPhysics` и `botAI.ts`.
   - Заодно в `stepCarPhysics` убрать повторный проход `projectPointOnTrack` в начале шага, либо использовать быстрый локальный `hintSegmentIndex` (после оптимизации оба вызова стоят микросекунды).
2. **Плавная, бездребезговая физика на горках и волнах (`src/physics/carPhysics.ts`):**
   - Добавить анти-дребезг таймер `car.crestCooldown` (обновляется `Math.max(0, (car.crestCooldown ?? 0) - dt)`). После срабатывания `crestLaunch` выставлять `car.crestCooldown = 0.35`, чтобы машина не могла повторно «дребезжать» отрывом в момент приземления на склон.
   - **Убрать деление на `dt` (`slopeDrop / dt` и `slopeChange / dt`)!** Вместо шумной производной по времени оценивать перегиб чисто геометрически по **сглаженной разнице уклонов трассы впереди и сзади** (например, сравнивать `prevProj.groundSlope` и `projection.groundSlope`, либо уклон узла `seg - 1` и `seg + 2` — не зависящий от мелкого поворота руля `headingAlign`!):
     - Для `crestLaunch`: срабатывает **только** когда `prevDirectionalSlope > 0.16`, машина едет быстро (`planarSpeed > car.stats.maxSpeed * 0.60`), `car.crestCooldown <= 0`, и реальный геометрический перегиб полотна вниз `prevProj.groundSlope - projection.groundSlope > 0.045` (или `extrapolatedZ - surfaceZ > GROUND_EPSILON + 1.5` при `currDirectionalSlope < 0.02`).
     - Для `8c` (сжатие подвески на волнах `rollers`): убрать резкое дискретное торможение от `slopeChange / dt`! Вместо этого применять **очень мягкое и плавное** демпфирование скорости только на заметных вогнутых перегибах (`projection.groundSlope - prevProj.groundSlope > 0.035`), без резкого рывка скорости и без спама `bumpImpact` (не вызывать тряску камеры на каждом стыке сегментов!).
   - Убедиться, что при обычной езде по `plateau_hill`, `valley` и `rollers` скорость и высота `pos.z` меняются абсолютно плавно, без микродёрганий и «подтормаживаний».

### 3.4 Плавная сетевая интерполяция и синхронизация (`src/net/OnlineRaceController.ts` + `server/`)
1. **Синхронизация по серверному времени `snapshot.serverTime` (устраняет рывки при TCP/WS-склейке!):**
   - В `TimedSnapshot` хранить `serverTimeMs: number` (`snapshot.serverTime`) и `receivedAtMs: number`.
   - Поддерживать плавную оценку смещения часов клиента относительно сервера `estimatedServerNowMs`:
     - При первом снапшоте: `clockOffsetMs = snapshot.serverTime - nowMs`.
     - При каждом новом снапшоте: `const sampleOffset = snapshot.serverTime - nowMs;`
       - если `Math.abs(sampleOffset - clockOffsetMs) > 500` (скачок вкладки): сбросить `clockOffsetMs = sampleOffset`;
       - иначе плавный EMA-фильтр: `clockOffsetMs += (sampleOffset - clockOffsetMs) * 0.08` (быстрее подстраивается вверх при более свежем пакете, плавно вниз при задержке).
   - Вычислять `renderServerTime = nowMs + clockOffsetMs - INTERP_DELAY_MS` и интерполировать строго по `prev.serverTimeMs .. next.serverTimeMs`! Теперь, даже если два WS-пакета пришли склеенными с разницей 1 мс, их `serverTimeMs` различаются строго на `50 мс`, и машина едет **идеально плавно** без рывка!
2. **Устойчивый буфер интерполяции:**
   - Увеличить `INTERP_DELAY_MS` с `70` до `95` мс и `MAX_SNAPSHOT_BUFFER` с `6` до `10` (20 Гц = 50 мс шаг, запас `~45` мс покрывает реальный сетевой джиттер `n8robot.ru` без провалов в экстраполяцию).
   - Сортировать/отбрасывать устаревшие снапшоты с `snapshot.tick <= lastReceivedTick` (защита от переупорядочивания).
3. **Устранение «провала под склон» при экстраполяции (`applyCarSnapshotDirect`):**
   - В `applyCarSnapshotDirect(snap, extrapSec)`:
     - после экстраполяции `car.pos.x` и `car.pos.y` спроецировать новую точку на трассу `const proj = projectPointOnTrack({ x: car.pos.x, y: car.pos.y }, this.race.track, { hintSegmentIndex: car.trackSegmentIndex, currentZ: snap.z });`
     - обновить `car.groundZ = proj.groundZ; car.trackSegmentIndex = proj.segmentIndex;`
     - если машина на земле (`!snap.isAirborne`), выставить `car.pos.z = proj.groundZ;` (машина плавно продолжает ехать точно по склону горки даже при краткой задержке сети!);
     - если машина в воздухе (`snap.isAirborne`), экстраполировать по параболе: `car.pos.z = Math.max(proj.groundZ, snap.z + snap.vz * extrapSec - 0.5 * 640 * extrapSec * extrapSec);`.
4. **Ноль покадровых аллокаций в `OnlineRaceController.ts`:**
   - Заменить `const prevCarMap = new Map()` в `applyInterpolatedState` на переиспользуемое поле `private readonly prevCarMap = new Map<string, CarSnapshot>()` (`clear()` вместо `new Map()`).
   - Переиспользовать массив/объекты в `syncProjectiles` вместо пересоздания всех объектов на каждом кадре.
5. **Обязательная проверка сборки сервера:**
   - Убедиться, что `cd server && npm run typecheck && npm run build` проходит чисто, а в отчёте Кодера явно указать необходимость перезапуска `pm2` после деплоя `server/dist/index.js` на продакшн-сервере (`n8robot.ru`), чтобы геометрия трасс сервера 100% совпадала с клиентом!

---

## 4. Критерии приёмки (Definition of Done)

- [x] В `TrackRenderer.ts` восстановлен батчинг полотна: число draw calls на трассу снижено с `> 1100` до `< 60` на кадр при сохранении цилиндрических колонн-опор, 5-ступенчатой светотени и линий перегибов; FPS стабильно ~60 без микрофризов.
- [x] Камера в `src/main.ts` не качается вверх-вниз на горках и волнах (поведение как в оригинале 1994 года), а `screenShake` срабатывает только на боевых событиях и сильных ударах, а не на каждом приземлении/стыке.
- [x] В `carPhysics.ts` полностью устранены ложные микро-подскоки `crestLaunch` (есть `crestCooldown`) и резкие рывки скорости от `slopeChange / dt`; езда по `plateau_hill`, `crest_drop`, `valley` и `rollers` ощущается плавно и предсказуемо.
- [x] `projectPointOnTrack` поддерживает быстрый `O(1)`-поиск по `hintSegmentIndex` с безопасным fallback; `car.trackSegmentIndex` обновляется в `createCar`, `stepCarPhysics` и респавне.
- [x] В `OnlineRaceController.ts` интерполяция переведена на `snapshot.serverTime` с плавным `clockOffsetMs`, `INTERP_DELAY_MS = 95`, экстраполяция на горках проецирует `groundZ` на реальный склон трассы (нет провалов в склон и телепортов по Z), устранены покадровые аллокации `new Map`.
- [x] `npm run typecheck`, `npm run build` и серверные `cd server && npm run typecheck && npm run build` проходят без единой ошибки и предупреждения.

---

## 5. Проверка

1. Терминал (PowerShell):
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. Ручная проверка в браузере (одиночная игра, `npm run dev`):
   - Проехать 2–3 круга по `CHEM VI — Circuit 1` и `INFERNO` (где есть `crest_drop` и `rollers`): убедиться в стабильных 60 FPS, полном отсутствии дёрганья камеры, паразитной тряски и микро-рывков скорости.
   - Убедиться, что на гребне-нырке машина по-прежнему эффектно вылетает в воздух, но без двойного дребезга при приземлении.
3. Проверка онлайн-режима (локальный сервер `cd server && npm run dev` + клиент, а после деплоя на `n8robot.ru` — обязательно перезапустить `pm2` с новым `server/dist/index.js`):
   - Проехать гонку онлайн по трассе с высокими горками (`CHEM VI` / `INFERNO`): убедиться, что машина и боты едут идеально плавно вверх и вниз по склонам, без задержек, рывков и провалов в асфальт.

---

## Отчёт о выполнении

### Изменённые файлы
- `src/types/game.ts` — добавлены опциональные поля `trackSegmentIndex?: number` и `crestCooldown?: number` в интерфейс `Car`.
- `src/tracks/trackGeometry.ts` — добавлен интерфейс `TrackProjectionOptions` и быстрый `O(1)`-поиск в локальном окне `[hint - window .. hint + window]` в `projectPointOnTrack` с безопасным fallback на полный проход.
- `src/tracks/TrackRenderer.ts` — выделены предвычисленные `Float32Array`-буферы экранных координат узлов (0 покадровых аллокаций `Vec2`), восстановлен батчинг полотна (колонны с сортировкой видимых опор, 1 батч торца плиты + кайма, 1 подслой + до 10 батчей 5-ступенчатого асфальта, 2 батча кромок, 1–3 батча разметки и перегибов), батчинг стартовой линии и серийный батчинг отбойников с backface culling скрытой вертикальной стенки и шагом шипов `3`.
- `src/physics/carPhysics.ts` — добавлен анти-дребезг таймер `crestCooldown = 0.35 с`, убраны шумные деления `slopeDrop / dt` и `slopeChange / dt`, детекция `crestLaunch` переведена на чистый геометрический перелом уклонов между `seg - 1` и `seg + 1`, сжатие на вогнутых участках сглажено без спама `bumpImpact`, обновляется `car.trackSegmentIndex`.
- `src/entities/CarFactory.ts`, `src/physics/combatSim.ts`, `src/entities/botAI.ts` — инициализация и передача `car.trackSegmentIndex` в `projectPointOnTrack` (при старте, сбросе мин, респавне и навигации ИИ), сброс `crestCooldown` при респавне/возврате.
- `src/main.ts` — стабилизирована камера (`cameraZ = 0` на всех обычных горках `0..110` с аварийным потолком только при `z > 130`), убрана паразитная тряска `screenShake` на обычных приземлениях и стыках (оставлены боевые события, сильные удары и жёсткий удар подвески `bumpImpact > 0.75` с амплитудой `<= 1.6`).
- `src/net/OnlineRaceController.ts` — интерполяция переведена на `snapshot.serverTime` с EMA-подстройкой `clockOffsetMs`, `INTERP_DELAY_MS = 95`, `MAX_SNAPSHOT_BUFFER = 10`, отбрасыванием устаревших тиков, проекцией `groundZ` (и баллистической параболой в воздухе) при экстраполяции и нулём покадровых аллокаций (`prevCarMap` и in-place `syncProjectiles`).
- `server/src/game/RoomRaceEngine.ts` — самокорректирующийся планировщик тика 60 Гц на базе монотонного `performance.now()` без накопления дрейфа, точная серверная временная метка `serverTime` (ровно 50 мс между 20 Гц снапшотами), переиспользуемая `prevPositions` Map.

### Верификация
- `npm run typecheck` — OK (код 0).
- `npm run build` — OK (код 0, Vite production bundle `dist/assets/index-*.js` собран за 1.12 с).
- `cd server && npm run typecheck && npm run build` — OK (код 0, `server/dist/index.js` пересобран — `237.8kb`).
- Автоматическая численная проверка (Node): `0` расхождений `O(1)`-проекции с полным проходом по всем 16 трассам; на `chem-vi-1`, `chem-vi-3` и `inferno-4` `crestLaunch` срабатывает строго на вершинах `crest_drop` (`0` двойных дребезгов, `0` ложных подскоков на `plateau_hill` / `rollers`).
- **Деплой:** после выкладки обновлённого клиента и `server/dist/index.js` на продакшн-сервер (`n8robot.ru`) необходимо перезапустить процесс `pm2`, чтобы серверная физика/геометрия трасс и метки `serverTime` на 100% совпадали с клиентом.
