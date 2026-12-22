import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServerConfig } from '../config.ts';
import { NicknameTakenError, type PlayerRepository } from '../db/repository.ts';
import {
  createDefaultServerProfile,
  sanitizePlayerProfile,
  validateNickname,
} from '../validation/profileValidation.ts';
import {
  InvalidJsonError,
  PayloadTooLargeError,
  extractBearerToken,
  readJsonBody,
  sendJson,
} from './jsonUtils.ts';
import { RateLimiter, getClientIp } from './rateLimit.ts';

export interface HttpRouterDeps {
  config: ServerConfig;
  repo: PlayerRepository;
  rateLimiter: RateLimiter;
  getActiveRoomsCount?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildCorsHeaders(allowedOrigin: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
  if (allowedOrigin !== '*') {
    headers.Vary = 'Origin';
  }
  return headers;
}

/**
 * Создаёт HTTP-обработчик для всех REST-эндпоинтов /api/*.
 */
export function createHttpRouter(
  deps: HttpRouterDeps,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { config, repo, rateLimiter } = deps;
  const getActiveRoomsCount = deps.getActiveRoomsCount ?? (() => 0);
  const corsHeaders = buildCorsHeaders(config.allowedOrigin);

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();

    // Preflight CORS
    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    // Проверка rate limit по IP (60 req/min)
    const clientIp = getClientIp(req);
    const rateCheck = rateLimiter.check(clientIp);
    if (!rateCheck.allowed) {
      sendJson(
        res,
        429,
        { error: 'RATE_LIMITED', message: 'Too many requests, try again later' },
        { ...corsHeaders, 'Retry-After': String(rateCheck.retryAfterSec) },
      );
      return;
    }

    let pathname = '/';
    let searchParams: URLSearchParams;
    try {
      const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
      pathname = parsedUrl.pathname;
      searchParams = parsedUrl.searchParams;
    } catch {
      sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Invalid request URL' }, corsHeaders);
      return;
    }

    try {
      // 1. GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        const dbOk = await repo.ping();
        const payload = {
          ok: dbOk,
          db: config.dbDriver,
          rooms: getActiveRoomsCount(),
          uptimeSec: Math.floor(process.uptime()),
        };
        sendJson(res, dbOk ? 200 : 503, payload, corsHeaders);
        return;
      }

      // 2. POST /api/auth/register
      if (method === 'POST' && pathname === '/api/auth/register') {
        const rawBody = await readJsonBody(req);
        const body = isRecord(rawBody) ? rawBody : {};

        const nickCheck = validateNickname(body.nickname);
        if (!nickCheck.ok) {
          sendJson(
            res,
            400,
            { error: 'INVALID_NICKNAME', message: nickCheck.message },
            corsHeaders,
          );
          return;
        }

        const sanitizedInitial =
          body.initialProfile !== undefined
            ? sanitizePlayerProfile(body.initialProfile)
            : null;
        const initialProfile = sanitizedInitial ?? createDefaultServerProfile();
        const token = randomBytes(32).toString('hex');

        try {
          const created = await repo.createPlayer(nickCheck.nickname, token, initialProfile);
          sendJson(
            res,
            201,
            {
              playerId: created.id,
              nickname: created.nickname,
              token: created.token,
              profile: created.profile,
            },
            corsHeaders,
          );
        } catch (err: unknown) {
          if (err instanceof NicknameTakenError) {
            sendJson(
              res,
              409,
              { error: 'NICKNAME_TAKEN', message: err.message },
              corsHeaders,
            );
            return;
          }
          throw err;
        }
        return;
      }

      // 3. GET /api/auth/me
      if (method === 'GET' && pathname === '/api/auth/me') {
        const token = extractBearerToken(req);
        if (!token) {
          sendJson(
            res,
            401,
            { error: 'UNAUTHORIZED', message: 'Invalid or missing token' },
            corsHeaders,
          );
          return;
        }

        const player = await repo.findByToken(token);
        if (!player) {
          sendJson(
            res,
            401,
            { error: 'UNAUTHORIZED', message: 'Invalid or missing token' },
            corsHeaders,
          );
          return;
        }

        const rank = (await repo.getPlayerRank(player.id)) ?? 1;
        sendJson(
          res,
          200,
          {
            playerId: player.id,
            nickname: player.nickname,
            profile: player.profile,
            rank,
          },
          corsHeaders,
        );
        return;
      }

      // 4. PUT /api/profile
      if (method === 'PUT' && pathname === '/api/profile') {
        const token = extractBearerToken(req);
        if (!token) {
          sendJson(
            res,
            401,
            { error: 'UNAUTHORIZED', message: 'Invalid or missing token' },
            corsHeaders,
          );
          return;
        }

        const player = await repo.findByToken(token);
        if (!player) {
          sendJson(
            res,
            401,
            { error: 'UNAUTHORIZED', message: 'Invalid or missing token' },
            corsHeaders,
          );
          return;
        }

        const rawBody = await readJsonBody(req);
        const body = isRecord(rawBody) ? rawBody : {};
        const sanitized = sanitizePlayerProfile(body.profile);
        if (!sanitized) {
          sendJson(
            res,
            400,
            { error: 'INVALID_PROFILE', message: 'Invalid profile payload' },
            corsHeaders,
          );
          return;
        }

        const updated = await repo.updateProfile(player.id, sanitized);
        if (!updated) {
          sendJson(
            res,
            401,
            { error: 'UNAUTHORIZED', message: 'Player not found' },
            corsHeaders,
          );
          return;
        }

        sendJson(
          res,
          200,
          {
            ok: true,
            profile: updated.profile,
            updatedAt: updated.updatedAt,
          },
          corsHeaders,
        );
        return;
      }

      // 5. GET /api/leaderboard
      if (method === 'GET' && pathname === '/api/leaderboard') {
        const limitRaw = searchParams.get('limit');
        const parsedLimit = limitRaw !== null ? Number(limitRaw) : 20;
        const limit = Number.isFinite(parsedLimit)
          ? Math.max(1, Math.min(50, Math.floor(parsedLimit)))
          : 20;

        let currentPlayerId: number | undefined;
        const token = extractBearerToken(req);
        if (token) {
          const player = await repo.findByToken(token);
          if (player) {
            currentPlayerId = player.id;
          }
        }

        const leaderboard = await repo.getLeaderboard(limit, currentPlayerId);
        sendJson(res, 200, leaderboard, corsHeaders);
        return;
      }

      // Неизвестный маршрут
      sendJson(res, 404, { error: 'NOT_FOUND', message: 'Route not found' }, corsHeaders);
    } catch (err: unknown) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(
          res,
          413,
          { error: 'PAYLOAD_TOO_LARGE', message: err.message },
          corsHeaders,
        );
        return;
      }
      if (err instanceof InvalidJsonError) {
        sendJson(res, 400, { error: 'INVALID_JSON', message: err.message }, corsHeaders);
        return;
      }

      console.error('[http] Unhandled error:', err);
      sendJson(
        res,
        500,
        { error: 'INTERNAL_ERROR', message: 'Internal server error' },
        corsHeaders,
      );
    }
  };
}
