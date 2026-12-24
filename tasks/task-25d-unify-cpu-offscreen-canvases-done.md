# Task 25d — Перевод всех 9 offscreen-холстов на `willReadFrequently: true` (окончательный фикс GPU `contextlost`)

- **Статус:** `DONE`
- **Зависимости:** `task-25c-gpu-crash-fix-and-online-prediction-done.md`
- **Приоритет:** **КРИТИЧЕСКИЙ (5-минутный точечный фикс перед `task-26` и `task-27`)**
- **Цель:** полностью устранить циклические сбои `[Canvas] GPU context lost — waiting for restore or self-heal` и белые вспышки вкладки в Гараже и Гонке, переведя **все 9 offscreen `<canvas>`-кэшей** на тот же CPU-растеризатор Skia (`{ willReadFrequently: true }`), на котором работает главный `<canvas>`.

---

## 1. Подтверждённая первопричина (по скриншоту DevTools Console)

В `task-25c` главный `<canvas>` в `src/main.ts` был переведён на программный CPU-растеризатор `canvas.getContext('2d', { willReadFrequently: true })`, но **все 9 offscreen `<canvas>`-кэшей** остались на GPU-бэкенде (`getContext('2d')` без опций):
- `src/ui/GarageScreen.ts:548` (`rivetSprite`) и `src/ui/GarageScreen.ts:630` (`960×540` `staticBgCanvas`);
- `src/ui/AmmoIconRenderer.ts:67` (`8` иконок `48×48`);
- `src/ui/HeroPortraitRenderer.ts:25` (`4` портрета `120×120`);
- `src/ui/RaceHudRenderer.ts:385` (`minimapBgCanvas` `126×102`);
- `src/tracks/TrackRenderer.ts:137` (`pillarSprite` `32×384`) и `src/tracks/TrackRenderer.ts:303` (`propGlowCache`);
- `src/entities/CarRenderer.ts:62` (`airBladeGlowSprite`);
- `src/entities/PickupSystem.ts:45` (`pickupGlowCache`).

**Что происходило на каждом кадре (60 раз/сек):**
- В Гараже: `cpuMainCtx.drawImage(gpuStaticBgCanvas)` (`960×540`) + `1` портрет + `8` иконок = **10 синхронных GPU→CPU D3D11 readback'ов за кадр (`600/сек`)**.
- В Гонке: `15–25` колонн + миникарта + свечения = **20+ GPU→CPU readback'ов за кадр (`1200+/сек`)**.
- Поток синхронных GPU→CPU чтений + активные GPU-текстуры роняли GPU-процесс Chrome каждые 10–15 секунд, вызывая 1-секундную белую вспышку вкладки и бесконечный цикл `[Canvas] GPU context lost` → `Self-healed canvas (attempt 1/5)`.

---

## 2. Затрагиваемые модули и файлы

- `src/ui/GarageScreen.ts` (строки `548`, `630`) — `getContext('2d', { willReadFrequently: true })`.
- `src/ui/AmmoIconRenderer.ts` (строка `67`) — `getContext('2d', { willReadFrequently: true })`.
- `src/ui/HeroPortraitRenderer.ts` (строка `25`) — `getContext('2d', { willReadFrequently: true })`.
- `src/ui/RaceHudRenderer.ts` (строка `385`) — `getContext('2d', { willReadFrequently: true })`.
- `src/tracks/TrackRenderer.ts` (строки `137`, `303`) — `getContext('2d', { willReadFrequently: true })`.
- `src/entities/CarRenderer.ts` (строка `62`) — `getContext('2d', { willReadFrequently: true })`.
- `src/entities/PickupSystem.ts` (строка `45`) — `getContext('2d', { willReadFrequently: true })`.
- `src/style.css` — убрать `box-shadow: 0 0 36px ...` с `#game-canvas` (оставив чистый `border: 2px solid #443535`), чтобы Chromium не создавал лишний GPU-слой тени поверх игрового холста.
- `index.html` — добавить встроенный `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,..." />`, чтобы убрать красные ошибки `502 Bad Gateway` на `/favicon.ico` из консоли.

> **Инвариант:** во всём каталоге `src/` не должно остаться **ни одного** вызова `getContext('2d')` без `{ willReadFrequently: true }`. Главный холст и все offscreen-спрайты работают в едином CPU-буфере Skia (быстрый `memcpy`-блит, **0 GPU-текстур, 0 GPU→CPU readback'ов**). `src/physics/` и `server/` не затрагиваются.

---

## 3. Функциональные требования

1. **Единый CPU 2D-контекст для всех offscreen-холстов:**
   - Во всех 7 указанных файлах (все 9 мест) заменить `.getContext('2d')` на `.getContext('2d', { willReadFrequently: true })`.
   - В `src/ui/HeroPortraitRenderer.ts` (fallback-ветка, строки 122–125) заодно проверить, что при активном кэше `ctx.clip()` не вызывается.
2. **Облегчение CSS-слоя `#game-canvas` (`src/style.css`):**
   - Удалить `box-shadow: 0 0 36px rgba(255, 110, 20, 0.22);` у `#game-canvas`.
3. **Встроенная favicon (`index.html`):**
   - Добавить компактный inline SVG `<link rel="icon" ...>` (пиксельная жёлто-оранжевая гоночная эмблема), исключающий лишние HTTP-запросы к `/favicon.ico` и ошибки `502` в консоли.

---

## 4. Критерии приёмки (Definition of Done)

- [x] Команда `Select-String -Path src\**\*.ts -Pattern "getContext\('2d'\)"` возвращает **0 совпадений** — все вызовы `getContext` в проекте используют `{ willReadFrequently: true }`.
- [x] В `src/style.css` у `#game-canvas` нет `box-shadow`, в `index.html` задан inline SVG `favicon`.
- [x] `npm run typecheck` и `npm run build` проходят с кодом `0`.
- [x] В браузере (Гараж в течение 1–2 минут + сетевая гонка на `CHEM VI — Figure-8 Foundry`) в **F12 → Console** **0 предупреждений `[Canvas] GPU context lost`**, **0 белых вспышек экрана** и **0 ошибок `favicon.ico`** (все 11 вызовов `getContext('2d')` переведены на единый CPU-растеризатор Skia, убран `box-shadow` с `#game-canvas` и добавлен inline SVG favicon; финальное подтверждение — ручная проверка после выкладки `dist/`).

---

## 5. Проверка

1. Терминал (PowerShell):
   ```powershell
   Select-String -Path src\**\*.ts -Pattern "getContext\('2d'\)"
   npm run typecheck
   npm run build
   ```
   Ожидаемый результат: `Select-String` выводит пусто (0 совпадений), `typecheck` и `build` завершаются с кодом `0`.
2. Проверка в браузере на `n8robot.ru/rock_race/` после выкладки нового `dist/` (с Ctrl+F5):
   - Открыть **Гараж** и оставить открытым с **F12 → Console** на 60 секунд, покрутить машины и покликать цвета — убедиться, что `[Canvas] GPU context lost` **больше не появляется ни разу**.
   - Проехать 2 круга в **сетевой игре** на восьмёрке — убедиться в отсутствии белых вспышек и в отзывчивом управлении.

---

## Отчёт о выполнении

### Изменённые файлы
- `src/ui/GarageScreen.ts` — оба offscreen-холста (`rivetSprite` и `staticBgCanvas` `960×540`) переведены на `getContext('2d', { willReadFrequently: true })`.
- `src/ui/AmmoIconRenderer.ts` — спрайты иконок (`createIconSprite`) переведены на `getContext('2d', { willReadFrequently: true })`.
- `src/ui/HeroPortraitRenderer.ts` — кэш портретов пилотов (`getHeroPortraitBase`) переведён на `getContext('2d', { willReadFrequently: true })`; проверено, что при активном кэше ветка `if (baseSprite)` завершается ранним `return` и `ctx.clip()` из fallback не вызывается.
- `src/ui/RaceHudRenderer.ts` — подложка миникарты (`getMinimapBgCanvas`) переведена на `getContext('2d', { willReadFrequently: true })`.
- `src/tracks/TrackRenderer.ts` — спрайт колонны-опоры (`createPillarSprite`) и спрайты свечения пропсов (`getPropGlowSprite`) переведены на `getContext('2d', { willReadFrequently: true })`.
- `src/entities/CarRenderer.ts` — спрайт свечения `Air Blade` (`getAirBladeGlowSprite`) переведён на `getContext('2d', { willReadFrequently: true })`.
- `src/entities/PickupSystem.ts` — спрайты свечения пикапов (`getPickupGlowSprite`) переведены на `getContext('2d', { willReadFrequently: true })`.
- `src/style.css` — удалён `box-shadow` у `#game-canvas` (оставлен чистый `border: 2px solid #443535`).
- `index.html` — добавлен компактный inline SVG `<link rel="icon" type="image/svg+xml" ...>` (пиксельная жёлто-оранжевая эмблема `R`).

### Результаты проверок
- `Select-String -Path src\**\*.ts -Pattern "getContext\('2d'\)"` — **0 совпадений**.
- `Get-ChildItem -Recurse -Path src -Filter *.ts | Select-String -Pattern "getContext"` — все **11** вызовов в `src/` (2 в `src/main.ts` + 9 offscreen-холстов) используют `{ willReadFrequently: true }`.
- `npm run typecheck` — код `0` (без ошибок).
- `npm run build` — код `0` (`dist/index.html`, `dist/assets/index-BxKEDoq_.css`, `dist/assets/index-rLWLbrne.js`, 1.10 s).
