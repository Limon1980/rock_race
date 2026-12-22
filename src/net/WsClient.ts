import type { ClientWsMessage, ServerWsMessage } from '../types/index.ts';

export type WsConnectionStatus = 'disconnected' | 'connecting' | 'authenticated' | 'error';

export type WsMessageListener = (msg: ServerWsMessage) => void;
export type WsStatusListener = (status: WsConnectionStatus, reason?: string) => void;

const PING_INTERVAL_MS = 5_000;

/**
 * Формирует WebSocket URL относительно текущего адреса страницы:
 * http://localhost:5173/ -> ws://localhost:5173/ws
 * https://n8robot.ru/rock_race/?room=R7K2 -> wss://n8robot.ru/rock_race/ws
 */
export function buildWebSocketUrl(): string {
  const url = new URL('./ws', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = '';
  url.hash = '';
  return url.toString();
}

/**
 * Типизированный браузерный WebSocket-клиент для Rock n' Roll Racing.
 * Автоматически выполняет auth по токену после открытия сокета и измеряет pingMs.
 */
export class WsClient {
  private ws: WebSocket | null = null;
  private status: WsConnectionStatus = 'disconnected';
  private lastError: string | null = null;
  private pingMs: number | null = null;
  private pingTimer: number | null = null;
  private activeToken: string | null = null;
  private manualDisconnect = false;

  private readonly messageListeners = new Set<WsMessageListener>();
  private readonly statusListeners = new Set<WsStatusListener>();

  public getStatus(): WsConnectionStatus {
    return this.status;
  }

  public getPingMs(): number | null {
    return this.pingMs;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public isAuthenticated(): boolean {
    return this.status === 'authenticated' && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public onMessage(listener: WsMessageListener): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  public onStatusChange(listener: WsStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * Открывает WebSocket-соединение и сразу отправляет auth { token }.
   */
  public connect(token: string): void {
    if (!token) {
      this.setStatus('error', 'Missing authentication token');
      return;
    }

    if (
      this.ws &&
      this.activeToken === token &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.disconnect();
    this.manualDisconnect = false;
    this.activeToken = token;
    this.lastError = null;
    this.pingMs = null;
    this.setStatus('connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(buildWebSocketUrl());
    } catch {
      this.setStatus('error', 'Unable to open WebSocket connection');
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) {
        return;
      }
      this.sendRaw({ type: 'auth', token });
    };

    socket.onmessage = (event: MessageEvent) => {
      if (this.ws !== socket || typeof event.data !== 'string') {
        return;
      }
      this.handleIncomingRaw(event.data);
    };

    socket.onerror = () => {
      if (this.ws !== socket) {
        return;
      }
      this.setStatus('error', 'WebSocket connection error');
    };

    socket.onclose = (event: CloseEvent) => {
      if (this.ws !== socket) {
        return;
      }
      this.stopPingLoop();
      this.ws = null;
      this.pingMs = null;

      if (this.manualDisconnect) {
        this.setStatus('disconnected');
        return;
      }

      const reason = event.reason || (event.code === 4001 ? 'Authentication failed' : 'Connection closed');
      this.setStatus(event.code === 1000 ? 'disconnected' : 'error', reason);
    };
  }

  public disconnect(): void {
    this.manualDisconnect = true;
    this.stopPingLoop();
    this.pingMs = null;
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close(1000, 'Client disconnected');
      }
    }
    this.setStatus('disconnected');
  }

  public send(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (msg.type !== 'auth' && msg.type !== 'ping' && this.status !== 'authenticated') {
      return false;
    }
    return this.sendRaw(msg);
  }

  private sendRaw(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private handleIncomingRaw(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) {
      return;
    }

    const msg = parsed as ServerWsMessage;

    if (msg.type === 'auth_ok') {
      this.lastError = null;
      this.setStatus('authenticated');
      this.startPingLoop();
      this.sendRaw({ type: 'ping', clientTime: Date.now() });
    } else if (msg.type === 'pong') {
      const rtt = Date.now() - msg.clientTime;
      if (Number.isFinite(rtt) && rtt >= 0 && rtt < 60_000) {
        this.pingMs = Math.round(rtt);
      }
    } else if (msg.type === 'error' && msg.code === 'UNAUTHORIZED') {
      this.setStatus('error', msg.message);
    }

    for (const listener of this.messageListeners) {
      listener(msg);
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.isAuthenticated()) {
        this.sendRaw({ type: 'ping', clientTime: Date.now() });
      }
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private setStatus(status: WsConnectionStatus, reason?: string): void {
    if (status === 'error' && reason) {
      this.lastError = reason;
    } else if (status === 'authenticated' || status === 'disconnected') {
      this.lastError = null;
    }

    if (this.status === status && !reason) {
      return;
    }
    this.status = status;
    for (const listener of this.statusListeners) {
      listener(status, reason);
    }
  }
}
