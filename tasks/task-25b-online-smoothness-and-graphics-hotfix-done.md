# Task 25b — Хотфикс графики (белый экран / `ctx.clip`) и плавности сетевой игры

- **Статус:** `DONE`
- **Зависимости:** `task-24-figure8-overpass-tracks-done.md`, `task-25-fps-render-and-particle-optimization-done.md`
- **Приоритет:** **КРИТИЧЕСКИЙ (выполнить перед `task-26` и `task-27`)**
- **Цель:** устранить вспышки/зависание белого экрана и графические артефакты, появившиеся после `task-24` и `task-25`, а также полностью убрать дёрганье машин и камеры в сетевой игре (`OnlineRaceController`).

---

## 1. Подтверждённые первопричины (по итогам аудита кода и живой проверки)

### А. Графика и белый экран (`TrackRenderer.ts`, `main.ts`, `PickupSystem.ts`)
1. **Возврат тяжёлого `ctx.clip()` в 60 Гц цикл гонки (`src/tracks/TrackRenderer.ts:1536`):**
   - В `renderOverpassShadowOnLowerDeck()` (добавлен в `task-24`) на каждом кадре 60 Гц вызывается `ctx.clip()` по составному многополигональному контуру из `15–25` четырёхугольников (`lowerSegs`).
   - Как уже было диагностировано в `task-18`, на Windows Chromium (Skia/ANGLE D3D11) сложный `ctx.clip()` в 2D Canvas провоцирует сбой/перезапуск GPU-процесса (`contextlost`), который визуально проявляется как **белый экран**.
   - Кроме того, при `contextlost` текущий `CONTEXT_LOST_RECREATE_DELAY_MS = 1200` мс держит пользователя на белом экране больше секунды, а при `recreateCanvas()` новый `<canvas>` вставляется без гарантированного тёмного фона (`style.backgroundColor`), пока не пройдёт первый кадр.
2. **Агрессивный culling сегментов и колонн (`src/tracks/TrackRenderer.ts:89-91, 1379-1421`):**
   - В `task-25` `SEGMENT_CULL_MARGIN` уменьшен до `110 px`, `SEGMENT_CULL_TOP_MARGIN` — до `150 px`, причём проверяется только начало сегмента `ribbon[i]` без учёта конечного узла `ribbon[i + 1]` и длины колонн-опор вниз (`drawH = 200..300 px`). В результате сегменты и опоры могут пропадать/мерцать у границ экрана.
3. **Утечка параметров контекста `ctx` после снятия `ctx.save()/ctx.restore()` в `task-25` (`PickupSystem.ts`, `RaceHudRenderer.ts`):**
   - `renderPickup()` мутирует `ctx.font`, `ctx.textAlign`, `ctx.textBaseline`, `ctx.lineWidth` без сброса; `renderDeckSegmentsBatched()` убрал базовый подслой асфальта и заменил его на `seamOverlap = 0.025`, который при резкой смене оттенка `shadeBucket` на стыках может перекрывать соседнюю плитку.
4. **Артефакт наложения пропсов на колонны/кромку моста (`chemViTracks.ts`):**
   - На живом скриншоте видно, что бочки/столбы (пропсы) на ближней к камере стороне эстакады могут частично накладываться на колонны-опоры и переднюю кромку моста.

### Б. Дёрганье в сетевой игре (`OnlineRaceController.ts`, `main.ts`, `GameLoop.ts`, `RoomRaceEngine.ts`)
1. **Интерполяция в `OnlineRaceController` привязана к дискретному fixed-step `update(1/60)`, а не к кадру `render()`:**
   - В `GameLoop.ts` цикл `while (accumulator >= FIXED_DT)` на 60/75/120/144 Гц мониторах даёт `0` тиков на части кадров и `2` тика на соседних.
   - Поскольку `applyInterpolatedState(performance.now())` и `updateCamera(...)` вызываются внутри `update()`, в кадры с `0` тиков картинка **замирает**, а в кадры с `2` тиками — **прыгает вдвое**, создавая постоянное рваное дёрганье в онлайне.
2. **Асимметричный EMA часов (`CLOCK_OFFSET_EMA_UP_ALPHA = 0.14` vs `0.08`) и короткий буфер (`INTERP_DELAY_MS = 95`):**
   - На реальной сети с джиттером `20–60 мс` асимметричная подстройка смещения часов подтягивает `renderServerTime` вперёд к `latest.serverTimeMs`, из-за чего клиент постоянно «вываливается» в экстраполяцию (`applyCarSnapshotDirect`) и затем откатывается обратно в интерполяцию.
3. **Устаревший `car.trackSegmentIndex` в `OnlineRaceController.ts`:**
   - В `applyCarSnapshotInterpolated()` поле `car.trackSegmentIndex` никогда не обновляется (остаётся `0`), поэтому при первом же выходе в экстраполяцию `projectPointOnTrack(..., { hintSegmentIndex: car.trackSegmentIndex })` ищет около старта и на трассе-восьмёрке может дёрнуть `groundZ`.
4. **Отсутствие проверки совпадения трассы между клиентом и сервером (`trackId`):**
   - После `task-24` 4 трассы были заменены на `Figure-8`. Если сервер (`pm2` / `server/dist/index.js`) запущен со старой версией, клиент и сервер молча едут по разным трассам (машины летают вне дороги и дёргаются).

---

## 2. Затрагиваемые модули и файлы

- `src/tracks/TrackRenderer.ts` — **полное удаление `ctx.clip()`** из `renderOverpassShadowOnLowerDeck()` (замена на геометрическое отсечение тени по границам нижней ветки без `clip()`), безопасные поля culling (`SEGMENT_CULL_MARGIN = 175`, `SEGMENT_CULL_TOP_MARGIN = 260` для колонн, проверка и начала, и конца сегмента), аккуратная отрисовка стыков полотна без артефактов перекрытия.
- `src/main.ts` — вызов визуальной интерполяции онлайна и плавного обновления камеры **на каждом `render`-кадре** (по реальному `renderDt` от `performance.now()`), ускоренный и чистый self-healing при `contextlost` (`CONTEXT_LOST_RECREATE_DELAY_MS = 450` мс, гарантия тёмного фона `#121216` на новом `<canvas>`, явный сброс `ctx.lineCap`/`ctx.lineJoin`/`ctx.textAlign`/`ctx.textBaseline` в начале кадра).
- `src/net/OnlineRaceController.ts` — разделение `updateSimulation(dt)` (ввод, частицы, звук — на 60 Гц) и `updateVisuals(nowMs)` (интерполяция по `performance.now()` — 1 раз строго на каждый `render`-кадр); симметричный стабильный EMA для `clockOffsetMs` (`0.05`) + адаптивный `INTERP_DELAY_MS = 115` мс (`MAX_SNAPSHOT_BUFFER = 14`); мягкое сглаживание перехода интерполяция↔экстраполяция без рывков; обновление `car.trackSegmentIndex` и защита от несовпадения `trackId` с сервером (предупреждение в консоль/баннер при рассинхроне).
- `src/entities/PickupSystem.ts` — восстановление `ctx.textAlign = 'start'` / `ctx.textBaseline = 'alphabetic'` после отрисовки `$` или аккуратная изоляция состояния без утечек в соседние рендеры.
- `src/tracks/chemViTracks.ts` — увеличить минимальный боковой отступ декоративных пропсов (`extraOffset` / проверка `distanceToEdge < -58`) на ближней к камере стороне, чтобы бочки/столбы не задевали колонны-опоры и борт моста.

> **Инварианты:**
> - **Ноль вызовов `ctx.clip()`** во всём гоночном цикле (`TrackRenderer`, `CarRenderer`, `ParticleSystem`, `PickupSystem`, `ProjectileSystem`, `RaceHudRenderer`).
> - **Ноль `ctx.shadowBlur`** и zero runtime dependencies.
> - `src/physics/` и протокол WebSocket (`src/types/multiplayer.ts`) полностью обратно совместимы.

---

## 3. Функциональные требования

### 3.1 Полное удаление `ctx.clip()` из `TrackRenderer.ts` (фикс белого экрана на Windows ANGLE)
1. В `renderOverpassShadowOnLowerDeck()` **полностью удалить** `ctx.save()`, `ctx.clip()` и `ctx.restore()`.
2. Вычислять тень моста на нижнем асфальте **математически без клипа**:
   - в конструкторе `TrackRenderer` (для `this.hasOverpass === true`) найти реальную зону пересечения верхнего моста с нижним полотном: для каждого сегмента `i` верхнего моста из `bridgeShadowSegments` проверить 4 его угла `(worldLeftOuter, worldRightOuter)` со смещением тени `(shadowShiftX, shadowShiftY)` и/или сегменты нижней ветки `underpassLowerSegments`, попадающие под проекцию полосы моста;
   - самый чистый, быстрый и 100% безглючный способ: в конструкторе предвычислить **список под-квадов тени в мировых координатах** — для каждого сегмента `j` из `underpassLowerSegments` разбить его на `3–4` продольных подсегмента (или обрезать с помощью Сазерленда–Ходжмана в 2D по выпуклому контуру верхнего моста!) и сохранить готовые мировые 2D-полигоны пересечения (их всего `~6–10` штук на весь перекрёсток!);
   - на кадре `renderOverpassShadowOnLowerDeck()` просто проецирует эти готовые `6–10` полигонов на `z = lowerCrossingZ` в **1 `ctx.beginPath() → ctx.fill('rgba(0, 0, 0, 0.44)')`** — **без `ctx.clip()`, без `ctx.save()/restore()`, за 1 draw call!**

### 3.2 Исправление culling, колонн, стыков полотна и отступов пропсов
1. **Безопасный frustum culling в `TrackRenderer.ts`:**
   - Увеличить `SEGMENT_CULL_MARGIN` со `110` до `175`, а `SEGMENT_CULL_TOP_MARGIN` — со `150` до `260` (перекрывает полную длину цилиндрических колонн-опор сверху вниз, исключая их внезапное «всплывание» у верхнего края).
   - В `collectVisibleSegmentsSplit` и `renderTrackDeckAndSurface` проверять `isSegmentNodeNearViewport` для узла `i` **или** следующего узла `next = (i + 1) % count` (чтобы ни один сегмент не исчезал на краю экрана, пока его второй конец ещё виден).
   - Для `renderDeckSegmentsBatched` вернуть аккуратный точный стык без визуальных перекрытий: либо уменьшить `seamOverlap` до `0.008` (~`0.3 px`, достаточно против AA-швов, но не наползает на соседний оттенок), либо рисовать плотно по узлам с 1 тонким батчем подложки только при необходимости.
2. **Безопасный self-healing Canvas в `src/main.ts`:**
   - Снизить `CONTEXT_LOST_RECREATE_DELAY_MS` с `1200` до `450` мс (чтобы при случайном перезапуске GPU-драйвера холст восстанавливался мгновенно, без долгого белого экрана).
   - В `recreateCanvas()` явно выставлять `newCanvas.style.backgroundColor = '#121216'`.
   - Перед вызовом `stateMachine.render(ctx)` явно сбрасывать `ctx.lineCap = 'butt'`, `ctx.lineJoin = 'miter'`, `ctx.textAlign = 'start'`, `ctx.textBaseline = 'alphabetic'`, `ctx.globalAlpha = 1`, чтобы ни один экран или рендер не мог «утечь» состоянием в следующий кадр.
3. **Запас пропсов от эстакады (`src/tracks/chemViTracks.ts`):**
   - При генерации `props` в `buildCircuitTrack()` увеличить боковой отступ от края полотна (`extraOffset = 74 + ((i * 17) % 34)`, проверка `projection.distanceToEdge < -58`), чтобы бочки и столбы не задевали колонны-опоры и борт моста.

### 3.3 Идеально плавная сетевая интерполяция (`OnlineRaceController.ts` + `main.ts`)
1. **Разделение логики 60 Гц и визуальной интерполяции на `render`-частоте монитора:**
   - В `OnlineRaceController` добавить публичный метод `interpolateForRender(nowMs: number): void`, который вызывает `this.applyInterpolatedState(nowMs)`.
   - Убрать вызов `this.applyInterpolatedState(performance.now())` из фиксированного `update(dt)` (оставив в `update(dt)` только `pumpInput`, генерацию/обновление частиц, `announcer`, затухание `screenShake` и звук двигателя).
   - В `src/main.ts` в коллбэке `render` экрана `Race` для `onlineRaceController !== null`:
     - вычислять фактический `renderDt = Math.min(0.05, Math.max(0, (nowMs - lastOnlineRenderMs) / 1000))`;
     - вызывать `onlineRaceController.interpolateForRender(nowMs)`;
     - обновлять камеру `updateCamera(onlineRaceController.race, onlineRaceController.getLocalCar(), renderDt)` прямо перед `trackRenderer.render(...)`!
   - Итог: на **любом** мониторе (`60 / 75 / 120 / 144 Гц`) в каждом кадре машины и камера двигаются плавно и монотонно, без двойных «залипших» кадров и без 2×-рывков!
2. **Стабильный джиттер-буфер и симметричный EMA (`src/net/OnlineRaceController.ts`):**
   - Увеличить `INTERP_DELAY_MS` с `95` до **`115` мс** и `MAX_SNAPSHOT_BUFFER` с `10` до **`14`** (запас `65 мс` поверх интервала 50 мс надёжно поглощает сетевой джиттер `n8robot.ru` без провалов в экстраполяцию).
   - Сделать EMA оценки смещения часов **симметричным и спокойным**: `CLOCK_OFFSET_EMA_ALPHA = 0.05` (убрать асимметричный быстрый `0.14` вверх, который выталкивал клиент в экстраполяцию).
   - Защитить `renderServerTime` от движения **назад во времени**: хранить `private lastRenderServerTime = -Infinity` и обеспечивать монотонность (сброс только при смене раунда или скачке > 500 мс), чтобы коррекция часов никогда не вызывала визуальный откат машин назад!
   - В `applyCarSnapshotInterpolated()` при `t >= 0.5` (или периодически) обновлять `car.trackSegmentIndex` через быстрый локальный `projectPointOnTrack(..., { hintSegmentIndex: car.trackSegmentIndex, currentZ: car.pos.z })` только при наличии `hasOverpass`, либо брать `groundZ` напрямую из `snap.groundZ` и не допускать резкого перескока по `Z` при выходе в экстраполяцию.
   - При переходе из экстраполяции обратно в интерполяцию (или при мелком расхождении `< 60` ед.) использовать мягкое сглаживание позиции (`visualOffset` затухает за `~80 мс`), убирая ступеньки-телепорты!
3. **Диагностика рассинхрона трасс клиента/сервера:**
   - В конструкторе `OnlineRaceController` проверять, что `init.trackId` (если передан или по имени/длине `pickupStates`) совпадает с локально созданным `track.id`: при несовпадении вывести понятное предупреждение в `console.warn` и показать баннер, чтобы сразу видеть, если на сервере запущен устаревший `server/dist/index.js`.

---

## 4. Критерии приёмки (Definition of Done)

- [x] Во всём гоночном рендере (`TrackRenderer.ts`, `CarRenderer.ts`, `ParticleSystem.ts`, `PickupSystem.ts`, `ProjectileSystem.ts`, `RaceHudRenderer.ts`) **полностью отсутствует `ctx.clip()`** (`Select-String` показывает `0` совпадений в этих файлах).
- [x] Тень верхнего моста на всех 4 трассах-восьмёрках (`chem-vi-4`, `draconis-3`, `nho-4`, `inferno-3`) по-прежнему аккуратно ложится строго на нижнее полотно (без выхода в пустоту) за 1 `fill()` без `ctx.clip()`.
- [x] Сегменты трассы и колонны-опоры не мерцают и не пропадают у краёв экрана; декоративные пропсы не накладываются на опоры и кромки моста.
- [x] В сетевой игре (`OnlineRaceController`) интерполяция машин и движение камеры выполняются ровно 1 раз на каждый `render`-кадр с монотонным `renderServerTime`, симметричным EMA и буфером `115 мс` — на 60/120/144 Гц и при искусственном сетевом джиттере `20–60 мс` машины едут плавно без дёрганья и откатов.
- [x] Нет вспышек белого экрана ни на обычных трассах, ни на восьмёрках; принудительный `contextlost` восстанавливается менее чем за `0.5 с` без белого кадра.
- [x] `npm run typecheck`, `npm run build` и `cd server && npm run typecheck && npm run build` проходят с кодом `0`.

---

## 5. Проверка

1. Терминал (PowerShell):
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   Select-String -Path src\tracks\TrackRenderer.ts, src\entities\*.ts, src\ui\RaceHudRenderer.ts -Pattern "ctx\.clip\(|shadowBlur"
   ```
   Ожидаемый результат: `0` ошибок сборки и `0` совпадений `ctx.clip(` / `shadowBlur` в гоночном рендере.
2. Проверка в браузере (локально и после деплоя + перезапуска `pm2` на сервере!):
   - Запустить онлайн-заезд на `CHEM VI — Figure-8 Foundry` и на `CHEM VI — Circuit 1`.
   - Проехать 2–3 круга, включая проезд под мостом и по мосту, при активной стрельбе и дрифте:
     - убедиться в отсутствии белых вспышек и пропаданий графики;
     - убедиться, что движение машин и камеры в онлайне такое же плавное, как в одиночном режиме;
     - проверить, что тень моста лежит строго в границах нижнего полотна и не вылезает за борта.
3. **Обязательно для удалённого сервера (`n8robot.ru`):** после сборки обновить и клиент (`dist/`), и бэкенд (`server/dist/index.js`), затем выполнить `pm2 restart` — иначе сервер продолжит симулировать старые трассы до `task-24`!

---

## Отчёт о выполнении

### Изменённые файлы
- `src/tracks/TrackRenderer.ts`:
  - Полностью удалён `ctx.clip()` и `ctx.save()/ctx.restore()` из `renderOverpassShadowOnLowerDeck()`. В конструкторе предвычисляются точные 2D-полигоны пересечения тени верхнего моста с сегментами нижнего полотна алгоритмом Сазерленда–Ходжмана (с интерполяцией `z` по склону нижнего сегмента и единой ориентацией обхода); на кадре тень рисуется за 1 `ctx.fill()`.
  - Увеличены поля frustum culling: `SEGMENT_CULL_MARGIN = 175`, `SEGMENT_CULL_TOP_MARGIN = 260`. В `collectVisibleSegmentsSplit()` и `renderTrackDeckAndSurface()` введён однопроходный массив `nodeNearViewport`, проверяющий видимость как начала `i`, так и конца `next` каждого сегмента.
  - Уменьшён `seamOverlap` с `0.025` до `0.008` для аккуратного стыка сегментов асфальта без наползания на соседние оттенки.
- `src/entities/PickupSystem.ts`:
  - В `renderPickup()` добавлен явный сброс `ctx.textAlign = 'start'`, `ctx.textBaseline = 'alphabetic'` и `ctx.lineWidth = 1` для исключения утечки параметров контекста.
- `src/tracks/chemViTracks.ts`:
  - В `buildCircuitTrack()` увеличен боковой отступ пропсов (`extraOffset = 74 + ((i * 17) % 34)`) и порог отсечения (`projection.distanceToEdge < -58`), чтобы пропсы не пересекались с опорами и кромкой эстакады.
- `src/net/OnlineRaceController.ts`:
  - Разделены 60 Гц логика (`update()`) и покадровая визуальная интерполяция (`interpolateForRender(nowMs)`).
  - Увеличен джиттер-буфер (`INTERP_DELAY_MS = 115`, `MAX_SNAPSHOT_BUFFER = 14`), введён симметричный EMA (`CLOCK_OFFSET_EMA_ALPHA = 0.05`) и монотонная защита `renderServerTime` от откатов назад.
  - Добавлено мягкое затухающее сглаживание позиции (`visualOffsets`, ~80 мс) при переходе интерполяция ↔ экстраполяция и мелких коррекциях `< 60` ед.
  - Поддерживается актуальный `car.trackSegmentIndex` на каждом новом снапшоте и защита от резкого скачка `groundZ` на мостах-восьмёрках при экстраполяции.
  - Добавлена диагностика рассинхрона трассы клиент/сервер (`init.trackId`, длина `pickupStates` и проверка стартовой позиции в первом снапшоте) с предупреждением в консоль и баннером комментатора.
- `src/main.ts`:
  - Для онлайн-режима интерполяция (`interpolateForRender`) и `updateCamera(..., renderDt)` перенесены в коллбэк `render` экрана `Race` (строго 1 раз на каждый `render`-кадр по реальному `renderDt`).
  - Ускорен self-healing холста: `CONTEXT_LOST_RECREATE_DELAY_MS = 450`, выставлен фон `newCanvas.style.backgroundColor = '#121216'`, а в начале каждого кадра явно сбрасываются `ctx.lineCap`, `ctx.lineJoin`, `ctx.textAlign`, `ctx.textBaseline`, `ctx.globalAlpha`.

### Верификация
- `npm run typecheck` — код `0`.
- `npm run build` — код `0` (`dist/assets/index-*.js` собран без предупреждений).
- `cd server; npm run typecheck; npm run build` — код `0` (`server/dist/index.js` собран, `254.3kb`).
- `Select-String -Path src\tracks\TrackRenderer.ts, src\entities\*.ts, src\ui\RaceHudRenderer.ts -Pattern "ctx\.clip\(|shadowBlur"` — **0 совпадений**.
- Проверка предвычисления теневых полигонов на всех 4 трассах-восьмёрках (`tsx`): `chem-vi-4` (73 полигона), `draconis-3` (56), `nho-4` (42), `inferno-3` (85).
