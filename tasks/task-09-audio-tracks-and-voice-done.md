# Задача: task-09-audio-tracks-and-voice

**Статус:** DONE
**Исполнитель:** Кодер
**Зависимости:** `task-05-audio-and-progression-done.md`, `task-08-garage-visual-polish-done.md`

---

## Цель

Подключить реальный гоночный саундтрек из 6 MP3-треков (`/public/audio/music/`) и голосовые реплики комментатора Ларри (`/public/audio/voice/`) с плавным приглушением музыки (`ducking`), сохранив процедурные SFX (`SfxSynth`) и процедурный 16-битный рок-рифф (`RockMusicSequencer`) в гараже и на экране результатов.

---

## Затрагиваемые модули и файлы

- `src/types/game.ts` (и реэкспорт в `src/types/index.ts`) — добавить тип `VoiceEvent`.
- `src/audio/MusicPlayer.ts` *(новый файл)* — плеер гоночного MP3-плейлиста с автопереходом, переключением трека, паузой/возобновлением, fallback-сигналом и плавным `ducking`.
- `src/audio/VoicePlayer.ts` *(новый файл)* — контроллер озвучки комментатора Ларри с приоритетами, cooldown, защитой от наложения реплик и уведомлением о начале/конце речи для `ducking`.
- `src/audio/AudioEngine.ts` — маршрутизация режимов (`garage` → `RockMusicSequencer`, `race` → `MusicPlayer` с fallback на `RockMusicSequencer`), интеграция `VoicePlayer`, единое управление `unlock` / `mute` / `paused` / `hidden` / `destroy`, методы `nextTrack()`, `getCurrentTrackTitle()`, `playVoice(event)`.
- `src/main.ts` — вызовы `audio.playVoice(...)` на событиях заезда, обработка горячей клавиши `N` (следующий трек в гонке), передача тоста названия трека в `RaceHudRenderer`.
- `src/ui/RaceHudRenderer.ts` — отображение компактного тоста `♪ TRACK: <TITLE>` (не перетирая центрального комментатора `Announcer`), расширение нижней плашки подсказок с `| N: TRACK`, обновление подписи кнопки Mute (`AUDIO: ON/OFF [M]`).

---

## 1. Фактическая структура ассетов

### 1.1 Гоночная музыка (`/public/audio/music/`)
В каталоге уже лежат 6 MP3-файлов:
1. `01 - Bad to the Bone.mp3` → отображаемое название: `BAD TO THE BONE`
2. `02 - Born to be Wild.mp3` → `BORN TO BE WILD`
3. `03 - Paranoid.mp3` → `PARANOID`
4. `04 - Peter Gunn.mp3` → `PETER GUNN`
5. `05 - Highway Star.mp3` → `HIGHWAY STAR`
6. `06 - Radar Love.mp3` → `RADAR LOVE`

### 1.2 Голос комментатора Ларри (`/public/audio/voice/`)
- Перед реализацией `VoicePlayer.ts` **обязательно просканировать фактическое содержимое `/public/audio/voice/`** (поддерживаются `.mp3`, `.wav`, `.ogg`).
- **Важно:** файлы в `/public/audio/voice/WAVs/` (`lead_guitar.wav`, `snare1.wav`, `bass_guitar.wav` и т.д.) и `Rock n' Roll Racing.sf2` — это SoundFont и сэмплы музыкальных инструментов. Их **запрещено** подключать как голос Ларри или UI-эффекты.
- Ожидаемые события `VoiceEvent` и рекомендуемые имена файлов (если пользователь положил файлы с иными понятными именами — сопоставить их по смыслу и прописать точные фактические имена в конфиге `VOICE_TRACK_FILES`; допускается несколько файлов-вариаций в массиве на одно событие):

| `VoiceEvent` | Рекомендуемые имена файлов | Смысл реплики Ларри | Приоритет |
|---|---|---|---|
| `'carnage'` | `carnage.mp3` / `.wav` | Старт заезда (`LET THE CARNAGE BEGIN!`) | 4 |
| `'finish'` | `finish.mp3` / `.wav` | Пересечение финишной черты игроком | 5 (высший) |
| `'last-lap'` | `last-lap.mp3` / `.wav` | Вход игрока на последний круг (`FINAL LAP!`) | 4 |
| `'lights-up'` | `lights-up.mp3` / `.wav` | Попадание/уничтожение соперника игроком (`LIGHTS HIM UP!`) | 3 |
| `'mines'` | `mines.mp3` / `.wav` | Сброс мины игроком | 2 |
| `'ouch'` | `ouch.mp3` / `.wav` | Получение игроком ощутимого урона | 2 |

### 1.3 Формирование URL (критично для `vite.config.ts` с `base: './'`)
- **Запрещено** хардкодить ведущий слэш `/audio/...` — при `base: './'` в production-сборке из подкаталога такие пути дают `404`.
- Все пути строить строго через `import.meta.env.BASE_URL` и `encodeURIComponent` для имени файла:
  ```ts
  const url = `${import.meta.env.BASE_URL}audio/music/${encodeURIComponent(fileName)}`;
  const voiceUrl = `${import.meta.env.BASE_URL}audio/voice/${encodeURIComponent(fileName)}`;
  ```

---

## 2. Функциональные требования

### 2.1 Тип `VoiceEvent` (`src/types/game.ts`)
Добавить и реэкспортировать в `src/types/index.ts`:
```ts
export type VoiceEvent =
  | 'carnage'
  | 'lights-up'
  | 'mines'
  | 'last-lap'
  | 'ouch'
  | 'finish';
```

### 2.2 Плеер гоночной музыки (`src/audio/MusicPlayer.ts`)
1. Хранит типизированный плейлист из 6 треков (`fileName`, `title`) и индекс текущего трека. При старте первого заезда можно начинать с индекса `0` или случайного трека; при последующих заездах — продолжать плейлист по кругу (переходить к следующему треку при старте нового заезда, чтобы музыка не надоедала).
2. Использует один переиспользуемый `HTMLAudioElement` (`preload = 'auto'`) для предотвращения утечек памяти и наложения нескольких треков.
3. По событию `ended` автоматически переключает индекс на следующий доступный трек и запускает его, уведомляя внешний коллбэк `onTrackChange(title: string)`.
4. Реализует методы:
   - `start(): void` — запускает текущий трек (если он был на паузе — продолжает с текущей позиции; если `src` ещё не загружен — загружает текущий трек);
   - `pause(): void` — ставит воспроизведение на паузу без сброса позиции;
   - `stop(): void` — ставит на паузу и сбрасывает позицию (`currentTime = 0`);
   - `nextTrack(): string | null` — переключает на следующий не-битый трек, сбрасывает `currentTime = 0`, запускает воспроизведение и возвращает `title` (или `null`, если все треки недоступны);
   - `advanceTrackForNewRace(): void` — сдвигает индекс на следующий трек перед началом нового заезда (сбрасывая позицию);
   - `getCurrentTrackTitle(): string | null`;
   - `setMuted(muted: boolean): void`;
   - `setDucked(ducked: boolean): void` — плавно (за `~120–220 мс`) меняет громкость между `MUSIC_VOLUME` (`0.28`) и `MUSIC_VOLUME * 0.7` (`~0.196`, приглушение на 30%), корректно учитывая `muted`;
   - `retryPendingPlay(): void` — повторная попытка `.play()` после `AudioEngine.unlock()`, если браузер заблокировал автоплей;
   - `destroy(): void` — снимает все слушатели, останавливает таймер/RAF плавного `ducking` и освобождает элемент.
5. **Защита от ошибок и автоплея:**
   - Каждый вызов `audio.play()` обрабатывает возвращаемый `Promise` (`.catch(...)`): если это ошибка автоплея (`NotAllowedError`), выставляется флаг `pendingPlay = true` для запуска при следующем пользовательском жесте.
   - При ошибке загрузки файла (`error` на `HTMLAudioElement`) трек помечается в `failedIndices: Set<number>`, и плеер автоматически пробует следующий трек.
   - Если все 6 треков помечены как недоступные — плеер останавливается и вызывает коллбэк `onAllTracksFailed()`, чтобы `AudioEngine` без ошибок переключился на процедурный `RockMusicSequencer('race')`.

### 2.3 Плеер озвучки комментатора Ларри (`src/audio/VoicePlayer.ts`)
1. Хранит карту `VOICE_TRACK_FILES: Record<VoiceEvent, readonly string[]>` с **фактическими именами файлов**, найденными в `/public/audio/voice/` (исключая `WAVs/` и `.sf2`). Если для какого-то события файла пока нет — оставляется пустой массив `[]`, и **никаких сетевых запросов и 404 в консоли не происходит**.
2. Если в массиве события несколько файлов — выбирается случайный файл (с защитой от повторения одного и того же файла два раза подряд).
3. Использует переиспользуемый `HTMLAudioElement` с базовой громкостью `VOICE_VOLUME = 0.85`.
4. **Приоритеты и анти-спам:**
   - Одновременно может звучать только одна реплика (никакой какофонии).
   - Пока реплика играет: новая реплика с **более высоким** приоритетом прерывает текущую; новая реплика с **равным или меньшим** приоритетом игнорируется.
   - Индивидуальные cooldown (по `performance.now()`):
     - `'ouch'` — `3.0 с`;
     - `'mines'` — `3.5 с`;
     - `'lights-up'` — `2.5 с`;
     - `'carnage'`, `'last-lap'`, `'finish'` — без ограничения (или `1.0 с`).
5. **Интеграция с `ducking`:**
   - При старте воспроизведения реплики вызывает `onSpeakingChange(true)`.
   - При завершении (`ended`), ошибке (`error`), `stop()`, `pause()` или `destroy()` гарантированно вызывает `onSpeakingChange(false)` (чтобы музыка никогда не оставалась «залипшей» на пониженной громкости).
6. **Отказоустойчивость:**
   - Если указанный в карте файл не загрузился (`error`), его URL добавляется в `failedUrls: Set<string>` — повторных запросов к нему больше не будет, ошибок в консоль игра не выбрасывает.
7. Поддерживает `setMuted(muted: boolean)`, `setPaused(paused: boolean)` (при паузе/сворачивании вкладки реплика ставится на паузу или останавливается со снятием `ducking`), `stop()`, `destroy()`.

### 2.4 Маршрутизация и баланс в `src/audio/AudioEngine.ts`
1. **Разделение режимов музыки:**
   - `startMusic('garage')` (экраны `Garage` и `RaceResults`): `MusicPlayer.stop()`, `VoicePlayer.stop()`, запускается процедурный `RockMusicSequencer('garage')`.
   - `startMusic('race')` (экран `Race`): останавливается `RockMusicSequencer`, запускается `MusicPlayer` (если `MusicPlayer` сообщил `onAllTracksFailed` — автоматически запускается `RockMusicSequencer('race')` как fallback).
   - `stopMusic()` (экран `Title`): останавливаются `RockMusicSequencer`, `MusicPlayer` и `VoicePlayer`.
2. **Единое состояние `muted` / `paused` / `hidden`:**
   - При `paused = true` или `hidden = true` или `muted = true`: `SfxSynth.stopEngine()`, `RockMusicSequencer.stop()`, `MusicPlayer.pause()` (сохраняет позицию трека в гонке!), `VoicePlayer.setPaused(true)` / `setMuted(true)`.
   - При возврате (`!muted && !paused && !hidden`): в режиме `'race'` `MusicPlayer` продолжает с места паузы; в режиме `'garage'` возобновляется `RockMusicSequencer('garage')`.
   - При `unlock()` помимо `AudioContext.resume()` вызывается `MusicPlayer.retryPendingPlay()`.
3. **Баланс громкости:**
   - Web Audio `DEFAULT_MASTER_VOLUME = 0.35` (в пределах инварианта `<= 0.35`, с существующим `DynamicsCompressorNode`, чтобы процедурные SFX мотора/ракет/взрывов не терялись на фоне MP3).
   - `MUSIC_VOLUME = 0.28` (`ducked` → `0.196`, `-30%`).
   - `VOICE_VOLUME = 0.85`.
4. **Публичное API `AudioEngine`:**
   - `setOnTrackChange(callback: ((title: string) => void) | null): void` — подписка на смену трека (старт заезда, автопереход `ended`, ручное нажатие `N`).
   - `nextTrack(): string | null` — переключает трек в `MusicPlayer` (только когда `desiredMusicMode === 'race'` и MP3-режим активен).
   - `getCurrentTrackTitle(): string | null`.
   - `prepareNextRaceTrack(): void` — вызывается при входе в новый заезд, чтобы следующий заезд начинался со следующего трека плейлиста.
   - `playVoice(event: VoiceEvent): void` — проигрывает реплику, если `!muted && !paused && !hidden`.

### 2.5 Интеграция в `src/main.ts` и `src/ui/RaceHudRenderer.ts`
1. **Точки вызова `audio.playVoice(...)` в `src/main.ts`:**
   - Старт гонки (`race.countdownTimer <= 0`, рядом с `announcer.announceStart()`) → `audio.playVoice('carnage')`.
   - Попадание игрока по сопернику или уничтожение соперника игроком (`hitEvents`, где `attacker?.isPlayer && target && !target.isPlayer`) → `audio.playVoice('lights-up')`.
   - Сброс мины игроком (`car.isPlayer && mineRes === 'fired'`) → `audio.playVoice('mines')`.
   - Вход игрока на последний круг (`lapEv.car.isPlayer && lapEv.isFinalLap`) → `audio.playVoice('last-lap')`.
   - Получение урона игроком:
     - попадание вражеского снаряда по игроку (`hitEvents`, где `target?.isPlayer && (!attacker || attacker.id !== target.id)`) → `audio.playVoice('ouch')`;
     - сильный удар игрока о шипастый отбойник (`car.isPlayer && spikeDmg.damage >= 8`) → `audio.playVoice('ouch')`.
   - Пересечение финишной черты игроком (`progressEvents.playerFinished`, в момент запуска `finishDelayTimer`) → `audio.playVoice('finish')`.
2. **Клавиша `N` и уведомление о треке:**
   - В состоянии `Race` нажатие `KeyN` (`input.wasJustPressed('KeyN')`) вызывает `audio.unlock()` и `audio.nextTrack()`.
   - При смене трека (нажатие `N`, автопереход по `ended`, старт заезда в MP3-режиме) в HUD на `2.4 сек` показывается компактный бейдж `♪ TRACK: <TITLE>` (например, `♪ TRACK: PARANOID`) в нижней левой области **над** строкой подсказок (`y = canvasHeight - 58`), с плавным исчезновением в последние `0.5 сек` — так он **не мешает** и не перетирает центрального комментатора `Announcer`.
3. **Обновление `src/ui/RaceHudRenderer.ts`:**
   - Расширить нижнюю плашку подсказок (`renderControlsHint`) до `655px` (чтобы текст гарантированно помещался с запасом) и обновить строку на:
     `'ARROWS/WASD: DRIVE | SPC: MISSILE | SHF: MINE | E: NITRO | Q: JUMP | M: MUTE | N: TRACK'`
   - Обновить подпись кнопки Mute (`renderMuteButton`) с `SFX: ON [M]` / `SFX: OFF [M]` на `AUDIO: ON [M]` / `AUDIO: OFF [M]`.
   - Добавить метод/параметр для рендера тоста названия трека (`trackToast: { title: string; ttl: number } | null`).

---

## 3. Критерии приёмки (Definition of Done)

- [x] В `src/types/game.ts` и `src/types/index.ts` экспортируется тип `VoiceEvent`; отсутствуют `any`, `@ts-ignore`, `@ts-nocheck`.
- [x] Созданы `src/audio/MusicPlayer.ts` и `src/audio/VoicePlayer.ts`; все URL строятся через `import.meta.env.BASE_URL` + `encodeURIComponent`.
- [x] В `Garage` и `RaceResults` продолжает играть процедурный 16-битный рок-рифф (`RockMusicSequencer`); в `Title` музыка выключена.
- [x] В `Race` после пользовательского взаимодействия играет MP3-плейлист из `/public/audio/music/` с автопереходом по `ended`, а при недоступности всех MP3 срабатывает fallback на процедурный секвенсор.
- [x] Клавиша `N` в гонке переключает MP3-треки по кругу и показывает компактный бейдж `♪ TRACK: <TITLE>` в HUD, не затирая реплики комментатора.
- [x] Клавиша `M` (и кнопка `AUDIO: ON/OFF [M]`) глобально включает/выключает музыку, SFX и голос и синхронизируется с `profile.soundMuted` в `localStorage`.
- [x] Пауза (`Esc`/`P`) и сворачивание вкладки (`visibilitychange`) ставят MP3-трек на паузу, а после возврата возобновляют с той же позиции.
- [x] Все реальные голосовые файлы Ларри из `/public/audio/voice/` подключены в `VOICE_TRACK_FILES` (файлы из `WAVs/` и `.sf2` проигнорированы), проигрываются на событиях `carnage`, `lights-up`, `mines`, `last-lap`, `ouch`, `finish` с приоритетами, cooldown и плавным `ducking` музыки (`-30%`).
- [x] При отсутствии файлов голоса для части (или всех) событий в консоли браузера **нет** ошибок и спама 404.
- [x] Нижняя плашка подсказок в HUD аккуратно вмещает `M: MUTE | N: TRACK` без выхода текста за рамку.
- [x] `npm run typecheck` и `npm run build` завершаются с кодом `0`.

---

## 4. Команды проверки и ручной сценарий

```powershell
npm run typecheck
npm run build
npm run dev
```

**Сценарий ручной проверки в браузере:**
1. Открыть игру на `Title` — тишина, в консоли 0 ошибок.
2. Перейти в `Garage` — играет процедурный 16-битный рок-рифф (не MP3).
3. Нажать `RACE` — процедурный рифф выключается, стартует реальный MP3-трек из `/public/audio/music/`, внизу слева появляется `♪ TRACK: ...`, на `GO!` звучит реплика Ларри `'carnage'` с заметным приглушением музыки (`ducking`) и последующим возвратом громкости.
4. Несколько раз нажать `N` — треки сменяются по кругу (6 штук), бейдж обновляется.
5. Нажать `Esc`/`P` и свернуть/развернуть вкладку — музыка ставится на паузу и продолжает с того же места.
6. Нажать `M` дважды и обновить страницу — состояние Mute сохраняется и глушит/включает все 3 слоя (музыка, SFX, голос).
7. Проверить события заезда: попадание ракетой (`lights-up`), сброс мины (`mines`), получение урона (`ouch`), вход на 4-й круг (`last-lap`), финиш (`finish`) → переход на `RaceResults` и `Garage` (снова играет процедурный рифф).
8. Открыть DevTools → Console и Network: убедиться, что нет необработанных ошибок и повторных 404-запросов.


---

## Отчёт о выполнении

### Созданные файлы
- `src/audio/MusicPlayer.ts` — плеер гоночного MP3-плейлиста (6 треков из `public/audio/music/` через `import.meta.env.BASE_URL` + `encodeURIComponent`), автопереход по `ended`, ручное переключение `nextTrack()`, сдвиг трека между заездами `advanceTrackForNewRace()`, пауза без сброса позиции, обработка `NotAllowedError` (`retryPendingPlay()`), плавный `ducking` (`-30%` за ~160 мс) и fallback-сигнал при отказе всех треков.
- `src/audio/VoicePlayer.ts` — контроллер озвучки комментатора Ларри (`VOICE_TRACK_FILES` сопоставлен с фактическими `.mp3` в `public/audio/voice/`, `WAVs/` и `.sf2` исключены), приоритеты, cooldown (`ouch` 3.0 с, `mines` 3.5 с, `lights-up` 2.5 с, остальные 1.0 с), защита от повторения одного файла подряд, гарантированный сброс `ducking` и кэширование битых URL.
- `src/vite-env.d.ts` — декларация `/// <reference types="vite/client" />` для строгой типизации `import.meta.env.BASE_URL`.

### Изменённые файлы
- `src/types/game.ts` — добавлен тип `VoiceEvent` (реэкспортирован в `src/types/index.ts`).
- `src/audio/AudioEngine.ts` — маршрутизация режимов (`garage` → `RockMusicSequencer`, `race` → `MusicPlayer` с fallback на `RockMusicSequencer`, `stopMusic` → остановка всех слоёв), интеграция `VoicePlayer` и `ducking`, единое управление `unlock`/`muted`/`paused`/`hidden`/`destroy`, методы `setOnTrackChange`, `nextTrack`, `getCurrentTrackTitle`, `prepareNextRaceTrack`, `playVoice`, `stopVoice`.
- `src/main.ts` — вызовы `audio.playVoice(...)` на событиях `carnage`, `lights-up`, `mines`, `last-lap`, `ouch`, `finish`, обработка клавиши `N`, таймер и передача `trackToast` в HUD.
- `src/ui/RaceHudRenderer.ts` — компактный тост `♪ TRACK: <TITLE>` над строкой подсказок с плавным исчезновением в последние 0.5 с, расширенная плашка подсказок (`655px`) с `| N: TRACK`, обновлённая кнопка `AUDIO: ON/OFF [M]`.

### Верификация
- `npm run typecheck` (`tsc --noEmit`): **OK (код 0)**.
- `npm run build` (`tsc --noEmit && vite build`): **OK (код 0)**.
- Заметка для Архитектора: в `src/entities/CarDamage.ts` поле урона в `DamageResult` называется `amount` (использовано `spikeDmg.amount >= 8`), а в `src/vite-env.d.ts` добавлена стандартная директива `vite/client` для типизации `import.meta.env.BASE_URL`.
