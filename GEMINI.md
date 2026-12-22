# Rock n' Roll Racing (Browser Remake) — Правила проекта

Браузерная изометрическая аркадная боевая гонка в духе *Rock n' Roll Racing* (Sega Mega Drive 2 / SNES).

## Стек и ограничения
- **Фронтенд:** TypeScript (strict), Vite, HTML5 Canvas 2D (`960×540`, изометрия `~30°`), Web Audio API. **Zero runtime dependencies** в корневом `package.json`: не добавлять игровые движки и сторонние рантайм-библиотеки без согласования.
- **Бэкенд (`/server/`):** изолированный `server/package.json` на Node.js 20+ + TypeScript (strict) + встроенный `node:http` + MySQL 8.0 (`mysql2/promise`) + `ws` (сборка `esbuild`, запуск через `pm2` за Nginx на `/rock_race/api/*` и `/rock_race/ws`).
- **Процедурная графика и гибридное аудио:** графика рисуется процедурно на Canvas 2D; SFX и фоновый рифф гаража синтезируются через Web Audio API; гоночный саундтрек (MP3) и реплики комментатора Ларри загружаются локально из `public/audio/` (без сторонних CDN и без внешних npm-библиотек).
- **Строгий TypeScript:** запрещены `any`, `@ts-ignore`, `@ts-nocheck`.

## Ключевые документы (читать по необходимости)
- Регламент ролей и стандарты кода: `docs/AGENTS.md`
- Игровой дизайн, механика, экономика, HUD: `docs/GDD.md`
- Архитектура модулей и TypeScript-контракты: `docs/ARCHITECTURE.md`
- Очередь атомарных задач: `tasks/task-XX-*.md`

## Ролевая модель (Skills)
В проекте разделены две роли, оформленные как скиллы в `.gemini/skills/`:
- **`architect`** (`.gemini/skills/architect/SKILL.md`) — проектирование модулей, обновление `/docs`, постановка атомарных задач в `/tasks` и архитектурная приёмка. Игровой код в `/src` не переписывает.
- **`coder`** (`.gemini/skills/coder/SKILL.md`) — реализация ровно одной задачи `TODO` из `/tasks` строго по контрактам из `docs/ARCHITECTURE.md`, проверка `npm run typecheck` и `npm run build`, перевод задачи в `DONE` и переименование файла в `*-done.md`.

## Инварианты архитектуры
- `src/types/` не импортирует другие модули (shared между клиентом и `/server/`).
- `src/physics/` не зависит от DOM, Canvas, UI и Audio (переиспользуется сервером).
- `server/src/` не импортирует модули с DOM/Canvas/Audio; секреты MySQL хранятся строго в `server/.env` (в `.gitignore`).
- `src/ui/` не мутирует физику напрямую — взаимодействие идёт через контроллеры в `src/core/` и `src/net/`.
- Все данные из `localStorage` и HTTP/WS-запросов валидируются с безопасным fallback.
- В игровом цикле шаг `dt` ограничивается сверху (`<= 0.05` сек) для защиты от скачков.
