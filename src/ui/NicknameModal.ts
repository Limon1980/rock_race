import { ApiError } from '../net/ApiClient.ts';

const NICKNAME_REGEX = /^[A-Za-zА-Яа-яЁё0-9 _-]{3,16}$/;

export interface NicknameModalCallbacks {
  onSubmitNickname: (nickname: string) => Promise<void>;
  onPlayOffline: () => void;
  onUiClick?: () => void;
}

/**
 * Ретро-оверлей ввода никнейма (callsign) поверх Canvas в индустриальной палитре игры.
 * Программно создаёт `<div id="ui-overlay">` внутри `#app`, не изменяя `index.html`.
 */
export class NicknameModal {
  private readonly callbacks: NicknameModalCallbacks;
  private readonly overlay: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly form: HTMLFormElement;
  private readonly inputEl: HTMLInputElement;
  private readonly errorEl: HTMLDivElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly offlineBtn: HTMLButtonElement;

  private visible = false;
  private submitting = false;

  constructor(callbacks: NicknameModalCallbacks) {
    this.callbacks = callbacks;

    const mountRoot = document.getElementById('app') ?? document.body;

    const existingOverlay = document.getElementById('ui-overlay');
    if (existingOverlay instanceof HTMLDivElement) {
      this.overlay = existingOverlay;
      this.overlay.innerHTML = '';
    } else {
      this.overlay = document.createElement('div');
      this.overlay.id = 'ui-overlay';
      mountRoot.appendChild(this.overlay);
    }

    this.overlay.className = 'rrr-overlay rrr-hidden';
    this.overlay.setAttribute('role', 'dialog');
    this.overlay.setAttribute('aria-modal', 'true');
    this.overlay.setAttribute('aria-labelledby', 'rrr-nickname-title');

    const modal = document.createElement('div');
    modal.className = 'rrr-modal';

    this.titleEl = document.createElement('h2');
    this.titleEl.id = 'rrr-nickname-title';
    this.titleEl.className = 'rrr-modal-title';
    this.titleEl.textContent = 'ENTER RACER CALLSIGN';

    const subtitle = document.createElement('p');
    subtitle.className = 'rrr-modal-hint';
    subtitle.textContent = '3–16 CHARS: LETTERS, DIGITS, SPACE, _ OR -';

    this.form = document.createElement('form');
    this.form.className = 'rrr-modal-form';
    this.form.noValidate = true;

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'rrr-modal-input';
    this.inputEl.maxLength = 16;
    this.inputEl.autocomplete = 'off';
    this.inputEl.spellcheck = false;
    this.inputEl.placeholder = 'CYBERPILOT';
    this.inputEl.setAttribute('aria-label', 'Racer Callsign');

    this.errorEl = document.createElement('div');
    this.errorEl.className = 'rrr-modal-error';
    this.errorEl.setAttribute('aria-live', 'polite');

    const actions = document.createElement('div');
    actions.className = 'rrr-modal-actions';

    this.submitBtn = document.createElement('button');
    this.submitBtn.type = 'submit';
    this.submitBtn.className = 'rrr-btn rrr-btn-primary';
    this.submitBtn.textContent = 'PLAY';

    this.offlineBtn = document.createElement('button');
    this.offlineBtn.type = 'button';
    this.offlineBtn.className = 'rrr-btn rrr-btn-secondary';
    this.offlineBtn.textContent = 'PLAY OFFLINE';

    actions.appendChild(this.submitBtn);
    actions.appendChild(this.offlineBtn);

    this.form.appendChild(this.inputEl);
    this.form.appendChild(this.errorEl);
    this.form.appendChild(actions);

    modal.appendChild(this.titleEl);
    modal.appendChild(subtitle);
    modal.appendChild(this.form);

    this.overlay.appendChild(modal);

    this.form.addEventListener('submit', this.handleSubmit);
    this.offlineBtn.addEventListener('click', this.handleOfflineClick);
    this.inputEl.addEventListener('input', this.handleInputChange);
    this.overlay.addEventListener('keydown', this.handleOverlayKeyDown);
  }

  public isOpen(): boolean {
    return this.visible;
  }

  public show(initialValue = '', initialError = '', customTitle?: string): void {
    this.visible = true;
    this.submitting = false;
    this.setControlsDisabled(false);
    this.titleEl.textContent = customTitle ?? 'ENTER RACER CALLSIGN';
    this.inputEl.value = initialValue;
    this.setError(initialError);
    this.overlay.classList.remove('rrr-hidden');

    // Отложенный фокус после отрисовки DOM, чтобы браузер гарантированно сфокусировал инпут
    window.requestAnimationFrame(() => {
      if (this.visible) {
        this.inputEl.focus();
        this.inputEl.select();
      }
    });
  }

  public hide(): void {
    this.visible = false;
    this.submitting = false;
    this.setControlsDisabled(false);
    this.setError('');
    this.inputEl.blur();
    this.overlay.classList.add('rrr-hidden');
  }

  public destroy(): void {
    this.form.removeEventListener('submit', this.handleSubmit);
    this.offlineBtn.removeEventListener('click', this.handleOfflineClick);
    this.inputEl.removeEventListener('input', this.handleInputChange);
    this.overlay.removeEventListener('keydown', this.handleOverlayKeyDown);
    this.overlay.remove();
  }

  private setError(message: string): void {
    this.errorEl.textContent = message;
  }

  private setControlsDisabled(disabled: boolean): void {
    this.inputEl.disabled = disabled;
    this.submitBtn.disabled = disabled;
    this.offlineBtn.disabled = disabled;
    this.submitBtn.textContent = disabled ? 'CONNECTING...' : 'PLAY';
  }

  private readonly handleInputChange = (): void => {
    if (this.errorEl.textContent) {
      this.setError('');
    }
  };

  private readonly handleOverlayKeyDown = (event: KeyboardEvent): void => {
    if (!this.visible || this.submitting) {
      return;
    }
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onUiClick?.();
      this.hide();
      this.callbacks.onPlayOffline();
    }
  };

  private readonly handleOfflineClick = (): void => {
    if (this.submitting) {
      return;
    }
    this.callbacks.onUiClick?.();
    this.hide();
    this.callbacks.onPlayOffline();
  };

  private readonly handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (this.submitting) {
      return;
    }

    const trimmed = this.inputEl.value.trim();
    if (!NICKNAME_REGEX.test(trimmed)) {
      this.setError('CALLSIGN MUST BE 3-16 CHARS (A-Z, А-Я, 0-9, SPACE, _ OR -)');
      this.inputEl.focus();
      return;
    }

    this.submitting = true;
    this.setError('');
    this.setControlsDisabled(true);

    void this.callbacks
      .onSubmitNickname(trimmed)
      .then(() => {
        this.hide();
      })
      .catch((error: unknown) => {
        this.submitting = false;
        this.setControlsDisabled(false);

        if (error instanceof ApiError) {
          if (error.status === 409 || error.code === 'NICKNAME_TAKEN') {
            this.setError('THIS CALLSIGN IS ALREADY TAKEN — TRY ANOTHER!');
          } else if (error.status === 400 || error.code === 'INVALID_NICKNAME') {
            this.setError('INVALID CALLSIGN — USE 3-16 LETTERS, DIGITS, _ OR -');
          } else if (error.isNetworkError || error.status === 0 || error.status >= 500) {
            this.setError('SERVER OFFLINE — TRY AGAIN OR CLICK PLAY OFFLINE');
          } else {
            this.setError(error.message.toUpperCase());
          }
        } else {
          this.setError('SERVER OFFLINE — TRY AGAIN OR CLICK PLAY OFFLINE');
        }

        this.inputEl.focus();
      });
  };
}
