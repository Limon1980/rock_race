import type {
  ControlState,
  DpadDirectionState,
  Vec2,
  VirtualActionKey,
  VirtualDriveInput,
} from '../types/index.ts';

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
 * Клавиши вождения, нажатие которых на гибридном устройстве переводит ввод в десктопный режим.
 */
const DRIVING_KEY_CODES = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

/**
 * Эргономичные пороги 4-стрелочного сенсорного D-Pad:
 * - малая мёртвая зона на центральной ступице креста;
 * - широкий комфортный сектор чистого поворота влево/вправо (±32° от горизонтали),
 *   чтобы при рулении с AUTO GAS: ON не задевать тормоз ▼;
 * - комфортный сектор чистого газа/тормоза (±30° от вертикали).
 */
export const DPAD_CENTER_DEADZONE = 0.18;
export const DPAD_HORIZONTAL_HALF_DEG = 32;
export const DPAD_VERTICAL_HALF_DEG = 30;

/**
 * Чистая функция разбора нормализованных координат (nx, ny) относительно центра крестовины D-Pad
 * в состояние 4 стрелок (включая диагонали ↖, ↗, ↙, ↘).
 * Координаты могут выходить за [-1, 1] при сдвиге пальца за край креста — угол при этом сохраняется.
 */
export function resolveDpadPointToDirections(nx: number, ny: number): DpadDirectionState {
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return { up: false, down: false, left: false, right: false };
  }

  const radius = Math.hypot(nx, ny);
  if (!Number.isFinite(radius) || radius < DPAD_CENTER_DEADZONE) {
    return { up: false, down: false, left: false, right: false };
  }

  // Угол в градусах: 0° = право, -90° = верх, ±180° = лево, +90° = низ
  const deg = Math.atan2(ny, nx) * (180 / Math.PI);
  const absDeg = Math.abs(deg);
  const horizHalf = DPAD_HORIZONTAL_HALF_DEG;
  const vertMin = 90 - DPAD_VERTICAL_HALF_DEG;
  const vertMax = 90 + DPAD_VERTICAL_HALF_DEG;
  const leftEdge = 180 - DPAD_HORIZONTAL_HALF_DEG;

  // Чисто вправо (►)
  if (absDeg <= horizHalf) {
    return { up: false, down: false, left: false, right: true };
  }
  // Диагональ вниз-вправо (↘)
  if (deg > horizHalf && deg < vertMin) {
    return { up: false, down: true, left: false, right: true };
  }
  // Чисто вниз (▼)
  if (deg >= vertMin && deg <= vertMax) {
    return { up: false, down: true, left: false, right: false };
  }
  // Диагональ вниз-влево (↙)
  if (deg > vertMax && deg < leftEdge) {
    return { up: false, down: true, left: true, right: false };
  }
  // Чисто влево (◄)
  if (absDeg >= leftEdge) {
    return { up: false, down: false, left: true, right: false };
  }
  // Диагональ вверх-влево (↖)
  if (deg > -leftEdge && deg < -vertMax) {
    return { up: true, down: false, left: true, right: false };
  }
  // Чисто вверх (▲)
  if (deg >= -vertMax && deg <= -vertMin) {
    return { up: true, down: false, left: false, right: false };
  }
  // Диагональ вверх-вправо (↗)
  return { up: true, down: false, left: false, right: true };
}

/**
 * Чистая функция маппинга 4 направлений D-Pad и флага AUTO GAS в дискретное состояние вождения.
 * Тормоз (▼) всегда имеет приоритет над газом (▲) и AUTO GAS, при этом руление ◄ / ► сохраняется.
 */
export function mapDpadDirectionsToDriveState(
  dirs: DpadDirectionState,
  autoGas: boolean,
): VirtualDriveInput {
  const turnLeft = Boolean(dirs.left);
  const turnRight = Boolean(dirs.right);

  if (dirs.down) {
    return {
      accelerate: false,
      brake: true,
      turnLeft,
      turnRight,
    };
  }

  return {
    accelerate: Boolean(dirs.up || autoGas),
    brake: false,
    turnLeft,
    turnRight,
  };
}

export interface InputActivityCallbacks {
  onTouchInput?: () => void;
  onDrivingKeyInput?: () => void;
}

/**
 * Менеджер ввода с клавиатуры, указателя (Pointer Events: мышь/тач/перо) и виртуального геймпада
 * с пересчётом координат Canvas под логическое разрешение 960×540.
 */
export class InputManager {
  private readonly pressed = new Set<string>();
  private readonly justPressedBuffer = new Set<string>();
  private readonly virtualJustPressed = new Set<VirtualActionKey>();
  private readonly target: Window;

  private virtualDrive: VirtualDriveInput = {
    accelerate: false,
    brake: false,
    turnLeft: false,
    turnRight: false,
  };

  private canvas: HTMLCanvasElement | null = null;
  private usingPointerEvents = false;
  private logicalWidth = 960;
  private logicalHeight = 540;
  private pointerPos: Vec2 = { x: -1, y: -1 };
  private pointerInside = false;
  private lastPointerWasTouch = false;
  private pendingClick: Vec2 | null = null;
  private pendingWheelDelta = 0;
  private activityCallbacks: InputActivityCallbacks | null = null;

  constructor(target: Window = window) {
    this.target = target;
    this.target.addEventListener('keydown', this.handleKeyDown, { passive: false });
    this.target.addEventListener('keyup', this.handleKeyUp);
    this.target.addEventListener('blur', this.handleBlur);
  }

  /**
   * Регистрирует коллбэки отслеживания смены типа устройства ввода (тач / физическая клавиатура).
   */
  public setActivityCallbacks(callbacks: InputActivityCallbacks | null): void {
    this.activityCallbacks = callbacks;
  }

  /**
   * Возвращает true, если последнее касание холста было сенсорным.
   */
  public wasLastPointerTouch(): boolean {
    return this.lastPointerWasTouch;
  }

  /**
   * Подключает обработку событий указателя (Pointer Events с fallback на Mouse Events) на Canvas
   * с точным пересчётом координат экрана в логическую сетку (960×540).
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
    this.usingPointerEvents = typeof this.target !== 'undefined' && 'PointerEvent' in this.target;

    if (this.usingPointerEvents) {
      this.canvas.addEventListener('pointermove', this.handlePointerMove);
      this.canvas.addEventListener('pointerdown', this.handlePointerDown);
      this.canvas.addEventListener('pointerup', this.handlePointerEnd);
      this.canvas.addEventListener('pointercancel', this.handlePointerEnd);
      this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    } else {
      this.canvas.addEventListener('mousemove', this.handleMouseMove);
      this.canvas.addEventListener('mousedown', this.handleMouseDown);
      this.canvas.addEventListener('mouseleave', this.handlePointerLeave);
    }
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  private detachCanvas(): void {
    if (!this.canvas) {
      return;
    }
    if (this.usingPointerEvents) {
      this.canvas.removeEventListener('pointermove', this.handlePointerMove);
      this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
      this.canvas.removeEventListener('pointerup', this.handlePointerEnd);
      this.canvas.removeEventListener('pointercancel', this.handlePointerEnd);
      this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    } else {
      this.canvas.removeEventListener('mousemove', this.handleMouseMove);
      this.canvas.removeEventListener('mousedown', this.handleMouseDown);
      this.canvas.removeEventListener('mouseleave', this.handlePointerLeave);
    }
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas = null;
  }

  /**
   * Обновляет непрерывное состояние движения от виртуального джойстика / AUTO GAS.
   */
  public setVirtualDriveState(drive: VirtualDriveInput): void {
    this.virtualDrive = {
      accelerate: Boolean(drive.accelerate),
      brake: Boolean(drive.brake),
      turnLeft: Boolean(drive.turnLeft),
      turnRight: Boolean(drive.turnRight),
    };
  }

  /**
   * Ставит в буфер одиночную команду оружия/спецсредства от виртуальной кнопки на 1 тик симуляции.
   */
  public triggerVirtualAction(action: VirtualActionKey): void {
    this.virtualJustPressed.add(action);
  }

  /**
   * Полностью сбрасывает виртуальный ввод (стик и очередь одиночных команд).
   */
  public clearVirtualControls(): void {
    this.virtualDrive = {
      accelerate: false,
      brake: false,
      turnLeft: false,
      turnRight: false,
    };
    this.virtualJustPressed.clear();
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
   * Возвращает координаты последнего клика/тапа в текущем тике или null.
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
   * Собирает стандартизированное состояние управления машиной, объединяя клавиатуру
   * и виртуальный сенсорный геймпад через логическое OR.
   */
  public getControlState(): ControlState {
    const kbAccel = this.isDown('ArrowUp') || this.isDown('KeyW');
    const kbBrake = this.isDown('ArrowDown') || this.isDown('KeyS');
    const kbLeft = this.isDown('ArrowLeft') || this.isDown('KeyA');
    const kbRight = this.isDown('ArrowRight') || this.isDown('KeyD');
    const kbMissile = this.wasAnyJustPressed(['Space', 'KeyJ', 'KeyZ']);
    const kbMine = this.wasAnyJustPressed(['ShiftLeft', 'ShiftRight', 'KeyK', 'KeyX']);
    const kbNitro = this.wasAnyJustPressed(['KeyE', 'KeyL', 'ControlLeft']);
    const kbJump = this.wasAnyJustPressed(['KeyQ', 'KeyC']);

    return {
      accelerate: kbAccel || this.virtualDrive.accelerate,
      brake: kbBrake || this.virtualDrive.brake,
      turnLeft: kbLeft || this.virtualDrive.turnLeft,
      turnRight: kbRight || this.virtualDrive.turnRight,
      fireMissile: kbMissile || this.virtualJustPressed.has('fireMissile'),
      dropMine: kbMine || this.virtualJustPressed.has('dropMine'),
      useNitro: kbNitro || this.virtualJustPressed.has('useNitro'),
      jump: kbJump || this.virtualJustPressed.has('jump'),
    };
  }

  /**
   * Возвращает суммарную прокрутку колеса мыши за текущий тик (deltaY).
   */
  public getWheelDelta(): number {
    return this.pendingWheelDelta;
  }

  /**
   * Очищает буфер одиночных нажатий (клавиатуры и виртуальных кнопок), кликов и колеса мыши.
   * Непрерывное состояние виртуального стика (virtualDrive) сохраняется, пока палец удерживается.
   */
  public flushJustPressed(): void {
    this.justPressedBuffer.clear();
    this.virtualJustPressed.clear();
    this.pendingClick = null;
    this.pendingWheelDelta = 0;
  }

  /**
   * Полностью сбрасывает зажатые клавиши, виртуальный геймпад и буферы.
   */
  public clearAll(): void {
    this.pressed.clear();
    this.justPressedBuffer.clear();
    this.clearVirtualControls();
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

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      // Не оставляем «зависший» hover от сенсорного движения, обновляем координаты только при контакте
      if (event.buttons === 0) {
        return;
      }
      this.lastPointerWasTouch = true;
    } else if (event.pointerType === 'mouse') {
      this.lastPointerWasTouch = false;
    }
    this.pointerInside = true;
    this.pointerPos = this.toLogicalCoords(event.clientX, event.clientY);
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    if (event.pointerType === 'touch') {
      this.lastPointerWasTouch = true;
      this.activityCallbacks?.onTouchInput?.();
    } else if (event.pointerType === 'mouse') {
      this.lastPointerWasTouch = false;
    }
    this.pointerInside = true;
    const pos = this.toLogicalCoords(event.clientX, event.clientY);
    this.pointerPos = pos;
    this.pendingClick = pos;
  };

  private readonly handlePointerEnd = (event: PointerEvent): void => {
    // Снимаем hover после отпускания пальца, чтобы кнопки в меню не оставались подсвеченными
    if (event.pointerType === 'touch') {
      this.pointerInside = false;
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerInside = false;
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    this.lastPointerWasTouch = false;
    this.pointerInside = true;
    this.pointerPos = this.toLogicalCoords(event.clientX, event.clientY);
  };

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0) {
      return;
    }
    this.lastPointerWasTouch = false;
    this.pointerInside = true;
    const pos = this.toLogicalCoords(event.clientX, event.clientY);
    this.pointerPos = pos;
    this.pendingClick = pos;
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
    if (DRIVING_KEY_CODES.has(code)) {
      this.activityCallbacks?.onDrivingKeyInput?.();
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
