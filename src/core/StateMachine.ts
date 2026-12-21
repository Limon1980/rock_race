import type { GameScreenState, GameState } from '../types/index.ts';

export interface ScreenHandler {
  onEnter?: (state: GameState) => void;
  onExit?: (state: GameState) => void;
  update: (state: GameState, dt: number) => void;
  render: (state: GameState, ctx: CanvasRenderingContext2D) => void;
}

/**
 * Конечный автомат экранов игры (Title -> SelectHero -> Garage -> Race -> RaceResults).
 */
export class StateMachine {
  private readonly handlers = new Map<GameScreenState, ScreenHandler>();
  private readonly state: GameState;

  constructor(state: GameState) {
    this.state = state;
  }

  public register(screen: GameScreenState, handler: ScreenHandler): void {
    this.handlers.set(screen, handler);
  }

  public getCurrentScreen(): GameScreenState {
    return this.state.screen;
  }

  /**
   * Переключает активный экран с вызовом хуков onExit / onEnter.
   */
  public transitionTo(nextScreen: GameScreenState): void {
    const nextHandler = this.handlers.get(nextScreen);
    if (!nextHandler) {
      throw new Error(`Экран "${nextScreen}" не зарегистрирован в StateMachine`);
    }

    const currentHandler = this.handlers.get(this.state.screen);
    if (currentHandler?.onExit) {
      currentHandler.onExit(this.state);
    }

    this.state.screen = nextScreen;

    if (nextHandler.onEnter) {
      nextHandler.onEnter(this.state);
    }
  }

  /**
   * Инициализирует стартовый экран без вызова onExit.
   */
  public start(initialScreen: GameScreenState): void {
    const handler = this.handlers.get(initialScreen);
    if (!handler) {
      throw new Error(`Стартовый экран "${initialScreen}" не зарегистрирован в StateMachine`);
    }
    this.state.screen = initialScreen;
    if (handler.onEnter) {
      handler.onEnter(this.state);
    }
  }

  public update(dt: number): void {
    const handler = this.handlers.get(this.state.screen);
    if (handler) {
      handler.update(this.state, dt);
    }
  }

  public render(ctx: CanvasRenderingContext2D): void {
    const handler = this.handlers.get(this.state.screen);
    if (handler) {
      handler.render(this.state, ctx);
    }
  }
}
