import type { ControlState, Vec2 } from '../types/index.ts';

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
 * Менеджер ввода с клавиатуры и мыши (с пересчётом координат Canvas под логическое разрешение).
 * Отслеживает текущее состояние клавиш, одиночные нажатия (justPressed) и клики мыши за шаг симуляции.
 */
export class InputManager {
  private readonly pressed = new Set<string>();
  private readonly justPressedBuffer = new Set<string>();
  private readonly target: Window;

  private canvas: HTMLCanvasElement | null = null;
  private logicalWidth = 960;
  private logicalHeight = 540;
  private pointerPos: Vec2 = { x: -1, y: -1 };
  private pointerInside = false;
  private pendingClick: Vec2 | null = null;
  private pendingWheelDelta = 0;

  constructor(target: Window = window) {
    this.target = target;
    this.target.addEventListener('keydown', this.handleKeyDown, { passive: false });
    this.target.addEventListener('keyup', this.handleKeyUp);
    this.target.addEventListener('blur', this.handleBlur);
  }

  /**
   * Подключает обработку событий указателя мыши на Canvas с точным пересчётом
   * координат экрана в логическую сетку (960×540) вне зависимости от CSS-масштабирования.
   */
  public attachCanvas(
    canvas: HTMLCanvasElement,
    logicalWidth = 960,
    logicalHeight = 540,
  ): void {
    if (this.canvas) {
      this.detachCanvas();
    }
    this.canvas = canvas;
    this.logicalWidth = logicalWidth;
    this.logicalHeight = logicalHeight;
    this.canvas.addEventListener('mousemove', this.handleMouseMove);
    this.canvas.addEventListener('mousedown', this.handleMouseDown);
    this.canvas.addEventListener('mouseleave', this.handleMouseLeave);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  private detachCanvas(): void {
    if (!this.canvas) {
      return;
    }
    this.canvas.removeEventListener('mousemove', this.handleMouseMove);
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    this.canvas.removeEventListener('mouseleave', this.handleMouseLeave);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas = null;
  }

  /**
   * Возвращает текущие логические координаты указателя на холсте или null, если курсор вне холста.
   */
  public getPointerPosition(): Vec2 | null {
    if (!this.pointerInside) {
      return null;
    }
    return { x: this.pointerPos.x, y: this.pointerPos.y };
  }

  /**
   * Возвращает координаты последнего клика ЛКМ в текущем тике или null.
   */
  public getPointerClick(): Vec2 | null {
    return this.pendingClick ? { x: this.pendingClick.x, y: this.pendingClick.y } : null;
  }

  /**
   * Устанавливает курсор pointer на Canvas при наведении на интерактивные элементы UI.
   */
  public setPointerCursor(interactive: boolean): void {
    if (!this.canvas) {
      return;
    }
    const nextCursor = interactive ? 'pointer' : 'default';
    if (this.canvas.style.cursor !== nextCursor) {
      this.canvas.style.cursor = nextCursor;
    }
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
   * Возвращает суммарную прокрутку колеса мыши за текущий тик (deltaY).
   */
  public getWheelDelta(): number {
    return this.pendingWheelDelta;
  }

  /**
   * Очищает буфер одиночных нажатий, кликов и колеса мыши после обработки тика.
   */
  public flushJustPressed(): void {
    this.justPressedBuffer.clear();
    this.pendingClick = null;
    this.pendingWheelDelta = 0;
  }

  /**
   * Полностью сбрасывает зажатые клавиши и буферы (например, при открытии модального окна).
   */
  public clearAll(): void {
    this.pressed.clear();
    this.justPressedBuffer.clear();
    this.pendingClick = null;
    this.pendingWheelDelta = 0;
  }

  /**
   * Снимает обработчики событий при остановке приложения.
   */
  public destroy(): void {
    this.target.removeEventListener('keydown', this.handleKeyDown);
    this.target.removeEventListener('keyup', this.handleKeyUp);
    this.target.removeEventListener('blur', this.handleBlur);
    this.detachCanvas();
    this.clearAll();
  }

  private isTextInputFocused(): boolean {
    const el = document.activeElement;
    return (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLElement && el.isContentEditable)
    );
  }

  private toLogicalCoords(clientX: number, clientY: number): Vec2 {
    if (!this.canvas) {
      return { x: -1, y: -1 };
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { x: -1, y: -1 };
    }
    // Пересчёт координат с учётом CSS-масштабирования холста к логическому 960×540
    const x = ((clientX - rect.left) / rect.width) * this.logicalWidth;
    const y = ((clientY - rect.top) / rect.height) * this.logicalHeight;
    return { x, y };
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    this.pointerInside = true;
    this.pointerPos = this.toLogicalCoords(event.clientX, event.clientY);
  };

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0) {
      return;
    }
    this.pointerInside = true;
    const pos = this.toLogicalCoords(event.clientX, event.clientY);
    this.pointerPos = pos;
    this.pendingClick = pos;
  };

  private readonly handleMouseLeave = (): void => {
    this.pointerInside = false;
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    this.pendingWheelDelta += event.deltaY;
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    // Не перехватываем клавиши и не вызываем preventDefault, когда пользователь печатает в поле ввода
    if (this.isTextInputFocused()) {
      return;
    }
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
    if (this.isTextInputFocused()) {
      return;
    }
    this.pressed.delete(event.code);
  };

  private readonly handleBlur = (): void => {
    this.clearAll();
  };
}
