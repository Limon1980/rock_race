# Task 28b — Доработка мобильного геймпада: 4 стрелки D-Pad справа и 4 кнопки A/B/C/D слева

- **Статус:** `DONE`
- **Зависимости:** `task-28-mobile-sega-touch-controls-done.md`
- **Приоритет:** **ВЫСОКИЙ**
- **Цель:** по итогам полевого тестирования `task-28` на смартфоне заменить круглый джойстик на **четыре чёткие кнопки-стрелки (`▲`, `▼`, `◄`, `►`) в крестовине D-Pad** и **поменять стороны местами** — разместить **4 стрелки управления СПРАВА** (под правую руку для более точного и привычного руления) и **4 кнопки `A / B / C / D` в два ряда СЛЕВА** (под левую руку с зеркальной анатомической дугой), полностью сохранив уже отлично работающие `AUTO GAS`, `FULLSCREEN`, служебную мини-панель, адаптив `Landscape / Portrait`, мультитач и все функции `task-28`.

---

## 1. Архитектурные решения и эргономика

1. **Изолированная правка строго в 4 клиентских файлах:**
   - Публичный интерфейс `TouchControlsOverlay` (`resetAllControls`, `hide`, `isTouchEnabled`, `setRaceOverlayAllowed`, `syncRaceState`) не меняется — **`src/main.ts`, `src/ui/RaceHudRenderer.ts`, `src/physics/*` и `server/*` не затрагиваются вообще**.
2. **Почему сенсорный D-Pad строится на единой зоне захвата (`Map<pointerId, point>`), а не на 4 независимых `<button>` с обычным `click`:**
   - На телефоне при управлении 4 стрелками одним правым большим пальцем критически важны два сценария:
     1. **Скольжение (перекат) пальца:** игрок перекатывает палец с `◄` на `►` или с `▲` на `↗`, не отрывая его от экрана — направление должно переключаться мгновенно без «залипания» предыдущей кнопки.
     2. **Диагонали (`▲ + ◄`, `▲ + ►`, `▼ + ◄`, `▼ + ►`) и мультитач:** при выключенном `AUTO GAS` игрок может жать либо диагональ одним пальцем (между `▲` и `◄`/`►`), либо одновременно `▲` и `◄`/`►` двумя пальцами.
   - Единая сенсорная зона `.rrr-dpad-zone` с `setPointerCapture` и трекингом `Map<number, { clientX: number; clientY: number }>` решает оба сценария безупречно, сохраняя визуально **4 чёткие рельефные кнопки-стрелки (`▲`, `▼`, `◄`, `►`)** с мгновенной подсветкой каждой нажатой стрелки.
3. **Зеркальная эргономика кнопок `A / B / C / D` слева:**
   - После переноса блока `A / B / C / D` в левый нижний угол (под **левый** большой палец) анатомическая Sega-дуга зеркалится: **левый столбец (`A`, `C`)** слегка приподнят (`translateY(-12px)`) относительно правого (`B`, `D`), повторяя естественную дугу левого большого пальца, при сохранении привычного порядка чтения (`A` `B` сверху, `C` `D` снизу).

---

## 2. Затрагиваемые модули и файлы

- `src/types/game.ts` — добавить DOM-free интерфейс `DpadDirectionState` (`{ up: boolean; down: boolean; left: boolean; right: boolean }`), реэкспортируется автоматически через `src/types/index.ts`.
- `src/core/InputManager.ts` — заменить неиспользуемые константы/функцию круглого джойстика (`JOYSTICK_*`, `mapJoystickVectorToDriveState`) на чистые тестируемые функции 4-стрелочного D-Pad: `resolveDpadPointToDirections(nx, ny)` и `mapDpadDirectionsToDriveState(dirs, autoGas)` (с экспортом пороговых констант `DPAD_CENTER_DEADZONE`, `DPAD_HORIZONTAL_HALF_DEG`, `DPAD_VERTICAL_HALF_DEG`).
- `src/ui/TouchControlsOverlay.ts` — поменять порядок блоков в `.rrr-touch-deck` (**слева `actionPad` A/B/C/D**, **справа `dpadZone` с 4 кнопками-стрелками**); заменить круглый джойстик на крестовину из 4 кнопок-стрелок (`▲ GAS`, `▼ BRK`, `◄`, `►`) с центральной ступицей, мультитач-трекингом `Map<pointerId, Point>`, скольжением пальца, диагоналями, грязным кэшем визуальных классов стрелок (включая мягкий индикатор `.is-auto` на стрелке `▲` при `AUTO GAS: ON`) и виброоткликом при смене направления.
- `src/style.css` — заменить стили `.rrr-stick-*` на стилизованную 16-битную крестовину 4 кнопок-стрелок `.rrr-dpad-*` (справа), отзеркалить Sega-дугу `.rrr-action-col-left` (`translateY(-12px)`) и отступы `.rrr-action-pad` (слева), а также обновить медиа-правила для малых `Landscape` (`max-height: 430px`) и `Portrait`-консоли.

> **Что ОБЯЗАТЕЛЬНО сохранить без регрессий:**
> - Служебную мини-панель (`AUTO GAS` + сохранение в `rrr_touch_settings_v1`, `♪ NEXT`, `🔊/🔇`, `⏸`, `⛶ FULLSCREEN`).
> - Состав и работу 4 кнопок `A` (Ракета), `B` (Мина), `C` (Прыжок), `D` (Нитро) с SVG-иконками, счётчиками зарядов, подсветкой активного нитро/прыжка и срабатыванием по `pointerdown` без автоповтора.
> - Автоопределение touch-устройств, `?touch=1` / `?touch=0`, скрытие при нажатии клавиш вождения в `auto`, защиту от залипания на `blur`/`visibilitychange`/`hide()`.
> - Обе адаптивные ориентации: `Landscape` (полупрозрачный оверлей по краям с `safe-area-inset`) и `Portrait` (холст сверху, контроллер под ним без перекрытия трассы).
> - Zero runtime dependencies, строгий TypeScript без `any`/`@ts-ignore`, неизменность `src/physics/*` и `server/*`.

---

## 3. Функциональные требования

### 3.1 Чистая логика 4-стрелочного D-Pad (`src/types/game.ts`, `src/core/InputManager.ts`)
1. В `src/types/game.ts` добавить интерфейс:
   ```ts
   export interface DpadDirectionState {
     up: boolean;
     down: boolean;
     left: boolean;
     right: boolean;
   }
   ```
2. В `src/core/InputManager.ts` удалить устаревшие `JOYSTICK_DEADZONE`, `JOYSTICK_STEER_DEADZONE_X`, `JOYSTICK_BRAKE_ZONE_Y`, `mapJoystickVectorToDriveState` и реализовать 2 чистые экспортируемые функции:
   - Константы угловых секторов и мёртвой зоны центра крестовины:
     - `DPAD_CENTER_DEADZONE = 0.18` — малая мёртвая зона на центральной ступице креста.
     - `DPAD_HORIZONTAL_HALF_DEG = 32` — широкий комфортный сектор чистого поворота влево/вправо (`±32°` от горизонтали, чтобы при рулении `◄`/`►` с `AUTO GAS: ON` случайно не задевать тормоз `▼`).
     - `DPAD_VERTICAL_HALF_DEG = 30` — комфортный сектор чистого газа/тормоза (`±30°` от вертикали).
   - **`resolveDpadPointToDirections(nx: number, ny: number): DpadDirectionState`**:
     - Вход: нормализованные координаты `(nx, ny)` относительно центра крестовины (делённые на полуразмер `halfSize` квадрата D-Pad; могут выходить за `[-1, 1]` при сдвиге пальца за край креста — угол при этом сохраняется!).
     - При `!Number.isFinite(nx) || !Number.isFinite(ny)` или `Math.hypot(nx, ny) < DPAD_CENTER_DEADZONE` → `{ up: false, down: false, left: false, right: false }`.
     - Иначе вычислить угол `deg = Math.atan2(ny, nx) * (180 / Math.PI)` (`0°` = право, `-90°` = верх, `±180°` = лево, `+90°` = низ):
       - Чисто вправо (`►`): `Math.abs(deg) <= 32` → `{ up: false, down: false, left: false, right: true }`
       - Диагональ вниз-вправо (`↘`): `deg > 32 && deg < 60` → `{ up: false, down: true, left: false, right: true }`
       - Чисто вниз (`▼`): `deg >= 60 && deg <= 120` → `{ up: false, down: true, left: false, right: false }`
       - Диагональ вниз-влево (`↙`): `deg > 120 && deg < 148` → `{ up: false, down: true, left: true, right: false }`
       - Чисто влево (`◄`): `Math.abs(deg) >= 148` → `{ up: false, down: false, left: true, right: false }`
       - Диагональ вверх-влево (`↖`): `deg > -148 && deg < -120` → `{ up: true, down: false, left: true, right: false }`
       - Чисто вверх (`▲`): `deg >= -120 && deg <= -60` → `{ up: true, down: false, left: false, right: false }`
       - Диагональ вверх-вправо (`↗`): `deg > -60 && deg < -32` → `{ up: true, down: false, left: false, right: true }`
   - **`mapDpadDirectionsToDriveState(dirs: DpadDirectionState, autoGas: boolean): VirtualDriveInput`**:
     - `turnLeft = Boolean(dirs.left)`
     - `turnRight = Boolean(dirs.right)`
     - Если `dirs.down`: `{ accelerate: false, brake: true, turnLeft, turnRight }` *(тормоз `▼` всегда имеет приоритет над `autoGas` и газом `▲`, при этом руление влево/вправо сохраняется!)*.
     - Иначе: `{ accelerate: Boolean(dirs.up || autoGas), brake: false, turnLeft, turnRight }`.

### 3.2 Перестановка сторон и 4 кнопки-стрелки справа (`src/ui/TouchControlsOverlay.ts`, `src/style.css`)
1. **Порядок блоков в `.rrr-touch-deck` (и в Landscape, и в Portrait):**
   - **Слева:** блок 4 кнопок **`A`, `B`, `C`, `D` в два ряда** (`.rrr-action-pad`):
     - Левый столбец (`.rrr-action-col-left`): `A` (верх, Ракета), `C` (низ, Прыжок) — **приподнят на `translateY(-12px)`** (в малом Landscape `max-height: 430px` — `-10px`) по естественной дуге **левого** большого пальца!
     - Правый столбец (`.rrr-action-col-right`): `B` (верх, Мина), `D` (низ, Нитро) — без вертикального сдвига (`transform: none`).
     - Все иконки, цвета, бейджи счётчиков, классы `.is-pressed` / `.is-active` / `.is-empty`, независимые `pointerId` и виброотклик сохраняются полностью.
   - **Справа:** крестовина из **4 кнопок-стрелок** (`.rrr-dpad-zone` → `.rrr-dpad-pad`):
     - Сетка `3×3` (`.rrr-dpad-pad`, габарит `clamp(150px, 35vmin, 192px)` с расширенной невидимой зоной касания `.rrr-dpad-zone` padding `16..18px`):
       - `(row 1, col 2)` — кнопка **`▲`** (`.rrr-dpad-btn-up`): крупная стрелка `▲` + компактная подпись `GAS`.
       - `(row 2, col 1)` — кнопка **`◄`** (`.rrr-dpad-btn-left`): крупная стрелка `◄`.
       - `(row 2, col 2)` — центральная металлическая ступица/заклёпка (`.rrr-dpad-center`), визуально собирающая 4 стрелки в цельную крестовину Sega.
       - `(row 2, col 3)` — кнопка **`►`** (`.rrr-dpad-btn-right`): крупная стрелка `►`.
       - `(row 3, col 2)` — кнопка **`▼`** (`.rrr-dpad-btn-down`): крупная стрелка `▼` + компактная подпись `BRK`.
     - Внешний вид 4 стрелок — 16-битный heavy-metal Sega-стиль, единый с кнопками `A/B/C/D`:
       - тёмно-металлический объёмный корпус с чёткими гранями, закруглёнными внешними краями и заметными контрастными стрелками;
       - **индикация нажатия (`.is-pressed`):**
         - `▲` (GAS): ярко-зелёно-золотая подсветка (`#4ade80` / `#ffd13b`) + вдавливание `scale(0.93)`;
         - `▼` (BRK): ярко-красная подсветка (`#f87171` / `#ef4444`) + вдавливание `scale(0.93)`;
         - `◄` / `►` (LEFT / RIGHT): ярко-золотая подсветка (`#ffd13b` / `#ff9f2e`) + вдавливание `scale(0.93)`;
       - **индикация `AUTO GAS: ON` (`.is-auto` на `▲`):** когда `autoGas === true` и не зажат тормоз `▼` и `▲` не нажата физически, кнопка `▲` получает мягкую золотисто-зелёную окантовку/свечение, наглядно показывая активный автогаз.
2. **Мультитач-обработка D-Pad в `TouchControlsOverlay.ts`:**
   - Хранить `dpadPointers = new Map<number, { clientX: number; clientY: number }>()`.
   - На `pointerdown` по `.rrr-dpad-zone`:
     - `event.preventDefault()`, `event.stopPropagation()`, вызвать `this.callbacks.onUserGesture?.()`.
     - Добавить/обновить `dpadPointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY })`.
     - Вызвать `try { this.dpadZone.setPointerCapture(event.pointerId); } catch {}`.
     - Пересчитать геометрию `.rrr-dpad-pad` (`getBoundingClientRect()`) при первом касании (`dpadPointers.size === 1`) и на `resize`/`orientationchange`.
     - Агрегировать направления по всем активным указателям в `dpadPointers` через `resolveDpadPointToDirections(nx, ny)` и логическое `OR` по `up / down / left / right`.
     - Вычислить `drive = mapDpadDirectionsToDriveState(dirs, this.settings.autoGas)` и применить через `input.setVirtualDriveState(drive)`.
     - При появлении нового нажатого направления (переход `false -> true` на любом из `up/down/left/right`) дать короткий тактильный отклик `this.vibrate(8)`.
   - На `pointermove` по `.rrr-dpad-zone`:
     - Если `dpadPointers.has(event.pointerId)` — обновить координаты и пересчитать направления (обеспечивает мгновенное скольжение пальца между стрелками и диагоналями!).
   - На `pointerup` / `pointercancel` / `lostpointercapture` по `.rrr-dpad-zone`:
     - Удалить `event.pointerId` из `dpadPointers` и пересчитать состояние (если указателей не осталось — вернуть нейтраль с учётом `settings.autoGas`).
   - Обновление DOM-классов `.is-pressed` и `.is-auto` на 4 стрелках выполнять строго через **грязный кэш** (0 лишних DOM-мутаций на кадр!).
   - В `resetAllControls()` очищать `dpadPointers`, снимать `.is-pressed` / `.is-auto` / `.is-active` и вызывать `input.clearVirtualControls()`.
   - В `syncRaceState(sync)`: когда `overlayVisible && dpadPointers.size === 0 && !sync.isPaused`, поддерживать `mapDpadDirectionsToDriveState({ up: false, down: false, left: false, right: false }, this.settings.autoGas)` (как и раньше для `AUTO GAS`).
   - В `toggleAutoGas()`: пересчитывать текущее состояние с учётом активных `dpadPointers` и обновлять `.is-auto` на стрелке `▲`.
3. **Адаптив Landscape и Portrait (`src/style.css`):**
   - **Landscape:**
     - Слева снизу: `.rrr-action-pad` (отступы под `safe-area-inset-left` и `safe-area-inset-bottom`).
     - По нижнему центру: `.rrr-touch-utility-bar` (убедиться, что на узких/низких альбомных экранах `max-height: 430px` она не пересекается ни с кнопками слева, ни с D-Pad справа).
     - Справа снизу: `.rrr-dpad-zone` (отступы под `safe-area-inset-right` и `safe-area-inset-bottom`, полупрозрачность `opacity: 0.84`, при касании `1.0`).
   - **Portrait (`#app.rrr-touch-race`):**
     - Холст сверху (`100dvw × 9/16`, `max-height: 48dvh`), служебная панель под ним, а в нижней игровой деке: **слева `A / B / C / D`**, **справа 4 стрелки D-Pad** (`opacity: 1`), отзеркаленные радиальные градиенты фона под новое расположение блоков.

---

## 4. Критерии приёмки (Definition of Done)

- [x] В `src/types/game.ts` добавлен `DpadDirectionState`; в `src/core/InputManager.ts` реализованы чистые функции `resolveDpadPointToDirections(nx, ny)` и `mapDpadDirectionsToDriveState(dirs, autoGas)` (устаревший код круглого джойстика удалён).
- [x] В `TouchControlsOverlay.ts` и `src/style.css` стороны поменяны местами:
  - **слева** — 4 круглые кнопки `A` (Ракета), `B` (Мина), `C` (Прыжок), `D` (Нитро) в 2 ряда (2×2) с зеркальной дугой (левый столбец `A/C` чуть приподнят под левый большой палец), SVG-иконками и счётчиками зарядов;
  - **справа** — 4 чёткие кнопки-стрелки (`▲ GAS`, `▼ BRK`, `◄`, `►`) в крестовине `3×3` с центральной ступицей.
- [x] На 4-стрелочном D-Pad работает:
  - мгновенное срабатывание каждой из 4 стрелок с визуальной подсветкой;
  - плавное скольжение пальца между стрелками без отрыва от экрана;
  - диагонали (`↖`, `↗` = газ + поворот; `↙`, `↘` = тормоз + поворот) и одновременный мультитач двумя пальцами;
  - независимый одновременный мультитач правой руки (D-Pad) и левой руки (`A/B/C/D`);
  - корректная работа `AUTO GAS` (подсветка `.is-auto` на `▲`, приоритет тормоза `▼` над `AUTO GAS`).
- [x] Служебная мини-панель (`AUTO GAS`, `♪ NEXT`, `🔊/🔇`, `⏸`, `⛶ FULLSCREEN`), адаптив `Landscape` и `Portrait`, автоопределение touch, `?touch=1`/`?touch=0` и защита от залипаний работают без регрессий.
- [x] `src/main.ts`, `src/ui/RaceHudRenderer.ts`, `src/physics/*` и `server/*` не модифицированы (кроме возможной проверки компиляции), `zero runtime dependencies` и строгий TypeScript соблюдены.
- [x] `npm run typecheck`, `npm run build`, `cd server && npm run typecheck && npm run build` и программные тесты `resolveDpadPointToDirections` / `mapDpadDirectionsToDriveState` проходят без ошибок.

---

## 5. Проверка

1. **Компиляция и сборка (PowerShell):**
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. **Автоматический тест чистой логики 4-стрелочного D-Pad (через `.\server\node_modules\.bin\tsx.cmd`):**
   - Проверить `resolveDpadPointToDirections(nx, ny)`:
     - `(0, 0)` и `(0.1, -0.1)` → все `false` (мёртвая зона центра);
     - `(0, -0.8)` → `{ up: true, down: false, left: false, right: false }`;
     - `(0, 0.8)` → `{ up: false, down: true, left: false, right: false }`;
     - `(-0.8, 0)` → `{ up: false, down: false, left: true, right: false }`;
     - `(0.8, 0)` → `{ up: false, down: false, left: false, right: true }`;
     - `(-0.8, 0.2)` (чуть ниже левой горизонтали, `~166°`) → чисто `{ left: true }` без случайного тормоза;
     - `(-0.7, -0.7)` → `{ up: true, down: false, left: true, right: false }` (`↖`);
     - `(0.7, -0.7)` → `{ up: true, down: false, left: false, right: true }` (`↗`);
     - `(0.7, 0.7)` → `{ up: false, down: true, left: false, right: true }` (`↘`);
     - `(NaN, Infinity)` → все `false` без исключений.
   - Проверить `mapDpadDirectionsToDriveState(dirs, autoGas)`:
     - нейтраль + `autoGas: false` → все `false`;
     - нейтраль + `autoGas: true` → `{ accelerate: true, brake: false, turnLeft: false, turnRight: false }`;
     - `down: true` + `autoGas: true` → `{ accelerate: false, brake: true, turnLeft: false, turnRight: false }` *(тормоз перекрывает автогаз!)*;
     - `down: true, left: true` + `autoGas: true` → `{ accelerate: false, brake: true, turnLeft: true, turnRight: false }`.
3. **Визуальная и функциональная проверка (`npm run dev`, `?touch=1` в DevTools Mobile Landscape и Portrait):**
   - Убедиться, что **слева** — 4 кнопки `A/B/C/D` (левый столбец `A/C` чуть выше правого `B/D`), **справа** — крестовина из 4 кнопок-стрелок (`▲ GAS`, `▼ BRK`, `◄`, `►`).
   - Проверить `AUTO GAS: ON` (руление одной правой рукой через `◄` / `►` и тормоз `▼`, подсветка `.is-auto` на `▲`) и `AUTO GAS: OFF` (нажатие `▲`, перекат на `↖` / `↗` без отрыва пальца).
   - Проверить одновременное руление справа и стрельбу/прыжок/нитро слева (`A/B/C/D`).
   - Проверить обе ориентации (`Landscape` и `Portrait`) и режим `FULLSCREEN`.


---

## Отчёт о выполнении

- **Изменённые файлы (строго 4 клиентских модуля):**
  - `src/types/game.ts` — добавлен интерфейс `DpadDirectionState` (`up`, `down`, `left`, `right`), реэкспортируется через `src/types/index.ts`.
  - `src/core/InputManager.ts` — удалена логика круглого джойстика (`JOYSTICK_*`, `mapJoystickVectorToDriveState`), реализованы константы `DPAD_CENTER_DEADZONE`, `DPAD_HORIZONTAL_HALF_DEG`, `DPAD_VERTICAL_HALF_DEG` и чистые функции `resolveDpadPointToDirections(nx, ny)` и `mapDpadDirectionsToDriveState(dirs, autoGas)`.
  - `src/ui/TouchControlsOverlay.ts` — переставлены блоки в `.rrr-touch-deck` (слева 4 кнопки `A/B/C/D`, справа 4-стрелочный D-Pad `3×3` с центральной ступицей), реализован мультитач-трекинг `Map<pointerId, Point>` с `setPointerCapture`, перекатом пальца, диагоналями, грязным кэшем классов `.is-pressed`/`.is-auto` и виброоткликом `vibrate(8)` при появлении нового направления.
  - `src/style.css` — заменены стили `.rrr-stick-*` на 16-битную крестовину `.rrr-dpad-*` справа, отзеркалена Sega-дуга на `.rrr-action-col-left` (`translateY(-12px)` / `-10px` для `max-height: 430px`) и отступы `.rrr-action-pad` слева, обновлены медиа-правила `Landscape`, `Portrait` (включая отзеркаленные градиенты фона) и узких портретных экранов (`<= 355px`).
- **Результаты верификации:**
  - `npm run typecheck` — `0` ошибок.
  - `npm run build` — успешная сборка Vite (`dist/assets/index-*.js`, `index-*.css`).
  - `server`: `npm run typecheck` и `npm run build` — `0` ошибок (`dist/index.js`).
  - Автоматический тест чистой логики D-Pad через `.\server\node_modules\.bin\tsx.cmd` — 28/28 проверок пройдено (мёртвая зона, `NaN`/`Infinity`, 4 основных направления, широкий горизонтальный сектор без случайного тормоза, 4 диагонали, граничные углы секторов, `AUTO GAS` и приоритет тормоза).
- **Изоляция:** `src/main.ts`, `src/ui/RaceHudRenderer.ts`, `src/physics/*` и `server/*` не изменялись; сторонние рантайм-зависимости не добавлялись.
