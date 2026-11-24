import { resolveAuthConfig, signSessionToken } from "@suite/auth-core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  clientIp,
  createWindowRateLimiter,
  rateLimitMiddleware,
  requestBodyLimit,
  resolveSessionUser,
  suiteHttp,
  type SessionUserRow,
} from "./index.js";

const AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "server-kit-test-secret-with-more-than-32-bytes",
});

function protectedApp(options: { secure?: boolean } = {}) {
  const app = new Hono();
  app.use("*", suiteHttp({ authConfig: AUTH_CONFIG, methods: "GET, POST, OPTIONS", secure: options.secure }));
  app.get("/thing", (c) => c.json({ ok: true }));
  app.post("/thing", (c) => c.json({ ok: true }));
  return app;
}

describe("@suite/server-kit", () => {
  it("echoes trusted origins with credentials and handles preflight", async () => {
    const app = protectedApp();

    const allowed = await app.request("/thing", {
      headers: { origin: "http://localhost:5170" },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("http://localhost:5170");
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");
    expect(allowed.headers.get("vary")).toContain("Origin");

    const preflight = await app.request("/thing", {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5170" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, POST, OPTIONS");

    const evilPreflight = await app.request("/thing", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example.com" },
    });
    expect(evilPreflight.status).toBe(403);
  });

  it("rejects untrusted origins on writes but leaves reads without ACAO", async () => {
    const app = protectedApp();

    const evilWrite = await app.request("/thing", {
      method: "POST",
      headers: { origin: "https://evil.example.com", "content-type": "application/json" },
      body: "{}",
    });
    expect(evilWrite.status).toBe(403);
    expect(await evilWrite.json()).toEqual({ error: "Origin not allowed." });

    const evilRead = await app.request("/thing", {
      headers: { origin: "https://evil.example.com" },
    });
    expect(evilRead.status).toBe(200);
    expect(evilRead.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("enforces CSRF origin rules for cookie writes and allows bearer clients", async () => {
    const app = protectedApp();

    const cookieNoOrigin = await app.request("/thing", {
      method: "POST",
      headers: { cookie: "kibitz_session=abc", "content-type": "application/json" },
      body: "{}",
    });
    expect(cookieNoOrigin.status).toBe(403);
    expect(await cookieNoOrigin.json()).toEqual({
      error: "Origin required for cookie-authenticated writes.",
    });

    const bearerNoOrigin = await app.request("/thing", {
      method: "POST",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      body: "{}",
    });
    expect(bearerNoOrigin.status).toBe(200);

    const allowedOrigin = await app.request("/thing", {
      method: "POST",
      headers: { origin: "http://localhost:5171", cookie: "kibitz_session=abc" },
      body: "{}",
    });
    expect(allowedOrigin.status).toBe(200);
  });

  it("sets hardening headers, adding HSTS only for secure deployments", async () => {
    const plain = await protectedApp().request("/thing");
    expect(plain.headers.get("x-content-type-options")).toBe("nosniff");
    expect(plain.headers.get("x-frame-options")).toBe("DENY");
    expect(plain.headers.get("referrer-policy")).toBe("no-referrer");
    expect(plain.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(plain.headers.get("cross-origin-resource-policy")).toBe("same-site");
    expect(plain.headers.get("permissions-policy")).toContain("geolocation=()");
    expect(plain.headers.get("strict-transport-security")).toBeNull();

    const secure = await protectedApp({ secure: true }).request("/thing");
    expect(secure.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("rejects oversized bodies with a JSON 413", async () => {
    const app = new Hono();
    app.post("/upload", requestBodyLimit(), (c) => c.json({ ok: true }));

    const response = await app.request("/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ blob: "x".repeat(20 * 1024) }),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Request body too large." });
  });

  it("rate limits per key, resets after the window, and isolates keys", () => {
    let clock = 1_000;
    const limiter = createWindowRateLimiter({ windowMs: 60_000, max: 3, now: () => clock });

    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.consume("a").allowed).toBe(true);
    const denied = limiter.consume("a");
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBe(60);

    expect(limiter.consume("b").allowed).toBe(true);

    clock += 60_000;
    expect(limiter.consume("a").allowed).toBe(true);
  });

  it("rate limit middleware returns 429 with Retry-After", async () => {
    const limiter = createWindowRateLimiter({ windowMs: 60_000, max: 1 });
    const app = new Hono();
    app.use("*", rateLimitMiddleware(limiter, (c) => clientIp(c)));
    app.get("/limited", (c) => c.json({ ok: true }));

    expect((await app.request("/limited")).status).toBe(200);
    const denied = await app.request("/limited");
    expect(denied.status).toBe(429);
    expect(denied.headers.get("retry-after")).toBe("60");
  });

  it("resolves DB-authoritative sessions and rejects stale token versions", async () => {
    const row: SessionUserRow = {
      id: "11111111-1111-4111-8111-111111111111",
      handle: "coach_alice",
      role: "coach",
      tokenVersion: 2,
    };
    const { token } = await signSessionToken(
      {
        sub: row.id,
        handle: "stale_handle",
        role: "student",
        programIds: [],
        ver: 2,
      },
      AUTH_CONFIG,
    );

    const session = await resolveSessionUser(
      { cookie: `kibitz_session=${token}` },
      AUTH_CONFIG,
      async () => row,
    );
    expect(session).toMatchObject({
      sub: row.id,
      handle: "coach_alice",
      role: "coach",
      ver: 2,
    });

    expect(await resolveSessionUser({ cookie: `kibitz_session=${token}` }, AUTH_CONFIG, async () => null)).toBeNull();

    const { token: stale } = await signSessionToken(
      { sub: row.id, handle: "coach_alice", role: "coach", programIds: [], ver: 1 },
      AUTH_CONFIG,
    );
    expect(
      await resolveSessionUser({ cookie: `kibitz_session=${stale}` }, AUTH_CONFIG, async () => row),
    ).toBeNull();
  });

  it("reads the first X-Forwarded-For entry only when proxy trust is enabled", async () => {
    const app = new Hono();
    app.get("/ip", (c) =>
      c.json({
        trusted: clientIp(c, { trustProxy: true }),
        untrusted: clientIp(c),
      }),
    );

    const response = await app.request("/ip", {
      headers: { "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" },
    });
    expect(await response.json()).toEqual({ trusted: "203.0.113.7", untrusted: "unknown" });
  });
});
