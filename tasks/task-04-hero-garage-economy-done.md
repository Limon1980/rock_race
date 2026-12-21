# Task 04: Выбор героя, гараж, экономика и сохранение в localStorage

- **Статус:** `DONE`
- **Зависимости:** `task-03-ai-and-hud-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md`, `docs/GDD.md` (раздел 7)

---

## Цель
Связать боевые заезды в полноценный игровой цикл с прогрессией: добавить титульный экран (`Title`), экран выбора пилота (`SelectHero`), экран гаража (`Garage`) с покупкой машин, выбором окраски, апгрейдами, боезапасом, экономикой призовых и надёжным сохранением `PlayerProfile` в `localStorage`.

---

## Затрагиваемые модули и файлы
- `src/core/GameData.ts` — каталоги данных из `docs/GDD.md`:
  - `HEROES: HeroDefinition[]` (4 пилота: *Jake Badlands*, *Tarquin*, *Katarina Lyons*, *Cyberhawk*);
  - `CAR_CATALOG` (4 класса: *Dirt Devil*, *Marauder*, *Battle Trak*, *Air Blade*, цены и базовые статы);
  - `UPGRADE_CONFIG` (формулы стоимости и прироста статов для `ENGINE`, `TIRES`, `SUSPENSION`, `ARMOR` уровней `1..5`);
  - `AMMO_SHOP_CONFIG` (цены и лимиты пополнения `missiles`, `mines`, `nitro`, `jumps`);
  - `RACE_PRIZE_TABLE` (призовые и очки за 1–4 места, бонус за `$` пикапы и убийства — консолидировать с `PRIZE_BY_RANK` / `SCORE_BY_RANK` в `src/core/RaceProgress.ts`, чтобы исключить дублирование констант).
- `src/core/ProfileStorage.ts` — загрузка, валидация и сохранение `PlayerProfile` в `localStorage` (`rrr_web_profile_v1`):
  - безопасная обработка повреждённого JSON, отсутствующих полей и ограничений браузера (try/catch);
  - функции `createDefaultProfile(heroId)`, `loadProfile()`, `saveProfile(profile)`, `resetProfile()`.
- `src/core/StatCalculator.ts` — расчёт итоговых `CarStats` и стартового `CarAmmo` машины игрока с учётом класса машины, уровней апгрейдов гаража и пассивных бонусов выбранного героя.
- `src/ui/TitleScreen.ts` — титульный экран *Rock n' Roll Racing* (стилизованный логотип в стиле референса, кнопки `NEW CAREER`, `CONTINUE` при наличии сохранения, подсказка управления).
- `src/ui/HeroSelectScreen.ts` — экран `SelectHero` в стиле референса:
  - переключение между 4 героями (`ArrowLeft` / `ArrowRight` и клик мышью по стрелкам);
  - процедурный ретро-портрет каждого пилота на Canvas;
  - каменная/металлическая табличка с именем, родной планетой и бонусами (`+1 ACCELERATION`, `+1 CORNERING` и т.д.);
  - подтверждение `Enter` / клик → переход в `Garage`.
- `src/ui/GarageScreen.ts` — экран `Garage` в стиле концепт-арта:
  - индустриальная красная металлическая панель с заклёпками;
  - верхняя плашка: портрет пилота, `MONEY`, `PLANET / DIVISION`, `RACES RUN`, `SCORE NEEDED / HAVE`;
  - витрина машин на подиумах (переключение, просмотр стоимости, кнопка `BUY` / `SELECT`, 5 кнопок выбора цвета окраски);
  - нижняя панель с 6+ интерактивными блоками апгрейдов (сегментированные шкалы `ENGINE`, `TIRES`, `SUSPENSION/SPRINGS`, `ARMOR`) и докупки боезапаса (`MISSILES`, `MINES/SPIKES`, `NITRO`, `JUMPS`);
  - заметная кнопка `START RACE` → запуск заезда с актуальными статами и боезапасом игрока.
- `src/core/StateMachine.ts` и `src/main.ts` — подключение переходов `Title → SelectHero → Garage → Race → Garage`, поддержка кликов мыши на Canvas (с пересчётом координат под масштабирование `960×540`) и навигации с клавиатуры.

---

## Функциональные требования
1. **Честное влияние апгрейдов на физику:**
   - Апгрейд `ENGINE` ощутимо повышает разгон и макс. скорость в заезде.
   - Апгрейд `TIRES` уменьшает занос (`lateralGrip` выше).
   - Апгрейд `SUSPENSION` увеличивает высоту прыжка.
   - Апгрейд `ARMOR` увеличивает `maxHp` и полоску брони.
2. **Экономика:**
   - Нельзя уйти в минус по деньгам; недоступные покупки визуально приглушены.
   - После финиша заезда игроку начисляются: призовые за место (`$4,000 / $2,500 / $1,500 / $800`) + собранные на трассе `$` + `$500 * kills`, а также `SCORE`.
   - Потраченные в гонке заряды боезапаса обновляются в `profile.ammoStock` (но к следующей гонке гарантируется базовый минимум).
3. **Персистентность:** после перезагрузки страницы кнопка `CONTINUE` на титульном экране восстанавливает выбранного героя, деньги, купленные машины, цвет, апгрейды и очки.

---

## Критерии приёмки (Definition of Done)
- [x] Работает полный поток `Title → SelectHero → Garage → Race → Garage`.
- [x] Все 4 героя выбираются, их бонусы реально применяются к `CarStats`.
- [x] В гараже можно купить новую машину, сменить её цвет, прокачать `ENGINE / TIRES / SUSPENSION / ARMOR` и докупить боезапас.
- [x] UI экранов поддерживает управление как мышью (точный hit-test по масштабированному Canvas), так и клавиатурой.
- [x] Прогресс корректно сохраняется в `localStorage` и переживает перезагрузку страницы (а повреждённый JSON не ломает игру).
- [x] `npm run typecheck` и `npm run build` проходят без ошибок.

---

## Проверка
```powershell
npm run typecheck
npm run build
npm run dev
```
Пройти сценарий: `NEW CAREER` → выбрать героя → проехать заезд → получить деньги → купить апгрейд `ENGINE` и сменить цвет в гараже → перезагрузить страницу → `CONTINUE` → убедиться, что прогресс сохранился и машина стала быстрее.

---

## Отчёт о выполнении
- **Созданные файлы:**
  - `src/core/GameData.ts` — каталоги 4 героев (`HEROES`), 4 классов машин (`CAR_CATALOG`), конфигурации апгрейдов (`UPGRADE_CONFIG`), магазина боезапаса (`AMMO_SHOP_CONFIG`) и единая таблица призовых (`RACE_PRIZE_TABLE`).
  - `src/core/ProfileStorage.ts` — безопасная работа с `localStorage` (`rrr_web_profile_v1`): `createDefaultProfile`, `loadProfile`, `saveProfile`, `resetProfile`, `validateProfileData`, `hasSavedProfile`.
  - `src/core/StatCalculator.ts` — расчёт `CarStats` с учётом класса машины, уровней апгрейдов `1..5` и пассивных бонусов героя, расчёт стартового боезапаса (`calculateStartingAmmo`) и начисление наград после гонки (`applyRaceResultsToProfile`).
  - `src/ui/HeroPortraitRenderer.ts` — процедурная 16-битная отрисовка портретов всех 4 пилотов.
  - `src/ui/TitleScreen.ts` — титульный экран с логотипом, `NEW CAREER`, `CONTINUE CAREER` (при наличии сохранения) и подсказкой управления.
  - `src/ui/HeroSelectScreen.ts` — экран выбора пилота с переключением стрелками/мышью, портретом и каменной табличкой бонусов.
  - `src/ui/GarageScreen.ts` — индустриальный экран гаража с верхней плашкой прогресса, вращающейся 3D-витриной машин, 5 цветами окраски, 4 блоками апгрейдов, 4 блоками боезапаса и кнопкой `START RACE`.
- **Изменённые файлы:**
  - `src/core/RaceProgress.ts` — консолидация `PRIZE_BY_RANK` / `SCORE_BY_RANK` и бонуса за убийства с `RACE_PRIZE_TABLE` из `src/core/GameData.ts`.
  - `src/core/InputManager.ts` — добавлен трекинг указателя мыши и кликов на Canvas с пересчётом координат в логическую сетку `960×540`.
  - `src/entities/CarFactory.ts` — поддержка `statsOverride` и `playerAmmoOverride` в `createRaceCars` без нарушения графа зависимостей модулей.
  - `src/entities/CarDamage.ts` — учёт повышенной брони (`maxHp`) для смягчения урона от шипастых отбойников.
  - `src/ui/RaceHudRenderer.ts` — обновлён финишный оверлей на переход в гараж (`PRESS ENTER OR CLICK TO CONTINUE TO GARAGE`).
  - `src/main.ts` — подключён полный цикл `Title → SelectHero → Garage → Race → Garage`, контроллеры покупок и автосохранение профиля после каждой транзакции и финиша гонки.
- **Верификация:** `npm run typecheck` и `npm run build` завершены с кодом `0` (30 модулей, 0 ошибок TypeScript).
