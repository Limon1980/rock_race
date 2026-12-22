# Task 13: Бэкенд `/server/`, HTTP API, MySQL 8.0, Nginx и `pm2`

- **Статус:** `DONE`
- **Зависимости:** `task-12-render-performance-and-stability-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md` (разделы 1, 2, 4, 6, 7), `docs/AGENTS.md`

---

## Цель

Поднять изолированную серверную часть проекта в `/server/` на **Node.js + TypeScript + встроенный `node:http` + `mysql2/promise`**, подключить её к существующему на `n8robot.ru` серверу **MySQL 8.0** (с `MemoryRepository` для автономной локальной отладки без MySQL), реализовать базовый REST API (`/api/health`, `/api/auth/register`, `/api/auth/me`, `/api/profile`, `/api/leaderboard`), добавить общие сетевые TypeScript-контракты в `src/types/multiplayer.ts`, настроить dev-прокси Vite и подготовить готовые конфиги для `pm2` и Nginx.

> **Важно:** Фронтенд (корневой `package.json`) сохраняет инвариант **zero runtime dependencies**. Все серверные пакеты (`mysql2`, `ws`, `dotenv`, `tsx`, `esbuild`, `@types/node`, `@types/ws`) устанавливаются **строго внутри `server/package.json`**.

---

## Затрагиваемые модули и файлы

### Общие типы и корневая конфигурация
- `src/types/multiplayer.ts` *(новый)* — общие сетевые интерфейсы (`AuthSession`, `LeaderboardEntry`, `LeaderboardResponse`, `RoomSnapshot`, `OnlineRaceInit`, `RaceSnapshot`, `OnlineRaceEvent`, `ClientWsMessage`, `ServerWsMessage` и т.д.) строго по `docs/ARCHITECTURE.md` (раздел 7.4). Без зависимостей от DOM и Node.
- `src/types/index.ts` — реэкспорт `export * from './multiplayer.ts';`.
- `src/types/game.ts` — добавить `'Leaderboard' | 'OnlineLobby'` в `GameScreenState` и опциональное поле `auth?: AuthSession | null` в `GameState` (или импортировать `AuthSession` из `./multiplayer.ts`).
- `vite.config.ts` — добавить `server.proxy` для `/api` → `http://127.0.0.1:3001` и `/ws` → `ws://127.0.0.1:3001` (`ws: true`).
- `.gitignore` — добавить `server/node_modules/`, `server/dist/`, `server/.env`.

### Серверная часть (`/server/`)
- `server/package.json` *(новый)* — `"type": "module"`, скрипты `dev`, `typecheck`, `build`, `start`.
- `server/tsconfig.json` *(новый)* — строгий TypeScript (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `lib: ["ES2022"]`, `types: ["node"]`, `moduleResolution: "Bundler"`, `allowImportingTsExtensions: true`, `noEmit: true`), без `DOM`!
- `server/.env.example` *(новый)* — шаблон всех переменных окружения (без реальных паролей).
- `server/sql/schema.sql` *(новый)* — DDL-скрипт для создания БД `rock_race`, таблиц `players` и `race_history` и индексов лидерборда (можно импортировать через phpMyAdmin).
- `server/ecosystem.config.cjs` *(новый)* — конфиг `pm2` (`rock-race-server`, `instances: 1`, `max_memory_restart: '300M'`, `kill_timeout: 5000`).
- `server/deploy/nginx-rock-race.conf` *(новый)* — готовый фрагмент `location`-блоков для `/etc/nginx/sites-enabled/n8n` (`/rock_race/api/` и `/rock_race/ws`).
- `server/README.md` *(новый)* — краткая инструкция создания БД/пользователя в MySQL (phpMyAdmin/CLI), настройки `.env`, сборки и запуска под `pm2` + проверки Docker-сети MySQL.
- `server/src/config.ts` *(новый)* — чтение и валидация `.env` (`PORT`, `HOST`, `DB_DRIVER`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `ALLOWED_ORIGIN`).
- `server/src/validation/profileValidation.ts` *(новый)* — валидация никнейма (`3..16` символов), токена (`64` hex-символа) и полная санитизация `PlayerProfile` (использует константы из `../src/core/GameData.ts` и правила ограничений, аналогичные `ProfileStorage.ts`, без обращений к `window`).
- `server/src/db/repository.ts` *(новый)* — интерфейс `PlayerRepository`, типы записей БД (`PlayerRecord`, `OnlineRaceRecordInput`).
- `server/src/db/MySqlRepository.ts` *(новый)* — реализация `PlayerRepository` на `mysql2/promise` (connection pool, параметризованные запросы, авто-создание таблиц `CREATE TABLE IF NOT EXISTS`, транзакционное сохранение результатов гонок).
- `server/src/db/MemoryRepository.ts` *(новый)* — лёгкая in-memory реализация `PlayerRepository` для автономной локальной разработки при `DB_DRIVER=memory`.
- `server/src/http/rateLimit.ts` *(новый)* — простой in-memory rate limiter по IP (`60 req/min` с периодической очисткой устаревших ключей).
- `server/src/http/jsonUtils.ts` *(новый)* — безопасное чтение JSON-тела запроса с жёстким лимитом `32 KB`, отправка JSON-ответов и обработка `Authorization: Bearer <token>`.
- `server/src/http/router.ts` *(новый)* — маршрутизация всех `/api/*` эндпоинтов с обработкой ошибок и CORS/OPTIONS.
- `server/src/index.ts` *(новый)* — запуск `http.Server`, инициализация `PlayerRepository`, graceful shutdown на `SIGINT`/`SIGTERM`.

---

## Функциональные требования

### 1. Общие типы (`src/types/multiplayer.ts`)
1. Вынести все интерфейсы из `docs/ARCHITECTURE.md` (раздел 7.4) в `src/types/multiplayer.ts` и реэкспортировать в `src/types/index.ts`.
2. Проверить, что `src/types/` не импортирует ничего из `src/core/`, `src/physics/`, `src/ui/` и не использует DOM-типы.
3. Добавить `'Leaderboard'` и `'OnlineLobby'` в `GameScreenState` (`src/types/game.ts`) — существующий код клиента не должен сломаться (проверить `npm run typecheck`).

### 2. Сборка и конфигурация `/server/`
1. Зависимости `server/package.json`:
   - `dependencies`: `mysql2`, `ws` (понадобится в `task-15`, можно сразу установить или добавить в `task-15` — предпочтительно установить `mysql2` и `dotenv` в `task-13`, а `ws`/`@types/ws` в `task-15`, либо сразу оба, если без неиспользуемых импортов).
   - `devDependencies`: `typescript`, `@types/node`, `tsx`, `esbuild`.
2. Скрипты в `server/package.json`:
   - `"dev": "tsx watch src/index.ts"`
   - `"typecheck": "tsc -p tsconfig.json --noEmit"`
   - `"build": "tsc -p tsconfig.json --noEmit && esbuild src/index.ts --bundle --platform=node --format=esm --target=node20 --packages=external --outfile=dist/index.js"`
   - `"start": "node dist/index.js"`
3. В `server/src/config.ts`:
   - Поддержка `DB_DRIVER = 'mysql' | 'memory'` (по умолчанию `'mysql'`).
   - `HOST` по умолчанию `'127.0.0.1'`, `PORT` по умолчанию `3001`.
   - При `DB_DRIVER === 'mysql'` требовать заполнения `DB_HOST`, `DB_USER`, `DB_NAME` (пароль может быть пустым только в dev, но логировать предупреждение; никаких захардкоженных паролей!).

### 3. База данных MySQL и `PlayerRepository`
1. `server/sql/schema.sql` должен точно соответствовать DDL из `docs/ARCHITECTURE.md` (раздел 7.2):
   - таблица `players` с `UNIQUE KEY uq_players_nickname (nickname)`, `UNIQUE KEY uq_players_token (token)` и композитным индексом `idx_players_leaderboard (total_score DESC, total_wins DESC, total_kills DESC, id ASC)`;
   - таблица `race_history` с `FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE`.
2. `MySqlRepository`:
   - Использовать `mysql.createPool({ host, port, user, password, database, waitForConnections: true, connectionLimit: 10, charset: 'utf8mb4' })`.
   - При `init()` проверять соединение (`SELECT 1`) и выполнять идемпотентные `CREATE TABLE IF NOT EXISTS` для `players` и `race_history`.
   - Все SQL-запросы строго параметризованные (`?`), без конкатенации пользовательских строк.
   - Корректно обрабатывать `JSON`-колонки `owned_cars_json`, `upgrades_json`, `ammo_json` (`mysql2` может вернуть уже распарсенный объект или строку — обрабатывать оба варианта через `unknown` + валидатор).
   - Метод `createPlayer(nickname, token, initialProfile)` ловит MySQL-ошибку дубликата `ER_DUP_ENTRY` (`code === 'ER_DUP_ENTRY'`) и бросает типизированную ошибку `NicknameTakenError`.
   - Метод `getLeaderboard(limit, currentPlayerId?)` возвращает:
     - `entries`: топ `limit` (ограничить `1..50`, по умолчанию `20`), отсортированный по `total_score DESC, total_wins DESC, total_kills DESC, id ASC`, с вычисленным `rank = 1..N` и `planetName` по `planet_index`;
     - `currentPlayer`: строку с глобальным `rank` текущего игрока (через `COUNT(*) + 1` записей строго выше по тому же правилу сортировки), если передан `currentPlayerId`;
     - `totalPlayers`: общее число записей в `players`.
   - Метод `recordOnlineRaceResults(...)` (подготовить контракт и транзакционную реализацию уже в репозитории для использования в `task-16`): в рамках одной транзакции обновляет `money`, `total_score`, `total_money_earned`, `total_races`, `total_wins`, `total_kills` у каждого участника-человека и вставляет строки в `race_history`.
   - Метод `close()` корректно завершает пул (`await pool.end()`).
3. `MemoryRepository`:
   - Полностью повторяет поведение `MySqlRepository` в оперативной памяти (включая регистронезависимую уникальность `nickname.toLowerCase()`, сортировку лидерборда и `recordOnlineRaceResults`), чтобы можно было локально тестировать весь стек без установленного MySQL.

### 4. HTTP REST API (`/api/*`)
1. `GET /api/health`:
   - Проверяет `await repo.ping()`.
   - Возвращает `200`: `{ ok: true, db: config.dbDriver, rooms: 0, uptimeSec: Math.floor(process.uptime()) }` (или `503` при ошибке БД).
2. `POST /api/auth/register`:
   - Валидирует `nickname`: `trim()`, длина `3..16`, допустимы латиница, кириллица, цифры, пробел, `_`, `-` (`/^[A-Za-zА-Яа-яЁё0-9 _-]{3,16}$/`), без двойных пробелов.
   - Генерирует криптостойкий `token = crypto.randomBytes(32).toString('hex')` (`64` hex-символа).
   - Если передан `initialProfile`, санитизирует его через `sanitizePlayerProfile(initialProfile)` (с защитой от накрутки: при регистрации с нуля разрешать перенос валидного профиля, но с клампингом полей в разумные пределы).
   - Ответ `201`: `{ playerId, nickname, token, profile }`.
   - При занятом имени: `409` `{ error: 'NICKNAME_TAKEN', message: 'Это имя уже занято' }`.
   - При невалидном имени: `400` `{ error: 'INVALID_NICKNAME', message: '...' }`.
3. `GET /api/auth/me`:
   - Требует `Authorization: Bearer <token>`.
   - При отсутствии/невалидности токена: `401` `{ error: 'UNAUTHORIZED', message: 'Invalid or missing token' }`.
   - Ответ `200`: `{ playerId, nickname, profile, rank }`.
4. `PUT /api/profile`:
   - Требует `Authorization: Bearer <token>`.
   - Валидирует и санитизирует `{ profile }` (гарантирует наличие `'dirt_devil'` в `ownedCars`, `planetIndex` в `0..3`, `racesRun` в `0..4`, уровни апгрейдов `1..5`, боезапас `0..7`, неотрицательные `money` и `careerStats`).
   - Сохраняет в БД и возвращает `200`: `{ ok: true, profile: sanitized, updatedAt }`.
5. `GET /api/leaderboard`:
   - Query-параметр `limit` (по умолчанию `20`, кламп `1..50`).
   - Опциональный `Authorization: Bearer <token>` — если токен валиден, вычисляет и возвращает `currentPlayer`.
   - Ответ `200`: `LeaderboardResponse`.
6. Общая гигиена HTTP:
   - Неизвестные маршруты возвращают `404` `{ error: 'NOT_FOUND', message: 'Route not found' }`.
   - Превышение лимита тела (`> 32 KB`) возвращает `413`.
   - Превышение rate limit (`> 60 req/min` с одного IP) возвращает `429`.
   - Непойманные ошибки логируются на сервере и отдают клиенту аккуратный `500` `{ error: 'INTERNAL_ERROR', message: 'Internal server error' }` без утечки stack trace.

### 5. Конфиги продакшн-деплоя (`pm2`, Nginx, `vite.config.ts`)
1. `server/ecosystem.config.cjs`:
   - `name: 'rock-race-server'`, `cwd: __dirname`, `script: './dist/index.js'`, `instances: 1`, `exec_mode: 'fork'`, `autorestart: true`, `max_memory_restart: '300M'`, `kill_timeout: 5000`, `env: { NODE_ENV: 'production' }`.
2. `server/deploy/nginx-rock-race.conf`:
   - Блоки `location /rock_race/api/` (прокси на `http://127.0.0.1:3001/api/`, заголовки `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`) и `location = /rock_race/ws` (прокси на `http://127.0.0.1:3001/ws`, `proxy_http_version 1.1`, `Upgrade`, `Connection "upgrade"`, `proxy_read_timeout 3600s`, `proxy_send_timeout 3600s`).
3. `server/README.md`:
   - Пошаговая инструкция (на русском):
     1) создание БД `rock_race` и выделенного пользователя `rock_race` в phpMyAdmin / MySQL;
     2) проверка доступности MySQL из Docker (`127.0.0.1:3306` vs IP контейнера);
     3) настройка `server/.env` на основе `.env.example`;
     4) `cd server && npm ci && npm run build`;
     5) запуск `pm2 start ecosystem.config.cjs && pm2 save`;
     6) добавление `location` в `/etc/nginx/sites-enabled/n8n` и `sudo nginx -t && sudo systemctl reload nginx`.
4. `vite.config.ts`:
   - Прокси `'/api'` → `'http://127.0.0.1:3001'` и `'/ws'` → `{ target: 'ws://127.0.0.1:3001', ws: true }`.

---

## Критерии приёмки (Definition of Done)

- [x] Создан `src/types/multiplayer.ts` и реэкспортирован из `src/types/index.ts`; `src/types/` не содержит `any` и DOM-зависимостей.
- [x] Создана изолированная папка `/server/` с собственным `package.json` и `tsconfig.json` (без `DOM` в `lib`); корневой `package.json` не получил новых runtime-зависимостей.
- [x] Реализованы `MySqlRepository` (`mysql2/promise` + параметризованные запросы + транзакции + авто-DDL) и `MemoryRepository` (`DB_DRIVER=memory`), а также `server/sql/schema.sql`.
- [x] Работают все 5 HTTP-эндпоинтов: `GET /api/health`, `POST /api/auth/register` (включая `409 NICKNAME_TAKEN` и `400 INVALID_NICKNAME`), `GET /api/auth/me` (включая `401`), `PUT /api/profile`, `GET /api/leaderboard` (сортировка `total_score DESC, total_wins DESC, total_kills DESC` + `currentPlayer`).
- [x] Реализованы лимит тела запроса (`32 KB`), rate limiter (`60 req/min`) и graceful shutdown по `SIGINT`/`SIGTERM`.
- [x] Созданы `server/.env.example`, `server/ecosystem.config.cjs`, `server/deploy/nginx-rock-race.conf`, `server/README.md`; обновлены `vite.config.ts` и `.gitignore`.
- [x] Клиент собирается без ошибок: `npm run typecheck` и `npm run build` возвращают код `0`.
- [x] Сервер собирается без ошибок: `cd server && npm run typecheck && npm run build` возвращают код `0`, а `dist/index.js` успешно стартует с `DB_DRIVER=memory` и отвечает на `GET /api/health`.

---

## Команды проверки

```powershell
# Проверка клиента
npm run typecheck
npm run build

# Установка, проверка и сборка сервера
cd server
npm install
npm run typecheck
npm run build

# Локальный дымовой тест API в режиме memory (без локального MySQL)
$env:DB_DRIVER="memory"; $env:PORT="3001"; node dist/index.js
```

### Сценарий ручной проверки API (PowerShell, в соседнем терминале)
1. `Invoke-RestMethod http://127.0.0.1:3001/api/health` → `{ ok: true, db: "memory", rooms: 0, ... }`.
2. `POST /api/auth/register` с `{ "nickname": "JakeTest" }` → статус `201`, получен `token` (`64` символа) и `profile`.
3. Повторный `POST /api/auth/register` с `{ "nickname": "jaketest" }` → статус `409` (`NICKNAME_TAKEN`).
4. `GET /api/auth/me` с заголовком `Authorization: Bearer <token>` → статус `200`, возвращает профиль и `rank: 1`.
5. `PUT /api/profile` с обновлённым `money: 15000` и `careerStats.totalScore: 950` → статус `200`.
6. `GET /api/leaderboard?limit=20` → статус `200`, игрок `JakeTest` в `entries` на 1-м месте со счётом `950`.
7. Остановить сервер `Ctrl+C` → в логе видно корректное graceful-завершение без необработанных исключений.


---

## Отчёт о выполнении

### Созданные файлы
- `src/types/multiplayer.ts` — общие сетевые TypeScript-контракты (без DOM/Node-зависимостей).
- `server/package.json`, `server/tsconfig.json`, `server/.env.example` — изолированная конфигурация сервера.
- `server/sql/schema.sql` — DDL-схема MySQL 8.0 (`players`, `race_history`, индексы).
- `server/ecosystem.config.cjs`, `server/deploy/nginx-rock-race.conf`, `server/README.md` — конфиги и инструкция деплоя (`pm2`, Nginx, Docker MySQL).
- `server/src/config.ts` — загрузка и валидация `.env`.
- `server/src/validation/profileValidation.ts` — валидация никнейма/токена и санитизация `PlayerProfile`.
- `server/src/db/repository.ts`, `server/src/db/MySqlRepository.ts`, `server/src/db/MemoryRepository.ts` — слой доступа к БД (`mysql2/promise` + `memory`).
- `server/src/http/rateLimit.ts`, `server/src/http/jsonUtils.ts`, `server/src/http/router.ts` — REST API (`/api/health`, `/api/auth/register`, `/api/auth/me`, `/api/profile`, `/api/leaderboard`), лимит тела `32 KB`, rate limit `60 req/min`.
- `server/src/index.ts` — запуск HTTP-сервера и graceful shutdown (`SIGINT`/`SIGTERM`).

### Изменённые файлы
- `src/types/index.ts` — реэкспорт `multiplayer.ts`.
- `src/types/game.ts` — добавлены `'Leaderboard' | 'OnlineLobby'` в `GameScreenState` и опциональное `auth?: AuthSession | null` в `GameState`.
- `vite.config.ts` — добавлен dev-прокси `/api` и `/ws` на `127.0.0.1:3001`.
- `.gitignore` — добавлены `server/node_modules/`, `server/dist/`, `server/.env`.

### Проверки
- Клиент: `npm run typecheck` — `0`, `npm run build` — `0`.
- Сервер: `npm install`, `npm run typecheck` — `0`, `npm run build` — `0` (`dist/index.js`, 48.1 KB).
- Дымовой тест `server/dist/index.js` (`DB_DRIVER=memory`): успешно проверены `GET /api/health`, `POST /api/auth/register` (`400`, `201`, `409`), `GET /api/auth/me` (`401`, `200`), `PUT /api/profile`, `GET /api/leaderboard` (сортировка + `currentPlayer`), `404` и `413` (> 32 KB).
