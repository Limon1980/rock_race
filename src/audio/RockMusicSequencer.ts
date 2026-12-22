export type MusicMode = 'race' | 'garage';

const BPM = 136;
const STEP_DURATION_SEC = 60 / BPM / 4; // 16-я доля (~0.1103 с)
const SCHEDULE_INTERVAL_MS = 25;
const LOOKAHEAD_SEC = 0.12;
const PATTERN_LENGTH = 32; // 2 такта по 16 шагов

// Частоты нот для хард-рокового риффа в E minor (E2, G2, A2, Bb2, B2, D3, E3)
const NOTE_E2 = 82.41;
const NOTE_G2 = 98.0;
const NOTE_A2 = 110.0;
const NOTE_BB2 = 116.54;
const NOTE_B2 = 123.47;
const NOTE_D3 = 146.83;

// 32-шаговый рифф овердрайв-гитары (power chords: root + квинта): null = пауза
const GUITAR_PATTERN: ReadonlyArray<number | null> = [
  NOTE_E2, null, NOTE_E2, null, NOTE_G2, null, NOTE_A2, null,
  NOTE_E2, null, NOTE_E2, null, NOTE_BB2, NOTE_A2, NOTE_G2, null,
  NOTE_E2, null, NOTE_E2, null, NOTE_G2, null, NOTE_A2, null,
  NOTE_B2, null, NOTE_A2, null, NOTE_G2, null, NOTE_D3, null,
];

// Драйвовая басовая линия (на октаву ниже гитары, с плотным качем)
const BASS_PATTERN: ReadonlyArray<number | null> = [
  NOTE_E2, null, NOTE_E2, NOTE_E2, NOTE_G2, null, NOTE_A2, null,
  NOTE_E2, null, NOTE_E2, NOTE_E2, NOTE_BB2, null, NOTE_G2, null,
  NOTE_E2, null, NOTE_E2, NOTE_E2, NOTE_G2, null, NOTE_A2, null,
  NOTE_B2, null, NOTE_A2, null, NOTE_G2, null, NOTE_D3, NOTE_E2,
];

// Паттерн ударных (16-е доли)
const KICK_STEPS = new Set<number>([0, 3, 6, 8, 10, 14, 16, 19, 22, 24, 26, 30]);
const SNARE_STEPS = new Set<number>([4, 12, 20, 28]);

/**
 * Создаёт кривую мягкого гитарного овердрайва для WaveShaperNode.
 */
function createOverdriveCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

/**
 * Безопасно отключает массив временных Web Audio узлов после завершения звучания источника.
 */
function safeDisconnectNodes(nodes: readonly AudioNode[]): void {
  for (let i = 0; i < nodes.length; i += 1) {
    try {
      nodes[i].disconnect();
    } catch {
      // Узел уже отключён
    }
  }
}

/**
 * Процедурный 16-битный рок-секвенсор на базе Web Audio lookahead scheduler:
 * синтезирует овердрайв ритм-гитару (квинты), драйвовый бас и ударные (kick/snare/hi-hat).
 */
export class RockMusicSequencer {
  private readonly ctx: AudioContext;
  private readonly musicBus: GainNode;
  private readonly guitarShaper: WaveShaperNode;
  private readonly guitarCabFilter: BiquadFilterNode;
  private readonly noiseBuffer: AudioBuffer;

  private timerId: number | null = null;
  private currentStep = 0;
  private nextNoteTime = 0;
  private isPlaying = false;
  private mode: MusicMode = 'race';
  private ducked = false;

  constructor(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.musicBus = ctx.createGain();
    this.musicBus.gain.setValueAtTime(0.45, ctx.currentTime);
    this.musicBus.connect(output);

    // Постоянная переиспользуемая гитарная шина (0 новых WaveShaperNode во время игры)
    this.guitarShaper = ctx.createWaveShaper();
    this.guitarShaper.curve = createOverdriveCurve(4.2);
    this.guitarShaper.oversample = 'none';

    this.guitarCabFilter = ctx.createBiquadFilter();
    this.guitarCabFilter.type = 'lowpass';
    this.guitarCabFilter.frequency.setValueAtTime(2150, ctx.currentTime);
    this.guitarCabFilter.Q.setValueAtTime(1.1, ctx.currentTime);

    this.guitarShaper.connect(this.guitarCabFilter);
    this.guitarCabFilter.connect(this.musicBus);

    this.noiseBuffer = this.createNoiseBuffer(0.25);
  }

  private createNoiseBuffer(durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * Запускает или переключает режим рок-лупа ('race' — полный драйв, 'garage' — спокойный фон).
   */
  public start(mode: MusicMode): void {
    this.mode = mode;
    this.applyBusGain(0.08);

    if (this.isPlaying) {
      return;
    }

    this.isPlaying = true;
    this.currentStep = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.05;
    this.timerId = window.setInterval(this.scheduleTick, SCHEDULE_INTERVAL_MS);
  }

  /**
   * Плавно приглушает музыку во время реплик комментатора (ducking).
   */
  public setDucking(ducked: boolean): void {
    if (this.ducked === ducked) {
      return;
    }
    this.ducked = ducked;
    if (this.isPlaying) {
      this.applyBusGain(ducked ? 0.06 : 0.28);
    }
  }

  private applyBusGain(timeConstant: number): void {
    const baseGain = this.mode === 'race' ? 0.44 : 0.2;
    const targetBusGain = this.ducked ? baseGain * 0.36 : baseGain;
    this.musicBus.gain.setTargetAtTime(targetBusGain, this.ctx.currentTime, timeConstant);
  }

  /**
   * Мгновенно останавливает секвенсор и приглушает музыкальную шину.
   */
  public stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.isPlaying = false;
    const now = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(0.0001, now, 0.02);
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getMode(): MusicMode {
    return this.mode;
  }

  private readonly scheduleTick = (): void => {
    if (!this.isPlaying || this.ctx.state !== 'running') {
      return;
    }

    // Lookahead-планирование: ставим ноты в точную временную сетку AudioContext
    const horizon = this.ctx.currentTime + LOOKAHEAD_SEC;
    while (this.nextNoteTime < horizon) {
      this.scheduleStep(this.currentStep, this.nextNoteTime);
      this.nextNoteTime += STEP_DURATION_SEC;
      this.currentStep = (this.currentStep + 1) % PATTERN_LENGTH;
    }
  };

  private scheduleStep(step: number, time: number): void {
    const isGarage = this.mode === 'garage';

    // 1. Ритм-гитара с дисторшном (квинты) — в гараже звучит мягче и реже
    const guitarRoot = GUITAR_PATTERN[step];
    if (guitarRoot !== null) {
      if (!isGarage || step % 4 === 0) {
        this.triggerGuitarPowerChord(guitarRoot * 2, time, isGarage ? 0.07 : 0.14);
      }
    }

    // 2. Драйвовый бас
    const bassFreq = BASS_PATTERN[step];
    if (bassFreq !== null) {
      this.triggerBass(bassFreq, time, isGarage ? 0.16 : 0.22);
    }

    // 3. Синтезированные ударные
    if (KICK_STEPS.has(step)) {
      this.triggerKick(time, isGarage ? 0.22 : 0.34);
    }
    if (SNARE_STEPS.has(step)) {
      this.triggerSnare(time, isGarage ? 0.14 : 0.24);
    }
    if (step % 2 === 0) {
      const accent = step % 4 === 2 ? 0.09 : 0.055;
      this.triggerHiHat(time, isGarage ? accent * 0.6 : accent);
    }
  }

  /**
   * Синтезирует power chord (основной тон + квинта 1.5x) через общую овердрайв-шину и кабинет-фильтр.
   */
  private triggerGuitarPowerChord(rootFreq: number, time: number, level: number): void {
    const dur = STEP_DURATION_SEC * 1.75;

    const oscRoot = this.ctx.createOscillator();
    const oscFifth = this.ctx.createOscillator();
    oscRoot.type = 'sawtooth';
    oscFifth.type = 'square';
    oscRoot.frequency.setValueAtTime(rootFreq, time);
    oscFifth.frequency.setValueAtTime(rootFreq * 1.498, time); // темперированная квинта

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(level, time + 0.008);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);

    oscRoot.connect(env);
    oscFifth.connect(env);
    env.connect(this.guitarShaper);

    oscRoot.onended = () => {
      safeDisconnectNodes([oscRoot, oscFifth, env]);
    };

    oscRoot.start(time);
    oscFifth.start(time);
    oscRoot.stop(time + dur + 0.01);
    oscFifth.stop(time + dur + 0.01);
  }

  private triggerBass(freq: number, time: number, level: number): void {
    const dur = STEP_DURATION_SEC * 1.5;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, time);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(level, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.musicBus);

    osc.onended = () => {
      safeDisconnectNodes([osc, filter, env]);
    };

    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private triggerKick(time: number, level: number): void {
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.095);

    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(level, time + 0.005);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.12);

    osc.connect(env);
    env.connect(this.musicBus);

    osc.onended = () => {
      safeDisconnectNodes([osc, env]);
    };

    osc.start(time);
    osc.stop(time + 0.13);
  }

  private triggerSnare(time: number, level: number): void {
    // Шумовая составляющая рабочего барабана
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1700, time);
    filter.Q.setValueAtTime(0.9, time);

    const nEnv = this.ctx.createGain();
    nEnv.gain.setValueAtTime(0.001, time);
    nEnv.gain.linearRampToValueAtTime(level, time + 0.004);
    nEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.11);

    noise.connect(filter);
    filter.connect(nEnv);
    nEnv.connect(this.musicBus);
    noise.onended = () => {
      safeDisconnectNodes([noise, filter, nEnv]);
    };
    noise.start(time);
    noise.stop(time + 0.12);

    // Тональное тело рабочего барабана
    const body = this.ctx.createOscillator();
    const bEnv = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(195, time);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.06);

    bEnv.gain.setValueAtTime(0.001, time);
    bEnv.gain.linearRampToValueAtTime(level * 0.55, time + 0.004);
    bEnv.gain.exponentialRampToValueAtTime(0.001, time + 0.075);

    body.connect(bEnv);
    bEnv.connect(this.musicBus);
    body.onended = () => {
      safeDisconnectNodes([body, bEnv]);
    };
    body.start(time);
    body.stop(time + 0.085);
  }

  private triggerHiHat(time: number, level: number): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6800, time);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(level, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.04);

    noise.connect(hp);
    hp.connect(env);
    env.connect(this.musicBus);
    noise.onended = () => {
      safeDisconnectNodes([noise, hp, env]);
    };
    noise.start(time);
    noise.stop(time + 0.048);
  }

  public destroy(): void {
    this.stop();
    safeDisconnectNodes([this.guitarShaper, this.guitarCabFilter, this.musicBus]);
  }
}
