import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DbDriver = 'mysql' | 'memory';

export interface ServerConfig {
  host: string;
  port: number;
  dbDriver: DbDriver;
  dbHost: string;
  dbPort: number;
  dbUser: string;
  dbPassword: string;
  dbName: string;
  dbAllowPublicKeyRetrieval: boolean;
  allowedOrigin: string;
}

function parsePort(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid ${name}: "${raw}" (expected integer 1..65535)`);
  }
  return parsed;
}

function parseDbDriver(raw: string | undefined): DbDriver {
  const normalized = (raw ?? 'mysql').trim().toLowerCase();
  if (normalized === 'mysql' || normalized === 'memory') {
    return normalized;
  }
  throw new Error(`Invalid DB_DRIVER: "${raw}" (expected "mysql" or "memory")`);
}

/**
 * Загружает переменные окружения из server/.env (не перезаписывая уже заданные process.env)
 * и валидирует конфигурацию сервера.
 */
export function loadServerConfig(): ServerConfig {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  // Ищем .env в корне папки /server/ (работает как из src/, так и из dist/)
  dotenv.config({ path: resolve(currentDir, '../.env') });

  const host = (process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  const port = parsePort(process.env.PORT, 3001, 'PORT');
  const dbDriver = parseDbDriver(process.env.DB_DRIVER);

  const dbHost = (process.env.DB_HOST ?? '').trim();
  const dbPort = parsePort(process.env.DB_PORT, 3306, 'DB_PORT');
  const dbUser = (process.env.DB_USER ?? '').trim();
  const dbPassword = process.env.DB_PASSWORD ?? '';
  const dbName = (process.env.DB_NAME ?? '').trim();
  const isLoopbackDb = dbHost === '127.0.0.1' || dbHost === 'localhost';
  const rawPublicKeyFlag = process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL?.trim().toLowerCase();
  const dbAllowPublicKeyRetrieval =
    rawPublicKeyFlag === undefined
      ? isLoopbackDb
      : rawPublicKeyFlag === 'true' || rawPublicKeyFlag === '1';
  const allowedOrigin = (process.env.ALLOWED_ORIGIN ?? '*').trim() || '*';

  if (dbDriver === 'mysql') {
    const missing: string[] = [];
    if (!dbHost) missing.push('DB_HOST');
    if (!dbUser) missing.push('DB_USER');
    if (!dbName) missing.push('DB_NAME');
    if (missing.length > 0) {
      throw new Error(
        `Missing required MySQL environment variables: ${missing.join(', ')}. ` +
          'Configure server/.env or set DB_DRIVER=memory for local offline development.',
      );
    }
    if (dbPassword.length === 0) {
      console.warn(
        '[config] Warning: DB_PASSWORD is empty. Acceptable only for local development.',
      );
    }
  }

  return {
    host,
    port,
    dbDriver,
    dbHost,
    dbPort,
    dbUser,
    dbPassword,
    dbName,
    dbAllowPublicKeyRetrieval,
    allowedOrigin,
  };
}
