import type {
  DpadDirectionState,
  TouchControlsSettings,
  TouchHudSyncState,
  VirtualActionKey,
} from '../types/index.ts';
import {
  InputManager,
  mapDpadDirectionsToDriveState,
  resolveDpadPointToDirections,
} from '../core/InputManager.ts';

const TOUCH_SETTINGS_STORAGE_KEY = 'rrr_touch_settings_v1';
const SVG_NS = 'http://www.w3.org/2000/svg';
const NEUTRAL_DPAD_DIRS: Readonly<DpadDirectionState> = {
  up: false,
  down: false,
  left: false,
  right: false,
};

type TouchModePreference = 'auto' | 'force_on' | 'force_off';

export interface TouchControlsCallbacks {
  onToggleMute: () => void;
  onNextTrack: () => void;
  onPause: () => void;
  onUserGesture?: () => void;
}

interface ActionButtonSlot {
  key: 'a' | 'b' | 'c' | 'd';
  action: VirtualActionKey;
  element: HTMLButtonElement;
  badge: HTMLSpanElement;
  activePointerId: number | null;
  lastCount: number;
  lastEmpty: boolean | null;
  lastActive: boolean | null;
}

interface DpadGeometry {
  centerX: number;
  centerY: number;
  halfSize: number;
}

interface DpadPointerPoint {
  clientX: number;
  clientY: number;
}

interface DpadVisualCache {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  autoUp: boolean;
}

/**
 * Безопасно читает локальные настройки сенсорного управления из localStorage.
 */
function loadTouchSettings(): TouchControlsSettings {
  try {
    const raw = window.localStorage.getItem(TOUCH_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { autoGas: false };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'autoGas' in parsed) {
      const candidate = (parsed as { autoGas?: unknown }).autoGas;
      if (typeof candidate === 'boolean') {
        return { autoGas: candidate };
      }
    }
  } catch {
    // Безопасный fallback при недоступном localStorage или битом JSON
  }
  return { autoGas: false };
}

/**
 * Безопасно сохраняет настройки сенсорного управления в localStorage.
 */
function saveTouchSettings(settings: TouchControlsSettings): void {
  try {
    window.localStorage.setItem(
      TOUCH_SETTINGS_STORAGE_KEY,
      JSON.stringify({ autoGas: Boolean(settings.autoGas) }),
    );
  } catch {
    // Игнорируем ограничения приватного режима / квоты хранилища
  }
}

/**
 * Определяет режим активации сенсорного геймпада из query-параметра ?touch=1 / ?touch=0.
 */
function resolveTouchModePreference(): TouchModePreference {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('touch')?.trim().toLowerCase();
    if (raw === '1' || raw === 'true') {
      return 'force_on';
    }
    if (raw === '0' || raw === 'false') {
      return 'force_off';
    }
  } catch {
    // Fallback на автоопределение
  }
  return 'auto';
}

/**
 * Проверяет наличие грубого (сенсорного) указателя устройства через media query.
 */
function detectCoarsePointer(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * Создаёт SVG-элемент в пространстве имён SVG с набором атрибутов.
 */
function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value);
  }
  return el;
}

/**
 * Строит компактную встроенную SVG-иконку для кнопок A/B/C/D (zero external assets).
 */
function buildActionSvgIcon(kind: 'missile' | 'mine' | 'jump' | 'nitro'): SVGSVGElement {
  const svg = createSvgEl('svg', {
    viewBox: '0 0 24 24',
    class: 'rrr-action-icon',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  if (kind === 'missile') {
    // Диагональная ракета с красной боеголовкой и огненным хвостом
    svg.appendChild(
      createSvgEl('path', {
        d: 'M6 18 L16 8',
        stroke: '#e2e8f0',
        'stroke-width': '4.2',
        'stroke-linecap': 'round',
      }),
    );
    svg.appendChild(
      createSvgEl('path', {
        d: 'M14 6 L20 4 L18 10 Z',
        fill: '#ff4d2e',
      }),
    );
    svg.appendChild(
      createSvgEl('circle', {
        cx: '5.5',
        cy: '18.5',
        r: '3',
        fill: '#ffd13b',
      }),
    );
  } else if (kind === 'mine') {
    // Шипастая морская/дорожная мина с красным индикатором
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const x1 = (12 + Math.cos(a) * 4.5).toFixed(1);
      const y1 = (12 + Math.sin(a) * 4.5).toFixed(1);
      const x2 = (12 + Math.cos(a) * 10.2).toFixed(1);
      const y2 = (12 + Math.sin(a) * 10.2).toFixed(1);
      svg.appendChild(
        createSvgEl('line', {
          x1,
          y1,
          x2,
          y2,
          stroke: '#cbd5e1',
          'stroke-width': '2',
          'stroke-linecap': 'round',
        }),
      );
    }
    svg.appendChild(
      createSvgEl('circle', {
        cx: '12',
        cy: '12',
        r: '5.6',
        fill: '#475569',
        stroke: '#0f172a',
        'stroke-width': '1.4',
      }),
    );
    svg.appendChild(
      createSvgEl('circle', {
        cx: '12',
        cy: '12',
        r: '2.4',
        fill: '#fb7185',
      }),
    );
  } else if (kind === 'jump') {
    // Пружина-зигзаг + стрелка прыжка вверх
    svg.appendChild(
      createSvgEl('path', {
        d: 'M7 20 L17 17 L7 14 L17 11',
        fill: 'none',
        stroke: '#38bdf8',
        'stroke-width': '2.4',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );
    svg.appendChild(
      createSvgEl('polygon', {
        points: '12,2.5 18,9 6,9',
        fill: '#bae6fd',
      }),
    );
  } else {
    // Язык пламени нитро
    svg.appendChild(
      createSvgEl('path', {
        d: 'M12 2.5 C16.5 7 19 10.8 18.2 15.2 C17.6 18.8 15 21 12 21 C9 21 6.4 18.8 5.8 15.2 C5 10.8 7.5 7 12 2.5 Z',
        fill: '#ff7b1a',
      }),
    );
    svg.appendChild(
      createSvgEl('path', {
        d: 'M12 9 C14.4 11.8 15.5 14 15 16.4 C14.6 18.2 13.4 19.3 12 19.3 C10.6 19.3 9.4 18.2 9 16.4 C8.5 14 9.6 11.8 12 9 Z',
        fill: '#fef08a',
      }),
    );
  }

  return svg;
}

/**
 * Легковесный DOM/CSS-оверлей виртуального Sega-геймпада для мобильных устройств и планшетов:
 * - слева: 4 круглые кнопки A (Ракета), B (Мина), C (Прыжок), D (Нитро) в 2 ряда с зеркальной Sega-дугой;
 * - справа: крестовина D-Pad из 4 кнопок-стрелок (▲ GAS, ▼ BRK, ◄, ►) с мультитач-трекингом,
 *   плавным перекатом пальца и диагоналями;
 * - служебная мини-панель: AUTO GAS, NEXT TRACK, AUDIO, PAUSE, FULLSCREEN;
 * - грязный кэш HUD-счётчиков и визуальных классов стрелок (ноль лишних DOM-мутаций на кадр)
 *   и защита от залипания ввода.
 */
export class TouchControlsOverlay {
  private readonly hostApp: HTMLElement;
  private readonly input: InputManager;
  private readonly callbacks: TouchControlsCallbacks;
  private readonly modePreference: TouchModePreference;

  private readonly root: HTMLDivElement;
  private readonly actionPad: HTMLDivElement;
  private readonly dpadZone: HTMLDivElement;
  private readonly dpadPad: HTMLDivElement;
  private readonly dpadUpBtn: HTMLDivElement;
  private readonly dpadDownBtn: HTMLDivElement;
  private readonly dpadLeftBtn: HTMLDivElement;
  private readonly dpadRightBtn: HTMLDivElement;
  private readonly autoGasBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly actionSlots: Record<'a' | 'b' | 'c' | 'd', ActionButtonSlot>;

  private settings: TouchControlsSettings;
  private autoTouchActive: boolean;
  private raceOverlayAllowed = false;
  private overlayVisible = false;

  // Мультитач-состояние 4-стрелочного D-Pad (единая зона захвата для переката и диагоналей)
  private readonly dpadPointers = new Map<number, DpadPointerPoint>();
  private dpadGeom: DpadGeometry = { centerX: 0, centerY: 0, halfSize: 80 };
  private lastDpadDirs: DpadDirectionState = {
    up: false,
    down: false,
    left: false,
    right: false,
  };
  private lastDpadVisual: DpadVisualCache = {
    up: false,
    down: false,
    left: false,
    right: false,
    autoUp: false,
  };

  // Грязный кэш кнопки звука
  private lastMutedState: boolean | null = null;

  constructor(
    input: InputManager,
    callbacks: TouchControlsCallbacks,
    hostApp: HTMLElement = document.getElementById('app') ?? document.body,
  ) {
    this.hostApp = hostApp;
    this.input = input;
    this.callbacks = callbacks;
    this.modePreference = resolveTouchModePreference();
    this.autoTouchActive = detectCoarsePointer();
    this.settings = loadTouchSettings();

    // Корневой контейнер оверлея (монтируется внутрь #app, не зависит от recreateCanvas)
    this.root = document.createElement('div');
    this.root.id = 'touch-controls';
    this.root.className = 'rrr-touch-controls rrr-hidden';
    this.root.setAttribute('aria-label', 'Touch Race Controls');

    // 1. Служебная мини-панель
    const utilityBar = document.createElement('div');
    utilityBar.className = 'rrr-touch-utility-bar';

    this.autoGasBtn = this.createUtilityButton('AUTO GAS', 'Toggle auto gas', () => {
      this.toggleAutoGas();
    });
    this.autoGasBtn.setAttribute('aria-pressed', String(this.settings.autoGas));
    if (this.settings.autoGas) {
      this.autoGasBtn.classList.add('is-on');
    }

    const nextTrackBtn = this.createUtilityButton('♪ NEXT', 'Next music track', () => {
      this.callbacks.onNextTrack();
    });

    this.muteBtn = this.createUtilityButton('🔊', 'Toggle audio mute', () => {
      this.callbacks.onToggleMute();
    });

    const pauseBtn = this.createUtilityButton('⏸', 'Pause or leave race', () => {
      this.callbacks.onPause();
    });

    utilityBar.append(this.autoGasBtn, nextTrackBtn, this.muteBtn, pauseBtn);

    if (typeof document.documentElement.requestFullscreen === 'function') {
      const fullscreenBtn = this.createUtilityButton('⛶', 'Toggle fullscreen', () => {
        this.toggleFullscreen();
      });
      utilityBar.appendChild(fullscreenBtn);
    }

    // 2. Главная дека управления: слева 4 кнопки A/B/C/D (2×2), справа 4 стрелки D-Pad
    const deck = document.createElement('div');
    deck.className = 'rrr-touch-deck';

    // Левый блок 4 кнопок A/B/C/D в 2 ряда (левый столбец A/C приподнят под левый большой палец)
    this.actionPad = document.createElement('div');
    this.actionPad.className = 'rrr-action-pad';

    const leftCol = document.createElement('div');
    leftCol.className = 'rrr-action-col rrr-action-col-left';
    const rightCol = document.createElement('div');
    rightCol.className = 'rrr-action-col rrr-action-col-right';

    const slotA = this.createActionButton('a', 'A', 'fireMissile', 'missile', 'Fire missile (A)');
    const slotB = this.createActionButton('b', 'B', 'dropMine', 'mine', 'Drop mine (B)');
    const slotC = this.createActionButton('c', 'C', 'jump', 'jump', 'Jump (C)');
    const slotD = this.createActionButton('d', 'D', 'useNitro', 'nitro', 'Use nitro (D)');

    this.actionSlots = { a: slotA, b: slotB, c: slotC, d: slotD };

    leftCol.append(slotA.element, slotC.element);
    rightCol.append(slotB.element, slotD.element);
    this.actionPad.append(leftCol, rightCol);

    // Правая крестовина D-Pad (сетка 3×3 с 4 кнопками-стрелками и центральной ступицей)
    this.dpadZone = document.createElement('div');
    this.dpadZone.className = 'rrr-dpad-zone';
    this.dpadZone.setAttribute('role', 'application');
    this.dpadZone.setAttribute('aria-label', 'Steering and throttle directional pad');

    this.dpadPad = document.createElement('div');
    this.dpadPad.className = 'rrr-dpad-pad';

    this.dpadUpBtn = this.createDpadButton('up', '▲', 'GAS');
    this.dpadLeftBtn = this.createDpadButton('left', '◄');
    const dpadCenter = document.createElement('div');
    dpadCenter.className = 'rrr-dpad-center';
    dpadCenter.setAttribute('aria-hidden', 'true');
    this.dpadRightBtn = this.createDpadButton('right', '►');
    this.dpadDownBtn = this.createDpadButton('down', '▼', 'BRK');

    this.dpadPad.append(
      this.dpadUpBtn,
      this.dpadLeftBtn,
      dpadCenter,
      this.dpadRightBtn,
      this.dpadDownBtn,
    );
    this.dpadZone.appendChild(this.dpadPad);

    deck.append(this.actionPad, this.dpadZone);
    this.root.append(utilityBar, deck);
    this.hostApp.appendChild(this.root);

    this.bindEvents();
  }

  /**
   * Возвращает true, если сенсорный режим активен на этом устройстве (или включён через ?touch=1).
   */
  public isTouchEnabled(): boolean {
    if (this.modePreference === 'force_on') {
      return true;
    }
    if (this.modePreference === 'force_off') {
      return false;
    }
    return this.autoTouchActive;
  }

  /**
   * Возвращает true, если DOM-оверлей виртуального геймпада сейчас отображается на экране.
   */
  public isVisible(): boolean {
    return this.overlayVisible;
  }

  /**
   * Разрешает или запрещает показ оверлея (разрешён только в активной гонке без паузы/модалок/итогов).
   */
  public setRaceOverlayAllowed(allowed: boolean): void {
    this.raceOverlayAllowed = allowed;
    this.updateVisibility();
  }

  /**
   * Принудительно скрывает оверлей и сбрасывает весь активный ввод (при выходе из Race или паузе).
   */
  public hide(): void {
    this.raceOverlayAllowed = false;
    this.updateVisibility();
  }

  /**
   * Синхронизирует счётчики зарядов A/B/C/D и статусы (nitro/airborne/mute) с грязным кэшем.
   */
  public syncRaceState(sync: TouchHudSyncState): void {
    this.syncActionSlot(this.actionSlots.a, sync.ammo.missiles, false);
    this.syncActionSlot(this.actionSlots.b, sync.ammo.mines, false);
    this.syncActionSlot(this.actionSlots.c, sync.ammo.jumps, sync.isAirborne);
    this.syncActionSlot(this.actionSlots.d, sync.ammo.nitro, sync.nitroActive);

    if (this.lastMutedState !== sync.isMuted) {
      this.lastMutedState = sync.isMuted;
      this.muteBtn.textContent = sync.isMuted ? '🔇' : '🔊';
      this.muteBtn.classList.toggle('is-muted', sync.isMuted);
      this.muteBtn.setAttribute('aria-label', sync.isMuted ? 'Unmute audio' : 'Mute audio');
    }

    // Если включён AUTO GAS и D-Pad отпущен в активной гонке — поддерживаем газ и индикатор .is-auto
    if (this.overlayVisible && this.dpadPointers.size === 0 && !sync.isPaused) {
      const idleDrive = mapDpadDirectionsToDriveState(NEUTRAL_DPAD_DIRS, this.settings.autoGas);
      this.input.setVirtualDriveState(idleDrive);
      this.updateDpadVisualClasses(NEUTRAL_DPAD_DIRS, this.settings.autoGas);
    }
  }

  /**
   * Гарантированно сбрасывает зажатые пальцы, стрелки D-Pad и виртуальный ввод в InputManager.
   */
  public resetAllControls(): void {
    this.dpadPointers.clear();
    this.lastDpadDirs = { up: false, down: false, left: false, right: false };
    this.dpadZone.classList.remove('is-active');
    this.updateDpadVisualClasses(NEUTRAL_DPAD_DIRS, false);

    for (const slot of Object.values(this.actionSlots)) {
      slot.activePointerId = null;
      slot.element.classList.remove('is-pressed');
    }
    this.actionPad.classList.remove('is-active');

    this.input.clearVirtualControls();
  }

  /**
   * Снимает глобальные обработчики и удаляет DOM-оверлей.
   */
  public destroy(): void {
    this.resetAllControls();
    this.hostApp.classList.remove('rrr-touch-race');
    this.input.setActivityCallbacks(null);
    window.removeEventListener('touchstart', this.handleWindowTouchStart);
    window.removeEventListener('resize', this.handleViewportResize);
    window.removeEventListener('orientationchange', this.handleViewportResize);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.root.remove();
  }

  private createUtilityButton(
    label: string,
    ariaLabel: string,
    onPress: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rrr-util-btn';
    btn.textContent = label;
    btn.setAttribute('aria-label', ariaLabel);

    btn.addEventListener('pointerdown', (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onUserGesture?.();
      btn.classList.add('is-pressed');
      this.vibrate(8);
      onPress();
    });

    const release = (): void => {
      btn.classList.remove('is-pressed');
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
    btn.addEventListener('contextmenu', (event: Event) => event.preventDefault());

    return btn;
  }

  private createActionButton(
    key: 'a' | 'b' | 'c' | 'd',
    letter: string,
    action: VirtualActionKey,
    iconKind: 'missile' | 'mine' | 'jump' | 'nitro',
    ariaLabel: string,
  ): ActionButtonSlot {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rrr-action-btn rrr-action-btn-${key}`;
    btn.setAttribute('aria-label', ariaLabel);

    const icon = buildActionSvgIcon(iconKind);
    const letterEl = document.createElement('span');
    letterEl.className = 'rrr-action-letter';
    letterEl.textContent = letter;

    const badge = document.createElement('span');
    badge.className = 'rrr-action-badge';
    badge.textContent = '0';

    btn.append(icon, letterEl, badge);

    const slot: ActionButtonSlot = {
      key,
      action,
      element: btn,
      badge,
      activePointerId: null,
      lastCount: -1,
      lastEmpty: null,
      lastActive: null,
    };

    btn.addEventListener('pointerdown', (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (!this.overlayVisible || slot.activePointerId !== null) {
        return;
      }
      this.callbacks.onUserGesture?.();
      slot.activePointerId = event.pointerId;
      try {
        btn.setPointerCapture(event.pointerId);
      } catch {
        // Некоторые старые браузеры могут отклонять capture для синтетических pointerId
      }
      btn.classList.add('is-pressed');
      this.actionPad.classList.add('is-active');
      this.input.triggerVirtualAction(slot.action);
      this.vibrate(12);
    });

    const endPress = (event: PointerEvent): void => {
      if (slot.activePointerId !== event.pointerId) {
        return;
      }
      slot.activePointerId = null;
      btn.classList.remove('is-pressed');
      this.updateActionPadActiveClass();
    };

    btn.addEventListener('pointerup', endPress);
    btn.addEventListener('pointercancel', endPress);
    btn.addEventListener('lostpointercapture', endPress);
    btn.addEventListener('contextmenu', (event: Event) => event.preventDefault());

    return slot;
  }

  private createDpadButton(
    dir: 'up' | 'down' | 'left' | 'right',
    arrow: string,
    label?: string,
  ): HTMLDivElement {
    const btn = document.createElement('div');
    btn.className = `rrr-dpad-btn rrr-dpad-btn-${dir}`;
    btn.setAttribute('aria-hidden', 'true');

    const arrowEl = document.createElement('span');
    arrowEl.className = 'rrr-dpad-arrow';
    arrowEl.textContent = arrow;
    btn.appendChild(arrowEl);

    if (label) {
      const labelEl = document.createElement('span');
      labelEl.className = 'rrr-dpad-label';
      labelEl.textContent = label;
      btn.appendChild(labelEl);
    }

    return btn;
  }

  private bindEvents(): void {
    // Предотвращаем контекстное меню на всём сенсорном оверлее
    this.root.addEventListener('contextmenu', (event: Event) => event.preventDefault());

    // Правая крестовина D-Pad (мультитач Map<pointerId, point> + setPointerCapture для переката и диагоналей)
    this.dpadZone.addEventListener('pointerdown', this.handleDpadPointerDown);
    this.dpadZone.addEventListener('pointermove', this.handleDpadPointerMove);
    this.dpadZone.addEventListener('pointerup', this.handleDpadPointerEnd);
    this.dpadZone.addEventListener('pointercancel', this.handleDpadPointerEnd);
    this.dpadZone.addEventListener('lostpointercapture', this.handleDpadPointerEnd);

    // Автоопределение тача / физической клавиатуры на гибридных устройствах
    this.input.setActivityCallbacks({
      onTouchInput: () => {
        if (this.modePreference === 'auto' && !this.autoTouchActive) {
          this.autoTouchActive = true;
          this.updateVisibility();
        }
      },
      onDrivingKeyInput: () => {
        if (this.modePreference === 'auto' && this.autoTouchActive) {
          this.autoTouchActive = false;
          this.updateVisibility();
        }
      },
    });

    window.addEventListener('touchstart', this.handleWindowTouchStart, { passive: true });
    window.addEventListener('resize', this.handleViewportResize);
    window.addEventListener('orientationchange', this.handleViewportResize);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private readonly handleWindowTouchStart = (): void => {
    if (this.modePreference === 'auto' && !this.autoTouchActive) {
      this.autoTouchActive = true;
      this.updateVisibility();
    }
  };

  private readonly handleViewportResize = (): void => {
    if (this.overlayVisible) {
      this.refreshDpadGeometry();
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.resetAllControls();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.resetAllControls();
    }
  };

  private readonly handleDpadPointerDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!this.overlayVisible) {
      return;
    }
    this.callbacks.onUserGesture?.();

    const wasEmpty = this.dpadPointers.size === 0;
    this.dpadPointers.set(event.pointerId, {
      clientX: event.clientX,
      clientY: event.clientY,
    });
    try {
      this.dpadZone.setPointerCapture(event.pointerId);
    } catch {
      // Безопасный fallback для синтетических событий или старых браузеров
    }

    if (wasEmpty) {
      this.dpadZone.classList.add('is-active');
      this.refreshDpadGeometry();
    }
    this.recomputeDpadState(true);
  };

  private readonly handleDpadPointerMove = (event: PointerEvent): void => {
    if (!this.dpadPointers.has(event.pointerId)) {
      return;
    }
    event.preventDefault();
    this.dpadPointers.set(event.pointerId, {
      clientX: event.clientX,
      clientY: event.clientY,
    });
    this.recomputeDpadState(true);
  };

  private readonly handleDpadPointerEnd = (event: PointerEvent): void => {
    if (!this.dpadPointers.delete(event.pointerId)) {
      return;
    }
    if (this.dpadPointers.size === 0) {
      this.dpadZone.classList.remove('is-active');
    }

    if (this.overlayVisible) {
      this.recomputeDpadState(false);
    } else {
      this.resetAllControls();
    }
  };

  private refreshDpadGeometry(): void {
    const rect = this.dpadPad.getBoundingClientRect();
    const halfSize = Math.max(32, Math.min(rect.width, rect.height) * 0.5);
    this.dpadGeom = {
      centerX: rect.left + rect.width * 0.5,
      centerY: rect.top + rect.height * 0.5,
      halfSize,
    };
  }

  /**
   * Агрегирует направления по всем активным указателям в зоне D-Pad,
   * применяет состояние вождения к InputManager и обновляет визуальную подсветку стрелок.
   */
  private recomputeDpadState(allowHaptic: boolean): void {
    const dirs: DpadDirectionState = {
      up: false,
      down: false,
      left: false,
      right: false,
    };

    const { centerX, centerY, halfSize } = this.dpadGeom;
    if (halfSize > 0) {
      for (const point of this.dpadPointers.values()) {
        if (!Number.isFinite(point.clientX) || !Number.isFinite(point.clientY)) {
          continue;
        }
        const nx = (point.clientX - centerX) / halfSize;
        const ny = (point.clientY - centerY) / halfSize;
        const sample = resolveDpadPointToDirections(nx, ny);
        if (sample.up) dirs.up = true;
        if (sample.down) dirs.down = true;
        if (sample.left) dirs.left = true;
        if (sample.right) dirs.right = true;
      }
    }

    // Короткий виброотклик при появлении нового нажатого направления (переход false -> true)
    if (
      allowHaptic &&
      ((dirs.up && !this.lastDpadDirs.up) ||
        (dirs.down && !this.lastDpadDirs.down) ||
        (dirs.left && !this.lastDpadDirs.left) ||
        (dirs.right && !this.lastDpadDirs.right))
    ) {
      this.vibrate(8);
    }
    this.lastDpadDirs = dirs;

    const drive = mapDpadDirectionsToDriveState(dirs, this.settings.autoGas);
    this.input.setVirtualDriveState(drive);
    this.updateDpadVisualClasses(dirs, this.settings.autoGas);
  }

  private updateDpadVisualClasses(dirs: DpadDirectionState, autoGas: boolean): void {
    const autoUp = autoGas && !dirs.down && !dirs.up;

    if (this.lastDpadVisual.up !== dirs.up) {
      this.lastDpadVisual.up = dirs.up;
      this.dpadUpBtn.classList.toggle('is-pressed', dirs.up);
    }
    if (this.lastDpadVisual.down !== dirs.down) {
      this.lastDpadVisual.down = dirs.down;
      this.dpadDownBtn.classList.toggle('is-pressed', dirs.down);
    }
    if (this.lastDpadVisual.left !== dirs.left) {
      this.lastDpadVisual.left = dirs.left;
      this.dpadLeftBtn.classList.toggle('is-pressed', dirs.left);
    }
    if (this.lastDpadVisual.right !== dirs.right) {
      this.lastDpadVisual.right = dirs.right;
      this.dpadRightBtn.classList.toggle('is-pressed', dirs.right);
    }
    if (this.lastDpadVisual.autoUp !== autoUp) {
      this.lastDpadVisual.autoUp = autoUp;
      this.dpadUpBtn.classList.toggle('is-auto', autoUp);
    }
  }

  private syncActionSlot(slot: ActionButtonSlot, rawCount: number, active: boolean): void {
    const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;
    const isEmpty = count <= 0;

    if (slot.lastCount !== count) {
      slot.lastCount = count;
      slot.badge.textContent = String(count);
    }
    if (slot.lastEmpty !== isEmpty) {
      slot.lastEmpty = isEmpty;
      slot.element.classList.toggle('is-empty', isEmpty);
    }
    if (slot.lastActive !== active) {
      slot.lastActive = active;
      slot.element.classList.toggle('is-active', active);
    }
  }

  private updateActionPadActiveClass(): void {
    const anyPressed = Object.values(this.actionSlots).some((s) => s.activePointerId !== null);
    this.actionPad.classList.toggle('is-active', anyPressed);
  }

  private toggleAutoGas(): void {
    this.settings = { autoGas: !this.settings.autoGas };
    saveTouchSettings(this.settings);
    this.autoGasBtn.classList.toggle('is-on', this.settings.autoGas);
    this.autoGasBtn.setAttribute('aria-pressed', String(this.settings.autoGas));

    if (this.overlayVisible) {
      this.recomputeDpadState(false);
    }
  }

  private toggleFullscreen(): void {
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      } else if (typeof document.documentElement.requestFullscreen === 'function') {
        void document.documentElement.requestFullscreen().catch(() => undefined);
      }
    } catch {
      // Игнорируем отказ браузера на fullscreen
    }
  }

  private updateVisibility(): void {
    const shouldBeVisible = this.raceOverlayAllowed && this.isTouchEnabled();
    if (shouldBeVisible === this.overlayVisible) {
      return;
    }

    this.overlayVisible = shouldBeVisible;
    this.root.classList.toggle('rrr-hidden', !shouldBeVisible);
    this.hostApp.classList.toggle('rrr-touch-race', shouldBeVisible);

    if (shouldBeVisible) {
      this.refreshDpadGeometry();
      this.recomputeDpadState(false);
    } else {
      this.resetAllControls();
    }
  }

  private vibrate(durationMs: number): void {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(durationMs);
      }
    } catch {
      // Вибрация опциональна и может быть заблокирована политикой браузера
    }
  }
}
