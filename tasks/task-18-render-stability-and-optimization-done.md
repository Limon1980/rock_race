# Task 18: Устранение «белого/чёрного экрана» (self-healing Canvas) и глубокая оптимизация GPU/CPU/Audio

- **Статус:** `DONE`
- **Зависимости:** `task-17-online-lobby-garage-access-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md` (разделы 2, 3, 5), `docs/GDD.md` (разделы 1, 2.3)

---

## Контекст и диагностированные причины

При длительной игре (как локально на `localhost`, так и на сервере) после `task-12`–`task-17` наблюдается повышенная нагрузка на ресурсы и критический сбой: **вспышка белого экрана → переход в вечный чёрный экран (игра пропадает, хотя цикл/звук могут продолжать работать)**.

Аудит кода выявил конкретные корневые причины:

1. **Баг восстановления контекста Canvas 2D из `task-12` (`src/main.ts`):**
   - Главный холст создаётся с `{ alpha: false }`, а при `contextlost` выставляется ручной флаг `isContextLost = true` (плюс `event.preventDefault()`, который для 2D Canvas не работает так, как в WebGL).
   - При сбое/перезапуске GPU-процесса Chromium (Skia/ANGLE D3D11 на Windows) поверхность вспыхивает белым, затем буфер `{ alpha: false }` очищается в чёрный `#000000`, а событие `contextrestored` часто не приходит. Ручной флаг `isContextLost` залипает в `true`, и `render()` навсегда делает `return`.
   - При восстановлении не сбрасываются 3 модульных offscreen-кэша GPU-текстур (`propGlowCache` в `TrackRenderer.ts`, `pickupGlowCache` в `PickupSystem.ts`, `airBladeGlowSprite` в `CarRenderer.ts`).
   - В `render()` при сбое не сбрасываются стек `ctx.save()` и активный `ctx.clip()`.
2. **Скрытый спам `audio.unlock()` на удержании клавиши газа (`src/main.ts`, `src/audio/AudioEngine.ts`):**
   - `window.addEventListener('keydown', handleUserGesture)` не игнорирует `event.repeat` и не отключает лишние вызовы после разблокировки `AudioContext`.
   - Пока игрок держит клавишу газа (`W`/`ArrowUp`), ~30 раз/сек вызывается `audio.unlock()` → `syncPlaybackState()` → `musicPlayer.start()` → `HTMLAudioElement.play()` и `masterGain.gain.setTargetAtTime(...)`.
3. **Избыточная нагрузка на GPU/Skia и V8 GC в Гонке (`TrackRenderer.ts`, `CarRenderer.ts`, `carMeshPrimitives.ts`, `ParticleSystem.ts`, `main.ts`):**
   - Отсутствует viewport culling для машин, стартовой линии, пикапов, снарядов, следов шин и частиц (даже объекты за экраном полностью проецируются и рисуются).
   - `TrackRenderer.renderTrackDeckAndSurface` выполняет ~300+ раздельных `beginPath → fill → stroke` на кадр вместо батчинга по цвету; `collectBarrierSegments` и `main.ts` аллоцируют ~400–450 замыканий `draw: () => ...` каждый кадр (~27 000 замыканий/сек).
   - В `CarRenderer` (режим `'race'`, масштаб `1x`) 1 машина делает ~220–280 `fill`/`stroke` вызовов (тройные `stroke` в `drawLocalTube`, микро-заклёпки `1px`, раздельные риски протектора на каждом сегменте колеса, лишний `save/restore` в `drawHeadlightBeamsOnGround`).
4. **Регрессии нагрузки в Гараже, Онлайн-лобби и Аудио (`GarageScreen.ts`, `AmmoIconRenderer.ts`, `HeroPortraitRenderer.ts`, `OnlineLobbyScreen.ts`, `RockMusicSequencer.ts`, `SfxSynth.ts`):**
   - В `OnlineLobbyScreen.update()` 60 раз/сек вызывается `positionJoinOverlay()` → `canvas.getBoundingClientRect()` + запись 4 inline-стилей (forced synchronous layout / reflow каждый кадр).
   - В `GarageScreen` каждый кадр выполняются 4 `ctx.clip()` (включая 2× `drawHazardStripe` на кнопке START RACE), ~48 `drawImage` заклёпок с дробным масштабированием, 7+ `createLinearGradient`/`createRadialGradient` в `AmmoIconRenderer` и `HeroPortraitRenderer` + 30 `fillRect` сканлайнов портрета.
   - `RockMusicSequencer` каждые 110 мс создаёт новый `WaveShaperNode` (512 сэмплов) + фильтры/осцилляторы (~120 Web Audio нод/сек) без `.disconnect()` в `onended`; `SfxSynth.updateEngine` вызывает 4× `setTargetAtTime` на 60 Гц без троттлинга.

---

## Цель

1. Полностью исключить сценарий «белый экран → вечный чёрный экран» за счёт корректной работы с 2D-контекстом, автоматического self-healing пересоздания `<canvas>` и единой инвалидации всех offscreen-кэшей.
2. Снизить нагрузку на GPU-композитор, CPU, V8 GC и аудио-подсистему в **3–5 раз** в Гонке, Гараже и Онлайн-лобби без потери визуального качества (3D-модели машин, детализация `'showcase'`, эффекты и UI остаются визуально идентичными).

---

## Затрагиваемые модули и файлы

- `src/main.ts` — стандартный `getContext('2d')`, самопроверка `ctx.isContextLost()`, механизм `recreateCanvas()` с переподключением `InputManager` и защитой от цикла пересозданий, единая функция `invalidateAllRenderCaches()`, защита стека `ctx.save/restore` + `ctx.reset?.()` в `render()`, фильтрация `event.repeat` в `handleUserGesture`, передача массивов объектов в `TrackRenderer` без аллокации замыканий.
- `src/tracks/TrackRenderer.ts` — экспорт `invalidateTrackGlowCache()`, viewport culling стартовой линии, батчинг полотна/кромок/боковин/разметки, переиспользуемая очередь глубины (`depthQueue`) без создания сотен замыканий на кадр, поддержка прямой передачи `pickups`/`projectiles`/`particles` через `TrackRenderExtras` (с сохранением обратной совместимости `depthItems?`).
- `src/entities/CarRenderer.ts` и `src/entities/carMeshPrimitives.ts` — экспорт `invalidateCarRendererCache()`, viewport culling в `renderCar` (только для `detail !== 'showcase'`), облегчённый `'race'`-LOD (`8` сегментов колёс, батчинг рисок протектора, 2-проходный `drawLocalTube` без субпиксельного блика на `1x`, пропуск `1px`-заклёпок в `'race'`, убрать `ctx.save/restore` в `drawHeadlightBeamsOnGround`, убрать повторный `ctx.lineJoin = 'round'` в `fillPoly`). В режиме `'showcase'` визуал остаётся на максимуме (`14` сегментов, блики, заклёпки).
- `src/entities/ParticleSystem.ts`, `src/entities/PickupSystem.ts`, `src/entities/ProjectileSystem.ts` — экспорт `invalidatePickupGlowCache()`, viewport culling для следов шин (`renderGroundSkids`), воздушных частиц (`renderParticle`), пикапов (`renderPickup`) и снарядов (`renderProjectile`).
- `src/ui/GarageScreen.ts`, `src/ui/AmmoIconRenderer.ts`, `src/ui/HeroPortraitRenderer.ts` — убрать `ctx.clip()` из `drawHazardStripe` (математическое усечение полос), заменить дробный `drawImage` заклёпок на динамических элементах лёгкой 2-слойной отрисовкой без градиентов, кэшировать статические иконки `AmmoIconRenderer` и статическую основу портретов `HeroPortraitRenderer` с экспортом `invalidateAmmoIconCache()` и `invalidateHeroPortraitCache()`.
- `src/ui/OnlineLobbyScreen.ts` — убрать вызов `positionJoinOverlay()` из 60 Гц `update()`; обновлять позицию DOM-оверлея только при входе на экран, смене состояния комнаты, смене видимости и по событию `window.resize` (с корректной отпиской в `destroy()`).
- `src/audio/AudioEngine.ts`, `src/audio/RockMusicSequencer.ts`, `src/audio/SfxSynth.ts` — ранний выход в `AudioEngine.unlock()` при уже активном `AudioContext` и отсутствии `pendingPlay`, переиспользуемая гитарная шина (`WaveShaperNode` + `BiquadFilterNode`) и `.disconnect()` в `onended` в `RockMusicSequencer`, троттлинг `updateEngine` (~20 Гц) с `cancelScheduledValues` в `SfxSynth`.

> **Важно:** `src/types/`, `src/physics/` и `server/` **не изменять**. Zero runtime dependencies в корневом `package.json`. Строгий TypeScript без `any`, `@ts-ignore`, `@ts-nocheck`.

---

## Функциональные требования

### 1. Отказоустойчивость Canvas и self-healing (`src/main.ts`)

1. **Контекст без `{ alpha: false }`:**
   - Получать 2D-контекст стандартно: `canvas.getContext('2d')`.
2. **Единая инвалидация всех кэшей `invalidateAllRenderCaches()`:**
   - Вызывать:
     - `trackRenderer?.invalidateCache()`;
     - `garageScreen.invalidateCache()`;
     - `invalidateTrackGlowCache()`;
     - `invalidatePickupGlowCache()`;
     - `invalidateCarRendererCache()`;
     - `invalidateAmmoIconCache()`;
     - `invalidateHeroPortraitCache()`.
3. **Надёжная обработка `contextlost` / `contextrestored` и `recreateCanvas()`:**
   - Не полагаться слепо на булев флаг: на каждом кадре проверять реальное состояние `const contextCurrentlyLost = typeof ctx.isContextLost === 'function' ? ctx.isContextLost() : contextLostFlag;`.
   - Если `contextLostFlag` был `true`, но `ctx.isContextLost()` уже `false` — сбросить `contextLostFlag = false`, `contextLostSinceMs = null`, вызвать `invalidateAllRenderCaches()` и немедленно возобновить отрисовку.
   - Если контекст потерян дольше `1200 мс` — выполнить `recreateCanvas()`:
     - снять обработчики `contextlost`/`contextrestored` со старого `<canvas>`;
     - создать новый `HTMLCanvasElement` с теми же `id = 'game-canvas'`, `width = CANVAS_WIDTH`, `height = CANVAS_HEIGHT`, `aria-label`;
     - заменить старый элемент через `oldCanvas.replaceWith(newCanvas)`;
     - получить новый `ctx = newCanvas.getContext('2d')`, переподключить `input.attachCanvas(newCanvas, CANVAS_WIDTH, CANVAS_HEIGHT)`, повесить обработчики `contextlost`/`contextrestored` на `newCanvas`;
     - вызвать `invalidateAllRenderCaches()`, сбросить `contextLostFlag = false` и `contextLostSinceMs = null`.
   - Защита от бесконечного пересоздания: не чаще 1 раза в `3000 мс`, максимум `5` попыток подряд (счётчик сбрасывается после `10 000 мс` успешного рендера).
4. **Защита стека контекста на каждом кадре:**
   - В коллбэке `render` перед `stateMachine.render(ctx)` выставлять `ctx.setTransform(1, 0, 0, 1, 0, 0)` и `ctx.globalAlpha = 1`, оборачивать вызов в `ctx.save(); try { stateMachine.render(ctx); } catch (err) { ctx.reset?.(); throw err; } finally { ctx.restore(); }`.

### 2. Оптимизация рендера гонки (`TrackRenderer.ts`, `CarRenderer.ts`, `carMeshPrimitives.ts`, `ParticleSystem.ts`, `PickupSystem.ts`, `ProjectileSystem.ts`, `main.ts`)

1. **Viewport culling:**
   - В `CarRenderer.renderCar`: если `options?.detail !== 'showcase'`, вычислить экранный центр машины `worldToIso(car.pos, camera, viewportCenter)` и немедленно выйти, если точка вне диапазона `[-95, ctx.canvas.width + 95] × [-95, ctx.canvas.height + 95]`. В режиме `'showcase'` (Гараж, Победа) culling **не применять**.
   - В `TrackRenderer.renderStartFinishLine`: проверять `isNearViewport` для `startNode.center` до цикла отрисовки клеток.
   - В `ParticleSystem.renderGroundSkids` и `renderParticle`: отсекать точки за пределами `[-40, ctx.canvas.width + 40] × [-40, ctx.canvas.height + 40]`.
   - Для пикапов и снарядов: проверять видимость на экране (`margin = 64`) до добавления в очередь сортировки по глубине.
2. **Батчинг полотна в `TrackRenderer.renderTrackDeckAndSurface`:**
   - За один проход собрать видимые индексы сегментов ленты.
   - Отрисовывать батчами (единый `ctx.beginPath()` на слой/цвет):
     - все видимые боковины эстакады → один `fill()` + один `stroke()`;
     - чётные плиты асфальта (`asphaltEven`) → один `fill()` + один `stroke()`;
     - нечётные плиты асфальта (`asphaltOdd`) → один `fill()` + один `stroke()`;
     - чётные и нечётные сегменты кромки безопасности (`curbAccent`, `curbDark`) → по одному `fill()` на цвет;
     - центральная разметка (`centerLineColor`) → один `beginPath()` + `stroke()`.
3. **Устранение сотен замыканий на кадр в очереди глубины:**
   - В `TrackRenderer`: заменить создание замыканий `draw: () => ...` для отбойников, пропсов и машин на переиспользуемый массив структур `private readonly depthQueue` (обнуляемый через `length = 0`).
   - Расширить `TrackRenderExtras` опциональными полями (`pickups`, `projectiles`, `particles`, и их рендер-функциями, сохранив обратную совместимость `depthItems?`), чтобы в `main.ts` не создавались до 360 замыканий/кадр на частицы и пикапы.
4. **Оптимизация `'race'`-LOD в `CarRenderer.ts` и `carMeshPrimitives.ts`:**
   - В `RACE_WHEEL_SEGMENTS` использовать `8` (в `SHOWCASE_WHEEL_SEGMENTS` сохранить `14`).
   - В `draw3DWheel`: батчить все поперечные риски протектора (`#0c0e14`) в один `beginPath() + stroke()`, а светлые блики протектора рисовать только в `t.isShowcase` (либо тоже единым батчем).
   - В `drawLocalTube`: тонкий блик `highlightColor` рисовать только при `t.isShowcase` (в гонке `1x` он субпиксельный и даёт лишний 3-й `stroke()` на каждую трубу).
   - В `drawRivets` (`CarRenderer.ts`): при `!t.isShowcase` выходить сразу (`return`).
   - В `drawHeadlightBeamsOnGround`: убрать лишние `ctx.save()` / `ctx.restore()`.
   - В `fillPoly`: убрать повторное присваивание `ctx.lineJoin = 'round'` на каждом полигоне (оно выставляется один раз в `renderCar`).
   - Добавить экспорты `invalidateCarRendererCache()`, `invalidateTrackGlowCache()`, `invalidatePickupGlowCache()`.

### 3. Оптимизация Гаража и Онлайн-лобби (`GarageScreen.ts`, `AmmoIconRenderer.ts`, `HeroPortraitRenderer.ts`, `OnlineLobbyScreen.ts`)

1. **`OnlineLobbyScreen.ts`:**
   - Удалить безусловный вызов `positionJoinOverlay()` из `update()` (устранить 60 Гц `getBoundingClientRect()` reflow).
   - Вызывать `positionJoinOverlay()` только при изменении видимости оверлея (переход `hidden → visible`), в `onEnter`, при смене состояния комнаты (`room` → `null`) и в обработчике `window.addEventListener('resize', this.handleWindowResize)` (с обязательным `removeEventListener` в `destroy()`).
2. **`GarageScreen.ts`:**
   - В `drawHazardStripe`: убрать `ctx.save()`, `ctx.clip()`, `ctx.restore()` — обрезать вершины каждой жёлтой полосы по границам `[x, x + w]` аналитически.
   - Для заклёпок на динамических кнопках/карточках (`drawRivet` при рисовании поверх `staticBgCanvas`): использовать лёгкую 2-слойную плоскую векторную заклёпку (тёмный кружок лунки + светло-серый кружок шляпки + 1px блик, без `CanvasGradient` и без 48 дробных `drawImage` на кадр). В `staticBgCanvas` можно оставить текущую заклёпку.
3. **`AmmoIconRenderer.ts` и `HeroPortraitRenderer.ts`:**
   - Кэшировать предрендеренные иконки (`4` апгрейда + `4` боеприпаса) в компактных offscreen-спрайтах (`48×48`) — 0 `createLinearGradient`/`createRadialGradient` на кадр при отрисовке Гаража.
   - Кэшировать статический слой каждого портрета героя (`120×120`, включая фон-градиент, фигуру и ретро-сканлайны), а поверх рисовать только лёгкую анимацию (блик очков / пульсацию визора / блик повязки) без создания градиента и 30 `fillRect` сканлайнов 60 раз/сек.
   - Экспортировать `invalidateAmmoIconCache()` и `invalidateHeroPortraitCache()` (с безопасным fallback, если offscreen `getContext('2d') === null`).

### 4. Оптимизация горячего пути аудио (`src/main.ts`, `src/audio/AudioEngine.ts`, `src/audio/RockMusicSequencer.ts`, `src/audio/SfxSynth.ts`)

1. **`src/main.ts` и `src/audio/AudioEngine.ts`:**
   - В `handleUserGesture(event)` игнорировать повторяющиеся события клавиш: `if (event instanceof KeyboardEvent && event.repeat) return;`.
   - В `AudioEngine.unlock()`: если `this.ctx !== null && this.ctx.state === 'running'` и `this.musicPlayer` не находится в состоянии `pendingPlay` (добавить метод `hasPendingPlay(): boolean` в `MusicPlayer`), выходить сразу (`return`) **без вызова `syncPlaybackState()`**.
2. **`src/audio/RockMusicSequencer.ts`:**
   - Вынести `WaveShaperNode` (`overdriveCurve`) и `BiquadFilterNode` (`cabFilter`, `lowpass 2150 Hz, Q 1.1`) в **единую постоянную гитарную шину**, создаваемую 1 раз в конструкторе и отключаемую в `destroy()`. В `triggerGuitarPowerChord` подключать `oscRoot` и `oscFifth` через короткий `env` в эту общую шину (0 новых `WaveShaperNode` во время игры).
   - Для одноразовых источников (`OscillatorNode`, `AudioBufferSourceNode`) добавлять `onended` с безопасным `.disconnect()` источника и связанных временных узлов (`filter`, `env`).
3. **`src/audio/SfxSynth.ts`:**
   - В `updateEngine`: троттлить перенастройку `AudioParam` до ~20 Гц (`now - this.lastEngineUpdateTime < 0.045`, если не изменились флаги `isNitro`/`isAirborne`) и сбрасывать прошлую очередь перед `setTargetAtTime` (`cancelScheduledValues(now)` в `try/catch`).

---

## Критерии приёмки (Definition of Done)

- [x] В `src/main.ts` убран `{ alpha: false }`, рендер сверяется с `ctx.isContextLost()`, реализован `recreateCanvas()` (после `> 1.2 с` потери контекста с переподключением `InputManager` и лимитом попыток) и вызывается единый `invalidateAllRenderCaches()`, сбрасывающий все 7 кэшей (включая модульные `propGlowCache`, `pickupGlowCache`, `airBladeGlowSprite`, `AmmoIconRenderer`, `HeroPortraitRenderer`).
- [x] Стек контекста защищён парным `ctx.save()/restore()` и `ctx.reset?.()` при ошибке в `render`.
- [x] В `TrackRenderer`, `CarRenderer`, `ParticleSystem`, `PickupSystem`, `ProjectileSystem` реализован viewport culling (при этом `'showcase'` в Гараже и на экране Победы отображается без обрезания).
- [x] `TrackRenderer.renderTrackDeckAndSurface` рисует боковины, чётный/нечётный асфальт, кромки и разметку батчами; в очереди глубины устранена аллокация ~400+ замыканий/кадр.
- [x] В `'race'`-режиме машин применены `8` сегментов колёс, батчинг рисок протектора, 2-проходный `drawLocalTube` и пропуск субпиксельных заклёпок; в `'showcase'` сохранена максимальная детализация (`14` сегментов, блики, заклёпки).
- [x] В `OnlineLobbyScreen` нет вызовов `getBoundingClientRect()` внутри 60 Гц `update()`, позиция оверлея обновляется по событиям смены экрана/комнаты и `resize`.
- [x] В `GarageScreen` убран `ctx.clip()` из `drawHazardStripe`, иконки `AmmoIconRenderer` и статическая основа `HeroPortraitRenderer` кэшируются (0 `CanvasGradient` на кадр в этих модулях).
- [x] Удержание клавиши газа (`W`/`ArrowUp`) в гонке больше не вызывает `audio.unlock()` / `syncPlaybackState()` 30 раз/сек; `RockMusicSequencer` переиспользует единую гитарную шину (`WaveShaperNode`) и отключает отработавшие узлы; `SfxSynth.updateEngine` троттлится до ~20 Гц.
- [x] `src/types/`, `src/physics/`, `server/` не изменены; `npm run typecheck` и `npm run build` проходят с кодом `0`.

---

## Команды проверки

```powershell
npm run typecheck
npm run build
npm run dev
```

### Сценарий ручной проверки в браузере (Chrome / Edge)
1. Открыть **DevTools → Performance** и **Memory**:
   - **Гараж:** убедиться, что загрузка GPU/CPU минимальна, 3D-машина в `'showcase'` и иконки/портрет выглядят чётко, нет миганий.
   - **Онлайн-лобби (экран ввода кода комнаты):** записать 3-секундный профиль Performance — убедиться, что нет 60 Гц «Recalculate Style / Layout» (forced reflow).
   - **Гонка (4 круга на CHEM VI / NHO / INFERNO, соло и онлайн):** держать газ `W`/`↑` — убедиться в стабильных `60 FPS`, значительно меньшем времени `Scripting` / `Painting` и отсутствии роста памяти/аудио-узлов.
2. **Симуляция потери контекста:** в консоли DevTools выполнить `document.getElementById('game-canvas').dispatchEvent(new Event('contextlost'))` — убедиться, что через ~1.2 с игра автоматически пересоздаёт `<canvas>` и продолжает нормально рисоваться (нет вечного чёрного экрана), а клики мыши и клавиатура продолжают работать.


---

## Отчёт о выполнении

### Изменённые файлы
- `src/main.ts` — стандартный `getContext('2d')` без `{ alpha: false }`, self-healing пересоздание `<canvas>` (`recreateCanvas()` с cooldown `3000 мс`, лимитом `5` попыток и сбросом через `10 000 мс`), проверка `ctx.isContextLost()`, единая `invalidateAllRenderCaches()` (7 кэшей), защита стека `ctx.save()/restore()` + `ctx.reset?.()`, фильтрация `event.repeat` в `handleUserGesture`, прямая передача сущностей в `TrackRenderer` без аллокации замыканий.
- `src/tracks/TrackRenderer.ts` — экспорт `invalidateTrackGlowCache()`, батчинг полотна/боковин/кромок/разметки, viewport culling стартовой линии, пикапов, снарядов и частиц, переиспользуемые массивы `depthQueue` и `visibleSegmentIndices` без создания замыканий на кадр.
- `src/entities/CarRenderer.ts`, `src/entities/carMeshPrimitives.ts` — экспорт `invalidateCarRendererCache()`, viewport culling машин (`margin = 95`, кроме `'showcase'`), `'race'`-LOD (`8` сегментов колёс, батчинг рисок протектора, 2-проходный `drawLocalTube`, пропуск `1px`-заклёпок, убран `save/restore` в `drawHeadlightBeamsOnGround` и повторный `lineJoin` в `fillPoly`).
- `src/entities/ParticleSystem.ts`, `src/entities/PickupSystem.ts`, `src/entities/ProjectileSystem.ts` — экспорт `invalidatePickupGlowCache()`, viewport culling для следов шин (`40px`), воздушных частиц (`40px`), пикапов (`64px`) и снарядов (`64px`).
- `src/ui/GarageScreen.ts`, `src/ui/AmmoIconRenderer.ts`, `src/ui/HeroPortraitRenderer.ts` — аналитическое отсечение полос в `drawHazardStripe` без `ctx.clip()`, лёгкая 2-слойная векторная заклёпка для динамических элементов, offscreen-кэш иконок `48×48` (`invalidateAmmoIconCache()`) и статических основ портретов `120×120` (`invalidateHeroPortraitCache()`).
- `src/ui/OnlineLobbyScreen.ts` — удалён вызов `syncJoinOverlayVisibility()` / `positionJoinOverlay()` из 60 Гц `update()`, позиционирование привязано к смене видимости/комнаты/экрана и `window.resize` (с отпиской в `destroy()`).
- `src/audio/MusicPlayer.ts`, `src/audio/AudioEngine.ts`, `src/audio/RockMusicSequencer.ts`, `src/audio/SfxSynth.ts` — `hasPendingPlay()` и ранний выход в `AudioEngine.unlock()`, постоянная гитарная шина (`WaveShaperNode` + `BiquadFilterNode`) и `onended` `.disconnect()` в `RockMusicSequencer`, троттлинг `updateEngine` до ~20 Гц с `cancelScheduledValues` в `SfxSynth`.

### Верификация
- `npm run typecheck` (`tsc --noEmit`) — успешно, код `0`.
- `npm run build` (`tsc --noEmit && vite build`) — успешно, код `0` (`dist/assets/index-Csksk86I.js`, 318.37 kB).
- Инварианты соблюдены: `src/types/`, `src/physics/`, `server/` не изменены; новые зависимости не добавлялись.
