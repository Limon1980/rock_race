# Task 15: WebSocket-сервер комнат, лобби (`ONLINE RACE`) и приглашения `?room=`

- **Статус:** `DONE`
- **Зависимости:** `task-13-backend-setup-and-mysql-done.md` (`DONE`), `task-14-player-auth-and-leaderboard-ui-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md` (разделы 1, 2, 7.4, 7.5), `docs/AGENTS.md`

---

## Цель

Реализовать WebSocket-сервер и менеджер игровых комнат (до 4 живых игроков с автозаполнением оставшихся слотов `BotAI` при старте), а также клиентский экран **`OnlineLobby` (`ONLINE RACE`)** с созданием комнаты, коротким кодом вида `R7K2`, копируемой ссылкой-приглашением `?room=R7K2`, выбором планеты/трассы хостом, статусами готовности `READY` и автоматической очисткой пустых комнат.

> **Граница задачи:** В `task-15` реализуется полный цикл лобби вплоть до валидации `start_race`, формирования ростера из 4 машин (игроки + боты) и рассылки `race_start`. Непосредственная 60 Гц серверная симуляция физики, обмен `input`/`race_snapshot` и запись результатов онлайн-гонки в БД выполняются в `task-16`.

---

## Затрагиваемые модули и файлы

### Серверная часть (`/server/`)
- `server/package.json` — добавить `ws` в `dependencies` и `@types/ws` в `devDependencies` (если не добавлены в `task-13`).
- `server/src/rooms/Room.ts` *(новый)* — модель комнаты:
  - 4 слота (живые игроки + метаданные их героя/машины/цвета из БД + `ready` + `connected`);
  - фазы `'waiting' | 'countdown' | 'racing' | 'finished'`;
  - выбор `planetIndex` (`0..3`) и `trackIndex` (`0..3`) хостом (валидация по `TRACK_CATALOG` из `../src/tracks/trackCatalog.ts`);
  - генерация `RoomSnapshot` и сборка стартового ростера из 4 участников (дозаполнение свободных слотов ботами с уникальными классами/цветами/героями) для `OnlineRaceInit`;
  - перенос прав хоста при выходе текущего хоста.
- `server/src/rooms/RoomManager.ts` *(новый)* — реестр активных комнат (`Map<string, Room>`):
  - генерация уникальных 4-символьных кодов из однозначного алфавита `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (без `0/O`, `1/I`);
  - жёсткий лимит `MAX_ROOMS = 50`;
  - маппинг `playerId -> roomCode` (один игрок не может одновременно сидеть в двух комнатах; при переподключении того же `playerId` старый сокет корректно заменяется);
  - немедленная очистка пустых комнат в фазе `'waiting'` и периодический сборщик мусора (каждые `30 сек`) для комнат, простаивающих `> 30 мин`;
  - метод `getActiveRoomCount()` (передавать в `GET /api/health` вместо `0`) и `shutdown()` для graceful shutdown.
- `server/src/ws/WsServer.ts` *(новый)* — WebSocket-сервер (`new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 })`):
  - строгий парсинг и валидация входящих `ClientWsMessage` (без `any`, защита от некорректного JSON и флуда `> 60 msg/sec`);
  - аутентификация по `auth { token }` через `PlayerRepository.findByToken(token)` с таймаутом авторизации `10 сек`;
  - heartbeat `ping`/`pong` каждые `25 сек` для принудительного закрытия зависших соединений;
  - обработка `create_room`, `join_room`, `leave_room`, `set_ready`, `select_track`, `sync_loadout`, `start_race`, `return_to_lobby`, `ping`;
  - коллбэк/хук `onRaceStartRequested(room)` для чистого подключения `RoomRaceEngine` в `task-16`.
- `server/src/index.ts` — подключить `RoomManager` и `WsServer` к существующему `http.Server`, передавать `roomManager.getActiveRoomCount()` в `/api/health`, корректно останавливать `WsServer` и `RoomManager` при `SIGINT`/`SIGTERM`.

### Клиентская часть (`src/`)
- `src/net/WsClient.ts` *(новый)* — типизированный браузерный WebSocket-клиент:
  - формирование URL относительно `window.location.href` (`new URL('./ws', window.location.href)`, замена `http:` → `ws:`, `https:` → `wss:`);
  - автоматическая отправка `{ type: 'auth', token }` сразу после `onopen`;
  - методы `connect(token)`, `disconnect()`, `send(msg: ClientWsMessage)`, подписка на `ServerWsMessage` и изменение статуса подключения (`'disconnected' | 'connecting' | 'authenticated' | 'error'`);
  - измерение `pingMs` через периодический `ping`/`pong`.
- `src/ui/OnlineLobbyScreen.ts` *(новый)* — экран `'OnlineLobby'` (Canvas 2D + минимальный DOM-оверлей для ввода 4-символьного кода комнаты и копирования ссылки):
  - **Режим входа (вне комнаты):** кнопки `CREATE ROOM` и блок `JOIN BY CODE` (4-символьный ввод + кнопка `JOIN`) + `BACK`;
  - **Режим внутри комнаты:**
    - крупный бейдж `ROOM CODE: R7K2` + кнопка `COPY INVITE LINK` (копирует `https://.../rock_race/?room=R7K2` через `navigator.clipboard.writeText` с fallback и всплывающим подтверждением `LINK COPIED!`);
    - панель выбора трассы: для хоста — стрелки переключения Планеты (`CHEM VI` / `DRAKONIS` / `NHO` / `INFERNO`) и Трассы (`1..4`, показывается полное название из `TRACK_CATALOG`), для гостей — отображение выбранной хостом трассы;
    - 4 карточки слотов (`SLOT 1..4`): никнейм, класс машины, цвет, бейдж `HOST`, статус `READY` / `NOT READY` для людей и бейдж `AI BOT (AUTO-FILL)` для незанятых слотов;
    - кнопки снизу:
      - для гостей: `READY` / `CANCEL READY`;
      - для хоста: `START RACE` (активна, когда все гости `ready`; разрешается старт даже с 1 живым игроком + 3 ботами для удобного тестирования);
      - `LEAVE ROOM` (и очистка `?room=` из `window.history.replaceState`).
- `src/ui/TitleScreen.ts` — добавить кнопку `ONLINE RACE` (доступна, если игрок авторизован; при офлайне открывает `NicknameModal` для входа).
- `src/ui/GarageScreen.ts` — добавить кнопку `ONLINE RACE` (чтобы игрок мог прокачать машину в гараже и сразу пойти в сетевой заезд на своей прокачанной машине!).
- `src/main.ts` — подключить `WsClient`, зарегистрировать `'OnlineLobby'` в `StateMachine`, поддержать автопереход по ссылке `?room=XXXX`:
  - при старте прочитать `new URLSearchParams(window.location.search).get('room')`;
  - если код валиден (4 символа), после успешного автологина или ввода никнейма автоматически открыть `OnlineLobby` и отправить `join_room`;
  - синхронизировать текущий лоадаут (`heroId`, `activeCar`, `carColor`) с сервером при входе в комнату (`sync_loadout`).

---

## Функциональные требования

### 1. Правила комнат и автозаполнения ботами (`Room.ts`)
1. При `create_room`:
   - создатель попадает в `slot 0`, становится `host` (`isHost = true`, `ready = true`);
   - по умолчанию выбирается планета/трасса из запроса или `(0, 0)` (`CHEM VI — Circuit 1`).
2. При `join_room`:
   - код нормализуется `.trim().toUpperCase()`;
   - если комнаты нет → `error { code: 'ROOM_NOT_FOUND' }`;
   - если `phase !== 'waiting'` → `error { code: 'ROOM_IN_RACE' }`;
   - если заняты все 4 слота живыми игроками → `error { code: 'ROOM_FULL' }`;
   - вошедший игрок занимает первый свободный слот (`ready = false`), всем участникам рассылается обновлённый `room_state`.
3. При `select_track(planetIndex, trackIndex)`:
   - разрешено только хосту и только в фазе `'waiting'`;
   - `planetIndex` и `trackIndex` клампятся в `0..3`;
   - всем участникам рассылается обновлённый `room_state` с актуальными `trackId` и `trackName`.
4. При `start_race`:
   - разрешено только хосту в фазе `'waiting'`;
   - проверка, что все подключённые не-хост игроки имеют `ready === true` (иначе `error { code: 'NOT_ALL_READY' }`);
   - формируется стартовый ростер из **ровно 4 машин**:
     - все живые игроки со своими `heroId`, `activeCar`, `carColor` и реальными статами из БД (`calculatePlayerCarStats(profile)`);
     - оставшиеся слоты до 4 автоматически заполняются `BotAI` (с уникальными именами `BOT-JAKE` / `BOT-TARQUIN` / `BOT-KATARINA` / `BOT-CYBERHAWK`, свободными классами и цветами);
   - комната переходит в фазу `'countdown'` (в `task-15` без запуска физического тика рассылается `race_start` с полным `OnlineRaceInit`, а на клиенте — если обработчик онлайн-гонки из `task-16` ещё не подключён — показывается статус-баннер `RACE READY — WAITING FOR SYNC ENGINE (TASK 16)` и кнопка `RETURN TO LOBBY`; в `task-16` вместо заглушки запускается реальная гонка).
5. При отключении сокета игрока:
   - в фазе `'waiting'`: слот освобождается, при выходе хоста права хоста переходят к следующему живому игроку; если живых игроков `0` — комната немедленно удаляется из `RoomManager`.
   - в фазе `'countdown'` / `'racing'`: игрок помечается `connected = false` (чтобы `task-16` мог продолжить гонку или заменить его управление на нейтральное/бота и уничтожить комнату, если все вышли).

### 2. Устойчивость и защита от утечек (`WsServer.ts`, `RoomManager.ts`)
1. Heartbeat `ws.ping()` каждые `25 сек`; если сокет не ответил `pong` к следующему циклу — `ws.terminate()`.
2. Rate limit на WS-сообщения: не более `60 msg/sec` на сокет (достаточно с запасом для `20–30 Гц` инпутов в `task-16`, но отсекает флуд).
3. Лимит размера WS-сообщения `maxPayload: 16 * 1024`.
4. Периодический janitor в `RoomManager` (интервал `30 сек`, с `.unref()` или очисткой в `shutdown()`): удаляет комнаты без активности `> 30 мин` и пустые комнаты.
5. При `SIGINT`/`SIGTERM`: очищаются все таймеры, всем подключённым WS-клиентам отправляется закрытие `1001` (`Server shutting down`), закрывается `WebSocketServer`.

### 3. Удобство ссылки-приглашения `?room=R7K2`
1. Кнопка `COPY INVITE LINK` формирует чистый URL:
   ```ts
   const url = new URL(window.location.href);
   url.searchParams.set('room', room.code);
   ```
   (работает корректно и на `https://n8robot.ru/rock_race/?room=R7K2`, и на `http://localhost:5173/?room=R7K2`).
2. При входе другого игрока по этой ссылке:
   - если у него уже есть сохранённый `token`, он автоматически логинится, подключается к WS и попадает в комнату `R7K2`;
   - если он зашёл впервые (нет `token`), сначала показывается `NicknameModal` с подсказкой `JOINING ROOM R7K2 — ENTER CALLSIGN`, а сразу после регистрации клиент автоматически входит в комнату `R7K2`!
3. При выходе из комнаты (`LEAVE ROOM`) параметр `?room=` удаляется из адресной строки через `window.history.replaceState`, чтобы повторное `F5` не пыталось снова зайти в закрытую комнату.

---

## Критерии приёмки (Definition of Done)

- [x] Сервер принимает WebSocket-подключения на `/ws`, авторизует клиента по `token`, поддерживает `ping/pong` heartbeat и rate limit.
- [x] Реализованы все команды лобби: `create_room`, `join_room`, `leave_room`, `set_ready`, `select_track`, `sync_loadout`, `start_race`, `return_to_lobby`.
- [x] Код комнаты состоит из 4 однозначных символов (`R7K2` и т.п.); при закрытии всех вкладок пустая комната немедленно удаляется (подтверждается `GET /api/health` → `rooms: 0`).
- [x] При выходе хоста роль хоста автоматически переходит следующему игроку в комнате.
- [x] На экранах `Title` и `Garage` доступна кнопка `ONLINE RACE`, ведущая в `OnlineLobby`.
- [x] В `OnlineLobby` можно создать комнату, скопировать ссылку `?room=XXXX`, открыть её во втором браузере/инкогнито, увидеть обоих игроков в реальном времени, переключить трассу/планету хостом, нажать `READY` и `START RACE` (с формированием 4 слотов, включая автозаполнение ботами).
- [x] Ввод кода комнаты в DOM-оверлее не конфликтует с хоткеями `InputManager`.
- [x] `npm run typecheck`, `npm run build`, а также `cd server && npm run typecheck && npm run build` проходят с кодом `0`.

---

## Команды проверки

```powershell
# Проверка клиента и сервера
npm run typecheck
npm run build
cd server
npm install
npm run typecheck
npm run build

# Запуск бэкенда + фронтенда
# Терминал 1 (server/):
$env:DB_DRIVER="memory"; npm run dev
# Терминал 2 (корень):
npm run dev
```

### Сценарий ручной проверки (2 вкладки браузера: обычная + Инкогнито)
1. Вкладка 1: войти под именем `HostPlayer`, нажать `ONLINE RACE` → `CREATE ROOM`. Скопировать ссылку `COPY INVITE LINK` (например, `http://localhost:5173/?room=R7K2`).
2. Вкладка 2 (Инкогнито): открыть скопированную ссылку → ввести имя `GuestPlayer` → убедиться, что вкладка автоматически подключилась к комнате `R7K2`.
3. Вкладка 1: сменить планету на `NHO` и трассу на `Cryo Chicane` → во вкладке 2 название трассы обновилось мгновенно.
4. Вкладка 1: попробовать нажать `START RACE`, пока гость не готов → кнопка недоступна / сервер возвращает `NOT_ALL_READY`.
5. Вкладка 2: нажать `READY` → во вкладке 1 загорелся статус `READY` и активировалась `START RACE`; слоты 3 и 4 показаны как `AI BOT`.
6. Вкладка 1: нажать `START RACE` → обе вкладки получили `race_start` с составом из 2 живых игроков и 2 ботов.
7. Закрыть обе вкладки → `GET http://127.0.0.1:3001/api/health` показывает `"rooms": 0`.

---

## Отчёт о выполнении

### Созданные и изменённые файлы
- **Сервер (`/server/`):**
  - `server/package.json` — добавлены `ws` и `@types/ws`.
  - `server/src/rooms/Room.ts` *(новый)* — модель комнаты на 4 слота, валидация трасс по `TRACK_CATALOG`, смена хоста, расчёт статов игроков через `calculatePlayerCarStats`, автозаполнение свободных слотов `BotAI` и сборка `OnlineRaceInit`.
  - `server/src/rooms/RoomManager.ts` *(новый)* — реестр комнат (`MAX_ROOMS = 50`), генератор 4-символьных кодов без `0/O` и `1/I`, маппинг `playerId -> roomCode`, немедленная очистка пустых комнат и janitor (интервал 30 с, TTL 30 мин).
  - `server/src/ws/WsServer.ts` *(новый)* — WebSocket-сервер `/ws` (`maxPayload: 16 KB`), авторизация по `token` (таймаут 10 с), heartbeat `ping/pong` (25 с), rate limit (`60 msg/sec`), строгий парсинг `ClientWsMessage`, хук `onRaceStartRequested` для `task-16`.
  - `server/src/index.ts` — интеграция `RoomManager` и `WsServer`, передача `getActiveRoomCount()` в `/api/health`, graceful shutdown WS-соединений и таймеров.
- **Клиент (`src/`):**
  - `src/net/WsClient.ts` *(новый)* — типизированный WS-клиент с относительным URL `./ws`, автоматическим `auth`, измерением `pingMs` и подписками на сообщения/статус.
  - `src/ui/OnlineLobbyScreen.ts` *(новый)* — экран `OnlineLobby` (режим входа с `CREATE ROOM` и DOM-инпутом `JOIN BY CODE`; режим комнаты с `ROOM CODE`, `COPY INVITE LINK`, выбором планеты/трассы хостом, 4 карточками слотов, `READY`/`START RACE`/`LEAVE ROOM` и заглушкой фазы `countdown` для `task-16`).
  - `src/style.css` — стили компактного DOM-оверлея ввода 4-символьного кода комнаты.
  - `src/ui/NicknameModal.ts` — поддержка кастомного заголовка (`JOINING ROOM XXXX — ENTER CALLSIGN`).
  - `src/ui/TitleScreen.ts` и `src/ui/GarageScreen.ts` — добавлена кнопка `ONLINE RACE`.
  - `src/main.ts` — подключение `WsClient`, регистрация `'OnlineLobby'`, автовход по `?room=XXXX` (как при автологине, так и сразу после ввода никнейма).

### Результаты проверок
- `npm run typecheck` — **OK** (код `0`).
- `npm run build` — **OK** (`dist/assets/index-*.js`, код `0`).
- `cd server && npm run typecheck && npm run build` — **OK** (`server/dist/index.js`, код `0`).
- Автоматический E2E smoke-тест на `DB_DRIVER=memory` подтвердил: создание комнаты (`NJEK`), вход второго игрока, смену трассы на `NHO — Cryo Chicane`, ошибку `NOT_ALL_READY` при неготовом госте, старт с 4 машинами (`2` игрока + `2` бота), `return_to_lobby`, перенос хоста при выходе, и обнуление счётчика `rooms: 0` в `/api/health` после закрытия сокетов.
