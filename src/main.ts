import './style.css';

/**
 * Базовое логическое разрешение игрового холста (16:9).
 * Используется всеми модулями рендера и HUD как единая система координат.
 */
export const CANVAS_WIDTH = 960;
export const CANVAS_HEIGHT = 540;

/**
 * Минимальная точка входа-заглушка этапа инициализации.
 * В task-01 будет заменена на запуск GameLoop, InputManager и StateMachine.
 */
function bootstrap(): void {
  const canvas = document.getElementById('game-canvas');

  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('Не найден элемент <canvas id="game-canvas"> в index.html');
  }

  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Браузер не поддерживает 2D-контекст HTML5 Canvas');
  }

  renderScaffoldScreen(ctx, canvas.width, canvas.height);
}

/**
 * Отрисовка диагностического экрана готовности каркаса.
 */
function renderScaffoldScreen(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  ctx.fillStyle = '#141116';
  ctx.fillRect(0, 0, width, height);

  // Диагональная индустриальная сетка на фоне
  ctx.strokeStyle = 'rgba(255, 140, 40, 0.08)';
  ctx.lineWidth = 1;
  for (let x = -height; x < width; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + height, height);
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#ff9d1c';
  ctx.font = 'bold 42px "Courier New", monospace';
  ctx.fillText("ROCK N' ROLL RACING", width / 2, height / 2 - 44);

  ctx.fillStyle = '#e8e8e8';
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.fillText('PROJECT SCAFFOLD READY — WAITING FOR TASK-01', width / 2, height / 2 + 12);

  ctx.fillStyle = '#9b9ba8';
  ctx.font = '14px "Courier New", monospace';
  ctx.fillText('TypeScript + Vite + HTML5 Canvas 2D + Web Audio API', width / 2, height / 2 + 48);
}

try {
  bootstrap();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[Bootstrap Error]', message);
}
