import type { DifficultyLevel, GameState, PlayerProfile, Vec2 } from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import type { SyncStatus } from '../core/ProfileSync.ts';
import {
  DIFFICULTY_CONFIG,
  DIFFICULTY_ORDER,
  getHeroDefinition,
} from '../core/GameData.ts';
import { loadProfile } from '../core/ProfileStorage.ts';

interface ButtonRect {
  id: 'continue' | 'new_career' | 'online_race' | 'leaderboard';
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  enabled: boolean;
}

interface DifficultyButtonRect {
  level: DifficultyLevel;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

export interface TitleScreenCallbacks {
  onNewCareer: () => void;
  onContinue: (savedProfile: PlayerProfile) => void;
  onOpenOnlineLobby: () => void;
  onOpenLeaderboard: () => void;
  onOpenSignIn: () => void;
  onChangeDifficulty: (difficulty: DifficultyLevel) => void;
  getSyncStatus: () => SyncStatus;
  isModalOpen?: () => boolean;
}

function hitTest(pt: Vec2 | null, rect: { x: number; y: number; w: number; h: number }): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

/**
 * Титульный экран Rock n' Roll Racing:
 * ретро-логотип, бейдж пилота (ONLINE/OFFLINE + SIGN IN), кнопки CONTINUE / NEW CAREER / TOP RACERS
 * и подсказка управления.
 */
export class TitleScreen {
  private readonly input: InputManager;
  private readonly callbacks: TitleScreenCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private savedProfile: PlayerProfile | null = null;
  private selectedIndex = 0;
  private hoveredId: ButtonRect['id'] | 'sign_in' | `diff_${DifficultyLevel}` | null = null;
  private elapsedTime = 0;

  private readonly signInBtnRect = { x: 830, y: 24, w: 98, h: 28 };

  constructor(
    input: InputManager,
    callbacks: TitleScreenCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
  }

  public onEnter(): void {
    this.refreshSavedProfile();
    this.selectedIndex = this.savedProfile ? 0 : 1;
    this.hoveredId = null;
    this.elapsedTime = 0;
  }

  public refreshSavedProfile(): void {
    this.savedProfile = loadProfile();
    if (!this.savedProfile && this.selectedIndex === 0) {
      this.selectedIndex = 1;
    }
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
  }

  private getDifficultyButtons(): DifficultyButtonRect[] {
    const btnW = 92;
    const btnH = 26;
    const gap = 8;
    const startX = 434;
    const y = 216;
    return DIFFICULTY_ORDER.map((level, idx) => ({
      level,
      x: startX + idx * (btnW + gap),
      y,
      w: btnW,
      h: btnH,
      label: DIFFICULTY_CONFIG[level].label,
    }));
  }

  private getButtons(): ButtonRect[] {
    const btnW = 300;
    const btnH = 38;
    const cx = Math.round((this.canvasWidth - btnW) * 0.5);
    const hasSave = this.savedProfile !== null;

    return [
      {
        id: 'continue',
        x: cx,
        y: 272,
        w: btnW,
        h: btnH,
        label: 'CONTINUE CAREER',
        enabled: hasSave,
      },
      {
        id: 'new_career',
        x: cx,
        y: 316,
        w: btnW,
        h: btnH,
        label: 'NEW CAREER',
        enabled: true,
      },
      {
        id: 'online_race',
        x: cx,
        y: 360,
        w: btnW,
        h: btnH,
        label: 'ONLINE RACE',
        enabled: true,
      },
      {
        id: 'leaderboard',
        x: cx,
        y: 404,
        w: btnW,
        h: btnH,
        label: 'TOP RACERS',
        enabled: true,
      },
    ];
  }

  public update(state: GameState, dt: number): void {
    this.elapsedTime += dt;

    // Пока открыто модальное окно ввода никнейма, фон анимируется, но ввод не перехватывается
    if (this.callbacks.isModalOpen?.()) {
      this.hoveredId = null;
      this.input.setPointerCursor(false);
      return;
    }

    const buttons = this.getButtons();
    const enabledIndices: number[] = [];
    for (let i = 0; i < buttons.length; i += 1) {
      if (buttons[i].enabled) {
        enabledIndices.push(i);
      }
    }

    if (!buttons[this.selectedIndex]?.enabled && enabledIndices.length > 0) {
      this.selectedIndex = enabledIndices[0];
    }

    // Навигация клавиатурой по доступным кнопкам
    if (enabledIndices.length > 1) {
      const currentPos = Math.max(0, enabledIndices.indexOf(this.selectedIndex));
      if (this.input.wasAnyJustPressed(['ArrowUp', 'KeyW'])) {
        const nextPos = (currentPos - 1 + enabledIndices.length) % enabledIndices.length;
        this.selectedIndex = enabledIndices[nextPos];
      } else if (this.input.wasAnyJustPressed(['ArrowDown', 'KeyS'])) {
        const nextPos = (currentPos + 1) % enabledIndices.length;
        this.selectedIndex = enabledIndices[nextPos];
      }
    }

    // Переключение сложности клавишами Left/Right (или A/D)
    const currentDiffIdx = Math.max(0, DIFFICULTY_ORDER.indexOf(state.profile.difficulty));
    if (this.input.wasAnyJustPressed(['ArrowLeft', 'KeyA'])) {
      const nextDiff =
        DIFFICULTY_ORDER[(currentDiffIdx - 1 + DIFFICULTY_ORDER.length) % DIFFICULTY_ORDER.length];
      this.callbacks.onChangeDifficulty(nextDiff);
    } else if (this.input.wasAnyJustPressed(['ArrowRight', 'KeyD'])) {
      const nextDiff = DIFFICULTY_ORDER[(currentDiffIdx + 1) % DIFFICULTY_ORDER.length];
      this.callbacks.onChangeDifficulty(nextDiff);
    }

    // Hover и клики мышью
    const pointer = this.input.getPointerPosition();
    const diffButtons = this.getDifficultyButtons();
    this.hoveredId = null;
    let cursorInteractive = false;

    const showSignIn = !state.auth;
    if (showSignIn && hitTest(pointer, this.signInBtnRect)) {
      this.hoveredId = 'sign_in';
      cursorInteractive = true;
    }

    if (!cursorInteractive) {
      for (const dBtn of diffButtons) {
        if (hitTest(pointer, dBtn)) {
          this.hoveredId = `diff_${dBtn.level}`;
          cursorInteractive = true;
          break;
        }
      }
    }

    if (!cursorInteractive) {
      for (let i = 0; i < buttons.length; i += 1) {
        const btn = buttons[i];
        if (btn.enabled && hitTest(pointer, btn)) {
          this.hoveredId = btn.id;
          this.selectedIndex = i;
          cursorInteractive = true;
        }
      }
    }
    this.input.setPointerCursor(cursorInteractive);

    const click = this.input.getPointerClick();
    if (click) {
      if (showSignIn && hitTest(click, this.signInBtnRect)) {
        this.callbacks.onOpenSignIn();
        return;
      }
      for (const dBtn of diffButtons) {
        if (hitTest(click, dBtn)) {
          if (state.profile.difficulty !== dBtn.level) {
            this.callbacks.onChangeDifficulty(dBtn.level);
          }
          return;
        }
      }
      for (const btn of buttons) {
        if (btn.enabled && hitTest(click, btn)) {
          this.activateButton(btn.id);
          return;
        }
      }
    }

    if (this.input.wasAnyJustPressed(['Enter', 'Space'])) {
      const selected = buttons[this.selectedIndex];
      if (selected && selected.enabled) {
        this.activateButton(selected.id);
      }
    }
  }

  private activateButton(id: ButtonRect['id']): void {
    if (id === 'continue' && this.savedProfile) {
      this.callbacks.onContinue(this.savedProfile);
      return;
    }
    if (id === 'new_career') {
      this.callbacks.onNewCareer();
      return;
    }
    if (id === 'online_race') {
      this.callbacks.onOpenOnlineLobby();
      return;
    }
    if (id === 'leaderboard') {
      this.callbacks.onOpenLeaderboard();
    }
  }

  public render(state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;

    // Индустриальный металлический фон с огненным заревом
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#120b16');
    bg.addColorStop(0.55, '#1e1018');
    bg.addColorStop(1, '#0b0a10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Декоративная ретро-сетка перспективы в нижней части
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 115, 29, 0.14)';
    ctx.lineWidth = 1;
    for (let gy = 320; gy < h; gy += 24) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }
    for (let gx = -120; gx <= w + 120; gx += 64) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + (gx - w * 0.5) * 0.35, 320);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    ctx.restore();

    // Декоративные заклёпки по периметру экрана
    ctx.strokeStyle = '#5c2620';
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#9ca3af';
    for (const [rx, ry] of [
      [26, 26],
      [w - 26, 26],
      [26, h - 26],
      [w - 26, h - 26],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Бейдж пилота и статуса синхронизации в верхней части экрана
    this.renderPilotBadge(state, ctx);

    // Стилизованный логотип ROCK N' ROLL RACING
    this.renderLogo(ctx, w * 0.5, 122);

    // Плашка краткой информации о сохранённой карьере
    if (this.savedProfile) {
      const hero = getHeroDefinition(this.savedProfile.heroId);
      const prog = this.savedProfile.progress;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(
        `SAVED: ${hero.name}  |  $${this.savedProfile.money.toLocaleString('en-US')}  |  ${prog.planetName} DIV ${prog.division}  |  SCORE ${prog.score}/${prog.scoreNeeded}`,
        w * 0.5,
        200,
      );
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('16-BIT ISOMETRIC COMBAT RACING', w * 0.5, 200);
    }

    // Компактный переключатель уровня сложности: DIFFICULTY: [ EASY ] [ NORMAL ] [ HARD ]
    this.renderDifficultySelector(state, ctx);

    // Кнопки CONTINUE / NEW CAREER / ONLINE RACE / TOP RACERS
    const buttons = this.getButtons();
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      const isSelected = btn.enabled && (this.selectedIndex === i || this.hoveredId === btn.id);
      this.renderButton(ctx, btn, isSelected);
    }

    // Нижняя подсказка управления
    ctx.fillStyle = 'rgba(12, 12, 20, 0.8)';
    ctx.fillRect(72, h - 78, w - 144, 48);
    ctx.strokeStyle = 'rgba(255, 174, 25, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(72, h - 78, w - 144, 48);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(
      'DRIVE: ARROWS / WASD   |   MISSILES: SPACE   |   MINES: SHIFT   |   NITRO: E   |   JUMP: Q',
      w * 0.5,
      h - 62,
    );
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(
      'MENU: CLICK OR UP/DOWN + ENTER   |   LEFT/RIGHT: DIFFICULTY',
      w * 0.5,
      h - 42,
    );
  }

  private renderDifficultySelector(state: GameState, ctx: CanvasRenderingContext2D): void {
    const activeDifficulty = state.profile.difficulty;
    const activePreset = DIFFICULTY_CONFIG[activeDifficulty];
    const diffButtons = this.getDifficultyButtons();

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('DIFFICULTY:', 422, 229);

    for (const dBtn of diffButtons) {
      const preset = DIFFICULTY_CONFIG[dBtn.level];
      const isActive = dBtn.level === activeDifficulty;
      const isHovered = this.hoveredId === `diff_${dBtn.level}`;

      ctx.fillStyle = isActive
        ? 'rgba(38, 22, 30, 0.95)'
        : isHovered
          ? 'rgba(42, 34, 46, 0.9)'
          : 'rgba(18, 14, 24, 0.85)';
      ctx.fillRect(dBtn.x, dBtn.y, dBtn.w, dBtn.h);

      ctx.strokeStyle = isActive ? preset.accentColor : isHovered ? '#94a3b8' : '#475569';
      ctx.lineWidth = isActive ? 2.2 : 1.3;
      ctx.strokeRect(dBtn.x, dBtn.y, dBtn.w, dBtn.h);

      ctx.textAlign = 'center';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = isActive ? preset.accentColor : isHovered ? '#f8fafc' : '#94a3b8';
      ctx.fillText(dBtn.label, dBtn.x + dBtn.w * 0.5, dBtn.y + dBtn.h * 0.5);
    }

    ctx.textAlign = 'center';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = activeDifficulty === 'hard' ? '#f87171' : '#94a3b8';
    ctx.fillText(activePreset.description, this.canvasWidth * 0.5, 255);
    ctx.restore();
  }

  private renderPilotBadge(state: GameState, ctx: CanvasRenderingContext2D): void {
    const syncStatus = this.callbacks.getSyncStatus();
    const isOnline = syncStatus === 'online' && state.auth !== null && state.auth !== undefined;

    ctx.save();
    ctx.textBaseline = 'middle';

    if (state.auth) {
      const badgeW = 310;
      const badgeH = 28;
      const bx = this.canvasWidth - badgeW - 32;
      const by = 24;

      ctx.fillStyle = 'rgba(18, 14, 26, 0.88)';
      ctx.fillRect(bx, by, badgeW, badgeH);
      ctx.strokeStyle = isOnline ? '#22c55e' : '#64748b';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, badgeW, badgeH);

      // Индикатор ONLINE / OFFLINE
      ctx.beginPath();
      ctx.arc(bx + 14, by + badgeH * 0.5, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isOnline ? '#4ade80' : '#94a3b8';
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = '#fff3a1';
      ctx.fillText(`PILOT: ${state.auth.nickname.toUpperCase()}`, bx + 26, by + badgeH * 0.5);

      ctx.textAlign = 'right';
      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = isOnline ? '#4ade80' : '#94a3b8';
      ctx.fillText(isOnline ? 'ONLINE' : 'OFFLINE', bx + badgeW - 10, by + badgeH * 0.5);
    } else {
      // Статус OFFLINE + кликабельная кнопка SIGN IN
      const statusX = 720;
      const statusY = 38;
      ctx.beginPath();
      ctx.arc(statusX, statusY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#94a3b8';
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('OFFLINE MODE', statusX + 10, statusY);

      const rect = this.signInBtnRect;
      const hovered = this.hoveredId === 'sign_in';
      const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
      grad.addColorStop(0, hovered ? '#ea580c' : '#9a3412');
      grad.addColorStop(1, hovered ? '#9a3412' : '#431407');
      ctx.fillStyle = grad;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = hovered ? '#ffd633' : '#ff7b1a';
      ctx.lineWidth = hovered ? 2 : 1.5;
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

      ctx.textAlign = 'center';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = hovered ? '#fff3a1' : '#fed7aa';
      ctx.fillText('SIGN IN', rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    }

    ctx.restore();
  }

  private renderLogo(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const pulse = 1 + Math.sin(this.elapsedTime * 3.2) * 0.015;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);

    // Металлическая подложка под логотипом
    ctx.fillStyle = 'rgba(20, 12, 18, 0.85)';
    ctx.beginPath();
    ctx.moveTo(-340, -64);
    ctx.lineTo(340, -64);
    ctx.lineTo(316, 62);
    ctx.lineTo(-316, 62);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ff7b1a';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Верхняя строка: ROCK N' ROLL
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 56px "Courier New", monospace';

    const titleGrad = ctx.createLinearGradient(0, -48, 0, 6);
    titleGrad.addColorStop(0, '#fff3a1');
    titleGrad.addColorStop(0.45, '#ffae19');
    titleGrad.addColorStop(1, '#dc2626');

    ctx.lineWidth = 9;
    ctx.strokeStyle = '#0c0609';
    ctx.strokeText("ROCK N' ROLL", 0, -16);
    ctx.fillStyle = titleGrad;
    ctx.fillText("ROCK N' ROLL", 0, -16);

    // Нижняя строка: RACING (хромированно-стальной стиль)
    ctx.font = '900 44px "Courier New", monospace';
    const subGrad = ctx.createLinearGradient(0, 12, 0, 52);
    subGrad.addColorStop(0, '#f8fafc');
    subGrad.addColorStop(0.5, '#94a3b8');
    subGrad.addColorStop(1, '#38bdf8');

    ctx.lineWidth = 8;
    ctx.strokeStyle = '#090910';
    ctx.strokeText('R A C I N G', 0, 32);
    ctx.fillStyle = subGrad;
    ctx.fillText('R A C I N G', 0, 32);

    ctx.restore();
  }

  private renderButton(
    ctx: CanvasRenderingContext2D,
    btn: ButtonRect,
    isSelected: boolean,
  ): void {
    ctx.save();
    if (!btn.enabled) {
      ctx.globalAlpha = 0.42;
    }

    const grad = ctx.createLinearGradient(btn.x, btn.y, btn.x, btn.y + btn.h);
    if (isSelected) {
      if (btn.id === 'online_race') {
        grad.addColorStop(0, '#0284c7');
        grad.addColorStop(1, '#0c4a6e');
      } else if (btn.id === 'leaderboard') {
        grad.addColorStop(0, '#b45309');
        grad.addColorStop(1, '#78350f');
      } else {
        grad.addColorStop(0, '#b91c1c');
        grad.addColorStop(1, '#7f1d1d');
      }
    } else {
      grad.addColorStop(0, '#2a1d24');
      grad.addColorStop(1, '#171117');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(btn.x, btn.y, btn.w, btn.h);

    ctx.strokeStyle = isSelected
      ? '#ffd633'
      : btn.id === 'online_race'
        ? '#0284c7'
        : btn.id === 'leaderboard'
          ? '#b45309'
          : '#6b3b34';
    ctx.lineWidth = isSelected ? 3 : 2;
    ctx.strokeRect(btn.x, btn.y, btn.w, btn.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillStyle = isSelected ? '#fff3a1' : '#e2e8f0';
    ctx.fillText(btn.label, btn.x + btn.w * 0.5, btn.y + btn.h * 0.5);

    if (isSelected) {
      ctx.fillStyle = '#ffd633';
      ctx.fillText('>', btn.x + 22, btn.y + btn.h * 0.5);
      ctx.fillText('<', btn.x + btn.w - 22, btn.y + btn.h * 0.5);
    }

    ctx.restore();
  }
}
