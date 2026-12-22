import type { PickupKind } from '../types/index.ts';

/**
 * Процедурный синтезатор звуковых эффектов (SFX) на Web Audio API.
 * Все огибающие используют плавное нарастание/затухание для предотвращения щелчков.
 */
export class SfxSynth {
  private readonly ctx: AudioContext;
  private readonly output: AudioNode;
  private readonly noiseBuffer: AudioBuffer;

  // Непрерывный узел синтеза двигателя
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private engineStarted = false;
  private lastEngineUpdateTime = -Infinity;
  private lastEngineNitro = false;
  private lastEngineAirborne = false;

  constructor(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.output = output;
    this.noiseBuffer = this.createNoiseBuffer(1.2);
  }

  /**
   * Создаёт кэшированный буфер белого шума для взрывов, ракет и форсажа.
   */
  private createNoiseBuffer(durationSec: number): AudioBuffer {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * Лениво запускает осцилляторы мотора (sawtooth + triangle суб-тон через low-pass фильтр).
   */
  private ensureEngineNodes(): void {
    if (this.engineStarted) {
      return;
    }
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(58, now);

    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.setValueAtTime(29, now);

    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.55, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(300, now);
    filter.Q.setValueAtTime(2.6, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);

    osc.connect(filter);
    subOsc.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.output);

    osc.start(now);
    subOsc.start(now);

    this.engineOsc = osc;
    this.engineSubOsc = subOsc;
    this.engineFilter = filter;
    this.engineGain = gain;
    this.engineStarted = true;
  }

  /**
   * Плавно обновляет параметры звука мотора в зависимости от скорости, нитро и полёта.
   */
  public updateEngine(
    speedRatio: number,
    isNitro: boolean,
    isAirborne: boolean,
    active: boolean,
  ): void {
    if (!active) {
      this.stopEngine();
      return;
    }

    this.ensureEngineNodes();
    if (!this.engineOsc || !this.engineSubOsc || !this.engineFilter || !this.engineGain) {
      return;
    }

    const clamped = Number.isFinite(speedRatio) ? Math.max(0, Math.min(1.5, speedRatio)) : 0;
    const now = this.ctx.currentTime;

    // Троттлинг до ~20 Гц (45 мс), если не сменились флаги нитро или полёта
    if (
      now - this.lastEngineUpdateTime < 0.045 &&
      isNitro === this.lastEngineNitro &&
      isAirborne === this.lastEngineAirborne
    ) {
      return;
    }
    this.lastEngineUpdateTime = now;
    this.lastEngineNitro = isNitro;
    this.lastEngineAirborne = isAirborne;

    // Обороты двигателя: холостой ход ~56 Гц, максималка ~175 Гц, нитро и воздух поднимают тон
    const baseFreq = 56 + clamped * 116 + (isNitro ? 36 : 0) + (isAirborne ? 18 : 0);
    const cutoff = 280 + clamped * 1050 + (isNitro ? 820 : 0);
    const targetGain = 0.065 + Math.min(1, clamped) * 0.075 + (isNitro ? 0.03 : 0);

    try {
      this.engineOsc.frequency.cancelScheduledValues(now);
      this.engineSubOsc.frequency.cancelScheduledValues(now);
      this.engineFilter.frequency.cancelScheduledValues(now);
      this.engineGain.gain.cancelScheduledValues(now);
    } catch {
      // Безопасный fallback для браузеров с ограничениями автоматизации AudioParam
    }

    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.045);
    this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.045);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.05);
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.04);
  }

  /**
   * Плавно заглушает звук двигателя без щелчков.
   */
  public stopEngine(): void {
    this.lastEngineUpdateTime = -Infinity;
    if (!this.engineGain) {
      return;
    }
    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0.0001, now, 0.025);
  }

  /**
   * Выстрел ракеты: быстрый спадающий свип + короткий полосовой шум.
   */
  public playMissile(): void {
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(175, now + 0.19);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    osc.connect(gain);
    gain.connect(this.output);
    osc.start(now);
    osc.stop(now + 0.21);

    // Короткий реактивный свист
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2100, now);
    filter.frequency.exponentialRampToValueAtTime(700, now + 0.16);
    filter.Q.setValueAtTime(1.8, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.16, now + 0.01);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.output);
    noise.start(now);
    noise.stop(now + 0.18);
  }

  /**
   * Сброс мины: короткий металлический щелчок и глухой удар о полотно.
   */
  public playMineDrop(): void {
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.13);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(this.output);
    osc.start(now);
    osc.stop(now + 0.15);

    const click = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(980, now);
    click.frequency.exponentialRampToValueAtTime(420, now + 0.035);

    cGain.gain.setValueAtTime(0.001, now);
    cGain.gain.linearRampToValueAtTime(0.1, now + 0.004);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    click.connect(cGain);
    cGain.connect(this.output);
    click.start(now);
    click.stop(now + 0.045);
  }

  /**
   * Взрыв ракеты, мины или уничтожения машины: белый шум через low-pass + саб-бас удар.
   */
  public playExplosion(intensity = 1): void {
    const clamped = Number.isFinite(intensity) ? Math.max(0.4, Math.min(1.8, intensity)) : 1;
    const now = this.ctx.currentTime;
    const duration = 0.28 + clamped * 0.24;

    // Шумовая волна взрыва
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1150 * clamped, now);
    filter.frequency.exponentialRampToValueAtTime(85, now + duration);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.32 * Math.min(1.25, clamped), now + 0.012);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.output);
    noise.start(now);
    noise.stop(now + duration + 0.02);

    // Саб-бас импульс
    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + duration * 0.85);

    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.36 * Math.min(1.2, clamped), now + 0.01);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.9);

    sub.connect(sGain);
    sGain.connect(this.output);
    sub.start(now);
    sub.stop(now + duration);
  }

  /**
   * Пружинный прыжок или вылет с трамплина: восходящий pitch sweep.
   */
  public playJump(): void {
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(590, now + 0.2);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.output);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  /**
   * Импульс нитро: шипящий форсажный шум + восходящий турбо-тон.
   */
  public playNitro(): void {
    const now = this.ctx.currentTime;
    const duration = 0.38;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(650, now);
    filter.frequency.exponentialRampToValueAtTime(2600, now + duration);
    filter.Q.setValueAtTime(1.4, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.22, now + 0.03);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.output);
    noise.start(now);
    noise.stop(now + duration + 0.02);

    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + duration * 0.85);

    oGain.gain.setValueAtTime(0.001, now);
    oGain.gain.linearRampToValueAtTime(0.14, now + 0.025);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(oGain);
    oGain.connect(this.output);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /**
   * 16-битное арпеджио подбора пикапа ($ или REPAIR).
   */
  public playPickup(kind: PickupKind): void {
    const now = this.ctx.currentTime;
    const notes = kind === 'money'
      ? [523.25, 659.25, 783.99, 1046.5] // C5 - E5 - G5 - C6
      : [440, 554.37, 659.25, 880];      // A4 - C#5 - E5 - A5

    const step = 0.052;
    for (let i = 0; i < notes.length; i += 1) {
      const start = now + i * step;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(notes[i], start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, start + step * 1.45);

      osc.connect(gain);
      gain.connect(this.output);
      osc.start(start);
      osc.stop(start + step * 1.55);
    }
  }

  /**
   * Стартовый сигнал 3-2-1-GO!
   */
  public playCountdown(isGo: boolean): void {
    const now = this.ctx.currentTime;
    const freqs = isGo ? [880, 1318.51] : [440];
    const duration = isGo ? 0.34 : 0.14;

    for (const freq of freqs) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = isGo ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(isGo ? 0.14 : 0.16, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(gain);
      gain.connect(this.output);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }
  }

  /**
   * Короткий отклик в меню и гараже.
   */
  public playUiClick(): void {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.042);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);

    osc.connect(gain);
    gain.connect(this.output);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  /**
   * Звук успешной покупки/апгрейда в гараже.
   */
  public playPurchase(): void {
    const now = this.ctx.currentTime;
    const notes = [587.33, 880, 1174.66]; // D5 - A5 - D6
    const step = 0.06;

    for (let i = 0; i < notes.length; i += 1) {
      const start = now + i * step;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(notes[i], start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);

      osc.connect(gain);
      gain.connect(this.output);
      osc.start(start);
      osc.stop(start + 0.13);
    }
  }

  /**
   * Освобождает непрерывные осцилляторы мотора.
   */
  public destroy(): void {
    if (this.engineOsc) {
      try {
        this.engineOsc.stop();
        this.engineOsc.disconnect();
      } catch {
        // Игнорируем повторную остановку
      }
      this.engineOsc = null;
    }
    if (this.engineSubOsc) {
      try {
        this.engineSubOsc.stop();
        this.engineSubOsc.disconnect();
      } catch {
        // Игнорируем повторную остановку
      }
      this.engineSubOsc = null;
    }
    this.engineFilter = null;
    this.engineGain = null;
    this.engineStarted = false;
  }
}
