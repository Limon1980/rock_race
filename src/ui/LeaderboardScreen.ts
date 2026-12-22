import type {
  GameState,
  LeaderboardEntry,
  LeaderboardResponse,
  Vec2,
} from '../types/index.ts';
import type { InputManager } from '../core/InputManager.ts';
import type { ApiClient } from '../net/ApiClient.ts';

export type LeaderboardReturnScreen = 'Title' | 'Garage';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type ButtonId = 'prev' | 'next' | 'refresh' | 'back';

interface ActionButton {
  id: ButtonId;
  label: string;
  rect: Rect;
  enabled: boolean;
}

export interface LeaderboardScreenCallbacks {
  onBack: (returnScreen: LeaderboardReturnScreen) => void;
  onUiClick?: () => void;
}

const ROWS_PER_PAGE = 10;

function hitTest(pt: Vec2 | null, rect: Rect): boolean {
  if (!pt) {
    return false;
  }
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

function formatPlanetName(entry: LeaderboardEntry): string {
  const raw = entry.planetName.trim();
  if (raw.length > 0) {
    return raw.toUpperCase();
  }
  const fallback = ['CHEM VI', 'DRAKONIS', 'NHO', 'INFERNO'];
  return fallback[Math.max(0, Math.min(3, Math.round(entry.planetIndex)))] ?? 'CHEM VI';
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * Экран таблицы рейтинга GALACTIC LEADERBOARD — TOP 20 RACERS (Canvas 2D, 960×540).
 * Поддерживает пагинацию 1–10 / 11–20 (кнопками, стрелками и колесом мыши),
 * подсветку текущего игрока, закреплённую плашку YOUR POSITION при месте > 20,
 * обновление (REFRESH) и возврат на экран-источник (Title или Garage).
 */
export class LeaderboardScreen {
  private readonly input: InputManager;
  private readonly api: ApiClient;
  private readonly callbacks: LeaderboardScreenCallbacks;
  private readonly canvasWidth: number;
  private readonly canvasHeight: number;

  private returnScreen: LeaderboardReturnScreen = 'Title';
  private status: 'loading' | 'loaded' | 'error' = 'loading';
  private data: LeaderboardResponse | null = null;
  private page = 0; // 0 = 1..10, 1 = 11..20
  private requestCounter = 0;
  private elapsedTime = 0;
  private hoveredId: ButtonId | null = null;

  constructor(
    input: InputManager,
    api: ApiClient,
    callbacks: LeaderboardScreenCallbacks,
    canvasWidth = 960,
    canvasHeight = 540,
  ) {
    this.input = input;
    this.api = api;
    this.callbacks = callbacks;
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
  }

  public setReturnScreen(screen: LeaderboardReturnScreen): void {
    this.returnScreen = screen;
  }

  public onEnter(state: GameState): void {
    this.elapsedTime = 0;
    this.page = 0;
    this.hoveredId = null;
    this.fetchLeaderboard(state.auth?.token);
  }

  public onExit(): void {
    // Инвалидируем незавершённый запрос при уходе с экрана
    this.requestCounter += 1;
    this.input.setPointerCursor(false);
  }

  private fetchLeaderboard(token?: string): void {
    const reqId = ++this.requestCounter;
    this.status = 'loading';

    void this.api
      .getLeaderboard(20, token)
      .then((response) => {
        if (reqId !== this.requestCounter) {
          return;
        }
        this.data = response;
        this.status = 'loaded';
        const maxPage = this.getMaxPage();
        if (this.page > maxPage) {
          this.page = maxPage;
        }
      })
      .catch(() => {
        if (reqId !== this.requestCounter) {
          return;
        }
        this.status = 'error';
      });
  }

  private getMaxPage(): number {
    const total = this.data?.entries.length ?? 0;
    return Math.max(0, Math.ceil(total / ROWS_PER_PAGE) - 1);
  }

  private getButtons(): ActionButton[] {
    const maxPage = this.getMaxPage();
    const hasPages = maxPage > 0 && this.status === 'loaded';
    const y = 480;
    const h = 38;

    return [
      {
        id: 'prev',
        label: '< PREV 10',
        rect: { x: 46, y, w: 136, h },
        enabled: hasPages && this.page > 0,
      },
      {
        id: 'next',
        label: 'NEXT 10 >',
        rect: { x: 192, y, w: 136, h },
        enabled: hasPages && this.page < maxPage,
      },
      {
        id: 'refresh',
        label: this.status === 'loading' ? 'LOADING...' : 'REFRESH',
        rect: { x: 584, y, w: 160, h },
        enabled: this.status !== 'loading',
      },
      {
        id: 'back',
        label: 'BACK [ESC]',
        rect: { x: 754, y, w: 160, h },
        enabled: true,
      },
    ];
  }

  public update(state: GameState, dt: number): void {
    this.elapsedTime += dt;

    if (this.input.wasJustPressed('Escape')) {
      this.callbacks.onUiClick?.();
      this.callbacks.onBack(this.returnScreen);
      return;
    }

    if (this.input.wasJustPressed('KeyR') && this.status !== 'loading') {
      this.callbacks.onUiClick?.();
      this.fetchLeaderboard(state.auth?.token);
      return;
    }

    const maxPage = this.getMaxPage();
    if (this.status === 'loaded' && maxPage > 0) {
      const wheel = this.input.getWheelDelta();
      if (this.input.wasAnyJustPressed(['ArrowDown', 'KeyS', 'ArrowRight', 'KeyD']) || wheel > 20) {
        if (this.page < maxPage) {
          this.page += 1;
          this.callbacks.onUiClick?.();
        }
      } else if (
        this.input.wasAnyJustPressed(['ArrowUp', 'KeyW', 'ArrowLeft', 'KeyA']) ||
        wheel < -20
      ) {
        if (this.page > 0) {
          this.page -= 1;
          this.callbacks.onUiClick?.();
        }
      }
    }

    const buttons = this.getButtons();
    const pointer = this.input.getPointerPosition();
    this.hoveredId = null;

    for (const btn of buttons) {
      if (btn.enabled && hitTest(pointer, btn.rect)) {
        this.hoveredId = btn.id;
        break;
      }
    }
    this.input.setPointerCursor(this.hoveredId !== null);

    const click = this.input.getPointerClick();
    if (click) {
      for (const btn of buttons) {
        if (btn.enabled && hitTest(click, btn.rect)) {
          this.activateButton(btn.id, state);
          return;
        }
      }
    }
  }

  private activateButton(id: ButtonId, state: GameState): void {
    if (id === 'prev') {
      this.page = Math.max(0, this.page - 1);
      this.callbacks.onUiClick?.();
      return;
    }
    if (id === 'next') {
      this.page = Math.min(this.getMaxPage(), this.page + 1);
      this.callbacks.onUiClick?.();
      return;
    }
    if (id === 'refresh') {
      this.callbacks.onUiClick?.();
      this.fetchLeaderboard(state.auth?.token);
      return;
    }
    if (id === 'back') {
      this.callbacks.onUiClick?.();
      this.callbacks.onBack(this.returnScreen);
    }
  }

  public render(state: GameState, ctx: CanvasRenderingContext2D): void {
    const w = this.canvasWidth;
    const h = this.canvasHeight;

    // 1. Индустриальный тёмно-стальной фон
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#140c18');
    bg.addColorStop(0.5, '#1d121a');
    bg.addColorStop(1, '#0b0a10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Внешняя металлическая рамка и заклёпки
    ctx.strokeStyle = '#7c2d26';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#9ca3af';
    for (const [rx, ry] of [
      [25, 25],
      [w - 25, 25],
      [25, h - 25],
      [w - 25, h - 25],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Шапка экрана
    ctx.fillStyle = '#191321';
    ctx.fillRect(36, 26, w - 72, 52);
    ctx.strokeStyle = '#ff7b1a';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 26, w - 72, 52);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '900 22px "Courier New", monospace';
    ctx.fillStyle = '#ffd13b';
    ctx.fillText('GALACTIC LEADERBOARD — TOP 20 RACERS', 52, 52);

    const totalRacers = this.data?.totalPlayers ?? 0;
    ctx.textAlign = 'right';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(
      this.status === 'loaded' ? `TOTAL RACERS: ${totalRacers}` : 'GALACTIC STANDINGS',
      w - 52,
      52,
    );

    // 3. Основной контейнер таблицы
    const tableX = 36;
    const tableY = 88;
    const tableW = w - 72;
    const tableH = 338;

    ctx.fillStyle = '#110e17';
    ctx.fillRect(tableX, tableY, tableW, tableH);
    ctx.strokeStyle = '#523438';
    ctx.lineWidth = 2;
    ctx.strokeRect(tableX, tableY, tableW, tableH);

    // Заголовок колонок
    const headerH = 30;
    ctx.fillStyle = '#231a29';
    ctx.fillRect(tableX + 1, tableY + 1, tableW - 2, headerH);
    ctx.strokeStyle = '#47303a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tableX, tableY + headerH);
    ctx.lineTo(tableX + tableW, tableY + headerH);
    ctx.stroke();

    const colRankX = tableX + 26;
    const colPilotX = tableX + 94;
    const colScoreX = tableX + 448;
    const colWinsX = tableX + 572;
    const colKillsX = tableX + 670;
    const colPlanetX = tableX + 754;

    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('#', colRankX, tableY + 16);
    ctx.fillText('PILOT', colPilotX, tableY + 16);
    ctx.textAlign = 'right';
    ctx.fillText('SCORE', colScoreX, tableY + 16);
    ctx.fillText('WINS', colWinsX, tableY + 16);
    ctx.fillText('KILLS', colKillsX, tableY + 16);
    ctx.textAlign = 'left';
    ctx.fillText('PLANET', colPlanetX, tableY + 16);

    // 4. Содержимое таблицы (загрузка / ошибка / пусто / строки)
    const bodyTop = tableY + headerH + 4;
    const rowH = 30;
    const currentPlayerId = state.auth?.playerId ?? null;

    if (this.status === 'loading') {
      const dots = '.'.repeat((Math.floor(this.elapsedTime * 3) % 3) + 1);
      ctx.textAlign = 'center';
      ctx.font = 'bold 18px "Courier New", monospace';
      ctx.fillStyle = '#ffd13b';
      ctx.fillText(`LOADING GALACTIC STANDINGS${dots}`, w * 0.5, tableY + tableH * 0.52);
    } else if (this.status === 'error') {
      ctx.textAlign = 'center';
      ctx.font = 'bold 18px "Courier New", monospace';
      ctx.fillStyle = '#f87171';
      ctx.fillText('SERVER UNAVAILABLE — RETRY', w * 0.5, tableY + tableH * 0.46);
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(
        'CANNOT REACH LEADERBOARD API. CLICK REFRESH OR PRESS [R].',
        w * 0.5,
        tableY + tableH * 0.56,
      );
    } else if (!this.data || this.data.entries.length === 0) {
      ctx.textAlign = 'center';
      ctx.font = 'bold 17px "Courier New", monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('NO RACERS ON THE BOARD YET — BE THE FIRST!', w * 0.5, tableY + tableH * 0.52);
    } else {
      const startIndex = this.page * ROWS_PER_PAGE;
      const slice = this.data.entries.slice(startIndex, startIndex + ROWS_PER_PAGE);

      for (let i = 0; i < slice.length; i += 1) {
        const entry = slice[i];
        const ry = bodyTop + i * rowH;
        const isCurrent = currentPlayerId !== null && entry.playerId === currentPlayerId;

        if (isCurrent) {
          ctx.fillStyle = 'rgba(255, 196, 36, 0.20)';
          ctx.fillRect(tableX + 4, ry, tableW - 8, rowH - 2);
          ctx.strokeStyle = '#ffd13b';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(tableX + 4, ry, tableW - 8, rowH - 2);
        } else if (i % 2 === 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
          ctx.fillRect(tableX + 4, ry, tableW - 8, rowH - 2);
        }

        const rankColor =
          entry.rank === 1
            ? '#ffd700'
            : entry.rank === 2
              ? '#e2e8f0'
              : entry.rank === 3
                ? '#f59e0b'
                : isCurrent
                  ? '#fff3a1'
                  : '#94a3b8';

        const cy = ry + (rowH - 2) * 0.5;
        ctx.textBaseline = 'middle';

        // Ранг
        ctx.textAlign = 'left';
        ctx.font = '900 14px "Courier New", monospace';
        ctx.fillStyle = rankColor;
        ctx.fillText(`#${entry.rank}`, colRankX, cy);

        // Никнейм
        ctx.font = isCurrent
          ? '900 14px "Courier New", monospace'
          : 'bold 14px "Courier New", monospace';
        ctx.fillStyle = isCurrent ? '#fff3a1' : '#f8fafc';
        const pilotLabel = isCurrent
          ? `${truncateText(entry.nickname, 16)} (YOU)`
          : truncateText(entry.nickname, 18);
        ctx.fillText(pilotLabel, colPilotX, cy);

        // Score / Wins / Kills
        ctx.textAlign = 'right';
        ctx.font = 'bold 14px "Courier New", monospace';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(entry.score.toLocaleString('en-US'), colScoreX, cy);

        ctx.fillStyle = '#4ade80';
        ctx.fillText(String(entry.wins), colWinsX, cy);

        ctx.fillStyle = '#fb923c';
        ctx.fillText(String(entry.kills), colKillsX, cy);

        // Планета
        ctx.textAlign = 'left';
        ctx.font = 'bold 13px "Courier New", monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(formatPlanetName(entry), colPlanetX, cy);
      }
    }

    // 5. Закреплённая строка YOUR POSITION (если игрок авторизован и вне топ-20)
    const ownEntry = this.data?.currentPlayer ?? null;
    const isOwnOutsideTop20 =
      this.status === 'loaded' && ownEntry !== null && ownEntry.rank > 20;

    if (isOwnOutsideTop20 && ownEntry) {
      const py = 434;
      const ph = 36;
      ctx.fillStyle = 'rgba(255, 196, 36, 0.16)';
      ctx.fillRect(tableX, py, tableW, ph);
      ctx.strokeStyle = '#ffd13b';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(tableX, py, tableW, ph);

      const cy = py + ph * 0.5;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = '900 13px "Courier New", monospace';
      ctx.fillStyle = '#ffd13b';
      ctx.fillText(`YOUR POSITION: #${ownEntry.rank}`, tableX + 16, cy);

      ctx.fillStyle = '#fff3a1';
      ctx.fillText(truncateText(ownEntry.nickname, 16), colPilotX + 90, cy);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(ownEntry.score.toLocaleString('en-US'), colScoreX, cy);
      ctx.fillStyle = '#4ade80';
      ctx.fillText(String(ownEntry.wins), colWinsX, cy);
      ctx.fillStyle = '#fb923c';
      ctx.fillText(String(ownEntry.kills), colKillsX, cy);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(formatPlanetName(ownEntry), colPlanetX, cy);
    } else if (this.status === 'loaded' && this.data && this.data.entries.length > 0) {
      // Индикатор страницы (1–10 / 11–20)
      const from = this.page * ROWS_PER_PAGE + 1;
      const to = Math.min(this.data.entries.length, (this.page + 1) * ROWS_PER_PAGE);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(
        `SHOWING #${from}–#${to} OF TOP ${this.data.entries.length}  |  USE ARROWS / WHEEL TO PAGE`,
        w * 0.5,
        452,
      );
    }

    // 6. Нижняя панель кнопок (PREV, NEXT, REFRESH, BACK)
    const buttons = this.getButtons();
    for (const btn of buttons) {
      this.renderButton(ctx, btn, this.hoveredId === btn.id);
    }
  }

  private renderButton(
    ctx: CanvasRenderingContext2D,
    btn: ActionButton,
    hovered: boolean,
  ): void {
    ctx.save();
    if (!btn.enabled) {
      ctx.globalAlpha = 0.4;
    }

    const grad = ctx.createLinearGradient(btn.rect.x, btn.rect.y, btn.rect.x, btn.rect.y + btn.rect.h);
    if (btn.id === 'back') {
      grad.addColorStop(0, hovered ? '#b91c1c' : '#7f1d1d');
      grad.addColorStop(1, '#450a0a');
    } else if (btn.id === 'refresh') {
      grad.addColorStop(0, hovered ? '#2563eb' : '#1e3a5f');
      grad.addColorStop(1, '#0f172a');
    } else {
      grad.addColorStop(0, hovered ? '#475569' : '#2a2233');
      grad.addColorStop(1, '#14101a');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(btn.rect.x, btn.rect.y, btn.rect.w, btn.rect.h);

    ctx.strokeStyle = hovered ? '#ffd633' : btn.id === 'back' ? '#f87171' : '#64748b';
    ctx.lineWidth = hovered ? 2.5 : 1.8;
    ctx.strokeRect(btn.rect.x, btn.rect.y, btn.rect.w, btn.rect.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = hovered ? '#fff3a1' : '#f1f5f9';
    ctx.fillText(btn.label, btn.rect.x + btn.rect.w * 0.5, btn.rect.y + btn.rect.h * 0.5);

    ctx.restore();
  }
}
