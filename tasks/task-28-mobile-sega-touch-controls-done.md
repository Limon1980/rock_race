# Task 28 — Мобильное сенсорное управление (виртуальный Sega-геймпад: круглый джойстик + 4 кнопки A/B/C/D в 2 ряда)

- **Статус:** `DONE`
- **Зависимости:** `task-26-camera-stability-and-shake-cleanup-done.md`, `task-27-relief-smoothing-and-straight-ramps-done.md`
- **Приоритет:** **ВЫСОКИЙ**
- **Цель:** обеспечить полноценную, отзывчивую и эргономичную игру на смартфонах и планшетах (как в одиночной карьере, так и в онлайн-мультиплеере): добавить виртуальный Sega-геймпад с **круглым джойстиком** слева (с умным сектором газа, чтобы газ не срывался в поворотах, и опцией `AUTO GAS`) и **4 круглыми кнопками `A`, `B`, `C`, `D` в два ряда (2×2)** справа (`A` — Ракета, `B` — Мина, `C` — Прыжок, `D` — Нитро), адаптировать тач-ввод во всех экранах меню, разблокировку Web Audio на мобильных браузерах, а также кликабельные оверлеи паузы и выхода из онлайн-гонки.

---

## 1. Архитектурные решения (почему именно так)

1. **Единая точка интеграции через `InputManager` (`ControlState`):**
   - Одиночная гонка (`src/main.ts`) и мультиплеер (`src/net/OnlineRaceController.ts` + сервер `RoomRaceEngine.ts`) полностью работают поверх единого контракта `ControlState` (`accelerate`, `brake`, `turnLeft`, `turnRight`, `fireMissile`, `dropMine`, `useNitro`, `jump`).
   - Виртуальный геймпад передаёт состояние в `InputManager`, который объединяет его с клавиатурой через логическое `OR` внутри `getControlState()`.
   - **Результат:** `src/physics/*` и `server/*` **не меняются вообще**, а мобильное управление из коробки получает `0 мс` Client-Side Prediction и корректную серверную защёлку оружия в онлайне.
2. **DOM/CSS-оверлей (`TouchControlsOverlay.ts`) вместо рисования на `960×540` Canvas:**
   - Современные смартфоны в альбомной ориентации имеют экраны `19.5:9` / `20:9`, а игровой `<canvas>` — `16:9`. DOM-оверлей с учётом `env(safe-area-inset-*)` размещает джойстик и кнопки ближе к физическим краям экрана (частично на боковых полях), минимально перекрывая трассу.
   - В портретной ориентации (`Portrait`) DOM-компоновка позволяет закрепить `<canvas>` в верхней части экрана, а виртуальный Sega-пад вывести **под холстом** — ни один пиксель трассы не перекрыт пальцами.
   - Обновление позиции ручки джойстика через GPU-композитный `transform: translate3d(...)` и грязный кэш для счётчиков зарядов даёт практически **нулевую нагрузку на CPU-растеризатор Skia (`willReadFrequently: true`)** и сохраняет 60 FPS на мобильных устройствах.
   - При потере/пересоздании `<canvas>` (`recreateCanvas()`) сенсорный оверлей продолжает работать без сбоев.
3. **Изоляция настроек устройства (`rrr_touch_settings_v1`):**
   - Клиентские настройки сенсорного управления (например, `autoGas`) сохраняются в отдельный ключ `localStorage` (`rrr_touch_settings_v1`) с валидацией и безопасным fallback, **не затрагивая** схему `PlayerProfile` и таблицу MySQL `players`.

---

## 2. Затрагиваемые модули и файлы

- `index.html` — обновление `<meta name="viewport">` под мобильные игры (`viewport-fit=cover`, `maximum-scale=1.0`, `user-scalable=no`).
- `src/types/game.ts` (реэкспорт в `src/types/index.ts`) — добавление типов `VirtualDriveInput`, `VirtualActionKey`, `TouchControlsSettings`, `TouchHudSyncState` (DOM-free).
- `src/core/InputManager.ts` — перевод указателя на Canvas на `Pointer Events` (`pointerdown`, `pointermove`, `pointerleave`) для мгновенного отклика тапов во всех меню без двойных срабатываний и «залипающего» hover; добавление виртуального слоя ввода (`setVirtualDriveState`, `triggerVirtualAction`, `clearVirtualControls`, объединение в `getControlState()`) и чистой экспортируемой функции `mapJoystickVectorToDriveState(nx, ny, autoGas)`.
- `src/ui/TouchControlsOverlay.ts` *(новый файл)* — полноценный модуль виртуального Sega-геймпада: автоопределение touch-устройств (+ URL override `?touch=1`/`?touch=0`), левый круглый джойстик с мультитачем (`pointerId` + `setPointerCapture`), правый блок из 4 кнопок `A/B/C/D` в 2 ряда с SVG-иконками и счётчиками зарядов, служебная мини-панель (`AUTO GAS`, `♪ NEXT`, `AUDIO`, `PAUSE`, `FULLSCREEN`), безопасное сохранение `TouchControlsSettings` в `localStorage` и лёгкая вибрация `navigator.vibrate`.
- `src/ui/RaceHudRenderer.ts` — добавление опции скрытия нижних десктопных подсказок клавиш и нижней кнопки `AUDIO: ON [M]` при активном сенсорном управлении (`isTouchActive?: boolean`), а также добавление кликабельных кнопок (`RESUME` и `EXIT TO GARAGE` / `LEAVE TO GARAGE`) и их hit-rect методов в оверлеях `PAUSED` и `LEAVE ONLINE RACE?`.
- `src/main.ts` — разблокировка `audio.unlock()` на `pointerdown`/`touchstart`, подключение и синхронизация `TouchControlsOverlay` на экране `Race` (с автосбросом при паузе, финише, уходе с экрана, `blur` и `visibilitychange`), обработка кликов/тапов по кнопкам оверлеев `PAUSED` и `LEAVE ONLINE RACE?`, переключение класса `rrr-touch-race` на `#app` для адаптивной Portrait/Landscape-компоновки.
- `src/style.css` — мобильная защита от зума/скролла/выделения (`touch-action: none`, `-webkit-touch-callout: none`, `overscroll-behavior: none`, `100dvh`/`100dvw`), 16-битный heavy-metal Sega-визуал круглого джойстика, 2-рядного блока кнопок `A/B/C/D`, служебной мини-панели и адаптивные медиа-правила для `Landscape` и `Portrait`.

> **Инварианты (проверяются на приёмке):**
> - **Zero runtime dependencies** в корневом `package.json`.
> - `src/types/` не импортирует другие модули; `src/physics/` и `server/` не модифицируются и остаются строго DOM/Canvas/Audio-free.
> - Строгий TypeScript без `any`, `@ts-ignore`, `@ts-nocheck`.
> - На десктопе (мышь + клавиатура, без `?touch=1`) внешний вид, раскладка, горячие клавиши и HUD остаются на 100% прежними.

---

## 3. Функциональные требования

### 3.1 Мобильный viewport, защита жестов и разблокировка аудио (`index.html`, `src/style.css`, `src/main.ts`)
1. В `index.html` обновить мета-тег viewport:
   ```html
   <meta
     name="viewport"
     content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"
   />
   ```
2. В `src/style.css`:
   - Для `html, body` и `#app` задать `overscroll-behavior: none`, `-webkit-user-select: none`, `-webkit-touch-callout: none`, `-webkit-tap-highlight-color: transparent`, `height: 100dvh` (с fallback `100%`), чтобы на iOS Safari / Android Chrome адресная строка не обрезала нижние кнопки.
   - Для `#game-canvas` задать `touch-action: none` и использовать `min(100dvw, calc(100dvh * 16 / 9))` / `min(100dvh, calc(100dvw * 9 / 16))` (с fallback на `100vw`/`100vh`).
   - В полях ввода (`.rrr-modal-input`, `.rrr-lobby-code-input`) сохранить `user-select: text`, `-webkit-user-select: text` и `touch-action: manipulation`, чтобы ввод никнейма и кода комнаты на мобильной клавиатуре работал без проблем.
3. В `src/main.ts`:
   - Подписать `handleUserGesture` (вызывающий `audio.unlock()`) также на `pointerdown` и `touchstart` (с `{ passive: true }`), чтобы звук и музыка корректно стартовали с первого касания на iOS Safari и Android Chrome.

### 3.2 Расширение `InputManager.ts`: Pointer Events для меню + виртуальный геймпад + математика стика
1. **Чистая функция маппинга круглого джойстика `mapJoystickVectorToDriveState(nx: number, ny: number, autoGas: boolean): VirtualDriveInput`:**
   - Вход: нормализованный вектор отклонения ручки `(nx, ny)` относительно центра круга, где `nx ∈ [-1, 1]` (`-1` влево, `+1` вправо), `ny ∈ [-1, 1]` (`-1` вверх, `+1` вниз), а также флаг `autoGas`.
   - Защита от `NaN`/неконечных чисел: при невалидном `(nx, ny)` трактовать как `(0, 0)`.
   - Если длина `r = Math.hypot(nx, ny) > 1`, нормализовать `(nx / r, ny / r)` и принять `r = 1`.
   - **Константы эргономичной гоночной геометрии стика:**
     - `JOYSTICK_DEADZONE = 0.16` — центральная мёртвая зона (нейтраль).
     - `JOYSTICK_STEER_DEADZONE_X = 0.24` — конус прямой езды (`~±14°` строго вверх/вниз), чтобы машина не виляла при движении прямо.
     - `JOYSTICK_BRAKE_ZONE_Y = 0.42` — нижний сектор тормоза / заднего хода.
   - **Правила маппинга:**
     - Если `r < JOYSTICK_DEADZONE`:
       - `{ accelerate: autoGas, brake: false, turnLeft: false, turnRight: false }`.
     - Если `r >= JOYSTICK_DEADZONE`:
       - `turnLeft = nx <= -JOYSTICK_STEER_DEADZONE_X`
       - `turnRight = nx >= JOYSTICK_STEER_DEADZONE_X`
       - Если `ny >= JOYSTICK_BRAKE_ZONE_Y`:
         - `brake = true`, `accelerate = false` *(тормоз/задний ход всегда имеет приоритет даже при `autoGas === true`, при этом можно рулить `↙ / ↓ / ↘`!)*.
       - Иначе (`ny < JOYSTICK_BRAKE_ZONE_Y` — верхняя дуга `↖ ↑ ↗` **и боковые сектора `←` / `→`**):
         - `brake = false`, `accelerate = true` *(газ никогда не срывается при резких поворотах и заносах!)*.
2. **Виртуальный слой ввода в `InputManager`:**
   - Хранить `virtualDrive: VirtualDriveInput` (все `false` по умолчанию) и буфер одиночных виртуальных команд `virtualJustPressed: Set<VirtualActionKey>`.
   - Методы:
     - `setVirtualDriveState(drive: VirtualDriveInput): void` — обновляет непрерывное состояние движения от джойстика / `autoGas`.
     - `triggerVirtualAction(action: VirtualActionKey): void` — добавляет одиночную команду (`fireMissile` / `dropMine` / `useNitro` / `jump`) в `virtualJustPressed` (срабатывает ровно на 1 тик симуляции).
     - `clearVirtualControls(): void` — обнуляет `virtualDrive` и `virtualJustPressed`.
   - В `getControlState()`:
     - Объединять клавиатуру и виртуальный геймпад через логическое `||` по каждому из 8 полей `ControlState`:
       - `accelerate: kbAccel || this.virtualDrive.accelerate`
       - `brake: kbBrake || this.virtualDrive.brake`
       - `turnLeft: kbLeft || this.virtualDrive.turnLeft`
       - `turnRight: kbRight || this.virtualDrive.turnRight`
       - `fireMissile: kbMissile || this.virtualJustPressed.has('fireMissile')`
       - `dropMine: kbMine || this.virtualJustPressed.has('dropMine')`
       - `useNitro: kbNitro || this.virtualJustPressed.has('useNitro')`
       - `jump: kbJump || this.virtualJustPressed.has('jump')`
   - В `flushJustPressed()` очищать `virtualJustPressed` (но **не** `virtualDrive`, так как палец продолжает удерживать стик!).
   - В `clearAll()` вызывать также `clearVirtualControls()`.
3. **Тач-совместимый указатель на Canvas для всех экранов меню (`Title`, `SelectHero`, `Garage`, `Leaderboard`, `OnlineLobby`, `RaceResults`, `Victory`):**
   - В `attachCanvas` / `detachCanvas` заменить `mousemove`/`mousedown`/`mouseleave` на `pointermove`/`pointerdown`/`pointerleave` (с безопасным fallback, если `PointerEvent` вдруг не поддерживается):
     - В `handlePointerDown`: для `event.pointerType === 'mouse'` игнорировать все кнопки кроме `event.button === 0`; для `'touch'`/`'pen'` принимать касание сразу, пересчитывать координаты в `960×540` и выставлять `pendingClick = pos` и `pointerPos = pos`.
     - Для `'touch'` не оставлять залипший hover после отпускания: на `pointerup` / `pointercancel` для `event.pointerType === 'touch'` выставлять `pointerInside = false`.
     - При `pointerdown` с `event.pointerType === 'touch'` можно уведомлять коллбэк (или хранить флаг `lastPointerWasTouch`), чтобы сенсорный режим автоматически активировался даже на гибридных устройствах (планшеты/ноутбуки с тачскрином).

### 3.3 Виртуальный Sega-геймпад (`src/ui/TouchControlsOverlay.ts` + `src/style.css`)
1. **Автоопределение режима и принудительное тестирование:**
   - Прочитать URL-параметр `touch`:
     - `?touch=1` (или `?touch=true`) — принудительно включить сенсорный геймпад (для быстрой проверки на ПК в браузере и DevTools).
     - `?touch=0` (или `?touch=false`) — принудительно отключить.
     - Иначе режим `auto`: активируется, если `window.matchMedia('(pointer: coarse)').matches` ИЛИ зафиксировано реальное тач-событие (`pointerType === 'touch'` / `touchstart`).
   - Если в режиме `auto` на гибридном ноутбуке нажата физическая клавиша вождения (`Arrow*` / `KeyW` / `KeyA` / `KeyS` / `KeyD`), геймпад скрывается до следующего тач-касания (при `?touch=1` не скрывается).
   - Оверлей **видим исключительно на экране `Race`**, когда гонка активна (не на паузе, не открыт оверлей выхода из онлайна, не открыт `NicknameModal`, и не наступила фаза итогов). На всех меню-экранах оверлей скрыт (`display: none` / класс `rrr-hidden`).
2. **Левый круглый джойстик (Sega Circular Racing Pad):**
   - Структура DOM:
     - Внешняя зона касания (`.rrr-stick-zone`) с расширенным padding (`+20..24px` вокруг круга), чтобы палец гарантированно попадал на стик в динамике.
     - Круглая база (`.rrr-stick-base`, диаметр `clamp(132px, 31vmin, 168px)`) в тёмно-металлическом стиле Sega Mega Drive 2 с 8 радиальными насечками, тонким внутренним кольцом и чёткой разметкой секторов:
       - Верхняя дуга: `▲ GAS` (золотисто-зелёная подсветка при активном газе).
       - Лево / Право: `◄` / `►` (янтарно-золотая подсветка при повороте).
       - Нижняя дуга: `▼ BRK` (красная подсветка при тормозе/заднем ходе).
     - Подвижная круглая ручка (`.rrr-stick-knob`, ~`44%` диаметра базы), управляемая строго через `style.transform = \`translate3d(${dx}px, ${dy}px, 0)\`` в пределах `maxRadius` (`baseRadius * 0.56`).
   - Механика касания:
     - При `pointerdown` на зоне джойстика (если `stickPointerId === null`): `event.preventDefault()`, сохранить `stickPointerId = event.pointerId`, вызвать `try { zone.setPointerCapture(event.pointerId); } catch {}`, сразу пересчитать вектор `(nx, ny)` относительно геометрического центра `.rrr-stick-base` (`getBoundingClientRect()`, кэшируемого на время удержания или пересчитываемого при resize) и передать результат `mapJoystickVectorToDriveState(nx, ny, settings.autoGas)` в `input.setVirtualDriveState(...)`.
     - При `pointermove` с совпадающим `event.pointerId`: обновлять позицию ручки и `input.setVirtualDriveState(...)`.
     - При `pointerup` / `pointercancel` с совпадающим `event.pointerId`: обнулить `stickPointerId`, плавно вернуть ручку в центр `(0, 0)` и обновить `input.setVirtualDriveState(mapJoystickVectorToDriveState(0, 0, settings.autoGas))`.
   - При включённом `AUTO GAS` (`settings.autoGas === true`):
     - Во время активного заезда (когда `countdownTimer <= 0`, не пауза и не финиш) и при отпущенном стике автоматически подавать `{ accelerate: true, brake: false, turnLeft: false, turnRight: false }` (во время отсчёта `3-2-1` физика всё равно заблокирована, но после старта машина сразу уверенно рвёт вперёд).
3. **Правый блок 4 кнопок `A`, `B`, `C`, `D` в два ряда (Sega 2×2 Arcade Layout):**
   - Строго **2 ряда × 2 столбца** со Sega-эргономикой (правый столбец `B` / `D` смещён чуть вверх на `10–14px` относительно левого `A` / `C`, повторяя естественную дугу правого большого пальца):
     | Ряд | Левая кнопка | Правая кнопка |
     |---|---|---|
     | **Верхний ряд** | **`A`** — Ракета (`fireMissile`), красно-оранжевый акцент (`#ff5a2a`), мини-SVG иконка ракеты | **`B`** — Мина (`dropMine`), ало-янтарный акцент (`#f43f5e` / `#fb923c`), мини-SVG иконка шипастой мины |
     | **Нижний ряд** | **`C`** — Прыжок (`jump`), голубой акцент (`#38bdf8`), мини-SVG иконка пружины + стрелки вверх | **`D`** — Нитро (`useNitro`), золотисто-огненный акцент (`#ffd13b` / `#ff7b1a`), мини-SVG иконка пламени |
   - Габариты кнопок: круглые, `clamp(56px, 13.5vmin, 74px)` (не меньше `56×56px` на смартфонах!), зазор `clamp(10px, 2.4vmin, 16px)` между кнопками.
   - Содержимое каждой кнопки:
     - Мини-SVG иконка (встроенный inline SVG, zero external assets) в верхней части круга;
     - Крупная контрастная буква **`A` / `B` / `C` / `D`** по центру/снизу;
     - Компактный круглый/капсульный **бейдж счётчика зарядов** (`0..7`) в правом верхнем углу кнопки.
   - Интерактивность и мультитач:
     - Каждая кнопка отслеживает собственный `activePointerId: number | null` (поддерживается одновременное удержание стика + нажатие `A`/`B`/`C`/`D`, в том числе одновременное нажатие двух кнопок, например `C + D`).
     - Реакция **строго на `pointerdown`** (`event.preventDefault()`, вызов `input.triggerVirtualAction(action)`, добавление класса `.is-pressed`, опциональный короткий виброимпульс `navigator.vibrate?.(12)` в `try/catch`).
     - При `pointerup` / `pointercancel` / `pointerleave` (если capture снят) — снятие `.is-pressed` и сброс `activePointerId`. Никакого спама при удержании.
   - Живая синхронизация с HUD (`syncRaceState(sync: TouchHudSyncState)`):
     - Обновлять текст счётчиков зарядов и классы `.is-empty` (`count <= 0`), `.is-active` (подсветка `D` при `nitroActive`, подсветка `C` при `isAirborne`), и состояние кнопки звука только когда соответствующее значение **реально изменилось** (dirty-check без покадровых DOM-записей!).
4. **Служебная мини-панель мобильного управления (в гонке):**
   - Компактный ряд небольших ретро-кнопок (`height: 30–34px`, полупрозрачные в Landscape, непрозрачные в Portrait), размещённый вдали от основных пальцев (в Landscape — по нижнему центру экрана между стиком и блоком `A/B/C/D`; в Portrait — тонкая полоска сверху нижней панели геймпада):
     - **`AUTO GAS`** (подсвечен золотым/зелёным при `ON`, тёмный при `OFF`; состояние сохраняется в `localStorage` под ключом `rrr_touch_settings_v1` с безопасным `try/catch` и валидацией);
     - **`♪ NEXT`** — вызывает переключение на следующий MP3-трек (`audio.unlock(); audio.nextTrack()`);
     - **`🔊` / `🔇`** — вызывает `toggleSoundMute()`;
     - **`⏸`** — ставит/снимает паузу в одиночной гонке или открывает меню выхода `LEAVE ONLINE RACE?` в онлайн-гонке;
     - **`⛶`** — опциональная кнопка полноэкранного режима (добавляется только если `typeof document.documentElement.requestFullscreen === 'function'`, в `try/catch`).
5. **Две адаптивные раскладки (`Landscape` и `Portrait`):**
   - **Landscape (`orientation: landscape` или `aspect-ratio >= 1`):**
     - `#game-canvas` занимает максимум экрана (`16:9` по `100dvw`/`100dvh`).
     - Оверлей `#touch-controls` наложен поверх вьюпорта (`position: fixed; inset: 0; pointer-events: none; z-index: 12`), интерактивные блоки (`pointer-events: auto`) прижаты к нижним левому/правому углам с отступами `max(12px, env(safe-area-inset-left/right))` и `max(12px, env(safe-area-inset-bottom))`, полупрозрачны (`opacity: 0.82`, при касании `1.0`).
   - **Portrait (`orientation: portrait` и активен класс `rrr-touch-race` на `#app`):**
     - `#app` переключается в вертикальную flex/grid-компоновку: сверху (с учётом `env(safe-area-inset-top)`) размещается `#game-canvas` шириной `100vw` и высотой `calc(100vw * 9 / 16)`, а **в оставшемся пространстве под холстом** размещается панель виртуального Sega-геймпада (служебная мини-панель сверху, слева круглый джойстик, справа 2×2 кнопки `A/B/C/D`).
     - Таким образом в портретном режиме трасса **вообще не перекрывается** элементами управления, а на экранах меню (`Title`, `Garage`, `OnlineLobby` и т.д.) класс `rrr-touch-race` снят, поэтому холст аккуратно центрируется как обычно.
6. **Защита от «залипания» ввода:**
   - При вызове `hide()`, при выходе из экрана `Race`, открытии паузы/модалки, событиях `window.blur` и `document.visibilitychange` (`document.hidden === true`) — гарантированно сбрасывать все `pointerId`, возвращать ручку стика в `(0, 0)`, снимать классы `.is-pressed` и вызывать `input.clearVirtualControls()`.

### 3.4 Кликабельные оверлеи паузы / выхода из онлайна и чистота HUD на мобильных (`RaceHudRenderer.ts`, `main.ts`)
1. В `RaceHudRenderer.ts`:
   - Добавить опциональный параметр `isTouchActive = false` в `render(...)` (или внутри `options`). Когда `isTouchActive === true`:
     - **не рисовать** десктопную нижнюю полоску подсказок `ARROWS/WASD: DRIVE | SPC: MISSILE...` (`renderControlsHint`);
     - **не рисовать** нижнюю правую кнопку `AUDIO: ON [M]` (`renderMuteButton`), так как на мобильном там расположен блок кнопок `A/B/C/D`, а кнопка звука перенесена в служебную панель геймпада.
     - Тост названия трека `renderTrackToast` в тач-режиме поднять чуть выше или центрировать сверху (под комментатором / в безопасной зоне), чтобы он не перекрывался джойстиком.
   - Обновить `renderPauseOverlay(...)` (одиночный режим):
     - Добавить 2 чёткие стилизованные кнопки на Canvas с методами-геттерами `getPauseOverlayButtons(canvasWidth, canvasHeight)`:
       - **`RESUME`** (продолжает заезд, снимает паузу);
       - **`EXIT TO GARAGE`** (завершает текущий одиночный заезд без сохранения штрафа и возвращает в `Garage`).
     - Обновить подпись: кнопки работают и по клику/тапу, и клавишами `ESC/P`.
   - Обновить `renderOnlineLeaveOverlay(...)` (онлайн-режим):
     - Добавить 2 чёткие стилизованные кнопки на Canvas с методами-геттерами `getOnlineLeaveOverlayButtons(canvasWidth, canvasHeight)`:
       - **`RESUME`** (закрывает диалог, продолжает онлайн-заезд);
       - **`LEAVE TO GARAGE`** (отправляет `leave_room`, очищает комнату и возвращает в `Garage`).
2. В `src/main.ts`:
   - В `Race.update(...)`:
     - При `race.isPaused` (одиночка) обрабатывать клик/тап `input.getPointerClick()` по кнопкам `RESUME` и `EXIT TO GARAGE` (а также hover-курсор на десктопе).
     - При `onlineLeavePromptOpen` (онлайн) обрабатывать клик/тап `input.getPointerClick()` по кнопкам `RESUME` и `LEAVE TO GARAGE`.
     - В обычном (не тач) режиме по-прежнему обрабатывать клик по `muteRect`; при активном тач-оверлее не перехватывать ложный клик по скрытому `muteRect`.

---

## 4. Критерии приёмки (Definition of Done)

- [x] В `index.html` и `src/style.css` настроены `viewport-fit=cover`, `user-scalable=no`, `touch-action: none`, `-webkit-touch-callout: none`, `overscroll-behavior: none` и `100dvh`/`100dvw` без ломания ввода текста в `NicknameModal` и `OnlineLobby`.
- [x] В `src/core/InputManager.ts` реализована чистая функция `mapJoystickVectorToDriveState(nx, ny, autoGas)`, виртуальный слой ввода (`setVirtualDriveState`, `triggerVirtualAction`, `clearVirtualControls`) с объединением в `getControlState()` и переведены события указателя Canvas на `Pointer Events` (все меню нажимаются в 1 тап).
- [x] В `src/ui/TouchControlsOverlay.ts` реализован виртуальный Sega-геймпад:
  - слева — круглый джойстик с 8-позиционной разметкой (`▲ GAS`, `◄`, `►`, `▼ BRK`), плавной ручкой на `translate3d`, расширенной хит-зоной и `setPointerCapture`;
  - справа — 4 круглые кнопки **`A` (Ракета), `B` (Мина), `C` (Прыжок), `D` (Нитро)** в два ряда (2×2 со Sega-дугой), с SVG-иконками, живыми счётчиками зарядов и мгновенным срабатыванием по `pointerdown` без автоповтора;
  - работает честный одновременный мультитач (удержание джойстика + нажатие кнопок `A/B/C/D`);
  - работает служебная мини-панель (`AUTO GAS` с сохранением в `localStorage`, `♪ NEXT`, `AUDIO`, `PAUSE`, `FULLSCREEN` где доступно);
  - работает автоопределение touch-устройств + принудительный режим `?touch=1` и `?touch=0`.
- [x] Поддержаны обе ориентации экрана: в **Landscape** полупрозрачный геймпад закреплён по краям с `safe-area-inset`; в **Portrait** в гонке холст закреплён сверху, а геймпад выведен под ним без перекрытия трассы.
- [x] Оверлеи `PAUSED` и `LEAVE ONLINE RACE?` имеют рабочие кликабельные/тапабельные кнопки `RESUME` и `EXIT / LEAVE TO GARAGE`; при активном тач-режиме десктопные подсказки клавиш и нижняя кнопка Mute на Canvas скрываются.
- [x] `audio.unlock()` срабатывает по первому `pointerdown`/`touchstart` на мобильных устройствах.
- [x] При выходе с экрана `Race`, открытии паузы, `blur` и `visibilitychange` стик и кнопки гарантированно сбрасываются (ноль залипаний).
- [x] `src/physics/*` и `server/*` не изменены, `zero runtime dependencies` сохранён, нет `any`/`@ts-ignore`.
- [x] `npm run typecheck`, `npm run build`, `cd server && npm run typecheck && npm run build` и программный тест `mapJoystickVectorToDriveState` проходят без ошибок.

---

## 5. Проверка

1. **Компиляция и сборка (PowerShell):**
   ```powershell
   npm run typecheck
   npm run build
   cd server; npm run typecheck; npm run build; cd ..
   ```
2. **Автоматическая проверка чистой логики джойстика (через `.\server\node_modules\.bin\tsx.cmd`):**
   - Проверить все 8 направлений + центр + границу тормоза `ny = 0.42` + режим `autoGas = true/false` + защиту от `NaN` в `mapJoystickVectorToDriveState(nx, ny, autoGas)`:
     - `(0, 0, false)` → `{ accelerate: false, brake: false, turnLeft: false, turnRight: false }`
     - `(0, 0, true)` → `{ accelerate: true, brake: false, turnLeft: false, turnRight: false }`
     - `(0, -1, false)` → `{ accelerate: true, brake: false, turnLeft: false, turnRight: false }`
     - `(-1, 0, false)` → `{ accelerate: true, brake: false, turnLeft: true, turnRight: false }` *(газ не срывается при крутом повороте влево!)*
     - `(1, 0, false)` → `{ accelerate: true, brake: false, turnLeft: false, turnRight: true }` *(газ не срывается при крутом повороте вправо!)*
     - `(0, 0.8, true)` → `{ accelerate: false, brake: true, turnLeft: false, turnRight: false }` *(тормоз перекрывает `autoGas`!)*
     - `(-0.6, 0.8, false)` → `{ accelerate: false, brake: true, turnLeft: true, turnRight: false }` *(руление работает при торможении/заднем ходе!)*
     - `(NaN, Infinity, false)` → безопасная нейтраль без исключений.
3. **Визуальная и функциональная проверка в браузере (`npm run dev`):**
   - **Desktop без параметров (`http://localhost:5173/`):** убедиться, что сенсорный оверлей **не отображается**, клавиатура (`Arrows/WASD`, `Space/Shift/E/Q`, `Esc/P`, `M`, `N`, `F3`) и мышь работают идентично предыдущей версии.
   - **Desktop с `?touch=1` (`http://localhost:5173/?touch=1`) и Chrome DevTools Device Mode (iPhone 14 Pro / Pixel 7, Landscape и Portrait):**
     - Пройти весь цикл на тапах без клавиатуры: `Title → SelectHero / Continue → Garage (покупка/выбор) → Race → Pause (RESUME / EXIT TO GARAGE) → Race → Finish → RaceResults → Garage`.
     - В **Landscape**: проверить круглый джойстик слева, 2 ряда кнопок `A/B/C/D` справа (визуально чёткие, не перекрывают центр трассы), плавный поворот без потери газа, тормоз при оттягивании вниз, срабатывание `A` (ракета), `B` (мина), `C` (прыжок), `D` (нитро) и обновление счётчиков на кнопках; проверить `AUTO GAS`, `♪ NEXT`, `AUDIO`, `PAUSE`.
     - В **Portrait**: убедиться, что в гонке `<canvas>` находится сверху, а виртуальный Sega-геймпад аккуратно размещён под ним без перекрытия дороги.
     - Проверить онлайн-режим (в комнате с ботами): тач-управление, Client-Side Prediction и диалог `LEAVE ONLINE RACE?` по кнопке `⏸`.


---

## Отчёт о выполнении

### Созданные и изменённые файлы
- `index.html` — обновлён `<meta name="viewport">` (`maximum-scale=1.0`, `user-scalable=no`, `viewport-fit=cover`).
- `src/types/game.ts` — добавлены DOM-free контракты `VirtualDriveInput`, `VirtualActionKey`, `TouchControlsSettings`, `TouchHudSyncState` (реэкспортируются через `src/types/index.ts`).
- `src/core/InputManager.ts` — добавлены чистая функция `mapJoystickVectorToDriveState(nx, ny, autoGas)`, виртуальный слой ввода (`setVirtualDriveState`, `triggerVirtualAction`, `clearVirtualControls`, объединение по `OR` в `getControlState()`), перевод указателя Canvas на `Pointer Events` (с fallback на `MouseEvent` и сбросом hover после тапа), а также коллбэки определения тача/клавиатуры на гибридных устройствах.
- `src/ui/TouchControlsOverlay.ts` *(новый)* — DOM/CSS-оверлей виртуального Sega-геймпада (автоопределение + `?touch=1`/`?touch=0`, круглый джойстик с `setPointerCapture` и `translate3d`, 4 круглые кнопки `A/B/C/D` в 2 ряда со Sega-дугой, встроенными SVG-иконками и dirty-checked бейджами зарядов, служебная мини-панель `AUTO GAS` / `♪ NEXT` / `AUDIO` / `PAUSE` / `FULLSCREEN`, сохранение `rrr_touch_settings_v1` в `localStorage`, лёгкая вибрация `navigator.vibrate`, защита от залипаний на `blur`/`visibilitychange`/`hide`).
- `src/ui/RaceHudRenderer.ts` — добавлены опция `isTouchActive` (скрытие десктопных подсказок клавиш и нижней кнопки Mute, перенос тоста трека в верхнюю безопасную зону) и кликабельные кнопки `RESUME` / `EXIT TO GARAGE` и `RESUME` / `LEAVE TO GARAGE` с методами `getPauseOverlayButtons()` и `getOnlineLeaveOverlayButtons()`.
- `src/main.ts` — разблокировка `audio.unlock()` на `pointerdown`/`touchstart`, интеграция `TouchControlsOverlay` на экране `Race`, обработка кликов/тапов по кнопкам оверлеев паузы и выхода из онлайн-гонки, автосброс при уходе с экрана и `visibilitychange`.
- `src/style.css` — добавлены `100dvh`/`100dvw`, `overscroll-behavior: none`, `touch-action: none` на холсте (с сохранением `user-select: text` и `touch-action: manipulation` для инпутов), ретро-оформление Sega-джойстика, 2×2 блока `A/B/C/D`, служебной панели и адаптивные раскладки для `Landscape` (`safe-area-inset`) и `Portrait` (холст сверху, Sega-пад снизу без перекрытия трассы).

### Результаты верификации
- `npm run typecheck` — **OK (0 ошибок)**
- `npm run build` — **OK** (`dist/assets/index-*.js` + `dist/assets/index-*.css` собраны без предупреждений)
- `server`: `npm run typecheck` и `npm run build` — **OK** (`dist/index.js` собран без ошибок; файлы в `server/*` и `src/physics/*` не изменялись)
- Автотест `mapJoystickVectorToDriveState` через `.\server\node_modules\.bin\tsx.cmd` — **15/15 проверок пройдено** (центр с/без `autoGas`, все 8 направлений, боковые сектора с удержанием газа, граница тормоза `ny = 0.42` с приоритетом над `autoGas`, руление при торможении, нормализация при `r > 1`, защита от `NaN`/`Infinity`).
