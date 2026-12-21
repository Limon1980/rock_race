import type { AnnouncerMessage, PickupKind } from '../types/index.ts';

const DEFAULT_MESSAGE_TTL = 2.2;
const MAX_QUEUE_LENGTH = 3;

export interface AnnounceOptions {
  subtext?: string;
  ttl?: number;
  priority?: number;
}

/**
 * Менеджер текстового комментатора (в стиле Ларри из Rock n' Roll Racing)
 * с очередью, приоритетами, защитой от спама и таймером показа ~2.2 с.
 */
export class Announcer {
  private current: AnnouncerMessage | null = null;
  private readonly queue: AnnouncerMessage[] = [];
  private lastText = '';
  private repeatCooldown = 0;

  /**
   * Сбрасывает текущее сообщение и очередь.
   */
  public reset(): void {
    this.current = null;
    this.queue.length = 0;
    this.lastText = '';
    this.repeatCooldown = 0;
  }

  /**
   * Возвращает текущее активное сообщение комментатора.
   */
  public getCurrent(): AnnouncerMessage | null {
    return this.current;
  }

  /**
   * Добавляет фразу комментатора с учётом приоритета.
   * Сообщения более высокого приоритета немедленно прерывают менее важные.
   */
  public announce(text: string, options: AnnounceOptions = {}): void {
    const ttl = options.ttl ?? DEFAULT_MESSAGE_TTL;
    const priority = options.priority ?? 1;
    const subtext = options.subtext;

    // Защита от спама одинаковой фразы подряд (например, при удержании пустого оружия)
    if (text === this.lastText && this.repeatCooldown > 0) {
      return;
    }

    const message: AnnouncerMessage = { text, subtext, ttl, priority };

    if (!this.current) {
      this.activate(message);
      return;
    }

    if (priority > this.current.priority) {
      this.activate(message);
      return;
    }

    if (priority === this.current.priority && this.current.ttl < 0.7) {
      this.activate(message);
      return;
    }

    // Важные сообщения (приоритет >= 2) ставим в короткую очередь, чтобы не потерялись
    if (priority >= 2) {
      const duplicateInQueue = this.queue.some((item) => item.text === text);
      if (!duplicateInQueue) {
        this.queue.push(message);
        this.queue.sort((a, b) => b.priority - a.priority);
        if (this.queue.length > MAX_QUEUE_LENGTH) {
          this.queue.pop();
        }
      }
    }
  }

  /**
   * Обновляет таймеры комментатора и возвращает актуальное сообщение для RaceSessionState.
   */
  public update(dt: number): AnnouncerMessage | null {
    if (!Number.isFinite(dt) || dt <= 0) {
      return this.current;
    }

    if (this.repeatCooldown > 0) {
      this.repeatCooldown = Math.max(0, this.repeatCooldown - dt);
    }

    if (this.current) {
      this.current.ttl -= dt;
      if (this.current.ttl <= 0) {
        const next = this.queue.shift() ?? null;
        if (next) {
          this.activate(next);
        } else {
          this.current = null;
        }
      }
    }

    return this.current;
  }

  // ---- Готовые сюжетные фразы из GDD и task-03 ----

  public announceStart(): void {
    this.announce('LET THE CARNAGE BEGIN!', { ttl: 2.3, priority: 4 });
  }

  public announceLightsHimUp(attackerName: string, destroyed: boolean): void {
    this.announce(`${attackerName} LIGHTS HIM UP!`, {
      subtext: destroyed ? 'TARGET DESTROYED! +$500' : undefined,
      ttl: 2.2,
      priority: destroyed ? 3 : 2,
    });
  }

  public announceLeadChange(leaderName: string): void {
    this.announce(`${leaderName} TAKES THE LEAD!`, {
      ttl: 2.1,
      priority: 2,
    });
  }

  public announcePickup(kind: PickupKind): void {
    if (kind === 'money') {
      this.announce('MONEY POWERUP', {
        subtext: '+$500',
        ttl: 1.9,
        priority: 2,
      });
    } else {
      this.announce('ARMOR POWERUP', {
        subtext: 'REPAIRED!',
        ttl: 1.9,
        priority: 2,
      });
    }
  }

  public announceOutOfCharges(): void {
    this.announce('OUT OF CHARGES', {
      ttl: 1.6,
      priority: 1,
    });
  }

  public announceFinalLap(): void {
    this.announce('FINAL LAP!', {
      subtext: 'GIVE IT EVERYTHING!',
      ttl: 2.4,
      priority: 4,
    });
  }

  public announceWrecked(carName: string): void {
    this.announce(`${carName} IS WRECKED!`, {
      ttl: 2.1,
      priority: 3,
    });
  }

  public announceRaceFinish(playerName: string, rank: 1 | 2 | 3 | 4): void {
    if (rank === 1) {
      this.announce(`${playerName} WINS THE RACE!`, {
        subtext: 'CHECKERED FLAG!',
        ttl: 1.5,
        priority: 5,
      });
      return;
    }

    const rankLabels: Record<2 | 3 | 4, string> = {
      2: '2ND',
      3: '3RD',
      4: '4TH',
    };

    this.announce(`FINISH! ${rankLabels[rank]} PLACE`, {
      subtext: `${playerName} CROSSES THE LINE!`,
      ttl: 1.5,
      priority: 5,
    });
  }

  private activate(message: AnnouncerMessage): void {
    this.current = { ...message };
    this.lastText = message.text;
    this.repeatCooldown = 1.25;
  }
}
