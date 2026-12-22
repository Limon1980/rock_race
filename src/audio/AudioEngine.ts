import type { PickupKind, VoiceEvent } from '../types/index.ts';
import { MusicPlayer } from './MusicPlayer.ts';
import { RockMusicSequencer, type MusicMode } from './RockMusicSequencer.ts';
import { SfxSynth } from './SfxSynth.ts';
import { VoicePlayer } from './VoicePlayer.ts';

interface WebkitAudioWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

const DEFAULT_MASTER_VOLUME = 0.35; // <= 0.35 для исключения клиппинга под DynamicsCompressorNode

/**
 * Главный фасад гибридной аудиосистемы Rock n' Roll Racing:
 * - Web Audio API (SfxSynth + RockMusicSequencer) для процедурных SFX и музыки гаража/результатов;
 * - HTMLAudioElement (MusicPlayer) для 6 MP3-треков гонки с автопереходом и fallback на секвенсор;
 * - HTMLAudioElement (VoicePlayer) для реплик комментатора Ларри с приоритетами, cooldown и ducking;
 * - единое управление unlock / mute / paused / hidden / destroy.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfx: SfxSynth | null = null;
  private rockSequencer: RockMusicSequencer | null = null;

  private readonly musicPlayer: MusicPlayer;
  private readonly voicePlayer: VoicePlayer;

  private onTrackChangeCallback: ((title: string) => void) | null = null;
  private mp3FallbackToSequencer = false;

  private muted: boolean;
  private paused = false;
  private hidden = false;
  private desiredMusicMode: MusicMode | null = null;
  private unavailable = false;

  constructor(initialMuted = false) {
    this.muted = initialMuted;

    this.musicPlayer = new MusicPlayer({
      onTrackChange: (title) => {
        this.onTrackChangeCallback?.(title);
      },
      onAllTracksFailed: () => {
        this.mp3FallbackToSequencer = true;
        this.syncPlaybackState();
      },
    });
    this.musicPlayer.setMuted(initialMuted);

    this.voicePlayer = new VoicePlayer((speaking) => {
      this.musicPlayer.setDucked(speaking);
      this.rockSequencer?.setDucking(speaking);
    });
    this.voicePlayer.setMuted(initialMuted);
  }

  /**
   * Разблокирует или лениво создаёт AudioContext по первому жесту пользователя (клавиша/клик),
   * а также повторяет отложенный запуск MP3-плеера после блокировки автоплея.
   */
  public unlock(): void {
    // Быстрый выход: AudioContext уже активен и нет отложенного старта MP3 (исключает спам на удержании клавиш)
    if (this.ctx !== null && this.ctx.state === 'running' && !this.musicPlayer.hasPendingPlay()) {
      return;
    }

    if (!this.unavailable && !this.ctx) {
      try {
        const AudioCtxCtor =
          window.AudioContext ?? (window as WebkitAudioWindow).webkitAudioContext;
        if (!AudioCtxCtor) {
          this.unavailable = true;
        } else {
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
          this.rockSequencer = new RockMusicSequencer(ctx, masterGain);
        }
      } catch {
        this.unavailable = true;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Игнорируем отказ браузера до следующего жеста
      });
    }

    this.syncPlaybackState();
    this.musicPlayer.retryPendingPlay();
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
   * Приостанавливает мотор, музыку (с сохранением позиции MP3) и голос при игровой паузе.
   */
  public setPaused(paused: boolean): void {
    if (this.paused === paused) {
      return;
    }
    this.paused = paused;
    this.syncPlaybackState();
  }

  /**
   * Мгновенно приглушает аудио и ставит MP3 на паузу при сворачивании вкладки (visibilitychange).
   */
  public setDocumentHidden(hidden: boolean): void {
    if (this.hidden === hidden) {
      return;
    }
    this.hidden = hidden;
    this.syncPlaybackState();
  }

  public setOnTrackChange(callback: ((title: string) => void) | null): void {
    this.onTrackChangeCallback = callback;
  }

  /**
   * Сдвигает индекс MP3-плейлиста к следующему треку перед началом нового заезда.
   */
  public prepareNextRaceTrack(): void {
    this.musicPlayer.advanceTrackForNewRace();
  }

  /**
   * Переключает MP3-трек в гонке (по клавише N). Работает только в активном MP3-режиме 'race'.
   */
  public nextTrack(): string | null {
    if (
      this.desiredMusicMode !== 'race' ||
      this.mp3FallbackToSequencer ||
      this.paused ||
      this.hidden
    ) {
      return null;
    }
    return this.musicPlayer.nextTrack();
  }

  public getCurrentTrackTitle(): string | null {
    if (this.mp3FallbackToSequencer) {
      return null;
    }
    return this.musicPlayer.getCurrentTrackTitle();
  }

  public startMusic(mode: MusicMode): void {
    const previousMode = this.desiredMusicMode;
    this.desiredMusicMode = mode;

    if (mode === 'garage') {
      this.musicPlayer.stop();
      this.voicePlayer.stop();
    } else if (previousMode === 'garage') {
      this.rockSequencer?.stop();
    }

    this.syncPlaybackState();
  }

  public stopMusic(): void {
    this.desiredMusicMode = null;
    this.rockSequencer?.stop();
    this.musicPlayer.stop();
    this.voicePlayer.stop();
  }

  public updateEngine(
    speedRatio: number,
    isNitro: boolean,
    isAirborne: boolean,
    active: boolean,
  ): void {
    if (!this.sfx || !this.canProduceWebAudio() || !active) {
      this.sfx?.stopEngine();
      return;
    }
    this.sfx.updateEngine(speedRatio, isNitro, isAirborne, true);
  }

  public stopEngine(): void {
    this.sfx?.stopEngine();
  }

  public playMissile(): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playMissile();
    }
  }

  public playMineDrop(): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playMineDrop();
    }
  }

  public playExplosion(intensity = 1): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playExplosion(intensity);
    }
  }

  public playJump(): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playJump();
    }
  }

  public playNitro(): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playNitro();
    }
  }

  public playPickup(kind: PickupKind): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playPickup(kind);
    }
  }

  public playCountdown(isGo: boolean): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playCountdown(isGo);
    }
  }

  public playUiClick(): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playUiClick();
    }
  }

  public playPurchase(): void {
    if (this.canProduceWebAudio()) {
      this.sfx?.playPurchase();
    }
  }

  /**
   * Проигрывает голосовую реплику комментатора Ларри с приоритетами, cooldown и ducking музыки.
   */
  public playVoice(event: VoiceEvent): void {
    if (this.muted || this.paused || this.hidden) {
      return;
    }
    this.voicePlayer.play(event);
  }

  public stopVoice(): void {
    this.voicePlayer.stop();
  }

  public destroy(): void {
    this.voicePlayer.destroy();
    this.musicPlayer.destroy();
    this.rockSequencer?.destroy();
    this.sfx?.destroy();
    this.rockSequencer = null;
    this.sfx = null;
    this.onTrackChangeCallback = null;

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

  private canProduceWebAudio(): boolean {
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
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      const targetGain = this.computeEffectiveMasterGain();
      this.masterGain.gain.setTargetAtTime(targetGain, now, 0.02);
    }

    this.musicPlayer.setMuted(this.muted);
    this.voicePlayer.setMuted(this.muted);
    this.voicePlayer.setPaused(this.paused || this.hidden);

    const shouldPlayAudio = !this.muted && !this.paused && !this.hidden;

    if (!shouldPlayAudio) {
      this.sfx?.stopEngine();
      this.rockSequencer?.stop();
      // В гонке ставим MP3 на паузу, чтобы после возврата продолжить с той же позиции
      this.musicPlayer.pause();
      return;
    }

    if (this.desiredMusicMode === 'garage') {
      this.musicPlayer.stop();
      this.rockSequencer?.start('garage');
    } else if (this.desiredMusicMode === 'race') {
      if (this.mp3FallbackToSequencer) {
        this.rockSequencer?.start('race');
      } else {
        this.rockSequencer?.stop();
        this.musicPlayer.start();
      }
    } else {
      this.rockSequencer?.stop();
      this.musicPlayer.stop();
    }
  }
}
