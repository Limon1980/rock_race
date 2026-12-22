import type { AuthSession, PlayerProfile } from '../types/index.ts';
import { ApiClient, ApiError } from '../net/ApiClient.ts';
import {
  clearAuthSession,
  loadAuthSession,
  saveAuthSession,
} from './AuthStorage.ts';
import {
  createDefaultProfile,
  saveProfile,
  validateProfileData,
} from './ProfileStorage.ts';

export type SyncStatus = 'idle' | 'syncing' | 'online' | 'offline';

export interface BootstrapAuthResult {
  status: 'online' | 'offline' | 'needs_auth';
  session: AuthSession | null;
  profile: PlayerProfile | null;
  rank: number | null;
}

export interface RegisterNicknameResult {
  session: AuthSession;
  profile: PlayerProfile;
}

export interface ProfileSyncOptions {
  onStatusChange?: (status: SyncStatus, session: AuthSession | null) => void;
}

const DEFAULT_DEBOUNCE_MS = 400;

function cloneProfile(profile: PlayerProfile): PlayerProfile {
  return JSON.parse(JSON.stringify(profile)) as PlayerProfile;
}

/**
 * Оркестратор авторизации и фоновой синхронизации PlayerProfile между localStorage и сервером.
 * Обеспечивает защиту от параллельных гонок PUT /api/profile и бесшовный fallback в offline.
 */
export class ProfileSync {
  private readonly api: ApiClient;
  private readonly onStatusChange?: (status: SyncStatus, session: AuthSession | null) => void;

  private session: AuthSession | null;
  private status: SyncStatus = 'idle';
  private debounceTimer: number | null = null;
  private pendingProfile: PlayerProfile | null = null;
  private isSyncing = false;

  constructor(api: ApiClient, options: ProfileSyncOptions = {}) {
    this.api = api;
    this.onStatusChange = options.onStatusChange;
    this.session = loadAuthSession();
  }

  public getSession(): AuthSession | null {
    return this.session ? { ...this.session } : null;
  }

  public getStatus(): SyncStatus {
    return this.status;
  }

  public isOnline(): boolean {
    return this.status === 'online' && this.session !== null;
  }

  private setStatus(nextStatus: SyncStatus): void {
    this.status = nextStatus;
    this.onStatusChange?.(this.status, this.getSession());
  }

  /**
   * Автологин по сохранённому token (`GET /api/auth/me`) и гидратация PlayerProfile из БД.
   * При сетевой ошибке безопасно переводит клиент в offline без блокировки игры.
   */
  public async bootstrapAuthAndProfile(): Promise<BootstrapAuthResult> {
    const stored = loadAuthSession();
    this.session = stored;

    if (!stored) {
      this.setStatus('offline');
      return {
        status: 'needs_auth',
        session: null,
        profile: null,
        rank: null,
      };
    }

    this.setStatus('syncing');

    try {
      const me = await this.api.getMe(stored.token);
      const updatedSession: AuthSession = {
        playerId: me.playerId,
        nickname: me.nickname,
        token: stored.token,
      };
      this.session = updatedSession;
      saveAuthSession(updatedSession);

      const validatedProfile = validateProfileData(me.profile);
      if (validatedProfile) {
        saveProfile(validatedProfile);
      }

      this.setStatus('online');
      return {
        status: 'online',
        session: updatedSession,
        profile: validatedProfile,
        rank: Number.isFinite(me.rank) ? me.rank : null,
      };
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        clearAuthSession();
        this.session = null;
        this.setStatus('offline');
        return {
          status: 'needs_auth',
          session: null,
          profile: null,
          rank: null,
        };
      }

      // Сетевая ошибка или временная недоступность БД — оставляем токен и работаем локально
      this.setStatus('offline');
      return {
        status: 'offline',
        session: stored,
        profile: null,
        rank: null,
      };
    }
  }

  /**
   * Регистрирует новый никнейм (`POST /api/auth/register`) с переносом существующего локального профиля.
   */
  public async registerNickname(
    nickname: string,
    localProfile?: PlayerProfile,
  ): Promise<RegisterNicknameResult> {
    const res = await this.api.register(nickname, localProfile);
    const session: AuthSession = {
      playerId: res.playerId,
      nickname: res.nickname,
      token: res.token,
    };

    this.session = session;
    saveAuthSession(session);

    const validatedProfile =
      validateProfileData(res.profile) ??
      (localProfile ? validateProfileData(localProfile) : null) ??
      createDefaultProfile();
    saveProfile(validatedProfile);

    this.setStatus('online');
    return {
      session,
      profile: validatedProfile,
    };
  }

  /**
   * Планирует фоновую отправку `PUT /api/profile` с debounce (по умолчанию 400 мс).
   */
  public scheduleProfileSync(profile: PlayerProfile, debounceMs = DEFAULT_DEBOUNCE_MS): void {
    if (!this.session) {
      return;
    }

    this.pendingProfile = cloneProfile(profile);

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.flushPendingSync();
    }, Math.max(0, debounceMs));
  }

  /**
   * Немедленно отправляет профиль на сервер (`PUT /api/profile`), сбрасывая отложенный таймер.
   * Ошибки не пробрасываются наружу — статус переводится в `offline`.
   */
  public async syncProfileNow(profile: PlayerProfile): Promise<boolean> {
    if (!this.session) {
      return false;
    }

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.pendingProfile = cloneProfile(profile);
    return this.flushPendingSync();
  }

  /**
   * Сериализует фоновые запросы `PUT /api/profile`: если во время отправки пришло
   * новое изменение, после завершения текущего запроса отправляется самая свежая копия.
   */
  private async flushPendingSync(): Promise<boolean> {
    if (this.isSyncing) {
      return false;
    }

    let lastOk = false;

    while (this.pendingProfile !== null && this.session !== null) {
      const profileToSend = this.pendingProfile;
      const activeSession = this.session;
      this.pendingProfile = null;
      this.isSyncing = true;

      try {
        await this.api.updateProfile(activeSession.token, profileToSend);
        lastOk = true;
        if (this.status !== 'online') {
          this.setStatus('online');
        }
      } catch (error: unknown) {
        lastOk = false;
        if (error instanceof ApiError && error.status === 401) {
          clearAuthSession();
          this.session = null;
          this.pendingProfile = null;
        }
        this.setStatus('offline');
        break;
      } finally {
        this.isSyncing = false;
      }
    }

    return lastOk;
  }

  public destroy(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingProfile = null;
  }
}
