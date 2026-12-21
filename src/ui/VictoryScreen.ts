import type { Car, GameState, PlayerProfile, Vec2 } from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import type { RaceOutcomeSummary } from '../core/ChampionshipManager.ts';
import { getCarCatalogEntry, getHeroDefinition } from '../core/GameData.ts';
import { CAR_CLASS_STATS } from '../entities/CarFactory.ts';
import { renderCar } from '../entities/CarRenderer.ts';
import { PLANETS } from '../tracks/planets.ts';
import { renderHeroPortrait } from './HeroPortraitRenderer.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Spark {
  x: number;
  y: number;
  vy: number;
  vx: number;
  size: number;
  color: string;
  phase: number;
}

export interface VictoryScreenData {
  summary: RaceOutcomeSummary;
}

export interface VictoryScreenCallbacks {
  onNewCareer: () => void;
  onContinueToGarage: () => void;
  onUiClick?: () => void;
}

function hitTest(pt: Vec2 | null, rect: Rect): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

function formatMoney(value: number): string {
  return `$${Math.max(0, Math.round(value)).toLocaleString('en-US')}`;
}

/**
 * Финальный экран победы в чемпионате (Victory):
 * - торжественный фон с лучами славы и золотыми искрами;
 * - процедурно нарисованный золотой чемпионский кубок;
 * - портрет победителя и вращающийся 2.5D-болид;
 * - накопительная статистика карьеры (CareerStats) и бейджи 4 покорённых планет;
 * - кнопки NEW CAREER (сброс прогресса) и GARAGE (FREE RACE).
 */
export class VictoryScreen {
  private readonly input: InputManager;
  private readonly callbacks: VictoryScreenCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private elapsedTime = 0;
  private focusIndex = 0; // 0 = NEW CAREER (по умолчанию), 1 = GARAGE (FREE RACE)
  private hoveredIndex: number | null = null;
  private sparks: Spark[] = [];
  private victoryData: VictoryScreenData | null = null;

  private readonly buttons: ReadonlyArray<{ id: 'new_career' | 'garage'; label: string; rect: Rect }> = [
    {
      id: 'new_career',
      label: 'NEW CAREER',
      rect: { x: 180, y: 468, w: 280, h: 48 },
    },
    {
      id: 'garage',
      label: 'GARAGE (FREE RACE)',
      rect: { x: 500, y: 468, w: 280, h: 48 },
    },
  ];

  constructor(
    input: InputManager,
    callbacks: VictoryScreenCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
    this.initSparks();
  }

  public setVictoryData(data: VictoryScreenData): void {
    this.victoryData = data;
  }

  public onEnter(_state: GameState): void {
    this.elapsedTime = 0;
    this.focusIndex = 0;
    this.hoveredIndex = null;
    this.initSparks();
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
  }

  private initSparks(): void {
    const colors = ['#fde047', '#f59e0b', '#fb923c', '#38bdf8', '#c084fc', '#fef9c3'];
    this.sparks = [];
    for (let i = 0; i < 48; i += 1) {
      this.sparks.push({
        x: (i * 97) % this.canvasWidth,
        y: (i * 53) % this.canvasHeight,
        vx: ((i % 7) - 3) * 10,
        vy: 18 + (i % 5) * 12,
        size: 2 + (i % 3),
        color: colors[i % colors.length],
        phase: i * 0.7,
      });
    }
  }

  public update(_state: GameState, dt: number): void {
    this.elapsedTime += dt;

    for (const spark of this.sparks) {
      spark.x += (spark.vx + Math.sin(this.elapsedTime * 2 + spark.phase) * 14) * dt;
      spark.y += spark.vy * dt;
      if (spark.y > this.canvasHeight + 8) {
        spark.y = -8;
        spark.x = (spark.x + 137) % this.canvasWidth;
      }
      if (spark.x < -8) {
        spark.x = this.canvasWidth + 8;
      } else if (spark.x > this.canvasWidth + 8) {
        spark.x = -8;
      }
    }

    if (this.input.wasAnyJustPressed(['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD'])) {
      this.focusIndex = (this.focusIndex + 1) % this.buttons.length;
      this.callbacks.onUiClick?.();
    }

    if (this.input.wasAnyJustPressed(['Enter', 'Space'])) {
      const target = this.buttons[this.focusIndex] ?? this.buttons[0];
      this.activateButton(target.id);
      return;
    }

    const pointer = this.input.getPointerPosition();
    const click = this.input.getPointerClick();
    this.hoveredIndex = null;

    for (let i = 0; i < this.buttons.length; i += 1) {
      if (hitTest(pointer, this.buttons[i].rect)) {
        this.hoveredIndex = i;
        this.focusIndex = i;
        break;
      }
    }
    this.input.setPointerCursor(this.hoveredIndex !== null);

    if (click) {
      for (const btn of this.buttons) {
        if (hitTest(click, btn.rect)) {
          this.activateButton(btn.id);
          return;
        }
      }
    }
  }

  private activateButton(id: 'new_career' | 'garage'): void {
    this.callbacks.onUiClick?.();
    if (id === 'new_career') {
      this.callbacks.onNewCareer();
    } else {
      this.callbacks.onContinueToGarage();
    }
  }

  public render(state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;
    const profile = state.profile;
    const hero = getHeroDefinition(profile.heroId);

    // 1. Торжественный ретро-индустриальный фон с вращающимися лучами и золотыми искрами
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#160d24');
    bg.addColorStop(0.45, '#26132b');
    bg.addColorStop(1, '#0e0914');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Вращающиеся золотые лучи за кубком
    const trophyCx = 198;
    const trophyCy = 228;
    ctx.save();
    ctx.translate(trophyCx, trophyCy);
    ctx.rotate(this.elapsedTime * 0.25);
    const rayCount = 12;
    for (let i = 0; i < rayCount; i += 1) {
      const a0 = (i * Math.PI * 2) / rayCount;
      const a1 = a0 + Math.PI / rayCount;
      const rayGrad = ctx.createRadialGradient(0, 0, 12, 0, 0, 260);
      rayGrad.addColorStop(0, 'rgba(250, 204, 21, 0.24)');
      rayGrad.addColorStop(1, 'rgba(250, 204, 21, 0)');
      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 260, a0, a1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Анимированные искры / конфетти
    for (const spark of this.sparks) {
      const alpha = 0.45 + 0.55 * Math.abs(Math.sin(this.elapsedTime * 4 + spark.phase));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x, spark.y, spark.size, spark.size * 1.4);
      ctx.restore();
    }

    // Внешняя золотая металлическая рама
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 3;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(15, 15, w - 30, h - 30);

    // 2. Заголовок победы
    const titlePulse = 0.85 + Math.sin(this.elapsedTime * 5) * 0.15;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 34px "Courier New", monospace';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillText('GALACTIC CHAMPION!', w * 0.5 + 2, 46);
    ctx.fillStyle = `rgba(255, 218, 68, ${titlePulse.toFixed(2)})`;
    ctx.fillText('GALACTIC CHAMPION!', w * 0.5, 44);

    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    const subtitle =
      this.victoryData?.summary.bannerSubtitle ?? `${hero.name} CONQUERED ALL 4 PLANETS!`;
    ctx.fillText(`${hero.name} — ${subtitle}`, w * 0.5, 74);

    // 3. Левая зона: процедурный золотой кубок
    this.renderTrophy(ctx, trophyCx, trophyCy + 14);

    // 4. Правая зона: портрет + вращающийся болид + статистика карьеры
    this.renderWinnerShowcase(ctx, profile);
    this.renderCareerStatsPanel(ctx, profile);

    // 5. Строка 4 покорённых планет
    this.renderConqueredPlanetsRow(ctx);

    // 6. Кнопки действий
    this.renderButtons(ctx);
  }

  private renderTrophy(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const glowPulse = 0.65 + Math.sin(this.elapsedTime * 3.5) * 0.35;

    // Свечение вокруг чаши
    const halo = ctx.createRadialGradient(cx, cy - 34, 10, cx, cy - 34, 118);
    halo.addColorStop(0, `rgba(253, 224, 71, ${(0.38 * glowPulse).toFixed(2)})`);
    halo.addColorStop(1, 'rgba(250, 204, 21, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy - 34, 118, 0, Math.PI * 2);
    ctx.fill();

    // Постамент
    const baseGrad = ctx.createLinearGradient(cx - 64, cy + 56, cx + 64, cy + 102);
    baseGrad.addColorStop(0, '#475569');
    baseGrad.addColorStop(0.5, '#1e293b');
    baseGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(cx - 58, cy + 58, 116, 42);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - 58, cy + 58, 116, 42);

    // Табличка CHAMPION на постаменте
    ctx.fillStyle = '#d97706';
    ctx.fillRect(cx - 44, cy + 68, 88, 22);
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx - 44, cy + 68, 88, 22);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 12px "Courier New", monospace';
    ctx.fillStyle = '#1c1917';
    ctx.fillText('CHAMPION', cx, cy + 79);

    // Ножка кубка
    const stemGrad = ctx.createLinearGradient(cx - 26, cy, cx + 26, cy);
    stemGrad.addColorStop(0, '#b45309');
    stemGrad.addColorStop(0.45, '#fde047');
    stemGrad.addColorStop(1, '#92400e');
    ctx.fillStyle = stemGrad;
    ctx.fillRect(cx - 12, cy + 16, 24, 34);
    ctx.beginPath();
    ctx.ellipse(cx, cy + 52, 34, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Ручки кубка (левая и правая)
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx - 48, cy - 36, 24, Math.PI * 0.45, Math.PI * 1.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 48, cy - 36, 24, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.stroke();

    // Чаша кубка с металлическим градиентом
    const cupGrad = ctx.createLinearGradient(cx - 54, cy - 80, cx + 54, cy + 16);
    cupGrad.addColorStop(0, '#a16207');
    cupGrad.addColorStop(0.28, '#fef08a');
    cupGrad.addColorStop(0.52, '#f59e0b');
    cupGrad.addColorStop(0.8, '#fde047');
    cupGrad.addColorStop(1, '#78350f');
    ctx.fillStyle = cupGrad;
    ctx.beginPath();
    ctx.moveTo(cx - 54, cy - 78);
    ctx.lineTo(cx + 54, cy - 78);
    ctx.quadraticCurveTo(cx + 48, cy + 8, cx, cy + 20);
    ctx.quadraticCurveTo(cx - 48, cy + 8, cx - 54, cy - 78);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Верхний ободок чаши
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 78, 54, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Бегущий блик на чаше
    const shineOffset = Math.sin(this.elapsedTime * 2.2) * 18;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.ellipse(cx - 14 + shineOffset, cy - 38, 8, 28, 0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  private renderWinnerShowcase(ctx: CanvasRenderingContext2D, profile: PlayerProfile): void {
    const px = 348;
    const py = 96;
    const pw = 576;
    const ph = 128;

    ctx.fillStyle = 'rgba(18, 15, 28, 0.88)';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);

    const hero = getHeroDefinition(profile.heroId);
    const carEntry = getCarCatalogEntry(profile.activeCar);

    // Портрет победителя
    renderHeroPortrait(ctx, profile.heroId, px + 14, py + 14, 100, 100, this.elapsedTime);
    ctx.strokeStyle = hero.accentColor;
    ctx.lineWidth = 2.2;
    ctx.strokeRect(px + 14, py + 14, 100, 100);

    // Информация о пилоте и болиде
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '900 20px "Courier New", monospace';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText(hero.name, px + 132, py + 34);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`HOMEWORLD: ${hero.homeworld}`, px + 132, py + 58);

    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`WINNING RIDE: ${carEntry.name}`, px + 132, py + 84);

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`CASH BALANCE: ${formatMoney(profile.money)}`, px + 132, py + 106);

    // Вращающийся болид чемпиона строго по центру золотого овального постамента
    const previewCar = this.buildPreviewCar(profile);
    const carCx = px + pw - 96;
    const ovalCy = py + ph * 0.69;

    ctx.fillStyle = 'rgba(250, 204, 21, 0.12)';
    ctx.beginPath();
    ctx.ellipse(carCx, ovalCy, 66, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.save();
    ctx.translate(carCx, ovalCy - 3);
    ctx.scale(1.5, 1.5);
    renderCar(ctx, previewCar, { x: 0, y: 0 }, { x: 0, y: 0 }, this.elapsedTime, {
      detail: 'showcase',
    });
    ctx.restore();
  }

  private renderCareerStatsPanel(ctx: CanvasRenderingContext2D, profile: PlayerProfile): void {
    const px = 348;
    const py = 236;
    const pw = 576;
    const ph = 148;
    const stats = profile.careerStats;

    ctx.fillStyle = 'rgba(18, 15, 28, 0.88)';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(px, py, pw, ph);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText('CAREER HALL OF FAME STATISTICS', px + 16, py + 20);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
    ctx.beginPath();
    ctx.moveTo(px + 14, py + 34);
    ctx.lineTo(px + pw - 14, py + 34);
    ctx.stroke();

    const rows: Array<{ label: string; value: string; color: string }> = [
      {
        label: 'TOTAL CHAMPIONSHIP SCORE',
        value: `${stats.totalScore.toLocaleString('en-US')} PTS`,
        color: '#38bdf8',
      },
      {
        label: 'TOTAL MONEY EARNED',
        value: formatMoney(stats.totalMoneyEarned),
        color: '#4ade80',
      },
      {
        label: 'RIVALS DESTROYED',
        value: String(stats.totalKills),
        color: '#fb923c',
      },
      {
        label: 'RACES / 1ST PLACES',
        value: `${stats.totalRaces} / ${stats.totalWins}`,
        color: '#fde047',
      },
    ];

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const ry = py + 54 + i * 24;
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(row.label, px + 18, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = row.color;
      ctx.fillText(row.value, px + pw - 18, ry);
    }
  }

  private renderConqueredPlanetsRow(ctx: CanvasRenderingContext2D): void {
    const startX = 36;
    const y = 398;
    const totalW = this.canvasWidth - 72;
    const gap = 14;
    const badgeW = (totalW - gap * (PLANETS.length - 1)) / PLANETS.length;
    const badgeH = 54;

    for (let i = 0; i < PLANETS.length; i += 1) {
      const planet = PLANETS[i];
      const bx = startX + i * (badgeW + gap);

      ctx.fillStyle = 'rgba(16, 14, 24, 0.92)';
      ctx.fillRect(bx, y, badgeW, badgeH);
      ctx.strokeStyle = planet.theme.curbAccent;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, y, badgeW, badgeH);

      // Цветная верхняя полоска планеты
      ctx.fillStyle = planet.theme.curbAccent;
      ctx.fillRect(bx + 2, y + 2, badgeW - 4, 5);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 15px "Courier New", monospace';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(planet.name, bx + badgeW * 0.5, y + 24);

      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('4/4 CLEARED ✓', bx + badgeW * 0.5, y + 42);
    }
  }

  private renderButtons(ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this.buttons.length; i += 1) {
      const btn = this.buttons[i];
      const active = this.focusIndex === i || this.hoveredIndex === i;
      const isPrimary = btn.id === 'new_career';

      const grad = ctx.createLinearGradient(btn.rect.x, btn.rect.y, btn.rect.x, btn.rect.y + btn.rect.h);
      if (isPrimary) {
        grad.addColorStop(0, active ? '#ea580c' : '#c2410c');
        grad.addColorStop(1, active ? '#991b1b' : '#7f1d1d');
      } else {
        grad.addColorStop(0, active ? '#334155' : '#1e293b');
        grad.addColorStop(1, active ? '#1e293b' : '#0f172a');
      }

      ctx.fillStyle = grad;
      ctx.fillRect(btn.rect.x, btn.rect.y, btn.rect.w, btn.rect.h);
      ctx.strokeStyle = active ? '#fff3a1' : '#d97706';
      ctx.lineWidth = active ? 3 : 2;
      ctx.strokeRect(btn.rect.x, btn.rect.y, btn.rect.w, btn.rect.h);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 17px "Courier New", monospace';
      ctx.fillStyle = active ? '#fff3a1' : '#f8fafc';
      ctx.fillText(btn.label, btn.rect.x + btn.rect.w * 0.5, btn.rect.y + btn.rect.h * 0.5);
    }
  }

  private buildPreviewCar(profile: PlayerProfile): Car {
    const baseStats = CAR_CLASS_STATS[profile.activeCar];
    return {
      id: 'victory-preview-car',
      name: 'CHAMPION',
      isPlayer: true,
      heroId: profile.heroId,
      classId: profile.activeCar,
      color: profile.carColor,
      pos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      angle: this.elapsedTime * 0.8 + 0.55,
      pitch: 0,
      groundZ: 0,
      isAirborne: false,
      stats: { ...baseStats },
      ammo: { missiles: 0, mines: 0, nitro: 0, jumps: 0 },
      hp: baseStats.maxHp,
      maxHp: baseStats.maxHp,
      nitroTimer: 0,
      fireCooldown: 0,
      mineCooldown: 0,
      invulnerableTimer: 0,
      respawnTimer: 0,
      isDestroyed: false,
      lap: 1,
      nextCheckpointIndex: 1,
      raceProgress: 0,
      rank: 1,
      finished: false,
      finishTime: null,
      moneyCollected: 0,
      kills: 0,
    };
  }
}
