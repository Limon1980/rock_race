# Task 25 — Оптимизация FPS в гонке: лимит частиц, отсечение/батчинг трассы, лёгкий фон и отказ от лишних `save/restore`

- **Статус:** `DONE`
- **Зависимости:** `task-21c-smooth-camera-render-batching-and-online-sync-done.md`
- **Приоритет:** **ВЫСОКИЙ**
- **Цель:** устранить просадки FPS и микрофризы в 2D Canvas во время гонки с 4 машинами, доведя рендер до стабильных **60 FPS** на слабых/встроенных GPU за счёт жёсткого лимита частиц (`<= 140`), исключения фрагментации батчей отбойников, строгого frustum culling трассы и упрощения фона/HUD.

---

## 1. Подтверждённые узкие места (из аудита кода)

1. **Избыточный пул частиц и тяжёлые операции массива (`src/entities/ParticleSystem.ts`):**
   - `MAX_PARTICLES = 360` — слишком высокий потолок; при дрифте 4 машин `spawnDriftParticles()` вызывается **на каждом тике 60 Гц** и генерирует по `2` следа (`life = 1.4 с`) + до `2` облаков дыма (`life = 0.65 с`) на машину, мгновенно забивая пул.
   - `pushParticle()` использует `particles.shift()` (`O(N)` на каждую новую частицу при заполненном пуле), а `updateParticles()` — `particles.splice(i, 1)` (`O(N)` на каждую истекшую частицу).
   - `renderGroundSkids()` вызывает `ctx.beginPath() → ctx.ellipse() → ctx.fill()` с индивидуальным `ctx.globalAlpha` на **каждый** след + `ctx.save()/ctx.restore()`.
   - `renderParticle()` рисует каждый клуб дыма/пламени отдельным `ctx.arc()` (дорогая тесселяция в 2D Canvas).
2. **Фрагментация батчей отбойников и избыточный рендер трассы (`src/tracks/TrackRenderer.ts`):**
   - Все воздушные частицы попадают в общую `depthQueue` вместе с отбойниками (`barrier`). При 60–150 частицах в очереди непрерывные серии `barrier` дробятся на **20–40 мелких `renderBarrierRun`**, что снова взвинчивает число draw calls с `~10` до `80–150+` на кадр.
   - В `renderTrackDeckAndSurface()` используется слишком широкий `VIEWPORT_MARGIN = 220` и двойной overdraw асфальта (сначала заливается весь видимый контур цветом `asphaltStroke`, затем поверх те же пиксели перекрашиваются до `10` корзин `shade × parity`).
   - В `renderSingleRamp()` на каждый видимый трамплин каждый кадр создаются `2` замыкания (`toIso`, `toWorld2D`), десятки временных объектов `Vec2` и `11` отдельных draw calls (включая `5` отдельных `stroke()` на рёбра).
   - В `renderIndustrialBackground()` каждый кадр рисуется сетка в широком мировом окне `±1100` (большая часть длинных линий обрезается за пределами `960×540`) + толстые трубы.
3. **Лишние `ctx.save()/ctx.restore()` и перерисовка статичной миникарты (`PickupSystem.ts`, `ProjectileSystem.ts`, `RaceHudRenderer.ts`):**
   - `renderPickup()` и `renderProjectile()` делают `ctx.save()/ctx.restore()` на каждый объект в кадре.
   - `RaceHudRenderer.renderMinimap()` каждый кадр заново строит контур из `160–260` сегментов трассы двумя `stroke()` (шириной `5` и `2`) и создаёт новый отсортированный массив `[...race.cars].sort(...)`.

---

## 2. Затрагиваемые модули и файлы

- `src/entities/ParticleSystem.ts` — жёсткий лимит частиц (`MAX_PARTICLES = 140`, раздельные квоты или приоритет боевых эффектов над дрифтом), `O(1)` удаление (`swap-and-pop`), троттлинг спавна следов/дыма дрифта, батчинг следов шин (`<= 3` draw calls), лёгкий рендер частиц (простые прямоугольники/кружки с `globalAlpha`, **строго без `ctx.shadowBlur` и градиентов**).
- `src/tracks/TrackRenderer.ts` — вынос рендера воздушных частиц в единый лёгкий батч-проход после отсортированной твёрдой геометрии (устранение фрагментации `renderBarrierRun`), уточнение frustum culling (`VIEWPORT_MARGIN` по фактическому запасу для сегментов и пропсов), оптимизация overdraw полотна и `renderSingleRamp()` без замыканий/лишних draw calls, упрощение/сужение фона планеты в `renderIndustrialBackground()`.
- `src/entities/PickupSystem.ts`, `src/entities/ProjectileSystem.ts` — убрать лишние `ctx.save()/ctx.restore()` из поштучного рендера пикапов и снарядов (при необходимости восстанавливать только `lineCap`/`globalAlpha` напрямую).
- `src/ui/RaceHudRenderer.ts` — offscreen-кэш статической подложки миникарты (`126×102`: рамка + контур трассы + линия старта, `1 drawImage` в кадр + 4 точки машин без аллокации `[...race.cars].sort`), минимизация `ctx.save()/ctx.restore()` в `renderWorldRankBadges()` и `renderAmmoBar()`, публичный метод `invalidateCache()`.
- `src/main.ts` — добавить `hudRenderer?.invalidateCache()` в `invalidateAllRenderCaches()` (при `contextrestored`/`recreateCanvas`).

> **Инварианты:**
> - `src/physics/` и `server/` не затрагиваются.
> - **Строгий запрет `ctx.shadowBlur`** в `ParticleSystem.ts`, `TrackRenderer.ts`, `CarRenderer.ts`, `PickupSystem.ts`, `ProjectileSystem.ts` и `RaceHudRenderer.ts`.
> - Zero runtime dependencies; все кэши корректно сбрасываются через `invalidateAllRenderCaches()`.

---

## 3. Функциональные требования

### 3.1 Жёсткий бюджет и `O(1)`-пул частиц (`src/entities/ParticleSystem.ts`)
1. **Жёсткий лимит массива частиц:**
   - Уменьшить `MAX_PARTICLES` с `360` до **`140`** (верхний потолок — строго `<= 140` частиц одновременно на всю сцену).
   - Задать приоритет боевых эффектов: при заполненном пуле `smoke` и `skid` от дрифта не должны вытеснять активные частицы `explosion`/`flame`/`spark` (если пул полон: для `skid`/`smoke` сначала вытеснять самую старую `skid`/`smoke` частицу или пропускать спавн; для `explosion`/`spark`/`flame` — вытеснять старейший `skid`/`smoke`, а при их отсутствии — старейшую частицу).
2. **Убрать `O(N)` мутации массива:**
   - В `updateParticles()` заменить `particles.splice(i, 1)` на `O(1)` **swap-and-pop**:
     ```ts
     const last = particles.length - 1;
     if (i !== last) {
       particles[i] = particles[last];
     }
     particles.pop();
     ```
   - В `pushParticle()` не использовать `particles.shift()` — заменять слот на месте (индекс жертвы перезаписывается напрямую без сдвига массива).
3. **Снизить спавн-нагрузку и TTL дрифта:**
   - В `spawnDriftParticles()` ввести прореживание (например, спавн следов не чаще раза в `2–3` кадра или по дистанции/счётчику, чтобы 4 дрифтующие машины не забивали весь бюджет за полсекунды), сократить `life` следов шин с `1.4 с` до `0.85 с`, дыма дрифта — до `0.35..0.48 с`.
   - В `spawnExplosion()` слегка ужать число частиц (`fireCount ≈ 9 * scale`, `smokeCount ≈ 6 * scale`, `sparkCount ≈ 8 * scale`), сохранив визуальную сочность взрыва, но не сжигая половину лимита одним попаданием.
4. **Быстрый батч-рендер без `shadowBlur` и `save/restore`:**
   - В `renderGroundSkids()`: убрать `ctx.save()/ctx.restore()` (сохранять/восстанавливать только `ctx.globalAlpha`), отсекать по viewport и рисовать следы шин батчами по **3 уровням прозрачности** (`0.18`, `0.32`, `0.45`) простыми прямоугольниками `ctx.fillRect` (или `ctx.rect` в одном `beginPath`/`fill` на уровень) — итог: **максимум `3` draw calls** вместо `50–120` вызовов `ctx.ellipse`.
   - Добавить пакетную функцию `renderAirParticles(ctx, particles, camera, viewportCenter)` (сохранив экспорт `renderParticle` для обратной совместимости):
     - один проход без `ctx.save()/ctx.restore()` (восстановить `ctx.globalAlpha = prevAlpha` в конце цикла);
     - отсечение по viewport (`PARTICLE_CULL_MARGIN = 36`);
     - `spark` и `smoke` / `flame` / `explosion` рисовать простыми примитивами (`fillRect` для искр и мелких частиц, `arc` или `fillRect` для крупных клубов дыма/взрыва) с `globalAlpha`, **без `shadowBlur`, без градиентов и без `stroke`**.

### 3.2 Оптимизация `TrackRenderer.ts`: без фрагментации батчей, строгий culling и лёгкий фон
1. **Устранить фрагментацию батчей отбойников:**
   - В `TrackRenderer.render()` **не добавлять** воздушные частицы (`extras.particles`) в общую `depthQueue` с отбойниками — вместо этого рисовать их **единым быстрым пакетом** сразу после цикла `depthQueue` (вызывая пакетный рендер частиц `renderAirParticles` или проход по `extras.particles` после `depthQueue`).
   - Проверить, что в результате число вызовов `renderBarrierRun` на кадр сокращается до `~2–6` (определяется только машинами, пропсами и редкими пикапами/снарядами, но не десятками клубов дыма!).
2. **Точный frustum culling и оптимизация полотна:**
   - Уменьшить `VIEWPORT_MARGIN` для сегментов полотна и пропсов с `220` до `150` (проверяя, чтобы при ширине трассы до `292` не появлялось «моргание» краёв полотна у углов экрана — при необходимости проверять попадание хотя бы одной из 3 точек сегмента: `center`, `left` или `right` с отступом `110 px`, что одновременно точнее и отсекает больше дальних сегментов!).
   - В `renderTrackDeckAndSurface()` убрать лишний 100%-й overdraw подслоя `asphaltStroke`, если он не нужен для швов, либо проверить альтернативу с минимальным числом батчей (цель: **< 35 draw calls** на весь слой полотна + отбойников вместе).
   - В `renderSingleRamp()` вынести расчёт экранных точек без создания замыканий `toIso`/`toWorld2D` и объединить `5` поперечных рёбер решётки в **один** `ctx.beginPath() ... ctx.stroke()` (сократив draw calls трамплина почти вдвое).
3. **Упрощение фона планеты (`renderIndustrialBackground`):**
   - Сохранить кэшированный простой вертикальный `bgGradient` (`fillRect(0, 0, width, height)`).
   - Ограничить диапазон циклов сетки и труб строго видимой областью экрана (вычислять `minX/maxX/minY/maxY` из проекции 4 углов экрана `960×540` с небольшим запасом, вместо хардкода `±1100`, что сокращает число рисуемых линий примерно вдвое), увеличить шаг `gridStep` до `200..220` и убедиться, что в фоне нет тяжёлых циклов, градиентов на линию и `shadowBlur`.

### 3.3 Устранение лишних `ctx.save()/ctx.restore()` и кэширование миникарты
1. **`src/entities/PickupSystem.ts` и `src/entities/ProjectileSystem.ts`:**
   - Убрать `ctx.save()` / `ctx.restore()` из `renderPickup()` и `renderProjectile()`. Явно сбрасывать только изменяемые нестандартные свойства (например, `ctx.lineCap = 'butt'` после отрисовки гаечного ключа/ракеты) — экономит переключения состояния 2D-контекста на каждый активный пикап и снаряд.
2. **`src/ui/RaceHudRenderer.ts`:**
   - Создать offscreen-кэш `minimapBgCanvas` (`126×102`), на который **один раз** (лениво и после `invalidateCache()`) рисуются полупрозрачная рамка, тёмная подложка, контур трассы и белая отметка старта/финиша.
   - В `renderMinimap()` рисовать фон за **1 `ctx.drawImage()`**, а поверх — только активные точки машин (в 2 коротких прохода: сначала боты, затем игрок — **без создания массива `[...race.cars].sort(...)`** на каждом кадре!).
   - В `renderWorldRankBadges()` выставлять `textAlign = 'center'` и `textBaseline = 'middle'` **один раз до цикла** по машинам, убрав поштучный `ctx.save()/ctx.restore()` внутри цикла.
   - В `renderAmmoBar()` заменить `ctx.save()/ctx.restore()` вокруг `drawAmmoIcon()` на локальное восстановление `ctx.globalAlpha = 1` и `ctx.lineCap = 'butt'`.
   - Добавить публичный метод `invalidateCache()` в `RaceHudRenderer` и вызвать `hudRenderer?.invalidateCache()` внутри `invalidateAllRenderCaches()` в `src/main.ts`.

---

## 4. Критерии приёмки (Definition of Done)

- [x] В `ParticleSystem.ts` действует жёсткий лимит **`MAX_PARTICLES = 140`**; массив частиц никогда не превышает `140` элементов даже при одновременном дрифте, нитро и взрывах всех 4 машин.
- [x] В `ParticleSystem.ts` полностью устранены `Array.shift()` и `Array.splice()` (используется `O(1)` замена / swap-and-pop); следы шин рисуются батчами (`<= 3` draw calls), воздушные частицы рисуются простыми примитивами с `globalAlpha` без `ctx.shadowBlur`, градиентов и `ctx.save()/ctx.restore()`.
- [x] Воздушные частицы не фрагментируют батчи отбойников в `TrackRenderer.ts`; сегменты трассы, пропсы, трамплины и линии фона отсекаются строго по видимой области экрана (без «моргания» краёв полотна у углов экрана).
- [x] `RaceHudRenderer.ts` кэширует статический контур миникарты в offscreen-canvas (`1 drawImage` за кадр), не аллоцирует массив машин на сортировку и корректно сбрасывает кэш через `invalidateAllRenderCaches()`.
- [x] Из горячего цикла рендера (`PickupSystem.ts`, `ProjectileSystem.ts`, `ParticleSystem.ts`, `RaceHudRenderer.ts`) убраны избыточные `ctx.save()/ctx.restore()`, а во всём коде гоночного рендера гарантированно отсутствует `ctx.shadowBlur`.
- [x] `npm run typecheck` и `npm run build` проходят без ошибок и предупреждений; в браузере (включая заезд с активным дрифтом, ракетами и взрывами) игра держит стабильные 60 FPS без просадок.

---

## 5. Проверка

1. Терминал (PowerShell):
   ```powershell
   npm run typecheck
   npm run build
   ```
2. Статическая проверка отсутствия `shadowBlur` в `src/`:
   ```powershell
   Select-String -Path src\**\*.ts -Pattern "shadowBlur"
   ```
   Ожидаемый результат: пустой вывод (0 совпадений).
3. Ручная проверка в браузере (`npm run dev`):
   - Запустить гонку на `CHEM VI` и `INFERNO`, активно дрифтить, использовать нитро, запускать ракеты и сбрасывать мины в толпе из 4 машин.
   - Открыть Chrome DevTools → Performance / FPS meter: убедиться, что нет просадок ниже 60 FPS и нет скачков времени кадра при одновременном дыме, следах шин и взрывах.
   - Убедиться визуально, что края трассы не «пропадают» у углов экрана, миникарта чётко отображает трассу и точки 4 машин, а взрывы и дым выглядят аккуратно.

---

## Отчёт о выполнении

### Изменённые файлы
- `src/entities/ParticleSystem.ts` — жёсткий лимит `MAX_PARTICLES = 140`, приоритет боевых частиц (`explosion`/`flame`/`spark`) над дрифтом (`skid`/`smoke`), замена `Array.shift()` и `Array.splice()` на `O(1)` перезапись слота и `swap-and-pop`, прореживание спавна дрифта (`1` раз в `3` тика через `WeakMap`), сокращение TTL следов (`0.85 с`) и дыма (`0.35..0.48 с`), оптимизация числа частиц взрыва (`9 / 6 / 8 * scale`), 3-уровневый батчинг следов шин в `renderGroundSkids()` (`<= 3` draw calls без `save/restore` и `ellipse`), новая пакетная функция `renderAirParticles()` (с поддержкой `[minZ, maxZ)` для трасс-восьмёрок, без `save/restore` и `shadowBlur`, с сохранением экспорта `renderParticle`).
- `src/tracks/TrackRenderer.ts` — воздушные частицы вынесены из `depthQueue` в единый пост-проход (`renderAirParticlesFn`) после твёрдой геометрии (устранена фрагментация батчей `renderBarrierRun`), уточнён frustum culling (`VIEWPORT_MARGIN = 150`, 3-точечная проверка `center/left/right` сегментов с отступом `110 px` и `150 px` сверху для опор), убран 100%-й overdraw подслоя `asphaltStroke` (заменён микроперекрытием стыка `0.025`), переписан `renderSingleRamp()` без замыканий/аллокаций с backface culling стенок и батчингом `5` рёбер и `2` шевронов, в `renderIndustrialBackground()` цикл сетки (`gridStep = 210`) и труб ограничен точной обратной проекцией 4 углов экрана.
- `src/entities/PickupSystem.ts` — убраны `ctx.save()/ctx.restore()` из `renderPickup()`, добавлен явный сброс `ctx.lineCap = 'butt'` после отрисовки гаечного ключа.
- `src/entities/ProjectileSystem.ts` — убраны `ctx.save()/ctx.restore()` из `renderProjectile()`, добавлен сброс `ctx.lineCap = 'butt'` после ракеты и батчинг 6 шипов мины в 1 `stroke()`.
- `src/ui/RaceHudRenderer.ts` — добавлен ленивый offscreen-кэш `minimapBgCanvas` (`126×102`, включая контур, старт/финиш и верхний мост Figure-8; `1 drawImage` за кадр) и публичный метод `invalidateCache()`; убрана аллокация `[...race.cars].sort()` в `renderMinimap()`; убраны избыточные `ctx.save()/ctx.restore()` в `renderWorldRankBadges()` и `renderAmmoBar()`.
- `src/main.ts` — подключён `renderAirParticles` к `TrackRenderer.render()` и добавлен вызов `hudRenderer?.invalidateCache()` в `invalidateAllRenderCaches()`.

### Результаты проверок
- `npm run typecheck` — успешно (код `0`, без ошибок и предупреждений).
- `npm run build` — успешно (код `0`, Vite production bundle собран за `1.04 s`).
- `Select-String -Path src\**\*.ts -Pattern "shadowBlur"` — `0` совпадений.
- `src/physics/` и `server/` не затрагивались.
