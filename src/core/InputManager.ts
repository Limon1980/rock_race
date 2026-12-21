import type { ControlState } from '../types/index.ts';

/**
 * Коды клавиш, для которых отключается стандартное поведение браузера (скролл, фокус).
 */
const PREVENT_DEFAULT_CODES = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

/**
 * Менеджер ввода с клавиатуры.
 * Отслеживает текущее состояние клавиш и одиночные нажатия (justPressed) за шаг симуляции.
 */
export class InputManager {
  private readonly pressed = new Set<string>();
  private readonly justPressedBuffer = new Set<string>();
  private readonly target: Window;

  constructor(target: Window = window) {
    this.target = target;
    this.target.addEventListener('keydown', this.handleKeyDown, { passive: false });
    this.target.addEventListener('keyup', this.handleKeyUp);
    this.target.addEventListener('blur', this.handleBlur);
  }

  /**
   * Возвращает true, пока клавиша удерживается.
   */
  public isDown(code: string): boolean {
    return this.pressed.has(code);
  }

  /**
   * Возвращает true, если клавиша была нажата с момента прошлого сброса кадра.
   */
  public wasJustPressed(code: string): boolean {
    return this.justPressedBuffer.has(code);
  }

  /**
   * Возвращает true, если любая из перечисленных клавиш была нажата в этом шаге.
   */
  public wasAnyJustPressed(codes: readonly string[]): boolean {
    for (const code of codes) {
      if (this.justPressedBuffer.has(code)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Собирает стандартизированное состояние управления машиной согласно GDD (раздел 3).
   */
  public getControlState(): ControlState {
    return {
      accelerate: this.isDown('ArrowUp') || this.isDown('KeyW'),
      brake: this.isDown('ArrowDown') || this.isDown('KeyS'),
      turnLeft: this.isDown('ArrowLeft') || this.isDown('KeyA'),
      turnRight: this.isDown('ArrowRight') || this.isDown('KeyD'),
      fireMissile: this.wasAnyJustPressed(['Space', 'KeyJ', 'KeyZ']),
      dropMine: this.wasAnyJustPressed(['ShiftLeft', 'ShiftRight', 'KeyK', 'KeyX']),
      useNitro: this.wasAnyJustPressed(['KeyE', 'KeyL', 'ControlLeft']),
      jump: this.wasAnyJustPressed(['KeyQ', 'KeyC']),
    };
  }

  /**
   * Очищает буфер одиночных нажатий после обработки тика.
   */
  public flushJustPressed(): void {
    this.justPressedBuffer.clear();
  }

  /**
   * Снимает обработчики событий при остановке приложения.
   */
  public destroy(): void {
    this.target.removeEventListener('keydown', this.handleKeyDown);
    this.target.removeEventListener('keyup', this.handleKeyUp);
    this.target.removeEventListener('blur', this.handleBlur);
    this.pressed.clear();
    this.justPressedBuffer.clear();
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    const { code } = event;
    if (PREVENT_DEFAULT_CODES.has(code)) {
      event.preventDefault();
    }
    if (!event.repeat && !this.pressed.has(code)) {
      this.justPressedBuffer.add(code);
    }
    this.pressed.add(code);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private readonly handleBlur = (): void => {
    this.pressed.clear();
    this.justPressedBuffer.clear();
  };
}
