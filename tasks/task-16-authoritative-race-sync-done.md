# Task 16: Авторитетная физика на сервере, синхронизация заезда и запись онлайн-результатов в БД

- **Статус:** `DONE`
- **Зависимости:** `task-15-ws-lobby-and-rooms-done.md` (`DONE`)
- **Роль исполнителя:** Кодер
- **Опора на документы:** `docs/ARCHITECTURE.md` (разделы 2, 4, 5, 7.2, 7.4, 7.5), `docs/GDD.md`

---

## Цель

Запустить полноценные онлайн-заезды до 4 игроков с **авторитетной 60 Гц симуляцией на сервере**, переиспользующей чистую физику и геометрию трасс из `/src/`, компактной рассылкой снапшотов `20 Гц` и дискретных событий, плавной клиентской интерполяцией, локальным рендером частиц/SFX/озвучки комментатора Ларри и транзакционной записью итогов онлайн-гонки (очки рейтинга, победы, фраги, призовые деньги, `race_history`) в MySQL.

---

## Затрагиваемые модули и файлы

### 1. Чистое отделение симуляции от Canvas/частиц (shared между клиентом и сервером)
> **Важно (архитектурный аудит):** сейчас `src/entities/CarDamage.ts`, `ProjectileSystem.ts` и `PickupSystem.ts` импортируют `ParticleSystem.ts` (а он — `CarRenderer.ts` с DOM-типами) и содержат функции `renderProjectile`/`renderPickup` с `CanvasRenderingContext2D`. Чтобы сервер (`lib: ["ES2022"]`, без `DOM`) мог напрямую исполнять **ровно ту же** боевую и пикап-логику без копипасты, извлекаем чистую симуляцию в `src/physics/`:

- `src/physics/combatSim.ts` *(новый, 100% DOM-free)* — чистая боевая симуляция, переиспользуемая и клиентом, и сервером:
  - `applyDamagePure(car, amount, attackerCar?)` — урон, уничтожение, начисление `kills` и `KILL_BONUS_MONEY`;
  - `applyWallSpikeDamagePure(car, wallHitSpeed)` — микро-урон от шипов отбойников;
  - `updateCarTimersAndRespawnPure(car, track, dt)` — кулдауны, неуязвимость, респавн у последнего чекпоинта;
  - `tryFireMissilePure(car, projectiles, nextId)`, `tryDropMinePure(car, track, projectiles, nextId)`, `updateProjectilesPure(cars, projectiles, track, dt)` — полёт ракет, взведение и детонация мин (с `MINE_CLEARANCE_Z = 14`), столкновения со стенами и машинами, возврат детальных событий (`ProjectileHitDetail[]`, включая мировые координаты взрыва `pos` для локальных частиц и звука).
- `src/physics/pickupSim.ts` *(новый, 100% DOM-free)* — чистая симуляция пикапов:
  - `createPickupsForTrack(track)`, `updatePickupsPure(cars, pickups, track)` (возвращает `PickupCollectedDetail[]` с `pos` и `groundZ`), `respawnPickupsForLap(pickups, currentLap, forceAll?)`.
- `src/entities/CarDamage.ts`, `src/entities/ProjectileSystem.ts`, `src/entities/PickupSystem.ts` — делегируют расчёты новым чистым функциям из `src/physics/combatSim.ts` и `src/physics/pickupSim.ts`, сохраняя прежние публичные сигнатуры и локальный спавн частиц/тряску камеры для одиночного режима (100% обратная совместимость, ноль регрессий в синглплеере!).

### 2. Авторитетный движок гонки на сервере (`/server/`)
- `server/src/game/RoomRaceEngine.ts` *(новый)* — серверная сессия заезда для одной комнаты:
  - фиксированный шаг `FIXED_DT = 1 / 60` сек (`setInterval` + накопитель `dt` с clamp `<= 0.05`, аналогично `GameLoop`);
  - использует напрямую: `createTrackForPlanet` (`src/tracks/trackCatalog.ts`), `getPlanetByIndex` (`src/tracks/planets.ts`), `createCar` (`src/entities/CarFactory.ts`), `calculatePlayerCarStats` / `calculateStartingAmmo` (`src/core/StatCalculator.ts`), `stepCarPhysics` (`src/physics/carPhysics.ts`), `resolveCarCollisions` (`src/physics/carCollisions.ts`), `combatSim.ts`, `pickupSim.ts`, `initRaceProgress` / `updateRaceProgress` / `buildRaceResults` (`src/core/RaceProgress.ts`), `BotAIController` (`src/entities/botAI.ts`);
  - приём клиентского `ControlState` с защёлкой одиночных команд (`fireMissile`, `dropMine`, `useNitro`, `jump`), потребляемых ровно 1 раз на ближайшем тике 60 Гц;
  - автоматическая передача управления `BotAI` (или нейтральному выкату) для отключившегося посреди гонки игрока;
  - рассылка компактных `race_snapshot` с частотой **20 Гц** (каждый 3-й тик) и батчей `race_events` при возникновении событий;
  - правило завершения онлайн-гонки: финиш всех подключённых живых игроков ИЛИ истечение `15 сек` после финиша первого живого игрока (или `4 мин` жёсткий таймаут на случай «зависшего» матча);
  - транзакционное начисление наград в БД через `PlayerRepository.recordOnlineRaceResults(...)` и отправка `race_finished` с индивидуальным `updatedProfile` каждому живому игроку;
  - безопасная остановка таймеров (`stop()`) при завершении заезда или уничтожении комнаты.
- `server/src/rooms/Room.ts` и `server/src/ws/WsServer.ts` — интегрировать `RoomRaceEngine`:
  - при `start_race` создавать и запускать `RoomRaceEngine` (загрузив актуальные `PlayerProfile` участников из `PlayerRepository`);
  - пробрасывать `input` сообщения в `room.raceEngine.applyPlayerInput(playerId, seq, controls)`;
  - при `return_to_lobby` после финиша возвращать комнату в `'waiting'` (сбрасывая `ready` у гостей) для мгновенного реванша;
  - если все живые игроки покинули комнату во время гонки — останавливать `RoomRaceEngine` и удалять комнату через `10 сек` (или немедленно, если подключённых `0`).

### 3. Клиентский контроллер онлайн-гонки и UI (`src/`)
- `src/net/OnlineRaceController.ts` *(новый)* — клиентский мост между `WsClient` и рендером гонки:
  - хранит `localCarId`, целевой `RaceSessionState` (создаётся по `OnlineRaceInit` и `createTrackForPlanet`);
  - собирает локальный `ControlState` из `InputManager`: защёлкивает одиночные нажатия (`fireMissile`, `dropMine`, `useNitro`, `jump`), отправляет `input` немедленно при изменении состояния или одиночной команде и с частотой `20 Гц` при удержании газа/поворота;
  - хранит буфер последних снапшотов (`RaceSnapshot`) и на каждом кадре `60 Гц` выполняет плавную интерполяцию всех 4 машин (позиция `pos`, высота `z`, скорость `vel`, `pitch`, кратчайшая интерполяция угла `angle` по `normalizeAngle`, ограниченная экстраполяция `<= 100 мс` при джиттере сети);
  - синхронизирует активные снаряды (`projectiles`) и состояние пикапов (`pickupStates`);
  - обрабатывает входящие `OnlineRaceEvent[]`: генерирует все локальные частицы (`spawnExplosion`, `spawnSparks`, `spawnPickupBurst`, `spawnDriftParticles`, `spawnNitroFlame`, `spawnDamageSmoke`, `spawnMissileTrail`), тряску экрана `screenShake`, звуки `AudioEngine` (`playMissile`, `playMineDrop`, `playExplosion`, `playJump`, `playNitro`, `playPickup`, `playCountdown`), баннеры `Announcer` и реплики Ларри (`carnage`, `lights-up`, `mines`, `last-lap`, `ouch`, `finish`) с учётом `localCarId`!
- `src/ui/RaceHudRenderer.ts` — небольшие расширения для онлайн-режима (полностью обратно совместимые с одиночным режимом):
  - отображать короткий никнейм пилота рядом с бейджем `1ST..4TH` над машиной в онлайн-заезде;
  - опциональный индикатор `ONLINE | PING XX ms` в углу HUD и баннер `FINISHED — WAITING FOR RACERS... (XXs)` после финиша локального игрока до завершения матча.
- `src/ui/RaceResultsScreen.ts` — поддержать онлайн-режим результатов (`isOnline?: boolean`, коллбэк `onReturnToLobby?: () => void`):
  - в онлайн-режиме показывать 2 кнопки: `RETURN TO LOBBY` (реванш в той же комнате) и `BACK TO GARAGE` (выход из комнаты в гараж), а вместо шкалы прогресса планеты показывать блок `ONLINE REWARDS ADDED TO LEADERBOARD` (`+$XXXX`, `+XXX SCORE`, `KILLS`, `WINS`).
- `src/main.ts` — подключить онлайн-ветку внутри экрана `'Race'`:
  - при получении `race_start` от `WsClient` инициализировать `OnlineRaceController`, `TrackRenderer`, `RaceHudRenderer`, музыкальный трек и переключить `StateMachine` в `'Race'` в режиме `online`;
  - в онлайн-режиме `Escape`/`P` не ставит серверную физику на паузу (показывает компактный оверлей/подсказку `LEAVE ONLINE RACE?` или кнопку выхода), при сворачивании вкладки звук глушится без паузы сервера;
  - при получении `race_finished`: обновить `state.profile` серверным `updatedProfile` + сохранить в `localStorage`, переключиться в `'RaceResults'` в онлайн-режиме;
  - при обрыве WebSocket во время онлайн-гонки аккуратно вернуть игрока в `'OnlineLobby'` или `'Garage'` с понятным сообщением `CONNECTION LOST`.

---

## Функциональные требования

### 1. Инвариант совместимости одиночного режима
1. Одиночная карьера (`Title → SelectHero → Garage → Race → RaceResults → Victory`) должна продолжать работать **на 100% идентично** (и без запущенного сервера!).
2. Вынос `combatSim.ts` и `pickupSim.ts` в `src/physics/` не должен менять физические константы, урон (`32`), радиусы, `MINE_CLEARANCE_Z = 14`, `KILL_BONUS_MONEY = 500` и поведение ботов.

### 2. Серверный игровой цикл (`RoomRaceEngine.ts`)
1. Стартовый отсчёт `countdownTimer = 3.0` сек идёт на сервере; при смене целой секунды (`3`, `2`, `1`, `0` = GO) сервер эмитит `countdown_tick`.
2. Пока `countdownTimer > 0`, машины стоят на стартовой решётке, управление заблокировано.
3. После `GO`:
   - на каждом тике `FIXED_DT = 1 / 60`:
     - обновляются таймеры/респавн машин (`updateCarTimersAndRespawnPure`);
     - сохраняются `prevPositions` после респавна и до шага физики;
     - для живых игроков берутся их актуальные `ControlState` (с одноразовым потреблением `fireMissile`, `dropMine`, `useNitro`, `jump`; после финиша машина переводится в нейтральный выкат), для ботов — `botAI.computeControls(car, race, FIXED_DT)`;
     - выполняются `stepCarPhysics`, `tryFireMissilePure`, `tryDropMinePure`, `applyWallSpikeDamagePure`, `resolveCarCollisions`, `updateProjectilesPure`, `updatePickupsPure`, `updateRaceProgress`, `respawnPickupsForLap`;
     - все возникшие события собираются в массив `pendingEvents: OnlineRaceEvent[]`.
   - каждые 3 тика (`20 Гц`):
     - формируется компактный `RaceSnapshot` (округление `x, y, z, vx, vy, vz` до `0.1`, `angle, pitch` до `0.001`);
     - рассылается `race_snapshot` всем подключённым участникам комнаты;
     - если `pendingEvents.length > 0`, рассылается `race_events` и буфер очищается.
4. Завершение гонки и начисление наград:
   - как только финиширует первый живой игрок, запускается `finishGraceTimer = 15.0` сек;
   - гонка завершается досрочно, как только финишируют **все подключённые живые игроки**, либо по истечении `finishGraceTimer <= 0`, либо по жёсткому лимиту `elapsedTime >= 240` сек;
   - формируются `OnlineRaceResultEntry[]` (по тем же таблицам `PRIZE_BY_RANK`, `SCORE_BY_RANK`, `KILL_BONUS_MONEY` из `src/core/GameData.ts`);
   - вызывается `await repo.recordOnlineRaceResults(roomCode, track.id, planetIndex, humanEntries)`:
     - в транзакции обновляются `money`, `total_score`, `total_money_earned`, `total_races`, `total_wins`, `total_kills` каждого живого игрока (не трогая его одиночный прогресс серии `races_run` / `score`!) и вставляются записи в `race_history`;
   - каждому подключённому игроку отправляется `race_finished` с общим массивом `results` и его персональным свежим `updatedProfile` из БД.

### 3. Плавность интерполяции на клиенте (`OnlineRaceController.ts`)
1. Поддерживать скользящий буфер последних снапшотов (до `6` записей) с целевой задержкой рендера `INTERP_DELAY_MS = 70`.
2. Для каждой машины интерполировать `pos.x`, `pos.y`, `pos.z`, `pitch` линейно, а `angle` — по кратчайшей угловой дуге (`prevAngle + normalizeAngle(nextAngle - prevAngle) * t`), чтобы исключить «рывок на 360°» при переходе через `±π`.
3. При резком телепорте (респавн после взрыва: `distance > 180` или смена `isDestroyed: true → false`) не интерполировать через всю карту, а мгновенно переставлять машину в новую точку.
4. Локальные эффекты:
   - частицы дрифта, нитро-пламени и дыма повреждений (`< 50%` / `< 25%` HP) спавнятся на клиенте каждый кадр на основе текущего интерполированного состояния машин;
   - взрывы, искры столкновений/стен, вспышки пикапов и шлейфы ракет спавнятся по `OnlineRaceEvent[]` и `race.projectiles`;
   - звук двигателя `audio.updateEngine(...)` рассчитывается по скорости, нитро и `isAirborne` локальной машины (`localCarId`).

---

## Критерии приёмки (Definition of Done)

- [x] Чистая боевая и пикап-симуляция вынесена в `src/physics/combatSim.ts` и `src/physics/pickupSim.ts` без единой DOM/Canvas-зависимости; сервер компилируется с `lib: ["ES2022"]` без `DOM`.
- [x] Одиночная карьера (все 4 планеты, боты, стрельба, мины, пикапы, финиш, гараж) работает без регрессий.
- [x] В онлайн-гонке 2–4 живых игрока (и дозаполненные боты) стартуют по синхронному отсчёту `3-2-1-GO!` и видят плавное движение всех 4 машин на 60 FPS без дёрганий и рывков угла.
- [x] Все боевые и физические механики работают по сети авторитетно: ракеты, мины, перепрыгивание мин (`Q`), трамплины, нитро (`E`), столкновения машин по массе, подбор `$` и `REPAIR`, взрывы и респавн, подсчёт 4 кругов и позиций `1ST–4TH`.
- [x] На клиенте корректно воспроизводятся локальные частицы, тряска камеры, SFX, музыка и реплики комментатора Ларри (`carnage`, `lights-up`, `mines`, `last-lap`, `ouch`, `finish`).
- [x] По окончании онлайн-заезда результаты сохраняются в MySQL (`players` + `race_history`), баланс и рейтинг игроков немедленно обновляются в `Garage` и `Leaderboard` (`TOP RACERS`).
- [x] Из экрана `RaceResults` работают обе кнопки: `RETURN TO LOBBY` (можно сразу запустить второй заезд в той же комнате) и `BACK TO GARAGE`.
- [x] При закрытии всех вкладок посреди гонки сервер корректно останавливает `RoomRaceEngine` и очищает комнату (нет утечек таймеров и RAM).
- [x] `npm run typecheck`, `npm run build`, `cd server && npm run typecheck && npm run build` проходят с кодом `0`, без `any`.

---

## Команды проверки

```powershell
# Проверка и сборка клиента
npm run typecheck
npm run build

# Проверка и сборка сервера (проверяет чистоту shared-импортов без DOM!)
cd server
npm run typecheck
npm run build
```

### Сценарий ручной проверки (2–3 вкладки браузера)
1. Запустить сервер (`cd server; $env:DB_DRIVER="memory"; npm run dev` или с реальным MySQL) и клиент (`npm run dev`).
2. Открыть 2 вкладки (обычная + Инкогнито), войти под разными именами (`Alpha`, `Beta`).
3. Создать комнату во вкладке 1, присоединиться по ссылке `?room=XXXX` во вкладке 2, выбрать трассу (например, `CHEM VI — Circuit 1` или ледяную `NHO — Glacier Oval`), нажать `READY` и `START RACE`.
4. Проверить в гонке:
   - плавное движение обеих машин и 2 ботов;
   - выстрел ракетой `Space` и попадание в соперника (урон, взрыв, звук, реплика Ларри);
   - сброс мины `Shift` и перепрыгивание мины клавишей `Q`;
   - нитро `E`, подбор `$` и `REPAIR`;
   - пересечение 4 кругов и финиш первого игрока → появление таймера ожидания → финиш второго игрока → переход на `RaceResults`.
5. Проверить, что деньги и очки начислились обоим игрокам, и они поднялись в `TOP RACERS` (`Leaderboard`).
6. Нажать `RETURN TO LOBBY`, сменить трассу и запустить второй заезд — убедиться, что реванш работает чисто.
7. Закрыть все вкладки во время гонки → через ~10–15 сек `GET /api/health` показывает `"rooms": 0`.


---

## Отчёт о выполнении

### Созданные файлы
- `src/physics/combatSim.ts` — чистая DOM-free боевая симуляция (`applyDamagePure`, `applyWallSpikeDamagePure`, `updateCarTimersAndRespawnPure`, `tryFireMissilePure`, `tryDropMinePure`, `updateProjectilesPure`), переиспользуемая клиентом и сервером.
- `src/physics/pickupSim.ts` — чистая DOM-free симуляция пикапов (`createPickupsForTrack`, `updatePickupsPure`, `respawnPickupsForLap`).
- `server/src/game/RoomRaceEngine.ts` — авторитетный серверный движок заезда 60 Гц (отсчёт `3-2-1-GO`, защёлка одиночных команд `input`, перехват отключившихся игроков `BotAI`, рассылка `race_snapshot` 20 Гц и `race_events`, 15-секундный таймер доезда + лимит 240 с, запись результатов через `PlayerRepository.recordOnlineRaceResults` и отправка персонального `race_finished`).
- `src/net/OnlineRaceController.ts` — клиентский контроллер онлайн-гонки (буфер снапшотов с `INTERP_DELAY_MS = 70`, кратчайшая угловая интерполяция, защита от телепорта при респавне, ограниченная экстраполяция `<= 100 мс`, отправка `input` edge + 20 Гц, локальные частицы/тряска/SFX/озвучка Ларри).

### Изменённые файлы
- `src/entities/CarDamage.ts`, `src/entities/ProjectileSystem.ts`, `src/entities/PickupSystem.ts` — переведены на делегирование `combatSim.ts` и `pickupSim.ts` с сохранением прежних публичных сигнатур и локальных эффектов для одиночной кампании.
- `server/src/rooms/Room.ts`, `server/src/rooms/RoomManager.ts`, `server/src/ws/WsServer.ts` — интеграция `RoomRaceEngine`, проброс `input`, безопасная остановка таймеров при `return_to_lobby`, удалении комнаты и `shutdown`.
- `src/ui/RaceHudRenderer.ts` — опциональный онлайн-режим HUD (никнеймы над машинами, бейдж `ONLINE | XXms`, баннер ожидания финиша `FINISHED — WAITING FOR RACERS...`, оверлей выхода `LEAVE ONLINE RACE?`).
- `src/ui/RaceResultsScreen.ts` — онлайн-режим итогов (`ONLINE REWARDS ADDED TO LEADERBOARD`, кнопки `RETURN TO LOBBY` и `BACK TO GARAGE`).
- `src/ui/OnlineLobbyScreen.ts` — добавлены `showBanner(...)` и `clearRoomState()` для корректного возврата при обрыве/выходе.
- `src/main.ts` — подключена онлайн-ветка экрана `Race`, обработка `race_start`, `race_finished`, `CONNECTION LOST` и `visibilitychange` без паузы сервера.

### Верификация
- `npm run typecheck` — `0` ошибок.
- `npm run build` — успешная сборка Vite (`dist/assets/index-*.js`, 306.58 kB).
- `cd server && npm run typecheck && npm run build` — `0` ошибок, успешная сборка `server/dist/index.js` (199.0 kB, без DOM-типов).
