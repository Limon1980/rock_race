import type {
  CarClassId,
  DifficultyLevel,
  GameState,
  RaceResultEntry,
  Vec2,
} from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import type { RaceOutcomeSummary } from '../core/ChampionshipManager.ts';
import { getCarCatalogEntry } from '../core/GameData.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RaceResultsViewData {
  results: readonly RaceResultEntry[];
  carClassesByCarId: Readonly<Record<string, CarClassId>>;
  summary: RaceOutcomeSummary;
  isOnline?: boolean;
  roomCode?: string;
  difficulty?: DifficultyLevel;
}

export interface RaceResultsCallbacks {
  onContinueToGarage: () => void;
  onStartNewCareer: () => void;
  onReturnToLobby?: () => void;
  onUiClick?: () => void;
}

const RANK_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: '1ST',
  2: '2ND',
  3: '3RD',
  4: '4TH',
};

function hitTest(pt: Vec2 | null, rect: Rect): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

function formatMoney(value: number): string {
  return `$${Math.max(0, Math.round(value)).toLocaleString('en-US')}`;
}

function formatFinishTime(timeSec: number | null): string {
  if (timeSec === null || !Number.isFinite(timeSec) || timeSec <= 0) {
    return 'DNF';
  }
  const minutes = Math.floor(timeSec / 60);
  const seconds = Math.floor(timeSec % 60);
  const hundredths = Math.floor((timeSec * 100) % 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

/**
 * Полноценный экран результатов заезда (RaceResults):
 * - таблица финиша 1–4 мест (имя, класс машины, время);
 * - разбивка наград игрока (призовые, собранные $, бонус за уничтожения, SCORE);
 * - прогресс-бар дивизиона (SCORE X / Y, RACES RUN N / M);
 * - баннер повышения дивизиона / новой планеты / победы в чемпионате / повтора серии;
 * - кнопка CONTINUE TO GARAGE (и NEW CAREER при победе в чемпионате).
 */
export class RaceResultsScreen {
  private readonly input: InputManager;
  private readonly callbacks: RaceResultsCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private data: RaceResultsViewData | null = null;
  private elapsedTime = 0;
  private focusIndex = 0; // 0 = Continue to Garage, 1 = New Career (только при championship_won)
  private hoveredIndex: number | null = null;

  constructor(
    input: InputManager,
    callbacks: RaceResultsCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
  }

  public setResultsData(data: RaceResultsViewData): void {
    this.data = data;
  }

  public onEnter(): void {
    this.elapsedTime = 0;
    this.focusIndex = 0;
    this.hoveredIndex = null;
  }

  public onExit(): void {
    this.input.setPointerCursor(false);
  }

  private getButtons(): Array<{ id: 'lobby' | 'garage' | 'new_career'; label: string; rect: Rect }> {
    if (this.data?.isOnline) {
      return [
        {
          id: 'lobby',
          label: 'RETURN TO LOBBY',
          rect: { x: 170, y: 472, w: 300, h: 46 },
        },
        {
          id: 'garage',
          label: 'BACK TO GARAGE',
          rect: { x: 490, y: 472, w: 300, h: 46 },
        },
      ];
    }

    const isChampion = this.data?.summary.outcome === 'championship_won';
    if (isChampion) {
      return [
        {
          id: 'garage',
          label: 'CONTINUE FREE RACES',
          rect: { x: 170, y: 472, w: 300, h: 46 },
        },
        {
          id: 'new_career',
          label: 'START NEW CAREER',
          rect: { x: 490, y: 472, w: 300, h: 46 },
        },
      ];
    }
    return [
      {
        id: 'garage',
        label: 'CONTINUE TO GARAGE >>',
        rect: { x: 310, y: 472, w: 340, h: 46 },
      },
    ];
  }

  public update(_state: GameState, dt: number): void {
    this.elapsedTime += dt;
    const buttons = this.getButtons();

    if (buttons.length > 1) {
      if (this.input.wasAnyJustPressed(['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD'])) {
        this.focusIndex = (this.focusIndex + 1) % buttons.length;
        this.callbacks.onUiClick?.();
      }
    }

    if (this.input.wasAnyJustPressed(['Enter', 'Space'])) {
      const target = buttons[this.focusIndex] ?? buttons[0];
      this.activateButton(target.id);
      return;
    }

    const pointer = this.input.getPointerPosition();
    const click = this.input.getPointerClick();
    this.hoveredIndex = null;

    for (let i = 0; i < buttons.length; i += 1) {
      if (hitTest(pointer, buttons[i].rect)) {
        this.hoveredIndex = i;
        this.focusIndex = i;
        break;
      }
    }
    this.input.setPointerCursor(this.hoveredIndex !== null);

    if (click) {
      for (const btn of buttons) {
        if (hitTest(click, btn.rect)) {
          this.activateButton(btn.id);
          return;
        }
      }
    }
  }

  private activateButton(id: 'lobby' | 'garage' | 'new_career'): void {
    this.callbacks.onUiClick?.();
    if (id === 'lobby') {
      this.callbacks.onReturnToLobby?.();
    } else if (id === 'new_career') {
      this.callbacks.onStartNewCareer();
    } else {
      this.callbacks.onContinueToGarage();
    }
  }

  public render(state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;

    // Индустриальный тёмно-металлической фон
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#16111a');
    bg.addColorStop(0.5, '#22141c');
    bg.addColorStop(1, '#100c13');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#9f3430';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, w - 24, h - 24);

    if (!this.data) {
      return;
    }

    const { results, carClassesByCarId, summary, isOnline, roomCode, difficulty } = this.data;
    const snap = summary.stageProgressSnapshot;
    const playerResult = results.find((r) => r.isPlayer) ?? results[0];
    const showHardBonus = !isOnline && difficulty === 'hard';

    // 1. Заголовок экрана
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 28px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText(isOnline ? 'ONLINE RACE RESULTS' : 'RACE RESULTS', w * 0.5, 40);

    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#cbd5e1';
    const subtitle = isOnline
      ? `${summary.completedTrackName.toUpperCase()}  |  ROOM ${roomCode ?? 'ONLINE'}`
      : `${summary.completedTrackName.toUpperCase()}  |  ${snap.planetName} — DIVISION ${snap.division}${showHardBonus ? '  |  HARD BONUS: +25% $ & SCORE' : ''}`;
    ctx.fillText(subtitle, w * 0.5, 64);

    // 2. Таблица финиша 1–4 мест
    const tableX = 32;
    const tableY = 84;
    const tableW = 544;
    const tableH = 212;

    ctx.fillStyle = '#14131c';
    ctx.fillRect(tableX, tableY, tableW, tableH);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(tableX, tableY, tableW, tableH);

    // Шапка таблицы
    const hdrY = tableY + 22;
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText('POS', tableX + 16, hdrY);
    ctx.fillText('DRIVER', tableX + 68, hdrY);
    ctx.fillText('VEHICLE', tableX + 276, hdrY);
    ctx.textAlign = 'right';
    ctx.fillText('TIME', tableX + tableW - 18, hdrY);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tableX + 12, hdrY + 14);
    ctx.lineTo(tableX + tableW - 12, hdrY + 14);
    ctx.stroke();

    for (let i = 0; i < results.length; i += 1) {
      const row = results[i];
      const ry = hdrY + 38 + i * 40;

      if (row.isPlayer) {
        ctx.fillStyle = 'rgba(255, 174, 25, 0.16)';
        ctx.fillRect(tableX + 10, ry - 16, tableW - 20, 32);
        ctx.strokeStyle = 'rgba(255, 209, 59, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(tableX + 10, ry - 16, tableW - 20, 32);
      }

      const classId = carClassesByCarId[row.carId] ?? 'dirt_devil';
      const carName = getCarCatalogEntry(classId).name;

      ctx.font = row.isPlayer
        ? 'bold 15px "Courier New", monospace'
        : 'bold 14px "Courier New", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = row.rank === 1 ? '#ffd633' : row.isPlayer ? '#ffe066' : '#e2e8f0';
      ctx.fillText(RANK_LABELS[row.rank], tableX + 16, ry);

      ctx.fillStyle = row.isPlayer ? '#fff3a1' : '#f1f5f9';
      ctx.fillText(row.isPlayer ? `${row.name} (YOU)` : row.name, tableX + 68, ry);

      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(carName, tableX + 276, ry);

      ctx.textAlign = 'right';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = row.finishTime !== null ? '#38bdf8' : '#f87171';
      ctx.fillText(formatFinishTime(row.finishTime), tableX + tableW - 18, ry);
    }

    // 3. Панель разбивки наград игрока (справа от таблицы)
    const payX = 592;
    const payY = 84;
    const payW = 336;
    const payH = 212;

    ctx.fillStyle = '#14131c';
    ctx.fillRect(payX, payY, payW, payH);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(payX, payY, payW, payH);

    ctx.textAlign = 'left';
    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText('PLAYER PAYOUT BREAKDOWN', payX + 16, payY + 22);

    if (showHardBonus) {
      const badgeW = 94;
      const badgeH = 18;
      const bx = payX + payW - badgeW - 12;
      const by = payY + 13;
      ctx.fillStyle = 'rgba(153, 27, 27, 0.9)';
      ctx.fillRect(bx, by, badgeW, badgeH);
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(bx, by, badgeW, badgeH);

      ctx.textAlign = 'center';
      ctx.font = 'bold 11px "Courier New", monospace';
      ctx.fillStyle = '#fecaca';
      ctx.fillText('HARD +25%', bx + badgeW * 0.5, by + badgeH * 0.5);
    }

    ctx.strokeStyle = 'rgba(217, 119, 6, 0.35)';
    ctx.beginPath();
    ctx.moveTo(payX + 12, payY + 36);
    ctx.lineTo(payX + payW - 12, payY + 36);
    ctx.stroke();

    const breakdownRows: Array<{ label: string; value: string; color: string }> = [
      {
        label: `POSITION (${RANK_LABELS[playerResult.rank]})`,
        value: formatMoney(playerResult.prizeMoney),
        color: '#4ade80',
      },
      {
        label: 'MONEY PICKUPS ($)',
        value: `+${formatMoney(playerResult.pickupMoney)}`,
        color: '#4ade80',
      },
      {
        label: 'COMBAT KILL BONUS',
        value: `+${formatMoney(playerResult.killBonus)}`,
        color: '#fbbf24',
      },
      {
        label: 'DIVISION SCORE',
        value: `+${playerResult.scoreEarned} PTS`,
        color: '#38bdf8',
      },
    ];

    for (let i = 0; i < breakdownRows.length; i += 1) {
      const row = breakdownRows[i];
      const ry = payY + 58 + i * 28;
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(row.label, payX + 16, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = row.color;
      ctx.fillText(row.value, payX + payW - 16, ry);
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.beginPath();
    ctx.moveTo(payX + 14, payY + 166);
    ctx.lineTo(payX + payW - 14, payY + 166);
    ctx.stroke();

    ctx.font = '900 17px "Courier New", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff3a1';
    ctx.fillText('TOTAL EARNED', payX + 16, payY + 188);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`+${formatMoney(summary.totalEarnedMoney)}`, payX + payW - 16, payY + 188);

    // 4. Прогресс-бар дивизиона (сингл) ИЛИ блок онлайн-наград для лидерборда
    const progX = 32;
    const progY = 310;
    const progW = 896;
    const progH = 74;

    if (isOnline) {
      ctx.fillStyle = '#14131c';
      ctx.fillRect(progX, progY, progW, progH);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(progX, progY, progW, progH);

      ctx.textAlign = 'center';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('ONLINE REWARDS ADDED TO LEADERBOARD', w * 0.5, progY + 22);

      const careerWins = state.profile.careerStats.totalWins;
      ctx.font = 'bold 15px "Courier New", monospace';
      ctx.fillStyle = '#fde047';
      ctx.fillText(
        `+${formatMoney(summary.totalEarnedMoney)}   |   +${playerResult.scoreEarned} SCORE   |   KILLS: ${playerResult.kills}   |   TOTAL WINS: ${careerWins}`,
        w * 0.5,
        progY + 50,
      );
    } else {
      ctx.fillStyle = '#14131c';
      ctx.fillRect(progX, progY, progW, progH);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(progX, progY, progW, progH);

      ctx.textAlign = 'left';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = '#ffd13b';
      const displayPlanetNum = Math.min(4, Math.max(1, snap.planetIndex + 1));
      ctx.fillText(
        `PLANET SERIES: ${snap.planetName} (PLANET ${displayPlanetNum}/4)`,
        progX + 16,
        progY + 22,
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = '#e2e8f0';
      const displayRacesRun = Math.min(snap.racesTotal, Math.max(0, snap.racesRun));
      ctx.fillText(
        `RACES RUN: ${displayRacesRun} / ${snap.racesTotal}    |    SCORE: ${snap.score} / ${snap.scoreNeeded}`,
        progX + progW - 16,
        progY + 22,
      );

      const barX = progX + 16;
      const barY = progY + 40;
      const barW = progW - 32;
      const barH = 18;
      const scoreRatio = Math.max(0, Math.min(1, snap.score / Math.max(1, snap.scoreNeeded)));

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(barX, barY, barW, barH);

      const barGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
      barGrad.addColorStop(0, '#0284c7');
      barGrad.addColorStop(1, scoreRatio >= 1 ? '#4ade80' : '#38bdf8');
      ctx.fillStyle = barGrad;
      ctx.fillRect(barX + 1, barY + 1, Math.round((barW - 2) * scoreRatio), barH - 2);

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(barX, barY, barW, barH);
    }

    // 5. Баннер повышения дивизиона / новой планеты / победы / повтора серии
    if (summary.bannerTitle) {
      const banX = 32;
      const banY = 396;
      const banW = 896;
      const banH = 62;
      const pulse = 0.5 + Math.sin(this.elapsedTime * 6) * 0.5;
      const isFailure = summary.outcome === 'series_failed';

      ctx.fillStyle = isFailure ? 'rgba(127, 29, 29, 0.55)' : 'rgba(20, 83, 45, 0.58)';
      ctx.fillRect(banX, banY, banW, banH);
      ctx.strokeStyle = isFailure
        ? '#f87171'
        : `rgba(255, 214, 51, ${(0.72 + pulse * 0.28).toFixed(2)})`;
      ctx.lineWidth = 2.4;
      ctx.strokeRect(banX, banY, banW, banH);

      ctx.textAlign = 'center';
      ctx.font = '900 18px "Courier New", monospace';
      ctx.fillStyle = isFailure ? '#fecaca' : '#fde047';
      ctx.fillText(summary.bannerTitle, w * 0.5, banY + 22);

      if (summary.bannerSubtitle) {
        ctx.font = 'bold 12px "Courier New", monospace';
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(summary.bannerSubtitle, w * 0.5, banY + 44);
      }
    }

    // 6. Кнопки перехода
    const buttons = this.getButtons();
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      const active = this.focusIndex === i || this.hoveredIndex === i;
      const isPrimary = isOnline ? btn.id === 'lobby' : btn.id === 'garage';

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
      ctx.fillText(
        btn.label,
        btn.rect.x + btn.rect.w * 0.5,
        btn.rect.y + btn.rect.h * 0.5,
      );
    }
  }
}
