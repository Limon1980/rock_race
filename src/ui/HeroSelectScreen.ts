import type {
  DifficultyLevel,
  GameState,
  HeroDefinition,
  HeroId,
  Vec2,
} from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import { DIFFICULTY_CONFIG, DIFFICULTY_ORDER, HEROES } from '../core/GameData.ts';
import { renderHeroPortrait } from './HeroPortraitRenderer.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HeroSelectCallbacks {
  onConfirmHero: (heroId: HeroId, difficulty: DifficultyLevel) => void;
  onBack: () => void;
}

function hitTest(pt: Vec2 | null, rect: Rect): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

function formatHeroBonuses(hero: HeroDefinition): string[] {
  const list: string[] = [];
  if (hero.bonuses.acceleration > 0) list.push(`+${hero.bonuses.acceleration} ACCELERATION`);
  if (hero.bonuses.topSpeed > 0) list.push(`+${hero.bonuses.topSpeed} TOP SPEED`);
  if (hero.bonuses.cornering > 0) list.push(`+${hero.bonuses.cornering} CORNERING`);
  if (hero.bonuses.jumping > 0) list.push(`+${hero.bonuses.jumping} JUMPING`);
  if (hero.bonuses.armor > 0) list.push(`+${hero.bonuses.armor} ARMOR`);
  return list;
}

/**
 * Экран выбора пилота (SelectHero) в стиле оригинального Rock n' Roll Racing:
 * переключение 4 героев стрелками/мышью, ретро-портрет, каменная табличка с бонусами.
 */
export class HeroSelectScreen {
  private readonly input: InputManager;
  private readonly callbacks: HeroSelectCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private selectedIndex = 0;
  private selectedDifficulty: DifficultyLevel = 'normal';
  private elapsedTime = 0;
  private hoveredControl: string | null = null;

  private readonly leftArrowRect: Rect = { x: 180, y: 140, w: 66, h: 112 };
  private readonly rightArrowRect: Rect = { x: 714, y: 140, w: 66, h: 112 };
  private readonly confirmBtnRect: Rect = { x: 350, y: 454, w: 260, h: 48 };
  private readonly backBtnRect: Rect = { x: 36, y: 460, w: 130, h: 40 };

  constructor(
    input: InputManager,
    callbacks: HeroSelectCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
  }

  public onEnter(state: GameState): void {
    const idx = HEROES.findIndex((h) => h.id === state.profile.heroId);
    this.selectedIndex = idx >= 0 ? idx : 0;
    this.selectedDifficulty = state.profile.difficulty ?? 'normal';
    this.elapsedTime = 0;
    this.hoveredControl = null;
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
  }

  private getRosterCardRects(): Rect[] {
    const cardW = 148;
    const cardH = 34;
    const gap = 14;
    const totalW = HEROES.length * cardW + (HEROES.length - 1) * gap;
    const startX = Math.round((this.canvasWidth - totalW) * 0.5);
    return HEROES.map((_, idx) => ({
      x: startX + idx * (cardW + gap),
      y: 66,
      w: cardW,
      h: cardH,
    }));
  }

  private getDifficultyRects(): Array<{ level: DifficultyLevel; rect: Rect }> {
    const btnW = 92;
    const btnH = 26;
    const gap = 8;
    const startX = 368;
    const y = 408;
    return DIFFICULTY_ORDER.map((level, idx) => ({
      level,
      rect: {
        x: startX + idx * (btnW + gap),
        y,
        w: btnW,
        h: btnH,
      },
    }));
  }

  public update(_state: GameState, dt: number): void {
    this.elapsedTime += dt;

    // Клавиатурная навигация: Left/Right — пилот, Up/Down (или Q/E) — сложность
    if (this.input.wasAnyJustPressed(['ArrowLeft', 'KeyA'])) {
      this.selectedIndex = (this.selectedIndex - 1 + HEROES.length) % HEROES.length;
    } else if (this.input.wasAnyJustPressed(['ArrowRight', 'KeyD'])) {
      this.selectedIndex = (this.selectedIndex + 1) % HEROES.length;
    }

    const diffIdx = Math.max(0, DIFFICULTY_ORDER.indexOf(this.selectedDifficulty));
    if (this.input.wasAnyJustPressed(['ArrowUp', 'KeyW', 'KeyQ'])) {
      this.selectedDifficulty =
        DIFFICULTY_ORDER[(diffIdx - 1 + DIFFICULTY_ORDER.length) % DIFFICULTY_ORDER.length];
    } else if (this.input.wasAnyJustPressed(['ArrowDown', 'KeyS', 'KeyE'])) {
      this.selectedDifficulty = DIFFICULTY_ORDER[(diffIdx + 1) % DIFFICULTY_ORDER.length];
    }

    if (this.input.wasJustPressed('Escape')) {
      this.callbacks.onBack();
      return;
    }

    if (this.input.wasAnyJustPressed(['Enter', 'Space'])) {
      this.callbacks.onConfirmHero(HEROES[this.selectedIndex].id, this.selectedDifficulty);
      return;
    }

    // Hover и клики мышью
    const pointer = this.input.getPointerPosition();
    const rosterRects = this.getRosterCardRects();
    const diffRects = this.getDifficultyRects();
    this.hoveredControl = null;

    if (hitTest(pointer, this.leftArrowRect)) {
      this.hoveredControl = 'left';
    } else if (hitTest(pointer, this.rightArrowRect)) {
      this.hoveredControl = 'right';
    } else if (hitTest(pointer, this.confirmBtnRect)) {
      this.hoveredControl = 'confirm';
    } else if (hitTest(pointer, this.backBtnRect)) {
      this.hoveredControl = 'back';
    } else {
      for (const item of diffRects) {
        if (hitTest(pointer, item.rect)) {
          this.hoveredControl = `diff-${item.level}`;
          break;
        }
      }
      if (this.hoveredControl === null) {
        for (let i = 0; i < rosterRects.length; i += 1) {
          if (hitTest(pointer, rosterRects[i])) {
            this.hoveredControl = `hero-${i}`;
            break;
          }
        }
      }
    }

    this.input.setPointerCursor(this.hoveredControl !== null);

    const click = this.input.getPointerClick();
    if (!click) {
      return;
    }

    if (hitTest(click, this.leftArrowRect)) {
      this.selectedIndex = (this.selectedIndex - 1 + HEROES.length) % HEROES.length;
    } else if (hitTest(click, this.rightArrowRect)) {
      this.selectedIndex = (this.selectedIndex + 1) % HEROES.length;
    } else if (hitTest(click, this.confirmBtnRect)) {
      this.callbacks.onConfirmHero(HEROES[this.selectedIndex].id, this.selectedDifficulty);
    } else if (hitTest(click, this.backBtnRect)) {
      this.callbacks.onBack();
    } else {
      for (const item of diffRects) {
        if (hitTest(click, item.rect)) {
          this.selectedDifficulty = item.level;
          return;
        }
      }
      for (let i = 0; i < rosterRects.length; i += 1) {
        if (hitTest(click, rosterRects[i])) {
          this.selectedIndex = i;
          break;
        }
      }
    }
  }

  public render(_state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;
    const hero = HEROES[this.selectedIndex];

    // Тёмный каменный/индустриальный фон
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#18141e');
    bg.addColorStop(1, '#0c0a10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Внешняя металлическая рамка
    ctx.strokeStyle = '#574a44';
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w - 28, h - 28);

    // Заголовок экрана
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 30px "Courier New", monospace';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#09070c';
    ctx.strokeText('SELECT YOUR DRIVER', w * 0.5, 38);
    ctx.fillStyle = '#ffd13b';
    ctx.fillText('SELECT YOUR DRIVER', w * 0.5, 38);

    // Верхняя полоса быстрого выбора из 4 пилотов
    const rosterRects = this.getRosterCardRects();
    for (let i = 0; i < HEROES.length; i += 1) {
      const item = HEROES[i];
      const rect = rosterRects[i];
      const active = i === this.selectedIndex;
      const hovered = this.hoveredControl === `hero-${i}`;

      ctx.fillStyle = active ? '#3b1f1c' : hovered ? '#27202b' : '#18151f';
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = active ? item.accentColor : hovered ? '#94a3b8' : '#3f3a4a';
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = active ? '#fff3a1' : '#cbd5e1';
      ctx.fillText(item.name.split(' ')[0], rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    }

    // Стрелки < и >
    this.renderArrowButton(ctx, this.leftArrowRect, '<', this.hoveredControl === 'left');
    this.renderArrowButton(ctx, this.rightArrowRect, '>', this.hoveredControl === 'right');

    // Центральная рама портрета
    const portraitW = 166;
    const portraitH = 166;
    const px = Math.round((w - portraitW) * 0.5);
    const py = 116;

    // Каменный/стальной барельеф вокруг портрета
    ctx.fillStyle = '#2d262b';
    ctx.fillRect(px - 10, py - 10, portraitW + 20, portraitH + 20);
    ctx.strokeStyle = hero.accentColor;
    ctx.lineWidth = 3;
    ctx.strokeRect(px - 10, py - 10, portraitW + 20, portraitH + 20);

    renderHeroPortrait(ctx, hero.id, px, py, portraitW, portraitH, this.elapsedTime);

    ctx.strokeStyle = '#0e0c12';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, portraitW, portraitH);

    // Каменная/металлическая табличка с именем, планетой и бонусами
    const plaqueW = 540;
    const plaqueH = 92;
    const plaqueX = Math.round((w - plaqueW) * 0.5);
    const plaqueY = 302;

    const plaqueGrad = ctx.createLinearGradient(plaqueX, plaqueY, plaqueX, plaqueY + plaqueH);
    plaqueGrad.addColorStop(0, '#36323b');
    plaqueGrad.addColorStop(1, '#1e1c24');
    ctx.fillStyle = plaqueGrad;
    ctx.fillRect(plaqueX, plaqueY, plaqueW, plaqueH);
    ctx.strokeStyle = '#78716c';
    ctx.lineWidth = 3;
    ctx.strokeRect(plaqueX, plaqueY, plaqueW, plaqueH);

    // Заклёпки таблички
    ctx.fillStyle = '#a8a29e';
    for (const [rx, ry] of [
      [plaqueX + 12, plaqueY + 12],
      [plaqueX + plaqueW - 12, plaqueY + 12],
      [plaqueX + 12, plaqueY + plaqueH - 12],
      [plaqueX + plaqueW - 12, plaqueY + plaqueH - 12],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Имя пилота и родная планета
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(hero.name, w * 0.5, plaqueY + 22);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`HOMEWORLD: ${hero.homeworld}`, w * 0.5, plaqueY + 43);

    // Бейджи пассивных бонусов
    const bonuses = formatHeroBonuses(hero);
    const badgeW = 216;
    const badgeH = 24;
    const badgeGap = 18;
    const totalBadgeW = bonuses.length * badgeW + Math.max(0, bonuses.length - 1) * badgeGap;
    const badgeStartX = Math.round((w - totalBadgeW) * 0.5);

    for (let i = 0; i < bonuses.length; i += 1) {
      const bx = badgeStartX + i * (badgeW + badgeGap);
      const by = plaqueY + 58;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(bx, by, badgeW, badgeH);
      ctx.strokeStyle = hero.accentColor;
      ctx.lineWidth = 1.8;
      ctx.strokeRect(bx, by, badgeW, badgeH);

      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#4ade80';
      ctx.fillText(bonuses[i], bx + badgeW * 0.5, by + badgeH * 0.5);
    }

    // Переключатель сложности между табличкой бонусов и кнопкой подтверждения
    const diffRects = this.getDifficultyRects();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('DIFFICULTY:', 356, 421);

    for (const item of diffRects) {
      const preset = DIFFICULTY_CONFIG[item.level];
      const active = item.level === this.selectedDifficulty;
      const hovered = this.hoveredControl === `diff-${item.level}`;

      ctx.fillStyle = active ? '#2b1822' : hovered ? '#27202b' : '#14121b';
      ctx.fillRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);
      ctx.strokeStyle = active ? preset.accentColor : hovered ? '#94a3b8' : '#475569';
      ctx.lineWidth = active ? 2.2 : 1.3;
      ctx.strokeRect(item.rect.x, item.rect.y, item.rect.w, item.rect.h);

      ctx.textAlign = 'center';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = active ? preset.accentColor : hovered ? '#f8fafc' : '#94a3b8';
      ctx.fillText(preset.label, item.rect.x + item.rect.w * 0.5, item.rect.y + item.rect.h * 0.5);
    }

    if (this.selectedDifficulty === 'hard') {
      ctx.textAlign = 'left';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = '#f87171';
      ctx.fillText('+25% $ & SCORE', 672, 421);
    }

    // Кнопка подтверждения SELECT PILOT
    const confirmHovered = this.hoveredControl === 'confirm';
    ctx.fillStyle = confirmHovered ? '#dc2626' : '#991b1b';
    ctx.fillRect(this.confirmBtnRect.x, this.confirmBtnRect.y, this.confirmBtnRect.w, this.confirmBtnRect.h);
    ctx.strokeStyle = confirmHovered ? '#fff3a1' : '#ffd13b';
    ctx.lineWidth = 3;
    ctx.strokeRect(this.confirmBtnRect.x, this.confirmBtnRect.y, this.confirmBtnRect.w, this.confirmBtnRect.h);

    ctx.textAlign = 'center';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(
      'SELECT PILOT',
      this.confirmBtnRect.x + this.confirmBtnRect.w * 0.5,
      this.confirmBtnRect.y + this.confirmBtnRect.h * 0.5,
    );

    // Кнопка BACK
    const backHovered = this.hoveredControl === 'back';
    ctx.fillStyle = backHovered ? '#334155' : '#1e293b';
    ctx.fillRect(this.backBtnRect.x, this.backBtnRect.y, this.backBtnRect.w, this.backBtnRect.h);
    ctx.strokeStyle = backHovered ? '#e2e8f0' : '#64748b';
    ctx.lineWidth = 2;
    ctx.strokeRect(this.backBtnRect.x, this.backBtnRect.y, this.backBtnRect.w, this.backBtnRect.h);

    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(
      '< BACK',
      this.backBtnRect.x + this.backBtnRect.w * 0.5,
      this.backBtnRect.y + this.backBtnRect.h * 0.5,
    );

    // Подсказка внизу справа
    ctx.textAlign = 'right';
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('LEFT/RIGHT: PILOT  |  UP/DOWN: DIFFICULTY  |  ENTER', w - 34, 480);
  }

  private renderArrowButton(
    ctx: CanvasRenderingContext2D,
    rect: Rect,
    symbol: '<' | '>',
    hovered: boolean,
  ): void {
    ctx.fillStyle = hovered ? '#7f1d1d' : '#261e28';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = hovered ? '#ffd633' : '#6b5b6e';
    ctx.lineWidth = hovered ? 3 : 2;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 42px "Courier New", monospace';
    ctx.fillStyle = hovered ? '#fff3a1' : '#e2e8f0';
    ctx.fillText(symbol, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
  }
}
