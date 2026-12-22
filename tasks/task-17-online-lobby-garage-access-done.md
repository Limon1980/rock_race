# Задача 17: Бесшовный доступ в Гараж из Онлайн-лобби и комнаты

- **Статус:** `DONE`
- **Зависимости:** `task-15-ws-lobby-and-rooms-done.md`, `task-16-authoritative-race-sync-done.md`
- **Цель:** Дать игрокам прямой и понятный доступ к экрану Гаража (`GarageScreen`) прямо из экрана `OnlineLobby` — как на этапе входа в лобби (до создания/входа в комнату), так и **внутри активной комнаты в фазе ожидания (`waiting`) без выхода из неё**, с немедленной синхронизацией обновлённой машины, цвета, апгрейдов и боезапаса с сервером и комнатой.

---

## Контекст и архитектурные ограничения
- Сервер (`server/src/ws/WsServer.ts` и `server/src/rooms/Room.ts`) **уже поддерживает** команду `sync_loadout` (обновляет `heroId`, `activeCar`, `carColor` и перечитывает свежий `PlayerProfile` из БД) и повторно подгружает профили всех участников из БД при `start_race`. Изменения на сервере не требуются.
- Важно сохранить порядок синхронизации при возврате из Гаража в комнату: сначала гарантированно завершить `PUT /api/profile` (`profileSync.syncProfileNow(state.profile)`), и только затем отправить `sync_loadout` по WebSocket — чтобы `WsServer` прочитал из MySQL уже актуальные покупки/апгрейды.
- Соблюдать строгий TypeScript (без `any`, `@ts-ignore`, `@ts-nocheck`) и инвариант **zero runtime dependencies**.

---

## Затрагиваемые модули и файлы
- `src/ui/OnlineLobbyScreen.ts` — кнопки входа в Гараж в обоих режимах (вне комнаты и внутри комнаты в фазе `waiting`), снятие `READY` у гостя при уходе в Гараж, метод явной повторной синхронизации лоадаута `syncCurrentLoadout(state)`.
- `src/ui/GarageScreen.ts` — режим возврата в онлайн-лобби (`onlineLobbyReturnMode`: `{ roomCode: string | null } | null`), адаптация главной кнопки действий (`RETURN TO ROOM XXXX` / `BACK TO LOBBY`) и навигации (`Escape`, кнопка возврата в шапке).
- `src/main.ts` — связывание переходов `OnlineLobby ↔ Garage`, немедленная синхронизация профиля (`profileSync.syncProfileNow`) с последующим `onlineLobbyScreen.syncCurrentLoadout(state)` при возврате, корректный сброс режима при старте гонки (`race_start`) или выходе в меню.

---

## Функциональные требования

### 1. Вход в Гараж с экрана `OnlineLobby` (вне комнаты)
- В `OnlineLobbyScreen.renderEntryMode(...)` заменить простую текстовую строку `PILOT | RIDE` на компактную информационную панель текущего болида (например, в области `x = 108, y = 84, w = 744, h = 64`), отображающую:
  - позывной пилота (`state.auth?.nickname ?? hero.name`),
  - текущую машину и цвет (`RIDE: <CAR NAME> (<COLOR>)` + цветовой квадрат палитры),
  - текущий баланс денег (`$<MONEY>`),
  - заметную интерактивную кнопку **`GARAGE`** (или `OPEN GARAGE`, справа внутри панели).
- Клик по кнопке `GARAGE` вызывает новый коллбэк `callbacks.onOpenGarage?.(null)` (параметр `roomCode = null` означает, что игрок вне комнаты).
- Кнопка доступна даже если WebSocket ещё подключается или находится в ошибке (игрок может зайти в гараж в любой момент).

### 2. Вход в Гараж из активной комнаты (фаза `waiting`)
- В `OnlineLobbyScreen.renderRoomMode(...)` в нижней панели действий (`y = 454, h = 52`) разместить 3 аккуратно выровненные кнопки по горизонтали:
  1. **`GARAGE`** (слева, ширина ~`190px`) — активна только в фазе `room.phase === 'waiting'`; в фазах `countdown`/`finished` отображается в состоянии `'disabled'` (клик игнорируется).
  2. Основная кнопка **`START RACE >>` / `WAITING FOR READY...` / `READY!` / `CANCEL READY` / `RETURN TO LOBBY`** (по центру, ширина ~`270px`).
  3. **`LEAVE ROOM`** (справа, ширина ~`190px`).
- При клике на `GARAGE` внутри комнаты (`room.phase === 'waiting'`):
  - **Не отправлять `leave_room`** и не очищать `this.room` — слот игрока и WS-соединение полностью сохраняются.
  - Если текущий игрок является **гостем** (`localPlayerId !== room.hostPlayerId`) и его слот имеет `ready === true`, отправить `{ type: 'set_ready', ready: false }`, чтобы хост не запустил гонку, пока гость меняет машину или покупает апгрейды.
  - Вызвать `callbacks.onOpenGarage?.(this.room.code)`.
- Обработка `hover` и курсора (`pointer`) для обеих кнопок `GARAGE` должна работать консистентно с остальными кнопками `OnlineLobbyScreen`.

### 3. Режим возврата в `GarageScreen`
- Добавить в `GarageScreen`:
  - Публичный тип/метод конфигурации режима возврата, например:
    ```ts
    export interface GarageLobbyReturnContext {
      roomCode: string | null; // null = возврат в экран входа OnlineLobby, string = возврат в комнату XXXX
    }
    ```
    и метод `public setOnlineLobbyContext(context: GarageLobbyReturnContext | null): void`.
  - Новый опциональный коллбэк в `GarageScreenCallbacks`: `onReturnToOnlineLobby?: () => void`.
- Поведение `GarageScreen`, когда `onlineLobbyContext !== null`:
  - В правой нижней зоне блока старта (`x = 626..936, y = 242..302`, где в обычном режиме находятся `START RACE` и `ONLINE RACE`) вместо двух кнопок отображается одна широкая заметная кнопка возврата (`w = 310, h = 60`):
    - если `roomCode` задан: **`RETURN TO ROOM ${roomCode}`** (подзаголовок: `SYNC RIDE & GO BACK`);
    - если `roomCode === null`: **`BACK TO LOBBY`** (подзаголовок: `ONLINE RACE LOBBY`).
  - Клик по этой кнопке (или активация с клавиатуры `Enter`/`Space` при фокусе на ней) вызывает `callbacks.onReturnToOnlineLobby?.()`.
  - Клавиша `Escape` и кнопка в правом верхнем углу (вместо `MENU` показывать `LOBBY`) также вызывают `callbacks.onReturnToOnlineLobby?.()`, чтобы игрок не вылетал случайно на `Title` с «зависшим» слотом в комнате.
  - Кнопки выбора/покупки машины, цвета, всех 4 апгрейдов, всех 4 типов боезапаса, `TOP RACERS` и `MUTE` работают штатно и сразу сохраняют изменения в `localStorage` + `profileSync`.
  - В сетке клавиатурного фокуса `getFocusGrid()` строка `0` не должна содержать «мёртвых» элементов `start_race` / `online_race`, когда активен режим возврата в лобби (вместо них — один фокусный элемент `return_to_lobby`, по умолчанию в фокусе при входе).
  - При `onlineLobbyContext === null` поведение и внешний вид `GarageScreen` остаются на 100% прежними.

### 4. Синхронизация и граничные случаи в `src/main.ts` и `OnlineLobbyScreen.ts`
- Добавить в `OnlineLobbyScreen` публичный метод:
  ```ts
  public syncCurrentLoadout(state: GameState): void
  ```
  который при наличии `this.room !== null` и `this.wsClient.isAuthenticated()` немедленно отправляет `{ type: 'sync_loadout', heroId, activeCar, carColor }` с актуальными данными `state.profile` и обновляет `this.loadoutSyncedForRoom = this.room.code`.
- В `src/main.ts`:
  - В `onlineLobbyScreen` реализовать `onOpenGarage: (roomCode) => { garageScreen.setOnlineLobbyContext({ roomCode }); stateMachine.transitionTo('Garage'); }`.
  - В `garageScreen` реализовать `onReturnToOnlineLobby`:
    1. Сбросить `garageScreen.setOnlineLobbyContext(null)`.
    2. Перейти на `'OnlineLobby'` (`stateMachine.transitionTo('OnlineLobby')`).
    3. Вызвать `void profileSync.syncProfileNow(state.profile).finally(() => { onlineLobbyScreen.syncCurrentLoadout(state); });` — таким образом, даже если `PUT /api/profile` был в debounce (`400 мс`), он выполнится немедленно до WS-команды `sync_loadout`, а при временном сбое HTTP клиент всё равно обновит видимый кузов/цвет в комнате.
  - При переходе в `Garage` из любых других экранов (`Title` → `CONTINUE CAREER`, `SelectHero` → `Garage`, `RaceResults` → `BACK TO GARAGE`, `Victory` → `GARAGE`) гарантированно сбрасывать `garageScreen.setOnlineLobbyContext(null)`.
  - **Граничный случай — старт гонки, пока игрок в Гараже:** если игрок перешёл в `Garage` из комнаты и в этот момент хост (или сервер) прислал `race_start`, `onlineLobbyScreen` уже подписан на `wsClient.onMessage` и вызовет `onRaceStart(init)`. В обработчике `onRaceStart` в `src/main.ts` необходимо сбросить `garageScreen.setOnlineLobbyContext(null)` перед `stateMachine.transitionTo('Race')`.
  - **Граничный случай — `TOP RACERS` из Гаража в режиме лобби:** если игрок, находясь в Гараже из комнаты, открыл `Leaderboard` и нажал `BACK`, он должен вернуться обратно в `Garage` с сохранённым `onlineLobbyContext` (не сбрасывать контекст при выходе в `Leaderboard`).

---

## Критерии приёмки (Definition of Done)
- [x] На экране `OnlineLobby` (вне комнаты) отображается текущая машина, цвет, баланс `$` и рабочая кнопка `GARAGE`, открывающая `GarageScreen`.
- [x] Внутри комнаты (фаза `waiting`) в нижней панели есть кнопка `GARAGE`; клик по ней открывает `GarageScreen` без отправки `leave_room` и без потери слота/хоста.
- [x] Если гость был `READY` и нажал `GARAGE`, его статус в комнате автоматически переходит в `NOT READY`.
- [x] В `GarageScreen`, открытом из лобби, отображается кнопка `BACK TO LOBBY` (вне комнаты) или `RETURN TO ROOM XXXX` (внутри комнаты); `Escape` и верхняя кнопка `LOBBY` также возвращают в `OnlineLobby`.
- [x] После покупки машины/цвета/апгрейда/боезапаса в Гараже и возврата в комнату обновлённые машина и цвет мгновенно отображаются в карточке слота у всех участников комнаты, а при старте гонки сервер применяет новые характеристики (статы и боезапас).
- [x] Обычный путь карьеры (`Title → Garage → START RACE / ONLINE RACE`) и переход `RaceResults → BACK TO GARAGE` работают без регрессий.
- [x] Проходят проверки `npm run typecheck` и `npm run build` без ошибок и предупреждений TypeScript.

---

## Команды проверки
```powershell
npm run typecheck
npm run build
```

### Сценарий ручной проверки
1. Запустить сервер (`cd server; npm run dev`) и клиент (`npm run dev`).
2. На титульном экране нажать `ONLINE RACE` → убедиться, что на экране входа видна панель с текущей машиной, балансом `$` и кнопкой `GARAGE`.
3. Нажать `GARAGE` → сменить цвет или купить апгрейд → нажать `BACK TO LOBBY` → убедиться, что в панели лобби отображаются обновлённые цвет/машина и баланс.
4. Нажать `CREATE ROOM` → внутри комнаты нажать `GARAGE` → убедиться, что в Гараже отображается кнопка `RETURN TO ROOM XXXX`.
5. Сменить цвет/машину (или купить апгрейд) → нажать `RETURN TO ROOM XXXX` → убедиться, что вы остались в той же комнате с тем же кодом и правами хоста, а карточка слота обновилась.
6. (С двумя вкладками) Подключить второго игрока по коду, нажать `READY!`, затем у второго игрока нажать `GARAGE` → в первой вкладке статус второго игрока должен стать `NOT READY`; после возврата второго игрока с новым цветом первая вкладка сразу видит новый цвет, а после `READY!` и `START RACE` в гонке едет выбранная машина.

---

## Отчёт о выполнении

### Изменённые файлы
- `src/ui/OnlineLobbyScreen.ts`:
  - Добавлен коллбэк `onOpenGarage?: (roomCode: string | null) => void` и публичный метод `syncCurrentLoadout(state)`.
  - В `renderEntryMode` текстовая строка заменена на информационную панель (`x = 108, y = 84, w = 744, h = 64`) с позывным пилота, цветовым квадратом и названием машины, балансом `$` и кнопкой `GARAGE` (активна при любом статусе WS).
  - В `renderRoomMode` нижняя панель перестроена под 3 кнопки (`GARAGE` | основное действие | `LEAVE ROOM`); кнопка `GARAGE` активна только в фазе `waiting`, сохраняет слот/WS без `leave_room` и снимает `READY` у гостя через `set_ready: false`.
- `src/ui/GarageScreen.ts`:
  - Добавлены тип `GarageLobbyReturnContext`, метод `setOnlineLobbyContext(context)` и коллбэк `onReturnToOnlineLobby`.
  - В режиме возврата в онлайн-лобби вместо `START RACE` + `ONLINE` рендерится широкая кнопка `RETURN TO ROOM XXXX` / `BACK TO LOBBY` (`w = 310, h = 60`), верхняя кнопка `MENU` переключается на `LOBBY`, `Escape` и `LOBBY` возвращают в `OnlineLobby`, а сетка клавиатурного фокуса `getFocusGrid()` адаптирована без «мёртвых» элементов.
- `src/main.ts`:
  - Связаны переходы `OnlineLobby ↔ Garage` с сохранением контекста комнаты и немедленной последовательной синхронизацией `profileSync.syncProfileNow(state.profile).finally(() => onlineLobbyScreen.syncCurrentLoadout(state))`.
  - Обеспечен сброс `onlineLobbyContext` при входе в `Garage` из других экранов и при внезапном `race_start`, при этом переход `Garage → Leaderboard → Garage` сохраняет контекст лобби.

### Верификация
- `npm run typecheck` (`tsc --noEmit`) — успешно, код `0`.
- `npm run build` (`tsc --noEmit && vite build`) — успешно, код `0` (собран бандл `dist/assets/index-DOC6CtsP.js`, 310.41 kB).
