import { getConnInfo } from "@hono/node-server/conninfo";
import {
  extractSessionToken,
  isAllowedSuiteOrigin,
  verifySessionToken,
  type SessionJwtConfig,
  type SessionPayload,
  type UserRole,
} from "@suite/auth-core";
import { bodyLimit } from "hono/body-limit";
import type { Context, MiddlewareHandler } from "hono";

const DEFAULT_METHODS = "GET, POST, PATCH, DELETE, OPTIONS";
const DEFAULT_BODY_LIMIT_BYTES = 16 * 1024;
const RATE_LIMIT_PRUNE_THRESHOLD = 1024;
const RATE_LIMIT_MAX_KEYS = 10_000;

const WRITE_METHODS: Record<string, true> = {
  POST: true,
  PUT: true,
  PATCH: true,
  DELETE: true,
};

export interface SuiteHttpOptions {
  authConfig: SessionJwtConfig;
  methods?: string;
  secure?: boolean;
}

function applySecurityHeaders(c: Context, secure: boolean): void {
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("Cross-Origin-Resource-Policy", "same-site");
  c.header("Content-Security-Policy", "frame-ancestors 'none'");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (secure) {
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

/**
 * Shared cross-suite CORS, CSRF-origin, and response-hardening middleware.
 *
 * Writes are only accepted from a trusted suite `Origin`, or without an `Origin` header when the
 * caller authenticates with `Authorization: Bearer ...` (non-browser clients). Cookie-authenticated
 * browser writes always carry `Origin`, so a missing one is rejected as a CSRF risk.
 */
export function suiteHttp(options: SuiteHttpOptions): MiddlewareHandler {
  const methods = options.methods ?? DEFAULT_METHODS;
  const secure = options.secure ?? false;

  return async function suiteHttpMiddleware(c, next) {
    applySecurityHeaders(c, secure);

    const origin = c.req.header("origin");
    const allowedOrigin = origin && isAllowedSuiteOrigin(origin, options.authConfig) ? origin : null;

    if (allowedOrigin) {
      c.header("Access-Control-Allow-Origin", allowedOrigin);
      c.header("Access-Control-Allow-Credentials", "true");
      c.header("Access-Control-Allow-Methods", methods);
      c.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
      c.header("Vary", "Origin");
    }

    if (c.req.method === "OPTIONS") {
      return c.body(null, allowedOrigin ? 204 : 403);
    }

    if (WRITE_METHODS[c.req.method] === true) {
      if (origin && !allowedOrigin) {
        return c.json({ error: "Origin not allowed." }, 403);
      }
      if (!origin) {
        const authorization = c.req.header("authorization") ?? "";
        if (!authorization.toLowerCase().startsWith("bearer ")) {
          return c.json({ error: "Origin required for cookie-authenticated writes." }, 403);
        }
      }
    }

    await next();
  };
}

/** Rejects request bodies larger than `maxBytes` with a JSON 413 response. */
export function requestBodyLimit(maxBytes: number = DEFAULT_BODY_LIMIT_BYTES): MiddlewareHandler {
  return bodyLimit({
    maxSize: maxBytes,
    onError: (c) => c.json({ error: "Request body too large." }, 413),
  });
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface WindowRateLimiter {
  consume(key: string): RateLimitDecision;
}

export interface WindowRateLimiterOptions {
  windowMs: number;
  max: number;
  now?: () => number;
}

interface RateLimitWindow {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window in-process rate limiter.
 *
 * Memory is bounded: expired entries are pruned past a threshold and the map never grows beyond
 * `RATE_LIMIT_MAX_KEYS` (oldest insertion is evicted first).
 */
export function createWindowRateLimiter(options: WindowRateLimiterOptions): WindowRateLimiter {
  const now = options.now ?? Date.now;
  const windowMs = Math.max(1, Math.floor(options.windowMs));
  const max = Math.max(1, Math.floor(options.max));
  const windows = new Map<string, RateLimitWindow>();

  function pruneExpired(currentTime: number): void {
    for (const [key, window] of windows) {
      if (window.resetAt <= currentTime) {
        windows.delete(key);
      }
    }
  }

  return {
    consume(key: string): RateLimitDecision {
      const currentTime = now();
      if (windows.size > RATE_LIMIT_PRUNE_THRESHOLD) {
        pruneExpired(currentTime);
      }

      const existing = windows.get(key);
      if (!existing || existing.resetAt <= currentTime) {
        if (!existing && windows.size >= RATE_LIMIT_MAX_KEYS) {
          const oldestKey = windows.keys().next().value;
          if (oldestKey !== undefined) {
            windows.delete(oldestKey);
          }
        }
        windows.set(key, { count: 1, resetAt: currentTime + windowMs });
        return { allowed: true, retryAfterSeconds: Math.ceil(windowMs / 1000) };
      }

      existing.count += 1;
      if (existing.count > max) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - currentTime) / 1000)),
        };
      }
      return { allowed: true, retryAfterSeconds: Math.ceil((existing.resetAt - currentTime) / 1000) };
    },
  };
}

export function tooManyRequests(c: Context, retryAfterSeconds: number): Response {
  c.header("Retry-After", String(Math.max(1, retryAfterSeconds)));
  return c.json({ error: "Too many requests. Please slow down." }, 429);
}

export function rateLimitMiddleware(
  limiter: WindowRateLimiter,
  key: (c: Context) => string,
): MiddlewareHandler {
  return async function rateLimitHandler(c, next) {
    const decision = limiter.consume(key(c));
    if (!decision.allowed) {
      return tooManyRequests(c, decision.retryAfterSeconds);
    }
    await next();
  };
}

export interface ClientIpOptions {
  trustProxy?: boolean;
}

/**
 * Best-effort client address. `trustProxy` must only be enabled behind a proxy that overwrites
 * `X-Forwarded-For`. Falls back to `"unknown"` when no socket info exists (Hono `app.request`).
 */
export function clientIp(c: Context, options: ClientIpOptions = {}): string {
  if (options.trustProxy) {
    const forwarded = c.req.header("x-forwarded-for");
    const first = forwarded?.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  try {
    const address = getConnInfo(c).remote.address;
    if (address) {
      return address;
    }
  } catch {
    // No socket binding (in-process `app.request` tests).
  }
  return "unknown";
}

export interface SessionUserRow {
  id: string;
  handle: string;
  role: UserRole;
  tokenVersion: number;
}

/**
 * Verifies the session token and re-reads the user from the database so roles/handles and
 * revoked sessions (`tokenVersion`) are authoritative. Returns null when the token is invalid,
 * the user is gone, or the token predates a revocation bump.
 */
export async function resolveSessionUser(
  headers: { authorization?: string | null; cookie?: string | null },
  authConfig: Pick<SessionJwtConfig, "secret" | "issuer" | "audience">,
  findUserById: (userId: string) => Promise<SessionUserRow | null>,
): Promise<SessionPayload | null> {
  const token = extractSessionToken(headers);
  if (!token) {
    return null;
  }

  const verified = await verifySessionToken(token, authConfig);
  if (!verified.valid || !verified.payload) {
    return null;
  }

  const row = await findUserById(verified.payload.sub);
  if (!row) {
    return null;
  }
  if (verified.payload.ver !== row.tokenVersion) {
    return null;
  }

  return {
    ...verified.payload,
    sub: row.id,
    handle: row.handle,
    role: row.role,
  };
}
