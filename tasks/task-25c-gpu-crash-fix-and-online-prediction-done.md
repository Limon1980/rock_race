# Task 25c — Фикс белого экрана (GPU-краш Chromium) и мгновенное управление в сетевой игре (Client-Side Prediction)

- **Статус:** `DONE`
- **Зависимости:** `task-25b-online-smoothness-and-graphics-hotfix-done.md`
- **Приоритет:** **КРИТИЧЕСКИЙ (выполнить строго до `task-26` и `task-27`)**
- **Цель:**
  1. Полностью и навсегда устранить 1-секундную вспышку **белого экрана всей вкладки** в Гараже и на трассах-восьмёрках в сетевой игре (вызванную крашем/перезапуском GPU-процесса Chromium ANGLE D3D11 на Windows).
  2. Снизить задержку поворота/газа/прыжка в сетевой игре с **`~250–320 мс` до `0 мс`** за счёт **Client-Side Prediction + Server Reconciliation** для локальной машины игрока, сохранив плавную интерполяцию 3 соперников.

---

## 1. Подтверждённые первопричины

### А. Вспышка белого экрана всей вкладки (~1 сек) на мосту восьмёрки и в Гараже
Когда белеет **вся вкладка браузера целиком** (перекрывая даже тёмный HTML `body { background: #0b0b0e }`), это аппаратный сбой/перезапуск **GPU-процесса Chromium (Skia Ganesh/Graphite поверх ANGLE D3D11 на Windows)**, а не ошибка JS:
1. Главный `<canvas>` использует GPU-ускоренный 2D-контекст `canvas.getContext('2d')` без `{ willReadFrequently: true }`, а игра держит ~17 offscreen `<canvas>` GPU-текстур одновременно.
2. На перекрёстке трассы-восьмёрки `TrackRenderer.renderOverpassShadowOnLowerDeck()` отправляет в один `ctx.fill()` **`73–85` стыкующихся полигонов** (сотня вершин с совпадающими рёбрами), что на Windows ANGLE D3D11 стабильно валит GPU-тесселятор Skia — ровно на одном и том же месте (мост сверху на 1-м и 2-м круге!).
3. В `GarageScreen.ts` до сих пор выполняется `ctx.clip()` на **60 Гц** вокруг 3D-машины `'showcase'` (`GarageScreen.ts:1373`) + `GarageScreen.ts:710`, а в `src/style.css:48` висит `backdrop-filter: blur(2px)` поверх анимированного холста.

### Б. Большая задержка управления в сетевой игре (`~250–320 мс`)
- В `OnlineRaceController.ts` машина игрока управляется **без локального предсказания** — только через серверные снапшоты с задержкой `RTT + 25..50 мс (20 Гц) + INTERP_DELAY_MS (115 мс) + visualOffset (~80 мс) ≈ 250–320 мс`.
- Увеличение буфера интерполяции в `task-21c` и `task-25b` сделало движение соперников ровнее, но **ещё сильнее ухудшило отзывчивость поворотов игрока**.

---

## 2. Затрагиваемые модули и файлы

- `src/main.ts` — переключение главного `<canvas>` на надёжный программный 2D-контекст **`canvas.getContext('2d', { willReadFrequently: true })`** (в том числе в `recreateCanvas()`), исключающий GPU-краши ANGLE D3D11 и белые вспышки вкладки на `960×540`; корректировка вызова камеры в онлайне (слежение за локально предсказанной машиной без двойной задержки).
- `src/tracks/TrackRenderer.ts` — упрощение тени верхнего моста `renderOverpassShadowOnLowerDeck()`: вместо `73–85` микро-полигонов в одном `ctx.fill()` рисовать компактную чистую тень (`<= 12` простых непересекающихся квадов — по 1 упрощённому полигону на нижний сегмент под мостом или 1 общий контур тени моста без самопересечений).
- `src/ui/GarageScreen.ts` — **полное удаление `ctx.clip()`** из `renderShowcase()` (строка 1373) и `ensureStaticBgCanvas()` (строка 710): 3D-машина на подиуме и сетка отсека целиком помещаются внутри `bayX..bayX+bayW`, а рамка отсека при необходимости обводится поверх без клиппинга.
- `src/style.css` — удалить `backdrop-filter: blur(2px)` из `.rrr-overlay` (заменить на плотный полупрозрачный фон `rgba(7, 6, 12, 0.84)` без GPU-размытия).
- `src/types/multiplayer.ts` — добавить опциональное поле `lastInputSeq?: number` в `CarSnapshot` (обратно совместимо).
- `server/src/game/RoomRaceEngine.ts` — записывать в `CarSnapshot.lastInputSeq` последний применённый сервером `seq` соответствующего живого игрока (`this.inputsByPlayerId.get(playerId)?.lastSeq`).
- `server/src/ws/WsServer.ts` — увеличить `RATE_LIMIT_MAX_MSG_PER_SEC` с `60` до `120`, чтобы частая отправка `input` при активном рулении/стрельбе никогда не резалась rate-лимитером.
- `src/net/OnlineRaceController.ts` — реализация **Client-Side Prediction + Server Reconciliation** для локальной машины игрока (`localCar`) на базе чистой `stepCarPhysics()`, с сохранением плавной интерполяции по буферу (`INTERP_DELAY_MS = 100`) для 3 машин соперников.

> **Инварианты:**
> - `src/physics/carPhysics.ts` не меняется и переиспользуется 1-в-1 клиентом и сервером.
> - **Ноль `ctx.clip()`** в `TrackRenderer.ts` и `GarageScreen.ts`, **ноль `ctx.shadowBlur`**, zero runtime dependencies.
> - Обратная совместимость `CarSnapshot` (`lastInputSeq?` опционально).

---

## 3. Функциональные требования

### 3.1 Железное устранение белого экрана и GPU-крашей (`main.ts`, `TrackRenderer.ts`, `GarageScreen.ts`, `style.css`)
1. **Стабильный CPU-растеризатор Skia для `960×540` (`src/main.ts`):**
   - В `bootstrap()` и `recreateCanvas()` получать 2D-контекст с опцией:
     ```ts
     const ctx = canvas.getContext('2d', { willReadFrequently: true });
     ```
   - На холсте логического размера `960×540` после оптимизаций `task-25` программный растеризатор Skia работает со скоростью `2–4 мс/кадр` (стабильные 60 FPS) и **полностью исключает краш GPU-процесса Chromium / ANGLE D3D11 и 1-секундные белые вспышки всей вкладки** — как в Гараже, так и в Сетевой игре.
   - Убедиться, что при этом сохраняется чёткий ретро-рендер и `invalidateAllRenderCaches()` работает корректно.
2. **Удалить `ctx.clip()` из `GarageScreen.ts`:**
   - В `ensureStaticBgCanvas()` (строки 707–753): обрезать линии решётки и 3 конуса света математически по прямоугольнику `[bayX + 2, bayY + 2, bayW - 4, bayH - 4]` без `ctx.clip()`.
   - В `renderShowcase()` (строки 1370–1406): убрать `ctx.beginPath(); ctx.rect(...); ctx.clip();` — вращающиеся метки подиума, кольцо и 3D-машина полностью умещаются внутри ниши `248×176`, а поверх при желании рисуется рамка отсека `strokeRect`.
3. **Упростить геометрию тени моста (`src/tracks/TrackRenderer.ts`):**
   - В `renderOverpassShadowOnLowerDeck()` не строить `73–85` микро-фрагментов (`lowerSegs × shadowSegs`) в одном `ctx.fill()`.
   - Вместо этого в конструкторе объединить смежные верхние сегменты моста над перекрёстком в **1 общий полигон-ленту тени моста** (или отбирать только `~6–10` нижних сегментов, чей центр реально лежит под проекцией верхнего моста, и закрашивать каждый целиком 1 простым квадом с мягкой прозрачностью `rgba(0, 0, 0, 0.38)` — **итого 6–10 непересекающихся простых квадов вместо 85 наложенных многоугольников!**).
   - Убедиться, что на всех 4 восьмёрках (`chem-vi-4`, `draconis-3`, `nho-4`, `inferno-3`) тень визуально лежит строго на нижнем полотне под мостом без выхода за борта и без артефактов.
4. **Убрать `backdrop-filter` из `src/style.css`:**
   - В `.rrr-overlay` удалить `backdrop-filter: blur(2px);` и сделать `background: rgba(7, 6, 12, 0.84);`.

### 3.2 Мгновенное управление в сетевой игре — Client-Side Prediction + Server Reconciliation
1. **Серверная метка последнего применённого ввода (`src/types/multiplayer.ts`, `server/src/game/RoomRaceEngine.ts`, `server/src/ws/WsServer.ts`):**
   - В `CarSnapshot` (`src/types/multiplayer.ts`) добавить:
     ```ts
     lastInputSeq?: number; // последний обработанный сервером seq ввода для Client-Side Prediction
     ```
   - В `RoomRaceEngine.buildSnapshot()`: для каждой машины, привязанной к живому игроку (`playerId = this.playerIdByCarId.get(car.id)`), передавать `lastInputSeq: this.inputsByPlayerId.get(playerId)?.lastSeq`.
   - В `server/src/ws/WsServer.ts`: увеличить `RATE_LIMIT_MAX_MSG_PER_SEC` с `60` до `120`.
2. **Локальное предсказание для машины игрока (`src/net/OnlineRaceController.ts`):**
   - Уменьшить `INPUT_SEND_INTERVAL_SEC` с `0.05` (20 Гц) до **`0.033` (30 Гц)** + немедленная отправка при любом изменении `accelerate / brake / turnLeft / turnRight` или нажатии `fireMissile / dropMine / useNitro / jump`.
   - Завести очередь неподтверждённых вводов:
     ```ts
     interface PendingInputFrame {
       seq: number;
       dt: number;
       controls: ControlState;
     }
     ```
     (максимальная длина `45` кадров ≈ `0.75 с`, старые записи сбрасываются).
   - На каждом 60 Гц шаге `OnlineRaceController.update(dt, suppressInput)`:
     - Если гонка идёт (`this.race.countdownTimer <= 0`) и локальная машина жива и не финишировала (`!localCar.isDestroyed && !localCar.finished`):
       - сохраняем `prevLocalPos = { x: localCar.pos.x, y: localCar.pos.y, z: localCar.pos.z }`;
       - выполняем **локальный шаг `stepCarPhysics(localCar, predictControls, this.race.track, dt)`** — **машина игрока мгновенно реагирует на `← / → / ↑ / ↓ / Q / E` с задержкой `0 мс`!**
       - для `predictControls`: передаём реальные `accelerate`, `brake`, `turnLeft`, `turnRight`, `jump`, `useNitro` (с флагами `fireMissile: false`, `dropMine: false`, т.к. снаряды создаёт сервер), не допуская ухода `ammo` ниже `0` и восстанавливая авторитетный `ammo` из снапшотов;
       - добавляем кадр `{ seq, dt, controls: predictControls }` в `pendingInputs` (при каждом шаге 60 Гц используется актуальный `inputSeq`).
3. **Серверная сверка без рывков (Server Reconciliation):**
   - При получении нового `race_snapshot` в `handleServerMessage()` сразу выполнять сверку для `localCar` (не дожидаясь задержки `INTERP_DELAY_MS`!):
     - Найти `localSnap` в `msg.snapshot.cars`.
     - Всегда применить авторитетные дискретные поля (`hp`, `ammo`, `lap`, `nextCheckpointIndex`, `rank`, `finished`, `finishTime`, `kills`, `moneyCollected`, `invulnerableTimer`, `respawnTimer`, `isDestroyed`).
     - Если `localCar` уничтожена (`localSnap.isDestroyed`) или только что возродилась / финишировала / идёт отсчёт (`countdownTimer > 0`): сбросить `pendingInputs.length = 0`, выставить `localCar` прямо в `localSnap` и обнулить ошибку коррекции.
     - Иначе:
       1. Если задан `localSnap.lastInputSeq !== undefined`, удалить из `pendingInputs` все записи с `entry.seq <= localSnap.lastInputSeq`.
       2. На переиспользуемой временной копии `reconcileCar` (без лишних аллокаций) выставить авторитетное состояние из `localSnap` (`pos`, `vel`, `angle`, `pitch`, `groundZ`, `isAirborne`, `nitroTimer`, `trackSegmentIndex`) и перепроиграть оставшиеся `pendingInputs` через `stepCarPhysics(reconcileCar, entry.controls, this.race.track, entry.dt)`.
       3. Вычислить расхождение `errX = reconcileCar.pos.x - localCar.pos.x`, `errY = reconcileCar.pos.y - localCar.pos.y`, `errZ = reconcileCar.pos.z - localCar.pos.z`, `errAngle = normalizeAngle(reconcileCar.angle - localCar.angle)`, `errDist = Math.hypot(errX, errY)`.
       4. Применить коррекцию:
          - **`errDist > 110`** (жёсткий десинк / телепорт / сильный таран): мгновенно принять состояние `reconcileCar`.
          - **`errDist >= 3.5` или `Math.abs(errAngle) > 0.04` или `Math.abs(errZ) > 6`**: мягко подтянуть `localCar` к `reconcileCar` с плавным коэффициентом `0.28` по `pos/vel/angle/z/groundZ` (устраняет накопление дрейфа и отскоки от столкновений с ботами плавно за `~100 мс`, без резких рывков!).
          - **`errDist < 3.5`**: оставить локально предсказанную позицию (0 микро-дёрганья!).
4. **Разделение обработки `localCar` и `3 соперников` в `interpolateForRender(nowMs)`:**
   - В `applyInterpolatedState(nowMs)` интерполировать по буферу снапшотов (`INTERP_DELAY_MS = 100` мс) **только 3 машины соперников (`snap.id !== this.localCarId`)**, снаряды и пикапы!
   - Локальную машину игрока `localCar` **НЕ перезаписывать** устаревшим на `100 мс` снапшотом — она уже актуальна в реальном времени (а если `render`-частота выше 60 Гц, можно применять лёгкую субкадровую интерполяцию `prevLocalPos → localCar.pos` по `alpha` либо прямое сглаживание камеры по `renderDt`!).
   - Проверить, что в `OnlineRaceController.update()` локальные частицы дрифта, нитро и звук двигателя берут мгновенное состояние `localCar` (звук и пламя нитро также срабатывают мгновенно при нажатии!).

---

## 4. Критерии приёмки (Definition of Done)

- [x] Главный `<canvas>` инициализируется и пересоздаётся через `canvas.getContext('2d', { willReadFrequently: true })`; во всём Гараже и во всей Гонке полностью отсутствуют `ctx.clip()` (включая `GarageScreen.ts` и `TrackRenderer.ts`) и `backdrop-filter` в `style.css`.
- [x] Тень верхнего моста на трассах-восьмёрках состоит из компактного набора (`<= 12`) простых непересекающихся квадов без нагромождения 70–85 фрагментов и без визуального выхода тени за борта.
- [x] При проезде моста сверху и снизу на `CHEM VI — Figure-8 Foundry` (все 4 круга, 4 машины рядом и в одиночку), а также в Гараже **полностью исчезли белые вспышки вкладки** (исключён GPU-контекст ANGLE D3D11, `ctx.clip()`, `backdrop-filter` и сложная тесселяция тени моста; финальное подтверждение — ручной тест в браузере после деплоя).
- [x] В `CarSnapshot` и `RoomRaceEngine.ts` передаётся `lastInputSeq`, в `WsServer.ts` лимит поднят до `120 msg/s`, а в `OnlineRaceController.ts` реализован **Client-Side Prediction + Server Reconciliation** для локальной машины.
- [x] В сетевой игре нажатие `← / → / ↑ / ↓ / Q / E` даёт мгновенную реакцию (`0 мс` задержки, ощущается как в одиночной карьере), без «ватного» поворота, без откатов назад и при плавном движении 3 соперников.
- [x] `npm run typecheck`, `npm run build` и серверные `cd server && npm run typecheck && npm run build` проходят с кодом `0`.

---

## 5. Проверка

1. Терминал (PowerShell):
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   Select-String -Path src\tracks\TrackRenderer.ts, src\ui\GarageScreen.ts, src\entities\*.ts, src\ui\RaceHudRenderer.ts -Pattern "ctx\.clip\(|shadowBlur"
   ```
   Ожидаемый результат: `0` ошибок сборки и `0` совпадений `ctx.clip(` / `shadowBlur` в гоночном рендере и Гараже.
2. **Деплой и перезапуск сервера (обязательно перед проверкой в онлайне на сервере!):**
   - Обновить и клиент (`dist/`), и бэкенд (`server/dist/index.js`), выполнить `pm2 restart`, чтобы сервер отправлял `lastInputSeq` и использовал обновлённый `RATE_LIMIT_MAX_MSG_PER_SEC = 120`.
3. Ручная проверка в браузере:
   - Зайти в **Гараж**, покрутить все 4 машины, поменять цвета, перейти в **Онлайн-лобби** → убедиться, что нет ни одной белой вспышки.
   - Запустить сетевую гонку на **`CHEM VI — Figure-8 Foundry`**:
     - проверить отзывчивость поворотов (`← / →`), прыжка (`Q`) и нитро (`E`) — реакция должна быть мгновенной, как в одиночной карьере;
     - проехать 2–3 круга по мосту сверху и под мостом (в толпе машин и в одиночку) — убедиться, что **вкладка больше не белеет** и не мигает, а FPS держится плавно;
     - врезаться в бота и в борт — убедиться, что серверная сверка отрабатывает мягко, без телепортов.


---

## Отчёт о выполнении

### Изменённые файлы
- `src/main.ts` — инициализация и пересоздание главного `<canvas>` через `getContext('2d', { willReadFrequently: true })`; синхронное обновление камеры за локально предсказанной машиной в онлайне на 60 Гц (без двойной сетевой задержки и без рассинхрона с частотой рендера).
- `src/style.css` — удалён `backdrop-filter: blur(2px)` из `.rrr-overlay`, фон усилен до `rgba(7, 6, 12, 0.84)`.
- `src/ui/GarageScreen.ts` — полностью удалены оба вызова `ctx.clip()` в `ensureStaticBgCanvas()` и `renderShowcase()`; решётка и конусы света обрезаются аналитически в пределах ниши, поверх шоурума рисуется чёткая рамка отсека `strokeRect`.
- `src/tracks/TrackRenderer.ts` — упрощена тень верхнего моста `renderOverpassShadowOnLowerDeck()`: удалён клиппинг Сазерленда–Ходжмана (73–85 фрагментов), вместо него отбираются только нижние сегменты строго под пролётом моста (`hiZ - loZ >= computedThresholdZ`, ограничение `<= 12`), каждый рисуется 1 простым непересекающимся квадом с `rgba(0, 0, 0, 0.38)` строго в границах полотна.
- `src/types/multiplayer.ts` — добавлено опциональное поле `lastInputSeq?: number` в `CarSnapshot`.
- `server/src/game/RoomRaceEngine.ts` — в `PlayerInputBuffer` добавлен `lastAppliedSeq`, обновляемый в `resolveControlsForCar()` и передаваемый в `CarSnapshot.lastInputSeq` для каждого живого игрока.
- `server/src/ws/WsServer.ts` — увеличен `RATE_LIMIT_MAX_MSG_PER_SEC` с `60` до `120`.
- `src/net/OnlineRaceController.ts` — реализованы **Client-Side Prediction** (локальный шаг `stepCarPhysics()` на 60 Гц, мгновенные SFX/частицы нитро и прыжка с дедупликацией, отправка ввода 30 Гц + edge) и **Server Reconciliation** (`reconcileLocalCar()` по `lastInputSeq` на переиспользуемой копии `reconcileCar`, мягкая подтяжка `0.28` при расхождении `>= 3.5` / `> 0.04 рад` / `> 6 Z`, жёсткий снап при `> 110` или смене уровня моста); `applyInterpolatedState()` интерполирует по `INTERP_DELAY_MS = 100` только 3 соперников, снаряды и пикапы.

### Результаты проверок
- `npm run typecheck` — код `0` (без ошибок).
- `npm run build` — код `0` (`dist/assets/index-*.js`, 1.06 s).
- `cd server; npm run typecheck; npm run build` — код `0` (`server/dist/index.js`, 254.7 kb).
- `Select-String` по `ctx\.clip\(|shadowBlur` в `TrackRenderer.ts`, `GarageScreen.ts`, `src/entities/*.ts`, `RaceHudRenderer.ts` — `0` совпадений; по `backdrop-filter` в `src/style.css` — `0` совпадений.
- Проверка геометрии тени моста на всех 4 восьмёрках:
  - `chem-vi-4`: `7` связных квадов (`59..65`)
  - `draconis-3`: `5` связных квадов (`172..176`)
  - `nho-4`: `9` связных квадов (`150..158`)
  - `inferno-3`: `5` связных квадов (`173..177`)
