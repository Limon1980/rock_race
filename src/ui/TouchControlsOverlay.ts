import type {
  TouchControlsSettings,
  TouchHudSyncState,
  VirtualActionKey,
  VirtualDriveInput,
} from '../types/index.ts';
import {
  InputManager,
  mapJoystickVectorToDriveState,
} from '../core/InputManager.ts';

const TOUCH_SETTINGS_STORAGE_KEY = 'rrr_touch_settings_v1';
const SVG_NS = 'http://www.w3.org/2000/svg';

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

interface StickGeometry {
  centerX: number;
  centerY: number;
  maxRadius: number;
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
 * - справа: круглый джойстик с 8-позиционной разметкой, расширенной зоной касания, ручкой на translate3d и setPointerCapture;
 * - служебная мини-панель: AUTO GAS, NEXT TRACK, AUDIO, PAUSE, FULLSCREEN;
 * - грязный кэш HUD-счётчиков и визуальных классов джойстика (ноль лишних DOM-мутаций на кадр)
 *   и защита от залипания ввода.
 */
export class TouchControlsOverlay {
  private readonly hostApp: HTMLElement;
  private readonly input: InputManager;
  private readonly callbacks: TouchControlsCallbacks;
  private readonly modePreference: TouchModePreference;

  private readonly root: HTMLDivElement;
  private readonly actionPad: HTMLDivElement;
  private readonly stickZone: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private readonly autoGasBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly actionSlots: Record<'a' | 'b' | 'c' | 'd', ActionButtonSlot>;

  private settings: TouchControlsSettings;
  private autoTouchActive: boolean;
  private raceOverlayAllowed = false;
  private overlayVisible = false;

  // Состояние правого круглого джойстика
  private stickPointerId: number | null = null;
  private stickGeom: StickGeometry = { centerX: 0, centerY: 0, maxRadius: 42 };
  private lastStickNormX = 0;
  private lastStickNormY = 0;
  private lastDriveFlags: VirtualDriveInput = {
    accelerate: false,
    brake: false,
    turnLeft: false,
    turnRight: false,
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

    // 2. Главная дека управления: слева 4 кнопки A/B/C/D (2×2), справа круглый джойстик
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

    // Правый круглый Sega-джойстик
    this.stickZone = document.createElement('div');
    this.stickZone.className = 'rrr-stick-zone is-returning';
    this.stickZone.setAttribute('role', 'application');
    this.stickZone.setAttribute('aria-label', 'Steering and throttle joystick');

    this.stickBase = document.createElement('div');
    this.stickBase.className = 'rrr-stick-base';

    const ring = document.createElement('div');
    ring.className = 'rrr-stick-ring';
    ring.setAttribute('aria-hidden', 'true');

    const dirGas = document.createElement('span');
    dirGas.className = 'rrr-stick-dir rrr-stick-dir-gas';
    dirGas.textContent = '▲ GAS';
    dirGas.setAttribute('aria-hidden', 'true');

    const dirBrk = document.createElement('span');
    dirBrk.className = 'rrr-stick-dir rrr-stick-dir-brk';
    dirBrk.textContent = '▼ BRK';
    dirBrk.setAttribute('aria-hidden', 'true');

    const dirLeft = document.createElement('span');
    dirLeft.className = 'rrr-stick-dir rrr-stick-dir-left';
    dirLeft.textContent = '◄';
    dirLeft.setAttribute('aria-hidden', 'true');

    const dirRight = document.createElement('span');
    dirRight.className = 'rrr-stick-dir rrr-stick-dir-right';
    dirRight.textContent = '►';
    dirRight.setAttribute('aria-hidden', 'true');

    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'rrr-stick-knob';
    this.stickKnob.setAttribute('aria-hidden', 'true');

    this.stickBase.append(ring, dirGas, dirBrk, dirLeft, dirRight, this.stickKnob);
    this.stickZone.appendChild(this.stickBase);

    deck.append(this.actionPad, this.stickZone);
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

    // Если включён AUTO GAS и стик отпущен в активной гонке — поддерживаем газ и подсветку .is-gas
    if (this.overlayVisible && this.stickPointerId === null && !sync.isPaused) {
      const idleDrive = mapJoystickVectorToDriveState(0, 0, this.settings.autoGas);
      this.applyDriveState(idleDrive);
    }
  }

  /**
   * Гарантированно сбрасывает зажатые пальцы, ручку джойстика и виртуальный ввод в InputManager.
   */
  public resetAllControls(): void {
    this.stickPointerId = null;
    this.lastStickNormX = 0;
    this.lastStickNormY = 0;
    this.stickZone.classList.remove('is-active');
    this.stickZone.classList.add('is-returning');
    this.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';

    for (const slot of Object.values(this.actionSlots)) {
      slot.activePointerId = null;
      slot.element.classList.remove('is-pressed');
    }
    this.actionPad.classList.remove('is-active');

    this.updateStickVisualClasses({
      accelerate: false,
      brake: false,
      turnLeft: false,
      turnRight: false,
    });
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

  private bindEvents(): void {
    // Предотвращаем контекстное меню на всём сенсорном оверлее
    this.root.addEventListener('contextmenu', (event: Event) => event.preventDefault());

    // Правый круглый джойстик (честный мультитач по pointerId + setPointerCapture)
    this.stickZone.addEventListener('pointerdown', this.handleStickPointerDown);
    this.stickZone.addEventListener('pointermove', this.handleStickPointerMove);
    this.stickZone.addEventListener('pointerup', this.handleStickPointerEnd);
    this.stickZone.addEventListener('pointercancel', this.handleStickPointerEnd);
    this.stickZone.addEventListener('lostpointercapture', this.handleStickPointerEnd);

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
      this.refreshStickGeometry();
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

  private readonly handleStickPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!this.overlayVisible || this.stickPointerId !== null) {
      return;
    }
    this.callbacks.onUserGesture?.();
    this.stickPointerId = event.pointerId;
    try {
      this.stickZone.setPointerCapture(event.pointerId);
    } catch {
      // Безопасный fallback для синтетических событий или старых браузеров
    }
    this.stickZone.classList.add('is-active');
    this.stickZone.classList.remove('is-returning');
    this.refreshStickGeometry();
    this.updateStickFromClientPoint(event.clientX, event.clientY);
  };

  private readonly handleStickPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointerId) {
      return;
    }
    event.preventDefault();
    this.updateStickFromClientPoint(event.clientX, event.clientY);
  };

  private readonly handleStickPointerEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointerId) {
      return;
    }
    this.stickPointerId = null;
    this.lastStickNormX = 0;
    this.lastStickNormY = 0;
    this.stickZone.classList.remove('is-active');
    this.stickZone.classList.add('is-returning');
    this.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';

    if (this.overlayVisible) {
      const idleDrive = mapJoystickVectorToDriveState(0, 0, this.settings.autoGas);
      this.applyDriveState(idleDrive);
    } else {
      this.resetAllControls();
    }
  };

  private refreshStickGeometry(): void {
    const rect = this.stickBase.getBoundingClientRect();
    const radius = Math.max(24, Math.min(rect.width, rect.height) * 0.5);
    this.stickGeom = {
      centerX: rect.left + rect.width * 0.5,
      centerY: rect.top + rect.height * 0.5,
      maxRadius: radius * 0.56,
    };
  }

  private updateStickFromClientPoint(clientX: number, clientY: number): void {
    const { centerX, centerY, maxRadius } = this.stickGeom;
    if (maxRadius <= 0 || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return;
    }

    let dx = clientX - centerX;
    let dy = clientY - centerY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius && dist > 0) {
      const scale = maxRadius / dist;
      dx *= scale;
      dy *= scale;
    }

    const nx = dx / maxRadius;
    const ny = dy / maxRadius;
    this.lastStickNormX = nx;
    this.lastStickNormY = ny;

    // Обновляем позицию ручки исключительно через GPU-композитный transform translate3d
    this.stickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;

    const drive = mapJoystickVectorToDriveState(nx, ny, this.settings.autoGas);
    this.applyDriveState(drive);
  }

  private applyDriveState(drive: VirtualDriveInput): void {
    this.input.setVirtualDriveState(drive);
    this.updateStickVisualClasses(drive);
  }

  private updateStickVisualClasses(drive: VirtualDriveInput): void {
    if (this.lastDriveFlags.accelerate !== drive.accelerate) {
      this.lastDriveFlags.accelerate = drive.accelerate;
      this.stickBase.classList.toggle('is-gas', drive.accelerate);
    }
    if (this.lastDriveFlags.brake !== drive.brake) {
      this.lastDriveFlags.brake = drive.brake;
      this.stickBase.classList.toggle('is-brake', drive.brake);
    }
    if (this.lastDriveFlags.turnLeft !== drive.turnLeft) {
      this.lastDriveFlags.turnLeft = drive.turnLeft;
      this.stickBase.classList.toggle('is-left', drive.turnLeft);
    }
    if (this.lastDriveFlags.turnRight !== drive.turnRight) {
      this.lastDriveFlags.turnRight = drive.turnRight;
      this.stickBase.classList.toggle('is-right', drive.turnRight);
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
      const drive = mapJoystickVectorToDriveState(
        this.stickPointerId !== null ? this.lastStickNormX : 0,
        this.stickPointerId !== null ? this.lastStickNormY : 0,
        this.settings.autoGas,
      );
      this.applyDriveState(drive);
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
      this.refreshStickGeometry();
      this.applyDriveState(mapJoystickVectorToDriveState(0, 0, this.settings.autoGas));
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
