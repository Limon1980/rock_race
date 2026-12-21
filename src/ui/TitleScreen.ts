import type { GameState, PlayerProfile, Vec2 } from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import { getHeroDefinition } from '../core/GameData.ts';
import { loadProfile } from '../core/ProfileStorage.ts';

interface ButtonRect {
  id: 'new_career' | 'continue';
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  enabled: boolean;
}

export interface TitleScreenCallbacks {
  onNewCareer: () => void;
  onContinue: (savedProfile: PlayerProfile) => void;
}

function hitTest(pt: Vec2 | null, rect: { x: number; y: number; w: number; h: number }): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

/**
 * Титульный экран Rock n' Roll Racing:
 * ретро-логотип, кнопки NEW CAREER / CONTINUE (при наличии сохранения) и подсказка управления.
 */
export class TitleScreen {
  private readonly input: InputManager;
  private readonly callbacks: TitleScreenCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private savedProfile: PlayerProfile | null = null;
  private selectedIndex = 0;
  private hoveredId: ButtonRect['id'] | null = null;
  private elapsedTime = 0;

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
    this.savedProfile = loadProfile();
    this.selectedIndex = this.savedProfile ? 0 : 0;
    this.hoveredId = null;
    this.elapsedTime = 0;
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
  }

  private getButtons(): ButtonRect[] {
    const btnW = 300;
    const btnH = 54;
    const cx = Math.round((this.canvasWidth - btnW) * 0.5);
    const hasSave = this.savedProfile !== null;

    return [
      {
        id: 'continue',
        x: cx,
        y: 282,
        w: btnW,
        h: btnH,
        label: 'CONTINUE CAREER',
        enabled: hasSave,
      },
      {
        id: 'new_career',
        x: cx,
        y: 350,
        w: btnW,
        h: btnH,
        label: 'NEW CAREER',
        enabled: true,
      },
    ];
  }

  public update(_state: GameState, dt: number): void {
    this.elapsedTime += dt;
    const buttons = this.getButtons();
    const hasSave = this.savedProfile !== null;

    if (!hasSave) {
      this.selectedIndex = 1;
    }

    // Навигация клавиатурой
    if (hasSave && this.input.wasAnyJustPressed(['ArrowUp', 'KeyW', 'ArrowDown', 'KeyS'])) {
      this.selectedIndex = this.selectedIndex === 0 ? 1 : 0;
    }

    // Hover и клики мышью
    const pointer = this.input.getPointerPosition();
    this.hoveredId = null;
    let cursorInteractive = false;

    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      if (btn.enabled && hitTest(pointer, btn)) {
        this.hoveredId = btn.id;
        this.selectedIndex = i;
        cursorInteractive = true;
      }
    }
    this.input.setPointerCursor(cursorInteractive);

    const click = this.input.getPointerClick();
    if (click) {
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
    }
  }

  public render(_state: GameState, ctx: CanvasRenderingContext2D): void {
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

    // Стилизованный логотип ROCK N' ROLL RACING
    this.renderLogo(ctx, w * 0.5, 134);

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
        250,
      );
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('16-BIT ISOMETRIC COMBAT RACING', w * 0.5, 250);
    }

    // Кнопки NEW CAREER / CONTINUE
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
      'MENU: CLICK WITH MOUSE OR USE ARROWS + ENTER',
      w * 0.5,
      h - 42,
    );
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
      grad.addColorStop(0, '#b91c1c');
      grad.addColorStop(1, '#7f1d1d');
    } else {
      grad.addColorStop(0, '#2a1d24');
      grad.addColorStop(1, '#171117');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(btn.x, btn.y, btn.w, btn.h);

    ctx.strokeStyle = isSelected ? '#ffd633' : '#6b3b34';
    ctx.lineWidth = isSelected ? 3 : 2;
    ctx.strokeRect(btn.x, btn.y, btn.w, btn.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px "Courier New", monospace';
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
