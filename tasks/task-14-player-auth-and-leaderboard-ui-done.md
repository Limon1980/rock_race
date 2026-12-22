# Task 14: Вход по никнейму, синхронизация профиля и таблица рейтинга (`Leaderboard`)

- **Статус:** `DONE`
- **Зависимости:** `task-13-backend-setup-and-mysql-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md` (разделы 2, 4, 5, 7.3, 7.4), `docs/GDD.md`

---

## Цель

Подключить фронтенд к HTTP API бэкенда: реализовать быстрый вход по никнейму (3–16 символов) с автологином через `token` в `localStorage`, автоматическую синхронизацию прогресса гаража и карьеры с сервером (с бесшовным офлайн-fallback на `localStorage`), а также новый экран **`Leaderboard` (`TOP RACERS`)**, доступный с титульного экрана и из гаража.

---

## Затрагиваемые модули и файлы

- `src/net/ApiClient.ts` *(новый)* — типизированный HTTP-клиент для `/api/*` на базе `fetch` с относительным базовым URL (`./api/`), таймаутом (`6000 мс`) и нормализацией ошибок (сетевые ошибки не роняют игру).
- `src/core/AuthStorage.ts` *(новый)* — валидируемое хранение `AuthSession` (`{ playerId, nickname, token }`) в `localStorage` под ключом `rrr_web_auth_v1` (`loadAuthSession`, `saveAuthSession`, `clearAuthSession`).
- `src/core/ProfileSync.ts` *(новый)* — оркестратор синхронизации `PlayerProfile`:
  - `bootstrapAuthAndProfile()` — автологин по `token` (`GET /api/auth/me`), гидратация `PlayerProfile` из БД + сохранение в `localStorage`, безопасный переход в `offline` при недоступности сервера;
  - `registerNickname(nickname, localProfile)` — вызов `POST /api/auth/register` с переносом существующего локального профиля, сохранение `AuthSession`;
  - `syncProfileNow(profile)` / `scheduleProfileSync(profile)` — отправка `PUT /api/profile` при покупках в гараже и завершении одиночных заездов (с защитой от параллельных гонок и откатом к локальному кэшу при офлайне).
- `src/core/InputManager.ts` — добавить защиту: игнорировать перехват клавиш и не вызывать `event.preventDefault()`, когда `document.activeElement` является `<input>`, `<textarea>` или `contentEditable` (чтобы ввод никнейма с пробелами, `M`, `W/A/S/D`, стрелками работал штатно!).
- `src/ui/NicknameModal.ts` *(новый)* — лёгкий стилизованный DOM-оверлей поверх Canvas (в 16-битной индустриальной палитре игры) для ввода никнейма при первом входе (или по кнопке смены/входа при офлайне):
  - поле ввода `3–16` символов, подсказка правил, отображение ошибок (`NICKNAME_TAKEN`, `INVALID_NICKNAME`, `SERVER OFFLINE`);
  - кнопки `ENTER RACE` (отправка на сервер) и `PLAY OFFLINE` (продолжить локально без сервера).
- `src/ui/LeaderboardScreen.ts` *(новый)* — новый Canvas 2D экран (`'Leaderboard'`) в стиле `RaceResultsScreen` / `GarageScreen`:
  - таблица **TOP 20 RACERS**: колонки `#`, `RACER`, `SCORE`, `WINS`, `KILLS`, `PLANET`;
  - яркая золотая подсветка строки текущего игрока;
  - если текущий игрок вне топ-20 (но авторизован), отображается закреплённая нижняя строка `YOUR RANK: #N ...`;
  - состояния загрузки (`LOADING...`), пустой таблицы и офлайн-ошибки (`SERVER UNAVAILABLE — RETRY`);
  - кнопки `REFRESH` и `BACK` (возврат на тот экран, откуда пришли — `Title` или `Garage`).
- `src/ui/TitleScreen.ts` — добавить кнопку `TOP RACERS` (навигация мышью и стрелками) и компактный бейдж текущего игрока сверху (`PILOT: <NICKNAME>` + зелёный `ONLINE` / серый `OFFLINE` индикатор; при офлайне без логина — кликабельная кнопка `SIGN IN`).
- `src/ui/GarageScreen.ts` — добавить кнопку `TOP RACERS` (например, в верхнем правом блоке рядом с `MENU`/`MUTE` или в верхней консоли, с поддержкой мыши и фокуса) и отображать никнейм игрока в шапке консоли.
- `src/style.css` — добавить стили ретро-оверлея `#ui-overlay` / `.rrr-modal` поверх `#game-canvas` (не нарушая центрирование и `16:9` пропорции холста).
- `src/main.ts` — подключить `ApiClient`, `ProfileSync`, `NicknameModal`, зарегистрировать экран `'Leaderboard'` в `StateMachine`, синхронизировать профиль после покупок в гараже, выбора героя, сброса карьеры и завершения одиночной гонки; при наличии `?room=XXXX` в URL запомнить код в памяти (для `task-15`) без ошибок.

> **Важно:** `src/physics/`, `src/tracks/`, `src/audio/`, `server/` в этой задаче **не менять** (если только в `server/` не обнаружится реальный баг совместимости).

---

## Функциональные требования

### 1. Сетевой клиент (`src/net/ApiClient.ts`)
1. Базовый URL формируется относительно текущего документа:
   ```ts
   const apiBase = new URL('./api/', window.location.href);
   ```
   Это гарантирует работу и на `http://localhost:5173/api/...` (через Vite proxy), и на `https://n8robot.ru/rock_race/api/...` (через Nginx).
2. Реализовать строго типизированные методы:
   - `register(nickname: string, initialProfile?: PlayerProfile): Promise<RegisterResponse>`
   - `getMe(token: string): Promise<MeResponse>`
   - `updateProfile(token: string, profile: PlayerProfile): Promise<UpdateProfileResponse>`
   - `getLeaderboard(limit = 20, token?: string): Promise<LeaderboardResponse>`
3. Использовать `AbortController` с таймаутом `6000 мс`.
4. Выбрасывать типизированный `ApiError` (`status: number`, `code: string`, `message: string`, `isNetworkError: boolean`), чтобы UI мог различать `409 NICKNAME_TAKEN`, `401 UNAUTHORIZED` и сетевую недоступность.

### 2. Хранение сессии и автологин (`AuthStorage.ts`, `ProfileSync.ts`)
1. При старте приложения (`src/main.ts`):
   - Загружается локальный профиль из `ProfileStorage` (как и раньше, игра стартует мгновенно без «зависания» на загрузке!).
   - Параллельно запускается `profileSync.bootstrap()`:
     - Если в `localStorage` (`rrr_web_auth_v1`) есть сохранённый `token`:
       - выполняется `GET /api/auth/me`;
       - при `200`: обновляется `state.auth`, синхронизируется `state.profile` (если серверный профиль валиден, применяем его и сохраняем локально; статус = `'online'`);
       - при `401`: невалидный `token` очищается из `localStorage`, открывается `NicknameModal`;
       - при сетевой ошибке: игра продолжает работать с локальным профилем, статус = `'offline'`.
     - Если токена в `localStorage` нет:
       - на экране `Title` открывается `NicknameModal` с предложением ввести никнейм (при этом игрок всегда может нажать `PLAY OFFLINE` и играть локально).
2. Синхронизация изменений профиля:
   - После каждой успешной транзакции в гараже (покупка/выбор машины, цвет, апгрейд, боезапас), выбора нового героя (`onConfirmHero`) и завершения одиночной гонки (`championship.finalizeRace`):
     - сначала синхронно вызывается `saveProfile(profile)` в `localStorage`;
     - затем (если игрок авторизован) вызывается `profileSync.scheduleSync(profile)` (debounce `~400 мс` для гаража и немедленно для финиша гонки), который отправляет `PUT /api/profile`.
   - Ошибки фонового `PUT /api/profile` не должны показывать всплывающих `alert()` и не должны прерывать игровой процесс — только обновлять статус синхронизации на `'offline'` до следующего успешного запроса.
   - При старте `NEW CAREER` сохраняется текущая учётная запись игрока (`playerId`, `nickname`, `token`), сбрасывается только игровой прогресс карьеры (при этом накопительный рейтинг `careerStats` в БД при желании можно либо сохранять, либо сбрасывать только прогресс текущей кампании: **правило Архитектора** — при `NEW CAREER` сбрасывать деньги, машины, апгрейды и `progress` текущей кампании, **но сохранять** `careerStats` (`totalScore`, `totalWins`, `totalKills`, `totalRaces`, `totalMoneyEarned`), чтобы игрок не терял заслуженное место в общем рейтинге!).

### 3. Безопасный текстовый ввод (`InputManager.ts` + `NicknameModal.ts`)
1. В `src/core/InputManager.ts` внутри `handleKeyDown` и `handleKeyUp`:
   - Проверять `isTextInputFocused()` (`const el = document.activeElement; return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);`).
   - Если текстовое поле в фокусе — немедленно делать `return` (не вызывать `event.preventDefault()`, не добавлять клавиши в `pressed` и `justPressedBuffer`).
2. `NicknameModal.ts`:
   - Рендерится в `<div id="ui-overlay">` поверх `#game-canvas` (создаётся программно внутри `#app`, не ломая `index.html`).
   - Визуал: тёмно-стальной блок `#16121a`, золотая/оранжевая рамка `#ff7b1a`, моноширинный шрифт `'Courier New'`, заголовок `ENTER RACER CALLSIGN`, инпут с `maxLength = 16`, автофокус, отправка по `Enter`, кнопка `PLAY`, кнопка `PLAY OFFLINE`.
   - Клиентская превалидация (`3–16` символов, regex `/^[A-Za-zА-Яа-яЁё0-9 _-]{3,16}$/`) до отправки на сервер.
   - При ответе `409 NICKNAME_TAKEN` показывает понятное сообщение: `THIS CALLSIGN IS ALREADY TAKEN — TRY ANOTHER!`.
   - При успехе: закрывается, воспроизводит `audio.playPurchase()`, обновляет бейдж пилота на `Title` и `Garage`.

### 4. Экран `LeaderboardScreen.ts` (`TOP RACERS`)
1. Регистрация в `StateMachine` под ключом `'Leaderboard'`.
2. Переход в `'Leaderboard'` доступен с двух экранов:
   - `TitleScreen` — кнопка `TOP RACERS` (ниже `CONTINUE CAREER` и `NEW CAREER`, аккуратно вписанная в `960×540` без наезда на нижнюю подсказку управления);
   - `GarageScreen` — кнопка `TOP RACERS` в верхней части интерфейса (убедиться, что она не перекрывает `PLANET`, `RACES RUN`, `MENU` и `MUTE`, и корректно работает с offscreen-кэшем `staticBgCanvas`!).
3. Запоминать `returnScreen: 'Title' | 'Garage'`, чтобы кнопка `BACK` (и клавиша `Escape`) возвращала игрока точно туда, откуда он открыл рейтинг.
4. Отрисовка таблицы (`960×540`, Canvas 2D):
   - Заголовок `GALACTIC LEADERBOARD — TOP 20 RACERS` и счётчик `TOTAL RACERS: N`.
   - Таблица на 20 строк (при компактной высоте строки `17–18 px` все 20 строк помещаются на одном экране без скролла, либо сделать аккуратный скролл колесом мыши / стрелками `Up/Down` на 10 видимых строк — **предпочтительно 10 видимых строк с прокруткой 1–10 / 11–20** через кнопки `PREV/NEXT` или стрелки/колесо, чтобы шрифт был крупным, чётким и в духе 16-битного аркадного экрана!).
   - Колонки: `#`, `PILOT`, `SCORE`, `WINS`, `KILLS`, `PLANET` (`CHEM VI`, `DRAKONIS`, `NHO`, `INFERNO`).
   - Медали/цвета для Топ-3 (`#1` золото, `#2` серебро, `#3` бронза).
   - Подсветка строки текущего игрока (по `playerId`), а если текущий игрок на месте `> 20` — отдельная закреплённая плашка `YOUR POSITION: #XX ...` под таблицей.
   - Кнопки `REFRESH` (повторный запрос `GET /api/leaderboard`) и `BACK` (`Escape` / клик).

---

## Критерии приёмки (Definition of Done)

- [x] `InputManager` корректно пропускает клавиши (`Space`, `Arrow*`, `KeyM`, `WASD`), когда фокус находится в `<input>` / `<textarea>`.
- [x] При первом запуске (без `token` в `localStorage`) показывается ретро-оверлей ввода никнейма; валидное имя регистрируется в БД через `POST /api/auth/register`, `token` сохраняется в `localStorage`.
- [x] При повторном открытии/перезагрузке страницы (`F5`) происходит автоматический вход через `GET /api/auth/me` без повторного запроса имени; профиль подтягивается с сервера.
- [x] Покупки в гараже и результаты одиночных гонок сохраняются в БД через `PUT /api/profile` и в `localStorage`.
- [x] При выключенном сервере игра не падает и не зависает: доступна кнопка `PLAY OFFLINE`, весь одиночный режим и гараж полностью работоспособны на `localStorage`.
- [x] `NEW CAREER` сохраняет учётную запись и накопительные `careerStats` (игрок не теряет рейтинг).
- [x] Экран `Leaderboard` открывается из `Title` и `Garage`, показывает топ-20 (`#`, `PILOT`, `SCORE`, `WINS`, `KILLS`, `PLANET`), подсвечивает текущего игрока, умеет обновляться (`REFRESH`) и возвращать на предыдущий экран (`BACK` / `Esc`).
- [x] `npm run typecheck` и `npm run build` проходят с кодом `0`, без `any` и без новых runtime-зависимостей в корневом `package.json`.

---

## Команды проверки

```powershell
# Терминал 1: запуск бэкенда (в режиме memory или mysql)
cd server
$env:DB_DRIVER="memory"; npm run dev

# Терминал 2: проверка и запуск фронтенда
npm run typecheck
npm run build
npm run dev
```

### Сценарий ручной проверки в браузере
1. Очистить `localStorage`, открыть `http://localhost:5173/`.
2. Увидеть окно ввода никнейма; попробовать ввести 2 символа → ошибка валидации; ввести `CyberPilot` (с клавишами `W`, `M`, `Space`) → ввод работает без срабатывания хоткеев игры; нажать `PLAY`.
3. Перезагрузить страницу (`F5`) → окно ввода имени не появляется, на `Title` виден бейдж `CyberPilot` (`ONLINE`).
4. Начать карьеру, проехать 1 гонку (или купить апгрейд), перезагрузить страницу → прогресс восстановился с сервера.
5. Открыть `TOP RACERS` с `Title` и из `Garage` → видна строка `CyberPilot` с подсветкой и актуальными `SCORE`/`WINS`/`KILLS`/`PLANET`.
6. Остановить бэкенд, перезагрузить страницу → игра стабильно работает в офлайн-режиме на `localStorage`, в `Leaderboard` отображается аккуратное сообщение о недоступности сервера.

---

## Отчёт о выполнении

### Созданные файлы
- `src/net/ApiClient.ts` — типизированный HTTP-клиент (`./api/`, `AbortController` с таймаутом `6000 мс`, класс `ApiError`, методы `register`, `getMe`, `updateProfile`, `getLeaderboard`).
- `src/core/AuthStorage.ts` — валидируемое хранение `AuthSession` в `localStorage` (`rrr_web_auth_v1`: `loadAuthSession`, `saveAuthSession`, `clearAuthSession`).
- `src/core/ProfileSync.ts` — оркестратор автологина (`bootstrapAuthAndProfile`), регистрации (`registerNickname`) и фоновой синхронизации (`scheduleProfileSync` с debounce `400 мс`, `syncProfileNow`) с защитой от параллельных гонок и отказоустойчивым переходом в `offline`.
- `src/ui/NicknameModal.ts` — ретро-оверлей ввода никнейма поверх Canvas (`#ui-overlay`), клиентская превалидация `3–16` символов, обработка `409 NICKNAME_TAKEN` / `400` / офлайн-ошибок, кнопки `PLAY` и `PLAY OFFLINE`.
- `src/ui/LeaderboardScreen.ts` — Canvas 2D экран `GALACTIC LEADERBOARD — TOP 20 RACERS` с постраничным выводом (1–10 / 11–20, стрелки/колесо/кнопки), подсветкой Топ-3 и текущего игрока, закреплённой строкой `YOUR POSITION` при месте `> 20`, состояниями загрузки/ошибки, кнопками `REFRESH` и `BACK [ESC]`.

### Изменённые файлы
- `src/core/InputManager.ts` — добавлена проверка `isTextInputFocused()` в `handleKeyDown`/`handleKeyUp` (не перехватывает клавиши и не вызывает `preventDefault()` в текстовых полях), добавлены `getWheelDelta()` и `clearAll()`.
- `src/style.css` — добавлены стили ретро-оверлея `.rrr-overlay` / `.rrr-modal` поверх `#game-canvas` без нарушения центрирования и пропорций `16:9`.
- `src/ui/TitleScreen.ts` — добавлены кнопка `TOP RACERS`, бейдж пилота (`PILOT: <NICKNAME>` + индикатор `ONLINE`/`OFFLINE`), кнопка `SIGN IN` при отсутствии сессии и защита от перехвата ввода при открытом модальном окне.
- `src/ui/GarageScreen.ts` — добавлена кнопка `TOP RACERS` в верхней консоли (поддержка мыши и клавиатурного фокуса, согласовано с `staticBgCanvas`) и отображение никнейма игрока в шапке консоли.
- `src/main.ts` — подключены `ApiClient`, `ProfileSync`, `NicknameModal`, зарегистрирован экран `'Leaderboard'`, настроена синхронизация профиля после покупок в гараже, выбора героя, сброса карьеры (с сохранением учётной записи и `careerStats`) и завершения одиночной гонки, добавлено чтение `?room=XXXX` для `task-15`.

### Верификация
- `npm run typecheck` (`tsc --noEmit`): `0` (без ошибок и предупреждений).
- `npm run build` (`tsc --noEmit && vite build`): `0` (собран бандл `dist/assets/index-0b_JAHr0.js`, `263.62 kB`).
