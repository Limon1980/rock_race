# Rock n' Roll Racing — Browser Remake

Браузерная изометрическая аркадная боевая гонка в духе классической *Rock n' Roll Racing* (Sega Mega Drive 2 / SNES, 1993).

Написана на **TypeScript (strict) + HTML5 Canvas 2D + Web Audio API** с **нулевыми рантайм-зависимостями** — вся графика и 3D-модели машин рисуются процедурно, без игровых движков и внешних спрайтов.

---

## Ключевые особенности

- **Изометрическая 2.5D-физика и занос:** честное разложение скорости на продольную и боковую (аркадный дрифт), трамплины и активные прыжки по оси `Z` (перелёт через мины), наклон корпуса по тангажу (`pitch`), столкновения с учётом массы.
- **4 детализированных 3D-класса машин** (с честной геометрией 3D-колёс, протектором, точным backface culling, дульными вспышками и 5 расцветками):
  - **Dirt Devil** — тяжёлый боевой монстр-пикап с V8-нагнетателем, кенгурятником, арками и турелью на крыше;
  - **Marauder** — быстрый багги-баха с открытой подвеской, каркасом безопасности, шлемом пилота и высоким антикрылом;
  - **Battle Trak** — штурмовой гусеничный броневик с шипастым тараном, 3D-катками и спаренной ракетницей;
  - **Air Blade** — футуристичный левитирующий ховер-перехватчик с 3D-турбинами и антиграв-свечением.
- **Боевая система и пикапы:** самонаводящиеся/курсовые ракеты, мины-шипы, нитро-ускорение, прыжки, мешки денег (`$`) и ремкомплекты (`REPAIR`) на трассе, дым повреждений и взрывы с респавном.
- **Полный чемпионат (4 планеты × 4 уникальные трассы = 16 гонок):**
  - **CHEM VI** (индустриальная) → **DRAKONIS** (вулканическая) → **NHO** (ледяная с пониженным сцеплением `0.72`) → **INFERNO** (финальный космодром) → экран победы **GALACTIC CHAMPION**.
  - **16 непохожих конфигураций трасс:** разные силуэты и направления старта (L-петли, C-подковы, S-змейки, треугольники, «клешни», «молоты», диагональные хребты, трилистники), сглаженные повороты без заломов бортов, правые и левые перекладки и тактические трамплины со смещением влево, по центру или вправо.
- **Карьера, герои и Гараж:** 4 пилота с пассивными бонусами, покупка и покраска машин, 4 ветки апгрейдов (`ENGINE`, `TIRES`, `SPRINGS`, `ARMOR`, уровни `1..5`), магазин боеприпасов и синхронизация прогресса с MySQL (с офлайн-fallback в `localStorage`).
- **Авторизация по никнейму и рейтинг (`TOP RACERS`):** быстрый вход по позывному (`3–16` символов) с автологином по токену, глобальная таблица лидеров топ-20 (`SCORE`, `WINS`, `KILLS`, планета) с подсветкой текущего игрока.
- **Сетевой мультиплеер до 4 игроков (`ONLINE RACE`):** создание комнат с коротким кодом (`R7K2`) и прямой ссылкой-приглашением `?room=R7K2`, вход в Гараж прямо из лобби и из комнаты без потери слота с мгновенной синхронизацией машины и апгрейдов, выбор любой из 16 трасс хостом, автозаполнение свободных слотов `BotAI`, авторитетная серверная физика `60 Гц` с рассылкой снапшотов `20 Гц`, плавная клиентская интерполяция, реванш в лобби и транзакционная запись наград в MySQL.
- **Оптимизированный и отказоустойчивый рендер (60 FPS):** батчинг геометрии полотна и протектора, viewport culling машин/пропсов/частиц, кэширование статических слоёв Гаража, иконок и портретов, автоматическое самовосстановление `<canvas>` при потере GPU-контекста (`self-healing Canvas`).
- **Гибридное аудио (Web Audio API):** процедурный синтез мотора, выстрелов, взрывов, прыжков, пикапов и оптимизированный 16-битный рок-секвенсор (136 BPM) работают полностью «из коробки», плюс поддерживается опциональное подключение локальных MP3-треков и реплик комментатора Ларри в `public/audio/`.

---

## Управление

| Действие | Основные клавиши | Альтернативные клавиши |
|---|---|---|
| Газ (вперёд) | `ArrowUp` | `W` |
| Тормоз / Задний ход | `ArrowDown` | `S` |
| Поворот влево (танковый) | `ArrowLeft` | `A` |
| Поворот вправо (танковый) | `ArrowRight` | `D` |
| Огонь вперёд (Ракеты) | `Space` | `J` / `Z` |
| Сброс мин / шипов назад | `Shift` | `K` / `X` |
| Нитро (Ускорение) | `E` | `L` / `Left Ctrl` |
| Прыжок (Пружины, ось Z) | `Q` | `C` |
| Пауза | `Esc` | `P` |
| Вкл / Выкл звук (Mute) | `M` | — |
| Следующий трек (в гонке) | `N` | — |

В меню и Гараже поддерживается управление как **мышью**, так и **клавиатурой** (`Стрелки` / `WASD` + `Enter` / `Space`, `Esc` — назад).

---

## Быстрый старт

Требуется **Node.js 18+** и **npm**.

```bash
# 1. Клонировать репозиторий
git clone https://github.com/Limon1980/rock_race.git
cd rock_race

# 2. Установить зависимости (только dev: TypeScript и Vite)
npm install

# 3. Запустить фронтенд в режиме разработки (http://localhost:5173)
npm run dev
```

Для локального тестирования рейтинга и онлайн-мультиплеера дополнительно запустите бэкенд во втором терминале (работает как с MySQL 8.0, так и автономно в режиме `DB_DRIVER=memory`; подробнее в [`server/README.md`](./server/README.md)):

```powershell
cd server
npm install
$env:DB_DRIVER="memory"; npm run dev
```

### Команды проверки и сборки

```bash
# Проверка и сборка фронтенда
npm run typecheck
npm run build

# Проверка и сборка бэкенда
cd server && npm run typecheck && npm run build
```

---

## Опциональное аудио (саундтрек и озвучка)

По умолчанию игра работает полностью автономно на процедурном 16-битном рок-секвенсоре и Web Audio SFX. Папка `public/audio/*` исключена из Git (`.gitignore`), чтобы не хранить лицензионные медиафайлы в репозитории.

При желании локально можно положить собственные файлы:
- `public/audio/music/` — MP3-треки гоночного плейлиста (`01 - Bad to the Bone.mp3`, `02 - Born to be Wild.mp3`, `03 - Paranoid.mp3`, `04 - Peter Gunn.mp3`, `05 - Highway Star.mp3`, `06 - Radar Love.mp3`);
- `public/audio/voice/` — реплики комментатора Ларри (`carnage.mp3`, `green-flag.mp3`, `lights-up.mp3`, `hot-fury.mp3`, `time-zone.mp3`, `mines.mp3`, `last-lap.mp3`, `ouch.mp3`, `hammered.mp3`, `wipe-out.mp3`, `whoa.mp3`, `knockout.mp3`, `dominating.mp3`).

Если файлы отсутствуют, аудиодвижок автоматически и без ошибок переключается на встроенный синтезатор.

---

## Продакшн-сервер и деплой

- **URL:** `https://n8robot.ru/rock_race/`
- **HTTP API:** `https://n8robot.ru/rock_race/api/*` → `http://127.0.0.1:3001/api/*` (проверка: `GET /rock_race/api/health`)
- **WebSocket:** `wss://n8robot.ru/rock_race/ws` → `http://127.0.0.1:3001/ws`
- **Хост:** `82.202.141.21` (SSH: `ssh user2@82.202.141.21`, владелец каталога — `user2:user2`)
- **Каталог проекта:** `/var/www/html/rock_race`
- **Бэкенд:** `pm2` (`rock-race-server`, `server/dist/index.js`, база данных MySQL 8.0 `rock_race`; подробная инструкция в [`server/README.md`](./server/README.md))
- **Конфиг Nginx:** `/etc/nginx/sites-enabled/n8n` (статика `/rock_race/` → `/var/www/html/rock_race/dist/` + прокси из `server/deploy/nginx-rock-race.conf`)

### Обновление фронтенда и бэкенда на сервере

```bash
# Обновление фронтенда
ssh user2@82.202.141.21 "cd /var/www/html/rock_race && git pull && npm ci && npm run build"

# Обновление и перезапуск бэкенда (pm2)
ssh user2@82.202.141.21 "cd /var/www/html/rock_race/server && npm ci && npm run build && pm2 restart rock-race-server"
```

### Загрузка опционального аудио (Git Bash из корня проекта)

Поскольку `public/audio/*` исключён из Git, MP3-файлы музыки и озвучки доставляются на сервер отдельно (без исходников `raw/` и `voice/WAVs/`):

```bash
# 1. Создать каталоги на сервере
ssh user2@82.202.141.21 "mkdir -p /var/www/html/rock_race/public/audio/music /var/www/html/rock_race/public/audio/voice"

# 2. Загрузить только используемые MP3 (музыка + голос Ларри)
scp public/audio/music/*.mp3 user2@82.202.141.21:/var/www/html/rock_race/public/audio/music/
scp public/audio/voice/*.mp3 user2@82.202.141.21:/var/www/html/rock_race/public/audio/voice/

# 3. Пересобрать dist/ (Vite скопирует public/audio/ в dist/audio/)
ssh user2@82.202.141.21 "cd /var/www/html/rock_race && npm run build"
```

---

## Структура проекта

```text
├── docs/
│   ├── GDD.md              # Игровой дизайн, механика, баланс и экономика
│   ├── ARCHITECTURE.md     # Модульная архитектура, изометрия, БД и TS-контракты
│   └── AGENTS.md           # Регламент разработки
├── tasks/                  # Выполненные задачи (task-01 .. task-20, все DONE)
├── server/                 # Изолированный Node.js-бэкенд (HTTP API, WebSocket, MySQL 8.0, pm2, Nginx)
│   ├── sql/schema.sql      # Схема MySQL (players, race_history, индексы лидерборда)
│   ├── deploy/             # Конфиг Nginx (/rock_race/api/ и /rock_race/ws)
│   └── src/                # config, validation, db (MySQL + Memory), http router, ws, rooms, game (60 Гц движок)
├── src/
│   ├── main.ts             # Инициализация Canvas, StateMachine, AudioEngine, онлайн-контроллеров и камеры
│   ├── types/              # Строгие TypeScript-интерфейсы (game.ts, multiplayer.ts — shared с /server)
│   ├── net/                # ApiClient (HTTP), WsClient (WebSocket), OnlineRaceController (интерполяция)
│   ├── core/               # GameLoop (60 Гц), InputManager, StateMachine, прогресс, экономика, AuthStorage, ProfileSync
│   ├── physics/            # Чистая 2.5D-физика, столкновения, combatSim, pickupSim (без DOM/Canvas/Audio, shared с /server)
│   ├── entities/           # 3D-примитивы и рендер 4 классов машин, ИИ ботов, боевая система, частицы
│   ├── tracks/             # Изометрическая проекция, 4 планеты, 16 уникальных трасс со смещёнными трамплинами, валидатор и TrackRenderer
│   ├── audio/              # Web Audio SFX, рок-секвенсор, MP3-плеер и озвучка с ducking
│   └── ui/                 # Title, HeroSelect, Garage, NicknameModal, Leaderboard, OnlineLobby, RaceHUD, RaceResults, Victory
├── index.html
├── tsconfig.json
└── vite.config.ts
```

---

## Стек

- **Фронтенд:** TypeScript 5.8 (`strict: true`, без `any`), Vite 6 (`base: './'`), HTML5 Canvas 2D (`960×540`, изометрия `~30°`), Web Audio API, **zero runtime dependencies**
- **Бэкенд (`/server/`):** Node.js 20+, TypeScript (`strict`), встроенный `node:http`, `ws` (WebSocket), MySQL 8.0 (`mysql2/promise`), сборка `esbuild`, запуск через `pm2` за Nginx
