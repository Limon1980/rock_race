# Rock n' Roll Racing — Серверная часть (`/server/`)

Лёгкий бэкенд на **Node.js 20+ + TypeScript + `node:http` + `ws` + `mysql2/promise`**, обслуживающий профили игроков, таблицу лидеров (`TOP RACERS`), онлайн-комнаты и авторитетную `60 Гц` симуляцию сетевых заездов.

---

## 1. Локальный запуск для разработки (без MySQL)

Для быстрой автономной проверки API на Windows/Linux без установленного MySQL используется встроенный `MemoryRepository` (`DB_DRIVER=memory`):

```powershell
cd server
npm install
npm run typecheck
npm run build

# Запуск в режиме in-memory
$env:DB_DRIVER="memory"; $env:PORT="3001"; npm run start
# или с hot-reload:
$env:DB_DRIVER="memory"; $env:PORT="3001"; npm run dev
```

Проверка:
```powershell
Invoke-RestMethod http://127.0.0.1:3001/api/health
```

---

## 2. Развёртывание на продакшн-сервере (`n8robot.ru`)

### Шаг 1. Создание БД `rock_race` и выделенного пользователя в MySQL 8.0

Через **phpMyAdmin** (вкладка SQL) или MySQL CLI от имени `root`:

1. Импортируйте `server/sql/schema.sql` — он создаст базу `rock_race` (`utf8mb4_unicode_ci`) и таблицы `players` и `race_history`.
2. Создайте отдельного пользователя с правами только на `rock_race` (подставьте надёжный пароль):

```sql
CREATE USER IF NOT EXISTS 'rock_race'@'%' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX, ALTER ON rock_race.* TO 'rock_race'@'%';
FLUSH PRIVILEGES;
```

### Шаг 2. Проверка доступности MySQL из Docker-контейнера

На VPS MySQL 8.0 работает в Docker-контейнере. Перед запуском сервера убедитесь, по какому адресу и порту доступен MySQL с хоста:

```bash
# 1. Проверить проброшенные порты контейнера MySQL
docker ps --format "table {{.Names}}\t{{.Ports}}"

# 2. Если 3306 проброшен на 127.0.0.1:3306 — используйте DB_HOST=127.0.0.1 и DB_PORT=3306.
# 3. Если порт не проброшен наружу, узнайте IP контейнера в Docker-сети:
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' <mysql_container_name>
# и укажите полученный IP (например, 172.18.0.3) в DB_HOST.
```

### Шаг 3. Настройка `server/.env`

```bash
cd /var/www/html/rock_race/server
cp .env.example .env
nano .env
```

Заполните `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME=rock_race`, `DB_DRIVER=mysql`, `ALLOWED_ORIGIN=https://n8robot.ru`. Файл `server/.env` находится в `.gitignore` и не попадает в Git.

### Шаг 4. Установка зависимостей и сборка

```bash
cd /var/www/html/rock_race/server
npm ci
npm run build
```

### Шаг 5. Запуск под `pm2`

```bash
cd /var/www/html/rock_race/server
pm2 start ecosystem.config.cjs
pm2 save
pm2 logs rock-race-server --lines 30
```

Проверка локально на VPS:
```bash
curl -s http://127.0.0.1:3001/api/health
```

### Шаг 6. Настройка Nginx

Добавьте `location`-блоки из [`deploy/nginx-rock-race.conf`](./deploy/nginx-rock-race.conf) в `/etc/nginx/sites-enabled/n8n` внутри блока `server` для `n8robot.ru` (перед общим `location /rock_race/`), затем проверьте и примените конфиг:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

Проверка снаружи:
```bash
curl -s https://n8robot.ru/rock_race/api/health
```
