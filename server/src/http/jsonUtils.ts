import type { IncomingMessage, ServerResponse } from 'node:http';
import { isValidToken } from '../validation/profileValidation.ts';

export const MAX_JSON_BODY_BYTES = 32 * 1024; // 32 KB

export class PayloadTooLargeError extends Error {
  constructor(message = 'Request body exceeds 32 KB limit') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

export class InvalidJsonError extends Error {
  constructor(message = 'Malformed JSON body') {
    super(message);
    this.name = 'InvalidJsonError';
  }
}

/**
 * Безопасно читает JSON-тело HTTP-запроса с жёстким лимитом размера (по умолчанию 32 KB).
 */
export function readJsonBody(
  req: IncomingMessage,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        req.resume();
        fail(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      if (totalBytes === 0) {
        resolve({});
        return;
      }
      try {
        const rawText = Buffer.concat(chunks).toString('utf8').trim();
        if (rawText.length === 0) {
          resolve({});
          return;
        }
        const parsed: unknown = JSON.parse(rawText);
        resolve(parsed);
      } catch {
        reject(new InvalidJsonError());
      }
    });

    req.on('error', (err) => {
      fail(err);
    });
  });
}

/**
 * Отправляет JSON-ответ с явным Content-Length и UTF-8 кодировкой.
 */
export function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded) {
    return;
  }
  const body = JSON.stringify(payload);
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    'Cache-Control': 'no-store',
    ...(extraHeaders ?? {}),
  };
  res.writeHead(statusCode, headers);
  res.end(body);
}

/**
 * Извлекает и проверяет токен из заголовка Authorization: Bearer <64-hex-token>.
 */
export function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) {
    return null;
  }
  const token = match[1];
  return isValidToken(token) ? token.toLowerCase() : null;
}
