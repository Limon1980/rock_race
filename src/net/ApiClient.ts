import type { LeaderboardResponse, PlayerProfile } from '../types/index.ts';

export interface RegisterResponse {
  playerId: number;
  nickname: string;
  token: string;
  profile: PlayerProfile;
}

export interface MeResponse {
  playerId: number;
  nickname: string;
  profile: PlayerProfile;
  rank: number;
}

export interface UpdateProfileResponse {
  ok: boolean;
  profile: PlayerProfile;
  updatedAt: string;
}

/**
 * Типизированная ошибка HTTP API: позволяет UI различать 409 NICKNAME_TAKEN,
 * 401 UNAUTHORIZED и сетевую недоступность сервера.
 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly isNetworkError: boolean;

  constructor(status: number, code: string, message: string, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.isNetworkError = isNetworkError;
  }
}

const DEFAULT_TIMEOUT_MS = 6000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Типизированный HTTP-клиент для бэкенда Rock n' Roll Racing (`/api/*`).
 * Использует относительный базовый URL `./api/`, что гарантирует работу
 * как локально через Vite proxy, так и за Nginx под подпутём `/rock_race/`.
 */
export class ApiClient {
  private readonly apiBase: URL;
  private readonly timeoutMs: number;

  constructor(baseHref: string = window.location.href, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.apiBase = new URL('./api/', baseHref);
    this.timeoutMs = timeoutMs;
  }

  public async register(
    nickname: string,
    initialProfile?: PlayerProfile,
  ): Promise<RegisterResponse> {
    const payload: { nickname: string; initialProfile?: PlayerProfile } = { nickname };
    if (initialProfile) {
      payload.initialProfile = initialProfile;
    }

    return this.request<RegisterResponse>('auth/register', {
      method: 'POST',
      body: payload,
    });
  }

  public async getMe(token: string): Promise<MeResponse> {
    return this.request<MeResponse>('auth/me', {
      method: 'GET',
      token,
    });
  }

  public async updateProfile(
    token: string,
    profile: PlayerProfile,
  ): Promise<UpdateProfileResponse> {
    return this.request<UpdateProfileResponse>('profile', {
      method: 'PUT',
      token,
      body: { profile },
    });
  }

  public async getLeaderboard(limit = 20, token?: string): Promise<LeaderboardResponse> {
    const safeLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(50, Math.floor(limit)))
      : 20;
    return this.request<LeaderboardResponse>(`leaderboard?limit=${safeLimit}`, {
      method: 'GET',
      token,
    });
  }

  private async request<T>(
    relativePath: string,
    options: {
      method: 'GET' | 'POST' | 'PUT';
      token?: string;
      body?: unknown;
    },
  ): Promise<T> {
    const url = new URL(relativePath, this.apiBase);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (error: unknown) {
      const isAbort = error instanceof DOMException && error.name === 'AbortError';
      throw new ApiError(
        0,
        isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        isAbort ? 'Request timed out' : 'Server unavailable',
        true,
      );
    } finally {
      window.clearTimeout(timeoutId);
    }

    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const errorRecord = isRecord(parsed) ? parsed : {};
      const code =
        typeof errorRecord.error === 'string' && errorRecord.error.length > 0
          ? errorRecord.error
          : `HTTP_${response.status}`;
      const message =
        typeof errorRecord.message === 'string' && errorRecord.message.length > 0
          ? errorRecord.message
          : `Request failed with status ${response.status}`;
      throw new ApiError(response.status, code, message, response.status >= 502 && response.status <= 504);
    }

    if (parsed === null) {
      throw new ApiError(response.status, 'INVALID_RESPONSE', 'Empty or invalid JSON response', false);
    }

    return parsed as T;
  }
}
