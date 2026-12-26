# Task 28c — Финальная раскладка мобильного геймпада: круглый джойстик справа + 4 кнопки A/B/C/D слева

- **Статус:** `DONE`
- **Зависимости:** `task-28b-mobile-dpad-right-hand-layout-done.md`
- **Приоритет:** **ВЫСОКИЙ**
- **Цель:** объединить лучшие стороны `task-28` и `task-28b` по результатам живого тестирования на смартфоне: вернуть **круглый виртуальный джойстик** (как в `task-28`, с умным гоночным сектором газа и плавной ручкой на `translate3d`), но разместить его **СПРАВА** (под правую руку), а **4 кнопки `A / B / C / D` в два ряда** оставить **СЛЕВА** (под левый большой палец с зеркальной дугой из `task-28b`), полностью сохранив служебную мини-панель (`AUTO GAS`, `♪ NEXT`, `🔊/🔇`, `⏸`, `⛶ FULLSCREEN`) и адаптивную раскладку `Landscape / Portrait`.

---

## 1. Затрагиваемые модули и файлы

- `src/types/game.ts` — удалить неиспользуемый интерфейс `DpadDirectionState` (после замены D-Pad на круглый джойстик).
- `src/core/InputManager.ts` — заменить функции 4-стрелочного D-Pad (`DPAD_*`, `resolveDpadPointToDirections`, `mapDpadDirectionsToDriveState`) обратно на чистую функцию круглого джойстика `mapJoystickVectorToDriveState(nx, ny, autoGas)` и константы `JOYSTICK_DEADZONE = 0.16`, `JOYSTICK_STEER_DEADZONE_X = 0.24`, `JOYSTICK_BRAKE_ZONE_Y = 0.42`.
- `src/ui/TouchControlsOverlay.ts` — заменить правый блок `.rrr-dpad-zone` обратно на круглый джойстик `.rrr-stick-zone` (`stickBase`, `stickKnob`, разметка `▲ GAS`, `▼ BRK`, `◄`, `►`, `setPointerCapture`, `translate3d`, грязный кэш визуальных классов `.is-gas` / `.is-brake` / `.is-left` / `.is-right`), **сохранив порядок блоков в `.rrr-touch-deck`**: **слева `actionPad` (`A / B / C / D`)**, **справа `stickZone` (круглый джойстик)**.
- `src/style.css` — заменить стили `.rrr-dpad-*` обратно на стили круглого Sega-джойстика `.rrr-stick-*` с отзеркаленными правыми отступами (`.rrr-stick-zone` справа в Landscape и Portrait), **полностью сохранив** левое расположение `.rrr-action-pad` (`.rrr-action-col-left` приподнят на `-12px`), служебную панель `.rrr-touch-utility-bar` и портретную консоль `#app.rrr-touch-race`.

> **Инварианты:**
> - `src/main.ts`, `src/ui/RaceHudRenderer.ts`, `src/physics/*` и `server/*` **не модифицируются**.
> - `AUTO GAS`, `♪ NEXT`, `🔊/🔇`, `⏸`, `⛶ FULLSCREEN`, сохранение `rrr_touch_settings_v1`, `?touch=1`/`?touch=0`, адаптив `Landscape` и `Portrait` сохраняются без регрессий.
> - Zero runtime dependencies, строгий TypeScript без `any`/`@ts-ignore`.

---

## 2. Функциональные требования

### 2.1 Чистая логика круглого джойстика (`src/core/InputManager.ts`, `src/types/game.ts`)
1. Удалить `DpadDirectionState` из `src/types/game.ts` и `DPAD_*` / `resolveDpadPointToDirections` / `mapDpadDirectionsToDriveState` из `src/core/InputManager.ts`.
2. Восстановить в `src/core/InputManager.ts`:
   - `export const JOYSTICK_DEADZONE = 0.16;`
   - `export const JOYSTICK_STEER_DEADZONE_X = 0.24;`
   - `export const JOYSTICK_BRAKE_ZONE_Y = 0.42;`
   - `export function mapJoystickVectorToDriveState(nx: number, ny: number, autoGas: boolean): VirtualDriveInput`:
     - защита от `NaN`/неконечных чисел → `{ accelerate: Boolean(autoGas), brake: false, turnLeft: false, turnRight: false }`;
     - нормализация при `r = Math.hypot(nx, ny) > 1`;
     - центр `r < 0.16` → `{ accelerate: Boolean(autoGas), brake: false, turnLeft: false, turnRight: false }`;
     - активная зона `r >= 0.16`:
       - `turnLeft = vx <= -0.24`, `turnRight = vx >= 0.24`;
       - `vy >= 0.42` → `{ accelerate: false, brake: true, turnLeft, turnRight }` *(тормоз/задний ход имеет приоритет над `autoGas`, руление сохраняется)*;
       - `vy < 0.42` → `{ accelerate: true, brake: false, turnLeft, turnRight }` *(верхняя дуга и боковые сектора удерживают полный газ, чтобы скорость не терялась в поворотах)*.

### 2.2 Круглый джойстик справа + кнопки A/B/C/D слева (`src/ui/TouchControlsOverlay.ts`, `src/style.css`)
1. **Порядок элементов в `.rrr-touch-deck`:**
   - **Слева:** `.rrr-action-pad` — 4 круглые кнопки `A` (Ракета), `B` (Мина), `C` (Прыжок), `D` (Нитро) в 2 ряда (2×2), левый столбец `A / C` приподнят (`translateY(-12px)`, на `max-height: 430px` — `-10px`) под левый большой палец; SVG-иконки, живые счётчики зарядов, независимые `pointerId` и виброотклик сохраняются полностью.
   - **Справа:** `.rrr-stick-zone` → `.rrr-stick-base` (`clamp(132px, 31vmin, 168px)`) + `.rrr-stick-ring` + метки `▲ GAS`, `▼ BRK`, `◄`, `►` + подвижная ручка `.rrr-stick-knob` (`44%` диаметра, `transform: translate3d(...)`, плавный возврат через `.is-returning`).
2. **Зеркальные отступы для правого стика в `src/style.css`:**
   - В Landscape: `.rrr-stick-zone` использует `padding: 20px; margin: -20px -10px -10px 0;` (расширенная зона касания уходит к правому и нижнему краю, не вылезая за экран и не наезжая на служебную мини-панель).
   - В Portrait (`#app.rrr-touch-race .rrr-stick-zone`): `opacity: 1; padding: 18px; margin: -16px -14px -16px 0;`.
   - Сохранить в Portrait фоновые градиенты с учётом кнопок слева и стика справа.
3. **Интерактивность правого круглого джойстика:**
   - На `pointerdown` по `.rrr-stick-zone` (при `stickPointerId === null`): `event.preventDefault()`, `event.stopPropagation()`, `onUserGesture?.()`, `setPointerCapture(event.pointerId)`, пересчёт геометрии `stickBase` (`maxRadius = radius * 0.56`) и немедленное обновление ручки и `input.setVirtualDriveState(mapJoystickVectorToDriveState(nx, ny, settings.autoGas))`.
   - На `pointermove`: плавное обновление `translate3d` и `VirtualDriveInput`.
   - На `pointerup` / `pointercancel` / `lostpointercapture`: возврат ручки в `(0, 0)` с `.is-returning` и сброс в нейтраль с учётом `settings.autoGas`.
   - В `syncRaceState(sync)` при `overlayVisible && stickPointerId === null && !sync.isPaused`: поддерживать `mapJoystickVectorToDriveState(0, 0, settings.autoGas)` (при `AUTO GAS: ON` автоматически подсвечивается `.is-gas` на кольце джойстика).
   - В `toggleAutoGas()`: пересчитывать текущее состояние с учётом `lastStickNormX`/`lastStickNormY` (если палец удерживает стик) или `(0, 0)`.
   - В `resetAllControls()`: сбрасывать `stickPointerId`, ручку в `(0, 0)`, все классы `.is-active`/`.is-gas`/`.is-brake`/`.is-left`/`.is-right`, все кнопки `A/B/C/D` и `input.clearVirtualControls()`.

---

## 3. Критерии приёмки (Definition of Done)

- [x] В `src/types/game.ts` удалён неиспользуемый `DpadDirectionState`; в `src/core/InputManager.ts` восстановлена `mapJoystickVectorToDriveState(nx, ny, autoGas)` (устаревший код D-Pad удалён).
- [x] В `TouchControlsOverlay.ts` и `src/style.css`:
  - **слева** — 4 круглые кнопки `A / B / C / D` в 2 ряда (левый столбец `A / C` приподнят под левый большой палец);
  - **справа** — круглый виртуальный Sega-джойстик с 8-позиционной разметкой (`▲ GAS`, `▼ BRK`, `◄`, `►`), подвижной ручкой на `translate3d`, `setPointerCapture` и отзеркаленными правыми отступами;
  - работает честный одновременный мультитач (правый стик + левые кнопки `A/B/C/D`).
- [x] `AUTO GAS`, `♪ NEXT`, `🔊/🔇`, `⏸`, `⛶ FULLSCREEN`, адаптив `Landscape` и `Portrait`, `?touch=1`/`?touch=0` и защита от залипаний работают без регрессий.
- [x] `src/main.ts`, `src/ui/RaceHudRenderer.ts`, `src/physics/*` и `server/*` не изменены; `zero runtime dependencies` и строгий TypeScript соблюдены.
- [x] `npm run typecheck`, `npm run build`, `cd server && npm run typecheck && npm run build` и тест `mapJoystickVectorToDriveState` проходят без ошибок.

---

## 4. Проверка

1. **Компиляция и сборка (PowerShell):**
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. **Программный тест `mapJoystickVectorToDriveState` (через `.\server\node_modules\.bin\tsx.cmd`):**
   - `(0, 0, false)` → все `false`;
   - `(0, 0, true)` → `{ accelerate: true, brake: false, turnLeft: false, turnRight: false }`;
   - `(0, -1, false)` → `{ accelerate: true, brake: false, turnLeft: false, turnRight: false }`;
   - `(-1, 0, false)` / `(1, 0, false)` → `{ accelerate: true, brake: false, turnLeft/turnRight: true }`;
   - `(0, 0.8, true)` → `{ accelerate: false, brake: true, turnLeft: false, turnRight: false }`;
   - `(-0.6, 0.8, false)` → `{ accelerate: false, brake: true, turnLeft: true, turnRight: false }`;
   - `(NaN, Infinity, false)` → безопасная нейтраль.
3. **Визуальная проверка (`npm run dev`, `?touch=1` в DevTools Mobile Landscape и Portrait):**
   - Убедиться, что **слева** — 4 кнопки `A / B / C / D` (2×2, левый столбец чуть выше), **справа** — круглый джойстик с плавной ручкой и подсветкой `▲ GAS` / `▼ BRK` / `◄` / `►`.
   - Проверить одновременное руление правым стиком и нажатие `A/B/C/D` слева, работу `AUTO GAS`, `FULLSCREEN`, `Landscape` и `Portrait`.

---

## Отчёт о выполнении

### Изменённые файлы (строго 4 клиентских модуля)
- `src/types/game.ts` — удалён неиспользуемый интерфейс `DpadDirectionState`.
- `src/core/InputManager.ts` — удалены функции и константы 4-стрелочного D-Pad (`DPAD_*`, `resolveDpadPointToDirections`, `mapDpadDirectionsToDriveState`); восстановлены `JOYSTICK_DEADZONE = 0.16`, `JOYSTICK_STEER_DEADZONE_X = 0.24`, `JOYSTICK_BRAKE_ZONE_Y = 0.42` и чистая функция `mapJoystickVectorToDriveState(nx, ny, autoGas)`.
- `src/ui/TouchControlsOverlay.ts` — сохранён порядок в `.rrr-touch-deck` (**слева** `.rrr-action-pad` с `A/B/C/D`, **справа** круглый джойстик `.rrr-stick-zone`), возвращён круглый Sega-джойстик (`stickBase`, `stickKnob`, `▲ GAS`, `▼ BRK`, `◄`, `►`, `setPointerCapture`, `translate3d`, грязный кэш `.is-gas`/`.is-brake`/`.is-left`/`.is-right`, обработка `AUTO GAS` в `syncRaceState` / `toggleAutoGas` / `updateVisibility`, сброс в `resetAllControls` и защита от непервичной кнопки мыши).
- `src/style.css` — заменены стили `.rrr-dpad-*` на стили правого круглого Sega-джойстика `.rrr-stick-*` с отзеркаленными правыми отступами (`padding: 20px; margin: -20px -10px -10px 0;` в Landscape и `padding: 18px; margin: -16px -14px -16px 0;` в Portrait), сохранено левое расположение `.rrr-action-pad` (`.rrr-action-col-left` приподнят на `-12px` / `-10px`), служебная панель и градиенты Portrait-консоли; для узких портретных экранов (`<= 355px`) задан компактный размер `.rrr-stick-base` (`126px`).

### Результаты верификации
- `npm run typecheck` — **OK (0 ошибок)**
- `npm run build` — **OK** (`dist/assets/index-DfXTRQIK.css`, `dist/assets/index-7A70BePK.js`)
- `server`: `npm run typecheck` и `npm run build` — **OK** (`dist/index.js`)
- Программный тест `mapJoystickVectorToDriveState` через `.\server\node_modules\.bin\tsx.cmd` — **18/18 проверок пройдено** (центр с/без `autoGas`, мёртвая зона, конус прямой езды, удержание газа в левом/правом секторах, приоритет тормоза на границе `ny = 0.42` и `ny = 0.8` поверх `autoGas`, руление при торможении, нормализация `r > 1`, защита от `NaN`/`Infinity`).
- Изоляция: `src/main.ts`, `src/ui/RaceHudRenderer.ts`, `src/physics/*` и `server/*` не изменялись; сторонние рантайм-зависимости не добавлялись.
