import type { VoiceEvent } from '../types/index.ts';

/**
 * Карта фактических голосовых файлов комментатора Ларри из public/audio/voice/.
 * Инструментальные сэмплы из WAVs/ и SoundFont (.sf2) намеренно исключены.
 */
export const VOICE_TRACK_FILES: Record<VoiceEvent, readonly string[]> = {
  carnage: ['carnage.mp3', 'green-flag.mp3'],
  'lights-up': ['lights-up.mp3', 'hot-fury.mp3', 'time-zone.mp3'],
  mines: ['mines.mp3'],
  'last-lap': ['last-lap.mp3'],
  ouch: ['ouch.mp3', 'hammered.mp3', 'wipe-out.mp3', 'whoa.mp3'],
  finish: ['knockout.mp3', 'dominating.mp3'],
};

/**
 * Приоритеты реплик: более высокий приоритет может прервать текущую фразу.
 */
const VOICE_PRIORITY: Record<VoiceEvent, number> = {
  finish: 5,
  carnage: 4,
  'last-lap': 4,
  'lights-up': 3,
  mines: 2,
  ouch: 2,
};

/**
 * Анти-спам cooldown (в мс) для каждого типа события.
 */
const VOICE_COOLDOWN_MS: Record<VoiceEvent, number> = {
  ouch: 3000,
  mines: 3500,
  'lights-up': 2500,
  carnage: 1000,
  'last-lap': 1000,
  finish: 1000,
};

export const VOICE_VOLUME = 0.85;

/**
 * Строит относительный URL для голосового файла с учётом BASE_URL Vite (base: './').
 */
function buildVoiceUrl(fileName: string): string {
  return `${import.meta.env.BASE_URL}audio/voice/${encodeURIComponent(fileName)}`;
}

/**
 * Контроллер озвучки комментатора Ларри на базе одного переиспользуемого HTMLAudioElement:
 * - защита от наложения (играет строго одна реплика с учётом приоритета);
 * - индивидуальные cooldown на события и защита от повтора одного файла подряд;
 * - гарантированное уведомление onSpeakingChange(true/false) для ducking музыки;
 * - кэширование битых URL без повторных 404-запросов и ошибок в консоли.
 */
export class VoicePlayer {
  private readonly audio: HTMLAudioElement | null;
  private readonly failedUrls = new Set<string>();
  private readonly lastFileByEvent = new Map<VoiceEvent, string>();
  private readonly lastPlayedAtByEvent = new Map<VoiceEvent, number>();

  private onSpeakingChange: ((speaking: boolean) => void) | null;
  private isSpeaking = false;
  private activePriority = -1;
  private activeUrl: string | null = null;
  private muted = false;
  private paused = false;
  private destroyed = false;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange ?? null;

    let audio: HTMLAudioElement | null = null;
    if (typeof Audio !== 'undefined') {
      try {
        audio = new Audio();
        audio.preload = 'none';
        audio.loop = false;
        audio.volume = VOICE_VOLUME;
        audio.addEventListener('ended', this.handleEnded);
        audio.addEventListener('error', this.handleError);
      } catch {
        audio = null;
      }
    }
    this.audio = audio;
  }

  /**
   * Запускает реплику комментатора Ларри по игровому событию с учётом приоритета и cooldown.
   */
  public play(event: VoiceEvent): void {
    if (this.destroyed || this.muted || this.paused || !this.audio) {
      return;
    }

    const now = performance.now();
    const lastPlayedAt = this.lastPlayedAtByEvent.get(event);
    if (lastPlayedAt !== undefined && now - lastPlayedAt < VOICE_COOLDOWN_MS[event]) {
      return;
    }

    const priority = VOICE_PRIORITY[event];
    if (this.isSpeaking && priority <= this.activePriority) {
      return;
    }

    const selectedFile = this.pickFileForEvent(event);
    if (!selectedFile) {
      return;
    }

    const url = buildVoiceUrl(selectedFile);
    this.lastFileByEvent.set(event, selectedFile);
    this.lastPlayedAtByEvent.set(event, now);

    this.audio.pause();
    this.activeUrl = url;
    this.activePriority = priority;
    this.audio.src = url;
    this.audio.muted = this.muted;
    this.audio.volume = VOICE_VOLUME;
    try {
      this.audio.currentTime = 0;
    } catch {
      // Игнорируем до загрузки метаданных
    }

    this.setSpeaking(true);

    const playPromise = this.audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.catch(() => {
        if (this.activeUrl === url) {
          this.finishSpeaking();
        }
      });
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.audio) {
      this.audio.muted = muted;
    }
    if (muted) {
      this.stop();
    }
  }

  public setPaused(paused: boolean): void {
    if (this.paused === paused) {
      return;
    }
    this.paused = paused;
    if (paused) {
      this.stop();
    }
  }

  /**
   * Немедленно останавливает текущую реплику и гарантированно снимает ducking.
   */
  public stop(): void {
    if (this.audio) {
      this.audio.pause();
      try {
        this.audio.currentTime = 0;
      } catch {
        // Игнорируем до загрузки метаданных
      }
    }
    this.finishSpeaking();
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.stop();
    if (this.audio) {
      this.audio.removeEventListener('ended', this.handleEnded);
      this.audio.removeEventListener('error', this.handleError);
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    this.onSpeakingChange = null;
  }

  private pickFileForEvent(event: VoiceEvent): string | null {
    const candidates = VOICE_TRACK_FILES[event];
    if (!candidates || candidates.length === 0) {
      return null;
    }

    const available = candidates.filter((fileName) => !this.failedUrls.has(buildVoiceUrl(fileName)));
    if (available.length === 0) {
      return null;
    }
    if (available.length === 1) {
      return available[0];
    }

    const lastFile = this.lastFileByEvent.get(event);
    const pool = lastFile ? available.filter((fileName) => fileName !== lastFile) : available;
    const list = pool.length > 0 ? pool : available;
    const index = Math.floor(Math.random() * list.length);
    return list[index] ?? available[0];
  }

  private setSpeaking(speaking: boolean): void {
    if (this.isSpeaking === speaking) {
      return;
    }
    this.isSpeaking = speaking;
    this.onSpeakingChange?.(speaking);
  }

  private finishSpeaking(): void {
    this.activeUrl = null;
    this.activePriority = -1;
    this.setSpeaking(false);
  }

  private readonly handleEnded = (): void => {
    this.finishSpeaking();
  };

  private readonly handleError = (): void => {
    if (this.activeUrl) {
      this.failedUrls.add(this.activeUrl);
    }
    this.finishSpeaking();
  };
}
