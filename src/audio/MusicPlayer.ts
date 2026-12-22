export interface MusicTrackEntry {
  readonly fileName: string;
  readonly title: string;
}

/**
 * Плейлист из 6 реальных MP3-треков гоночного саундтрека в public/audio/music/.
 */
export const RACE_MUSIC_PLAYLIST: readonly MusicTrackEntry[] = [
  { fileName: '01 - Bad to the Bone.mp3', title: 'BAD TO THE BONE' },
  { fileName: '02 - Born to be Wild.mp3', title: 'BORN TO BE WILD' },
  { fileName: '03 - Paranoid.mp3', title: 'PARANOID' },
  { fileName: '04 - Peter Gunn.mp3', title: 'PETER GUNN' },
  { fileName: '05 - Highway Star.mp3', title: 'HIGHWAY STAR' },
  { fileName: '06 - Radar Love.mp3', title: 'RADAR LOVE' },
];

export const MUSIC_VOLUME = 0.28;
const DUCK_MULTIPLIER = 0.7; // Приглушение на 30% (~0.196) во время реплик комментатора
const DUCK_TRANSITION_MS = 160; // Плавный переход громкости (120–220 мс)

export interface MusicPlayerCallbacks {
  onTrackChange?: (title: string) => void;
  onAllTracksFailed?: () => void;
}

/**
 * Строит относительный URL для MP3-трека с учётом BASE_URL Vite (base: './').
 */
function buildMusicUrl(fileName: string): string {
  return `${import.meta.env.BASE_URL}audio/music/${encodeURIComponent(fileName)}`;
}

/**
 * Плеер гоночного MP3-плейлиста на одном переиспользуемом HTMLAudioElement:
 * - автопереход к следующему треку по событию ended;
 * - ручное переключение nextTrack() и сдвиг трека между заездами;
 * - пауза с сохранением позиции и повтор запуска после разблокировки автоплея;
 * - плавный ducking громкости на время речи комментатора Ларри;
 * - автоматический пропуск битых файлов и fallback-сигнал при отказе всех треков.
 */
export class MusicPlayer {
  private readonly audio: HTMLAudioElement | null;
  private readonly failedIndices = new Set<number>();

  private onTrackChange: ((title: string) => void) | null;
  private onAllTracksFailed: (() => void) | null;

  private currentIndex = 0;
  private loadedIndex: number | null = null;
  private hasStartedOnce = false;
  private notifiedForCurrentStart = false;
  private isPlaying = false;
  private pendingPlay = false;
  private muted = false;
  private ducked = false;
  private currentVolume = MUSIC_VOLUME;
  private duckRafId: number | null = null;
  private allFailedNotified = false;
  private destroyed = false;

  constructor(callbacks: MusicPlayerCallbacks = {}) {
    this.onTrackChange = callbacks.onTrackChange ?? null;
    this.onAllTracksFailed = callbacks.onAllTracksFailed ?? null;

    let audio: HTMLAudioElement | null = null;
    if (typeof Audio !== 'undefined') {
      try {
        audio = new Audio();
        audio.preload = 'auto';
        audio.loop = false;
        audio.volume = MUSIC_VOLUME;
        audio.addEventListener('ended', this.handleEnded);
        audio.addEventListener('error', this.handleError);
      } catch {
        audio = null;
      }
    }
    this.audio = audio;
  }

  public setOnTrackChange(callback: ((title: string) => void) | null): void {
    this.onTrackChange = callback;
  }

  /**
   * Запускает текущий трек или продолжает воспроизведение с позиции паузы.
   */
  public start(): void {
    if (this.destroyed) {
      return;
    }
    if (!this.audio || this.areAllTracksFailed()) {
      this.notifyAllTracksFailed();
      return;
    }

    const validIndex = this.findAvailableIndex(this.currentIndex, true);
    if (validIndex === null) {
      this.notifyAllTracksFailed();
      return;
    }

    this.currentIndex = validIndex;
    this.isPlaying = true;
    this.hasStartedOnce = true;

    if (this.loadedIndex !== this.currentIndex) {
      this.loadTrack(this.currentIndex);
      this.notifiedForCurrentStart = false;
    }

    this.applyEffectiveVolume();

    if (!this.notifiedForCurrentStart) {
      this.notifiedForCurrentStart = true;
      const entry = RACE_MUSIC_PLAYLIST[this.currentIndex];
      if (entry) {
        this.onTrackChange?.(entry.title);
      }
    }

    this.attemptPlay();
  }

  /**
   * Ставит воспроизведение на паузу без сброса позиции (для Esc/P и visibilitychange).
   */
  public pause(): void {
    this.isPlaying = false;
    this.pendingPlay = false;
    if (this.audio) {
      this.audio.pause();
    }
  }

  /**
   * Останавливает воспроизведение и сбрасывает позицию трека в начало.
   */
  public stop(): void {
    this.isPlaying = false;
    this.pendingPlay = false;
    this.notifiedForCurrentStart = false;
    if (this.audio) {
      this.audio.pause();
      try {
        this.audio.currentTime = 0;
      } catch {
        // Игнорируем ошибку, если медиа ещё не загрузило метаданные
      }
    }
  }

  /**
   * Переключает плейлист на следующий доступный трек, сбрасывает позицию и запускает его.
   */
  public nextTrack(): string | null {
    if (this.destroyed || !this.audio || this.areAllTracksFailed()) {
      this.notifyAllTracksFailed();
      return null;
    }

    const nextIndex = this.findAvailableIndex(this.currentIndex + 1, true);
    if (nextIndex === null) {
      this.notifyAllTracksFailed();
      return null;
    }

    this.currentIndex = nextIndex;
    this.loadTrack(nextIndex);
    this.isPlaying = true;
    this.hasStartedOnce = true;
    this.notifiedForCurrentStart = true;
    this.applyEffectiveVolume();

    const entry = RACE_MUSIC_PLAYLIST[nextIndex];
    this.onTrackChange?.(entry.title);
    this.attemptPlay();
    return entry.title;
  }

  /**
   * Сдвигает индекс на следующий трек перед началом нового заезда,
   * чтобы каждый новый заезд начинался с новой композиции.
   */
  public advanceTrackForNewRace(): void {
    this.stop();
    if (!this.hasStartedOnce || this.areAllTracksFailed()) {
      return;
    }

    const nextIndex = this.findAvailableIndex(this.currentIndex + 1, true);
    if (nextIndex !== null) {
      this.currentIndex = nextIndex;
      this.loadedIndex = null;
    }
  }

  public getCurrentTrackTitle(): string | null {
    if (!this.audio || this.areAllTracksFailed()) {
      return null;
    }
    return RACE_MUSIC_PLAYLIST[this.currentIndex]?.title ?? null;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyEffectiveVolume();
  }

  /**
   * Плавно (за ~160 мс) приглушает или возвращает громкость музыки при речи комментатора.
   */
  public setDucked(ducked: boolean): void {
    if (this.ducked === ducked) {
      return;
    }
    this.ducked = ducked;
    const targetVolume = ducked ? MUSIC_VOLUME * DUCK_MULTIPLIER : MUSIC_VOLUME;
    this.animateVolumeTo(targetVolume);
  }

  /**
   * Возвращает true, если запуск MP3 был отложен из-за политики автоплея браузера.
   */
  public hasPendingPlay(): boolean {
    return this.pendingPlay;
  }

  /**
   * Повторно запускает трек после пользовательского жеста, если ранее браузер заблокировал автоплей.
   */
  public retryPendingPlay(): void {
    if (this.destroyed || !this.pendingPlay || !this.isPlaying || this.muted) {
      return;
    }
    this.attemptPlay();
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.cancelDuckAnimation();
    this.stop();
    if (this.audio) {
      this.audio.removeEventListener('ended', this.handleEnded);
      this.audio.removeEventListener('error', this.handleError);
      this.loadedIndex = null;
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    this.onTrackChange = null;
    this.onAllTracksFailed = null;
  }

  private areAllTracksFailed(): boolean {
    return this.failedIndices.size >= RACE_MUSIC_PLAYLIST.length;
  }

  private findAvailableIndex(startIndex: number, wrap: boolean): number | null {
    const total = RACE_MUSIC_PLAYLIST.length;
    if (total === 0 || this.areAllTracksFailed()) {
      return null;
    }
    const count = wrap ? total : Math.max(0, total - startIndex);
    for (let offset = 0; offset < count; offset += 1) {
      const idx = (startIndex + offset) % total;
      if (!this.failedIndices.has(idx)) {
        return idx;
      }
    }
    return null;
  }

  private loadTrack(index: number): void {
    if (!this.audio) {
      return;
    }
    const entry = RACE_MUSIC_PLAYLIST[index];
    if (!entry) {
      return;
    }
    this.audio.pause();
    this.loadedIndex = index;
    this.audio.src = buildMusicUrl(entry.fileName);
    try {
      this.audio.currentTime = 0;
    } catch {
      // Игнорируем до готовности метаданных
    }
    this.audio.load();
  }

  private attemptPlay(): void {
    if (!this.audio || this.destroyed) {
      return;
    }
    const playPromise = this.audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          this.pendingPlay = false;
        })
        .catch((error: unknown) => {
          const isNotAllowed =
            error instanceof DOMException && error.name === 'NotAllowedError';
          if (isNotAllowed) {
            this.pendingPlay = true;
          }
        });
    }
  }

  private applyEffectiveVolume(): void {
    if (!this.audio) {
      return;
    }
    this.audio.muted = this.muted;
    this.audio.volume = Math.max(0, Math.min(1, this.currentVolume));
  }

  private animateVolumeTo(targetVolume: number): void {
    this.cancelDuckAnimation();
    const startVolume = this.currentVolume;
    const delta = targetVolume - startVolume;
    if (Math.abs(delta) < 0.001 || typeof requestAnimationFrame === 'undefined') {
      this.currentVolume = targetVolume;
      this.applyEffectiveVolume();
      return;
    }

    const startTime = performance.now();
    const step = (now: number): void => {
      if (this.destroyed) {
        this.duckRafId = null;
        return;
      }
      const t = Math.min(1, Math.max(0, (now - startTime) / DUCK_TRANSITION_MS));
      // Плавная кубическая кривая ease-out для мягкого приглушения без щелчков
      const eased = 1 - Math.pow(1 - t, 3);
      this.currentVolume = startVolume + delta * eased;
      this.applyEffectiveVolume();

      if (t < 1) {
        this.duckRafId = requestAnimationFrame(step);
      } else {
        this.duckRafId = null;
      }
    };

    this.duckRafId = requestAnimationFrame(step);
  }

  private cancelDuckAnimation(): void {
    if (this.duckRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.duckRafId);
      this.duckRafId = null;
    }
  }

  private notifyAllTracksFailed(): void {
    this.isPlaying = false;
    this.pendingPlay = false;
    if (!this.allFailedNotified) {
      this.allFailedNotified = true;
      this.onAllTracksFailed?.();
    }
  }

  private readonly handleEnded = (): void => {
    if (this.destroyed || !this.isPlaying) {
      return;
    }
    this.nextTrack();
  };

  private readonly handleError = (): void => {
    if (this.destroyed || this.loadedIndex === null) {
      return;
    }
    this.failedIndices.add(this.loadedIndex);
    this.loadedIndex = null;

    if (this.areAllTracksFailed()) {
      this.notifyAllTracksFailed();
      return;
    }

    if (this.isPlaying) {
      this.nextTrack();
    }
  };
}
