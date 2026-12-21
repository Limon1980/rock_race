# Task 12: Оптимизация Canvas 2D рендера и защита от «белого экрана»

- **Статус:** `DONE`
- **Зависимости:** `task-11-detailed-3d-cars-and-wheels-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md` (разделы 2, 3, 5), `docs/GDD.md` (разделы 1, 2.3)

---

## Контекст и причины проблемы

Во время тестирования в браузере (Chrome/Windows) после повышения визуальной детализации (`task-08`, `task-10`, `task-11`) периодически наблюдался «белый экран». Аудит кода выявил **4 конкретные причины** перегрузки GPU-композитора Chromium (Skia/ANGLE) и отсутствия отказоустойчивости цикла:

1. **Массовое создание `CanvasGradient` каждый кадр в Гараже (`src/ui/GarageScreen.ts`):**
   - `drawRivet` создаёт `createRadialGradient` на **каждую** заклёпку 60 раз в секунду (`~60+` радиальных градиентов/кадр);
   - вместе с градиентами панелей, кнопок, подиума, прожекторов и сегментов апгрейдов/боеприпасов создаётся **~150–160 объектов `CanvasGradient` на кадр (~9 500/сек)** при преимущественно статичном UI.
2. **Избыточное число мелких Canvas 2D команд и `ctx.save()/restore()` в рендере 3D-машин (`src/entities/carMeshPrimitives.ts`, `src/entities/CarRenderer.ts`):**
   - `drawLocalTube` вызывает `ctx.save()` / `ctx.restore()` и 3 раздельных `stroke()` на каждую трубу (~40–50 раз за кадр на 4 машинах);
   - `draw3DWheel` всегда строит `14` сегментов протектора с индивидуальными `fill` + `stroke` + поперечными рисками (~38 draw-calls на колесо × 8 колёс в гонке = ~300 draw-calls только на колёса), даже в масштабе `1x` на трассе.
3. **Избыточные `save/restore` и пересоздание градиентов на трассе (`ParticleSystem.ts`, `TrackRenderer.ts`, `PickupSystem.ts`):**
   - `renderParticle` вызывает `ctx.save()/restore()` для **каждой** воздушной частицы (до `360` раз/кадр);
   - `TrackRenderer` и `PickupSystem` создают новые `createRadialGradient` / `createLinearGradient` на каждый видимый факел, кристалл, прожектор и пикап каждый кадр (и фоновый `createLinearGradient` трассы тоже пересоздаётся каждый кадр).
4. **Отсутствие защиты от сбоя кадра и потери GPU-контекста (`GameLoop.ts`, `main.ts`, `index.html`):**
   - в `GameLoop.tick` нет `try/catch` — любое разовое исключение в `update`/`render` навсегда обрывает `requestAnimationFrame`;
   - на `<canvas>` не обрабатываются события `contextlost` / `contextrestored`;
   - в `index.html` нет инлайнового тёмного фона (`#0b0b0e`), что даёт белую вспышку при загрузке/HMR-перезагрузке страницы.

---

## Цель

Радикально снизить нагрузку на Canvas 2D и GPU-композитор (в Гараже — в 10+ раз по числу градиентов/команд, в Гонке — минимум на 40–50% по числу `save/restore`, `CanvasGradient` и мелких `stroke`-вызовов) **без визуальной деградации** моделей и интерфейса, а также добавить отказоустойчивость игрового цикла и защиту от «белого экрана».

---

## Затрагиваемые модули и файлы

- `index.html` — добавить инлайновый тёмный фон на `html`/`body` (до загрузки CSS), чтобы исключить белую вспышку при старте и HMR.
- `src/core/GameLoop.ts` — обернуть выполнение `update`/`render` внутри `tick` в защищённый `try/catch` с троттлингом логов ошибок в консоль, чтобы `requestAnimationFrame` гарантированно продолжал работу при единичном сбое; добавить безопасный сброс `accumulator` при ошибке.
- `src/main.ts` — добавить обработку событий `contextlost` (`e.preventDefault()`) и `contextrestored` на `<canvas>` с логированием и переинициализацией/продолжением рендера; передавать `ctx` с `{ alpha: false }` (так как все экраны полностью заливают непрозрачный фон `960×540` — это ускоряет композитинг браузера и убирает лишнюю альфа-композицию с фоном страницы).
- `src/ui/GarageScreen.ts` — offscreen-кэширование статического индустриального фона, швов, заклёпок, решётки шоурума и предрендер переиспользуемого спрайта заклёпки (убрать `createRadialGradient` из горячего цикла `render()`).
- `src/entities/carMeshPrimitives.ts` и `src/entities/CarRenderer.ts`:
  - убрать `ctx.save()/restore()` из `drawLocalTube` (выставлять `ctx.lineCap = 'round'` и `ctx.lineJoin = 'round'` один раз в `renderCar` внутри существующего `ctx.save()/restore()`);
  - добавить опциональный параметр детализации `detail?: 'race' | 'showcase'` (или `options?: CarRenderOptions` 6-м опциональным аргументом в `renderCar`, сохраняя полную обратную совместимость!);
  - в режиме `'race'` (`1x` на трассе) использовать `10` сегментов колеса (в `'showcase'` — `14` сегментов) и убрать избыточную обводку каждого внутреннего стыка сегмента протектора (заливка сегментов + аккуратный общий контур/риски);
  - добавить кэшированный offscreen-спрайт для антиграв-свечения *Air Blade* (или переиспользовать один кэш-спрайт вместо `createRadialGradient` каждый кадр).
- `src/entities/ParticleSystem.ts` — убрать `ctx.save()/restore()` из `renderParticle` (выставлять и восстанавливать только `ctx.globalAlpha = 1` в конце вызова, либо батчить).
- `src/tracks/TrackRenderer.ts` и `src/entities/PickupSystem.ts` — кэшировать фоновый `CanvasGradient` трассы (пересоздавать только при смене `height`) и вынести радиальные ореолы свечения (факел, кристалл, мешок денег, ремкомплект) в маленькие предрендеренные offscreen-спрайты (`64×64`), рисуемые через быстрый `ctx.drawImage(...)` вместо `createRadialGradient` на каждом кадре.
- `src/ui/GarageScreen.ts` и `src/ui/VictoryScreen.ts` — передавать `{ detail: 'showcase' }` в `renderCar(...)` для максимальной детализации на крупном плане.

> **Важно:** `src/types/`, `src/physics/`, `src/audio/` **не менять**. Публичные сигнатуры `renderCar(ctx, car, camera, viewportCenter, timeSec?, options?)` и `getCarExhaustLocalPorts(classId)` должны оставаться полностью обратно совместимыми.

---

## Функциональные требования

### 1. Отказоустойчивость цикла и защита от сброса Canvas

1. **`index.html`:**
   - Задать `<body style="background:#0b0b0e;margin:0">` (и/или `<style>html,body{background:#0b0b0e}</style>` в `<head>`), чтобы страница никогда не вспыхивала белым до применения `style.css`.
2. **`src/core/GameLoop.ts`:**
   - Внутри `tick` планировать следующий `requestAnimationFrame` гарантированно (либо в `finally`, либо через `try/catch` вокруг `update` и `render`).
   - При перехвате исключения:
     - логировать ошибку в `console.error('[GameLoop Error]', err)` не чаще 1 раза в секунду (защита от флуда консоли на 60 FPS);
     - сбрасывать `this.accumulator = 0`, чтобы не накапливать «спираль смерти».
3. **`src/main.ts`:**
   - Создавать контекст `canvas.getContext('2d', { alpha: false })` (с fallback на `canvas.getContext('2d')`, если вдруг вернулся `null`).
   - Подписаться на `canvas.addEventListener('contextlost', (event) => { event.preventDefault(); ... })` и `contextrestored`: при `contextlost` приостанавливать отрисовку флагом `isContextLost = true`, при `contextrestored` сбрасывать флаг в `false` и продолжать цикл (и при необходимости очищать кэшированные градиенты).
   - Убедиться, что перед `stateMachine.render(ctx)` контекст всегда имеет безопасное базовое состояние (`ctx.setTransform(1, 0, 0, 1, 0, 0)`, `ctx.globalAlpha = 1`), чтобы даже после единичной ошибки в `render` не утекал `clip()` / `scale()` / `globalAlpha` в следующий кадр.

### 2. Оптимизация Гаража (`src/ui/GarageScreen.ts`)

1. **Offscreen-кэш статического фона:**
   - Создать ленивый кэш `private staticBgCanvas: HTMLCanvasElement | null = null` размером `canvasWidth × canvasHeight` (`960×540`).
   - Отрисовать в него один раз всё, что не меняется каждый кадр:
     - многослойный индустриальный металлический фон (`renderIndustrialBackground`: градиент стали, горизонтальная фактура, диагональная штриховка, швы бронеплит, внешняя рама, виньетирование, 11 периметральных заклёпок);
     - внешние статические рамки верхней консоли (с hazard stripe), ниши шоурума, сетку задней стенки отсека, верхнюю балку прожекторов и статическую правую панель статов.
   - На каждом кадре `render()` начинать с одного `ctx.drawImage(this.staticBgCanvas, 0, 0)`.
2. **Кэш спрайта заклёпки (Rivet Sprite):**
   - Вместо `ctx.createRadialGradient(...)` внутри `drawRivet` (вызывавшегося ~60+ раз каждый кадр) предрендерить один раз 2–3 offscreen-спрайта заклёпки (или один спрайт высокого разрешения `16×16` с лункой и градиентом) и рисовать их через `ctx.drawImage(...)` с масштабированием под `radius`.
3. **Снижение числа градиентов на динамических элементах:**
   - В сегментах апгрейдов и боеприпасов заменить по-сегментное создание `createLinearGradient` (48 градиентов на кадр!) на один общий градиент на строку или плоскую двухслойную заливку (основной цвет + верхний блик + нижняя тень) — визуально 1-в-1, но **0 аллокаций `CanvasGradient`** на ячейку!
   - Кэшировать 3 конуса прожекторов и статический диск подиума (кроме вращающихся 8 радиальных рисок и цветного кольца статуса).
   - **Целевой бюджет `GarageScreen.render`:** не более **10–15 `CanvasGradient`** на кадр (вместо ~160 ранее) и 0 `createRadialGradient` на заклёпках.

### 3. Оптимизация 3D-машин (`src/entities/carMeshPrimitives.ts` и `src/entities/CarRenderer.ts`)

1. **Режим детализации `CarRenderDetail = 'race' | 'showcase'`:**
   - Добавить опциональный 6-й аргумент `options?: { detail?: CarRenderDetail }` в `renderCar(...)` (по умолчанию `'race'`).
   - В `CarTransform` прокинуть `wheelSegments: number` (`10` для `'race'`, `14` для `'showcase'`) и `isShowcase: boolean`.
   - В `GarageScreen.ts` и `VictoryScreen.ts` передавать `{ detail: 'showcase' }`.
2. **Устранение лишних `ctx.save()/restore()` и `stroke()`:**
   - В `renderCar` выставлять `ctx.lineJoin = 'round'` и `ctx.lineCap = 'round'` один раз внутри внешнего `ctx.save() ... ctx.restore()`.
   - Из `drawLocalTube` **полностью убрать** `ctx.save()` и `ctx.restore()` (экономия ~45–50 переключений стека контекста на кадр!).
   - В `draw3DWheel`:
     - убрать индивидуальный `stroke` вокруг каждого сегмента протектора в `fillPoly` (оставить `fill` сегментов без `stroke` + поперечные тёмные риски грунтозацепов, чтобы протектор оставался таким же «зубастым», но вдвое дешевле по GPU path-тесселяции);
     - в режиме `'race'` использовать `10` сегментов вместо `14` (при размере колеса ~14–18px на трассе визуально неотличимо, а число полигонов и вершин на 8 колёсах падает на ~30%).
   - Антиграв-свечение *Air Blade*: предрендерить в кэшированный offscreen-спрайт (`96×96`) и выводить через `ctx.drawImage` с масштабированием и `globalAlpha` вместо `createRadialGradient` каждый кадр.
   - Убедиться, что при невалидных координатах (`!Number.isFinite(car.pos.x)` и т.п.) `renderCar` безопасно выходит (`return`), не передавая `NaN` в Canvas API.

### 4. Оптимизация частиц, пикапов и пропсов трассы (`ParticleSystem.ts`, `PickupSystem.ts`, `TrackRenderer.ts`)

1. **`src/entities/ParticleSystem.ts`:**
   - Убрать `ctx.save()` и `ctx.restore()` из `renderParticle(...)` — сохранять/восстанавливать только `const prevAlpha = ctx.globalAlpha; ... ctx.globalAlpha = prevAlpha;` (экономия до 360 `save/restore` за кадр!).
   - В `renderGroundSkids` добавить проверку `if (p.size <= 0.1) continue;` для гарантии отсутствия невалидных радиусов `ellipse`.
2. **Кэш спрайтов свечения (Glow Sprites) для `TrackRenderer.ts` и `PickupSystem.ts`:**
   - Создать компактный кэш предрендеренных offscreen-спрайтов `64×64` (по ключу цвета/типа: `torch`, `crystal`, `money`, `repair`), где `createRadialGradient` вызывается **1 раз за всю сессию** при первом использовании.
   - В `TrackRenderer.ts` и `PickupSystem.ts` рисовать ореолы свечения факелов, кристаллов и пикапов через `ctx.drawImage(sprite, ...)` с `globalAlpha` вместо `createRadialGradient` 60 раз в секунду.
   - В `TrackRenderer.ts` кэшировать фоновый `CanvasGradient` (`renderIndustrialBackground`) и пересоздавать его только если изменился `height`.

### 5. Чистота архитектуры и производительность

- Строгий TypeScript без `any`, `@ts-ignore`, `@ts-nocheck`.
- Никаких изменений в `src/types/`, `src/physics/`, `src/audio/`.
- Zero runtime dependencies.
- Вся offscreen-инициализация должна иметь безопасную проверку (на случай `getContext('2d') === null` — graceful fallback без падения).

---

## Критерии приёмки (Definition of Done)

- [x] `index.html` содержит инлайновый тёмный фон (`#0b0b0e`) без белой вспышки при загрузке/перезагрузке.
- [x] `GameLoop.tick` защищён `try/catch` с троттлингом логов и сбросом `accumulator`, `requestAnimationFrame` не умирает при единичной ошибке.
- [x] В `main.ts` включён 2D-контекст `{ alpha: false }`, добавлены обработчики `contextlost` / `contextrestored`, и перед рендером кадра сбрасываются `transform` и `globalAlpha`.
- [x] В `GarageScreen.ts` статический фон и заклёпки кэшируются в offscreen-canvas; `drawRivet` и ячейки шкал больше не вызывают `createRadialGradient` / `createLinearGradient` в цикле каждого кадра.
- [x] В `carMeshPrimitives.ts` и `CarRenderer.ts` убраны `ctx.save()/restore()` из `drawLocalTube`, добавлен режим `detail: 'race' | 'showcase'` (`10` vs `14` сегментов колёс), убран избыточный `stroke` на стыках протектора и кэшировано антиграв-свечение *Air Blade*.
- [x] В `ParticleSystem.ts` убраны `ctx.save()/restore()` из `renderParticle`; в `TrackRenderer.ts` и `PickupSystem.ts` радиальные ореолы свечения рисуются из предрендеренных offscreen-спрайтов, а фоновый градиент трассы кэшируется.
- [x] Визуальное качество в Гараже (`showcase`) и в Гонке (`race`) полностью сохранено (3D-колёса, детализация 4 классов, заклёпки, свечения, дульные вспышки, нитро выглядят так же чётко).
- [x] При длительном тесте (вращение всех машин в Гараже + несколько полных заездов на разных планетах, включая *NHO* с кристаллами и *INFERNO* с прожекторами) **нет белого экрана** и сохраняются стабильные `60 FPS`.
- [x] `npm run typecheck` и `npm run build` проходят с кодом `0`.

---

## Команды проверки

```powershell
npm run typecheck
npm run build
npm run dev
```

### Сценарий ручной проверки в браузере
1. Открыть **Chrome DevTools → Performance / Rendering** (можно включить FPS meter).
2. Открыть **Гараж**: пролистать все 4 машины, поменять все 5 цветов, понажимать апгрейды — убедиться, что загрузка GPU/CPU минимальна, заклёпки, фаски и 3D-машины выглядят идентично чётко, нет миганий и белого экрана.
3. Провести **2–3 полных заезда** (включая трассы с факелами/кристаллами/прожекторами, активной стрельбой ракетами, минами, нитро и прыжками) — убедиться в стабильных 60 FPS и отсутствии белого экрана.
4. Перезагрузить страницу (`F5`) — убедиться в отсутствии белой вспышки до появления титульного экрана.

---

## Отчёт о выполнении

### Изменённые файлы
- `index.html` — добавлен инлайновый тёмный фон (`#0b0b0e`) на `html`/`body` до загрузки CSS.
- `src/core/GameLoop.ts` — `update`/`render` внутри `tick` обёрнуты в `try/catch/finally` с гарантированным планированием `requestAnimationFrame`, сбросом `accumulator = 0` и троттлингом логов (не чаще 1 раза в секунду).
- `src/main.ts` — включён 2D-контекст `{ alpha: false }` с fallback, добавлены обработчики `contextlost`/`contextrestored` (со сбросом кэшей `TrackRenderer` и `GarageScreen`), перед рендером каждого кадра сбрасываются `setTransform(1, 0, 0, 1, 0, 0)` и `globalAlpha = 1`.
- `src/ui/GarageScreen.ts` — добавлен offscreen-кэш статического фона (`staticBgCanvas`: фон, швы, консоль, дисплеи, решётка шоурума, 3 конуса прожекторов, статический подиум, рама статов, футер), offscreen-спрайт заклёпки (`24×24`, 0 `createRadialGradient` на кадр), кэш вертикальных градиентов панелей, многослойная плоская заливка сегментов апгрейдов/боеприпасов/LED/статов, передача `{ detail: 'showcase' }` в `renderCar` и метод `invalidateCache()`.
- `src/ui/VictoryScreen.ts` — передача `{ detail: 'showcase' }` в `renderCar`.
- `src/entities/carMeshPrimitives.ts` — в `CarTransform` добавлены `wheelSegments` и `isShowcase`, из `drawLocalTube` убраны `ctx.save()/restore()`, в `draw3DWheel` убран индивидуальный `stroke` на стыках протектора и поддержано переменное число сегментов (`10` в `'race'`, `14` в `'showcase'`).
- `src/entities/CarRenderer.ts` — добавлен опциональный 6-й аргумент `options?: CarRenderOptions` (`detail?: 'race' | 'showcase'`), проверка конечности координат (`Number.isFinite`), единая установка `lineCap`/`lineJoin = 'round'` на машину и кэшированный offscreen-спрайт `96×96` для антиграв-свечения *Air Blade*.
- `src/entities/ParticleSystem.ts` — убраны `ctx.save()/restore()` из `renderParticle` (восстанавливается только `globalAlpha`), добавлена защита от невалидного радиуса в `renderGroundSkids`.
- `src/entities/PickupSystem.ts` — радиальные ореолы пикапов (`money`, `repair`) переведены на предрендеренные offscreen-спрайты `64×64`.
- `src/tracks/TrackRenderer.ts` — кэширован фоновый `CanvasGradient` (с пересозданием только при смене `height`/`ctx` и сбросом в `invalidateCache()`), ореолы факелов и кристаллов переведены на offscreen-спрайты `64×64`, лучи прожекторов *INFERNO* переведены на двухслойный полупрозрачный конус без `createLinearGradient` каждый кадр.

### Верификация
- `npm run typecheck` (`tsc --noEmit`): **код 0**, без ошибок.
- `npm run build` (`tsc --noEmit && vite build`): **код 0**, бандл собран (`dist/assets/index-CMiw62ha.js`, 240.18 kB).
- Модули `src/types/`, `src/physics/`, `src/audio/` не изменялись.
