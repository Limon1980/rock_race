import type { AuthSession } from '../types/index.ts';

export const AUTH_STORAGE_KEY = 'rrr_web_auth_v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Валидирует произвольные данные сессии авторизации из localStorage.
 * Возвращает null, если структура повреждена или поля невалидны.
 */
export function validateAuthSession(raw: unknown): AuthSession | null {
  if (!isRecord(raw)) {
    return null;
  }

  const playerId = raw.playerId;
  if (typeof playerId !== 'number' || !Number.isInteger(playerId) || playerId <= 0) {
    return null;
  }

  const nickname = typeof raw.nickname === 'string' ? raw.nickname.trim() : '';
  if (nickname.length < 3 || nickname.length > 16) {
    return null;
  }

  const token = typeof raw.token === 'string' ? raw.token.trim() : '';
  if (token.length < 16 || token.length > 128) {
    return null;
  }

  return {
    playerId,
    nickname,
    token,
  };
}

/**
 * Загружает сохранённую AuthSession из localStorage.
 * При отсутствии записи, повреждённом JSON или недоступном localStorage возвращает null.
 */
export function loadAuthSession(): AuthSession | null {
  try {
    const rawText = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!rawText) {
      return null;
    }
    const parsed: unknown = JSON.parse(rawText);
    return validateAuthSession(parsed);
  } catch {
    return null;
  }
}

/**
 * Сохраняет AuthSession в localStorage с защитой от исключений квоты / приватного режима.
 */
export function saveAuthSession(session: AuthSession): boolean {
  try {
    const valid = validateAuthSession(session);
    if (!valid) {
      return false;
    }
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(valid));
    return true;
  } catch {
    return false;
  }
}

/**
 * Очищает сохранённую сессию авторизации в localStorage.
 */
export function clearAuthSession(): void {
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Игнорируем ограничения браузера на доступ к хранилищу
  }
}
