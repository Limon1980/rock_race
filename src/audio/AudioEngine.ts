import type { PickupKind } from '../types/index.ts';
import { RockMusicSequencer, type MusicMode } from './RockMusicSequencer.ts';
import { SfxSynth } from './SfxSynth.ts';

interface WebkitAudioWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

const DEFAULT_MASTER_VOLUME = 0.32; // <= 0.35 для исключения клиппинга

/**
 * Главный контроллер Web Audio API:
 * - ленивая инициализация и resume() при первом пользовательском жесте;
 * - глобальный masterGain + DynamicsCompressorNode для чистого звучания без хрипов;
 * - управление Mute, паузой и потерей фокуса окна;
 * - безопасный no-op режим при отсутствии/блокировке Web Audio API.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfx: SfxSynth | null = null;
  private music: RockMusicSequencer | null = null;

  private muted: boolean;
  private paused = false;
  private hidden = false;
  private desiredMusicMode: MusicMode | null = null;
  private unavailable = false;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  /**
   * Разблокирует или лениво создаёт AudioContext по первому жесту пользователя (клавиша/клик).
   */
  public unlock(): void {
    if (this.unavailable) {
      return;
    }

    if (!this.ctx) {
      try {
        const AudioCtxCtor =
          window.AudioContext ?? (window as WebkitAudioWindow).webkitAudioContext;
        if (!AudioCtxCtor) {
          this.unavailable = true;
          return;
        }

        const ctx = new AudioCtxCtor();
        const masterGain = ctx.createGain();
        const compressor = ctx.createDynamicsCompressor();

        // Мягкий лимитер/компрессор для защиты от пиков при одновременных взрывах и риффе
        compressor.threshold.setValueAtTime(-14, ctx.currentTime);
        compressor.knee.setValueAtTime(12, ctx.currentTime);
        compressor.ratio.setValueAtTime(6, ctx.currentTime);
        compressor.attack.setValueAtTime(0.005, ctx.currentTime);
        compressor.release.setValueAtTime(0.15, ctx.currentTime);

        masterGain.gain.setValueAtTime(this.computeEffectiveMasterGain(), ctx.currentTime);
        masterGain.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = masterGain;
        this.compressor = compressor;
        this.sfx = new SfxSynth(ctx, masterGain);
        this.music = new RockMusicSequencer(ctx, masterGain);
      } catch {
        this.unavailable = true;
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Игнорируем отказ браузера до следующего жеста
      });
    }

    this.syncPlaybackState();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncPlaybackState();
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.syncPlaybackState();
    return this.muted;
  }

  /**
   * Приостанавливает мотор и музыку при игровой паузе.
   */
  public setPaused(paused: boolean): void {
    if (this.paused === paused) {
      return;
    }
    this.paused = paused;
    this.syncPlaybackState();
  }

  /**
   * Мгновенно приглушает аудио при сворачивании вкладки (visibilitychange).
   */
  public setDocumentHidden(hidden: boolean): void {
    if (this.hidden === hidden) {
      return;
    }
    this.hidden = hidden;
    this.syncPlaybackState();
  }

  public startMusic(mode: MusicMode): void {
    this.desiredMusicMode = mode;
    this.syncPlaybackState();
  }

  public stopMusic(): void {
    this.desiredMusicMode = null;
    this.music?.stop();
  }

  public updateEngine(
    speedRatio: number,
    isNitro: boolean,
    isAirborne: boolean,
    active: boolean,
  ): void {
    if (!this.sfx || !this.canProduceSound() || !active) {
      this.sfx?.stopEngine();
      return;
    }
    this.sfx.updateEngine(speedRatio, isNitro, isAirborne, true);
  }

  public stopEngine(): void {
    this.sfx?.stopEngine();
  }

  public playMissile(): void {
    if (this.canProduceSound()) {
      this.sfx?.playMissile();
    }
  }

  public playMineDrop(): void {
    if (this.canProduceSound()) {
      this.sfx?.playMineDrop();
    }
  }

  public playExplosion(intensity = 1): void {
    if (this.canProduceSound()) {
      this.sfx?.playExplosion(intensity);
    }
  }

  public playJump(): void {
    if (this.canProduceSound()) {
      this.sfx?.playJump();
    }
  }

  public playNitro(): void {
    if (this.canProduceSound()) {
      this.sfx?.playNitro();
    }
  }

  public playPickup(kind: PickupKind): void {
    if (this.canProduceSound()) {
      this.sfx?.playPickup(kind);
    }
  }

  public playCountdown(isGo: boolean): void {
    if (this.canProduceSound()) {
      this.sfx?.playCountdown(isGo);
    }
  }

  public playUiClick(): void {
    if (this.canProduceSound()) {
      this.sfx?.playUiClick();
    }
  }

  public playPurchase(): void {
    if (this.canProduceSound()) {
      this.sfx?.playPurchase();
    }
  }

  public destroy(): void {
    this.music?.destroy();
    this.sfx?.destroy();
    this.music = null;
    this.sfx = null;
    try {
      this.masterGain?.disconnect();
      this.compressor?.disconnect();
    } catch {
      // Игнорируем ошибку отключения
    }
    this.masterGain = null;
    this.compressor = null;

    if (this.ctx) {
      this.ctx.close().catch(() => {
        // Игнорируем ошибку закрытия контекста
      });
      this.ctx = null;
    }
  }

  private canProduceSound(): boolean {
    return (
      !this.unavailable &&
      !this.muted &&
      !this.paused &&
      !this.hidden &&
      this.ctx !== null &&
      this.ctx.state === 'running'
    );
  }

  private computeEffectiveMasterGain(): number {
    return this.muted || this.hidden ? 0.0001 : DEFAULT_MASTER_VOLUME;
  }

  private syncPlaybackState(): void {
    if (!this.ctx || !this.masterGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const targetGain = this.computeEffectiveMasterGain();
    this.masterGain.gain.setTargetAtTime(targetGain, now, 0.02);

    const shouldPlayAudio = !this.muted && !this.paused && !this.hidden;

    if (!shouldPlayAudio) {
      this.sfx?.stopEngine();
      this.music?.stop();
      return;
    }

    if (this.desiredMusicMode) {
      this.music?.start(this.desiredMusicMode);
    } else {
      this.music?.stop();
    }
  }
}
