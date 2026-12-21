/**
 * Фиксированный игровой цикл (Fixed Timestep 60 Гц).
 * Обеспечивает детерминированный шаг физики независимо от частоты обновления экрана.
 */

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DELTA = 0.05;
const ERROR_LOG_THROTTLE_MS = 1000;

export interface GameLoopCallbacks {
  update: (dt: number) => void;
  render: (alpha: number) => void;
}

export class GameLoop {
  private readonly callbacks: GameLoopCallbacks;
  private running = false;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private lastErrorLogTime = -Infinity;

  constructor(callbacks: GameLoopCallbacks) {
    this.callbacks = callbacks;
  }

  public start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.lastTimestamp = performance.now();
    this.accumulator = 0;
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  public stop(): void {
    if (!this.running) {
      return;
    }
    this.running = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  private readonly tick = (timestamp: number): void => {
    if (!this.running) {
      return;
    }

    const rawDelta = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;

    // Защита от NaN, отрицательных скачков и «спирали смерти» при сворачивании вкладки
    const safeDelta = Number.isFinite(rawDelta) && rawDelta > 0
      ? Math.min(rawDelta, MAX_FRAME_DELTA)
      : 0;

    this.accumulator += safeDelta;

    try {
      while (this.accumulator >= FIXED_DT) {
        this.callbacks.update(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }

      const interpolationAlpha = this.accumulator / FIXED_DT;
      this.callbacks.render(interpolationAlpha);
    } catch (err: unknown) {
      // Сбрасываем накопитель, чтобы единичный сбой не вызывал «спираль смерти»
      this.accumulator = 0;
      if (timestamp - this.lastErrorLogTime >= ERROR_LOG_THROTTLE_MS) {
        this.lastErrorLogTime = timestamp;
        console.error('[GameLoop Error]', err);
      }
    } finally {
      if (this.running) {
        this.rafId = window.requestAnimationFrame(this.tick);
      }
    }
  };
}
