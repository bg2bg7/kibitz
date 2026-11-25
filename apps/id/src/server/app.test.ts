import {
  hashPassword,
  resolveAuthConfig,
  signSessionToken,
  type verifyPassword,
} from "@suite/auth-core";
import type { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { DUMMY_PASSWORD_HASH, createIdApp } from "./app.js";
import { InMemoryIdentityRepository } from "./repository.js";

const ORIGIN = "http://localhost:5170";

function extractCookiePair(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error("Expected Set-Cookie header");
  }
  return setCookieHeader.split(";")[0] ?? "";
}

async function setupTestIdApp(overrides: { passwordVerifier?: typeof verifyPassword } = {}) {
  const repo = new InMemoryIdentityRepository();
  const adminHash = await hashPassword("admin-secret-passphrase", 4);
  repo.seedUser({
    handle: "admin",
    passwordHash: adminHash,
    role: "admin",
  });
  const authConfig = resolveAuthConfig({
    AUTH_JWT_SECRET: "test-secret-with-at-least-thirty-two-bytes-length",
    AUTH_COOKIE_DOMAIN: "localhost",
  });
  const app = createIdApp({
    repository: repo,
    authConfig,
    bcryptCost: 4,
    rateLimits: { enabled: false },
    ...(overrides.passwordVerifier ? { passwordVerifier: overrides.passwordVerifier } : {}),
  });
  return { app, repo, authConfig };
}

function postJson(
  app: Hono,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

async function loginAdmin(app: Hono): Promise<string> {
  const res = await postJson(app, "/auth/login", {
    handle: "admin",
    password: "admin-secret-passphrase",
  });
  return extractCookiePair(res.headers.get("set-cookie"));
}

describe("@suite/id server", () => {
  it("exposes /health with invite-only status", async () => {
    const { app } = await setupTestIdApp();
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      service: "id",
      registrationMode: "invite-only",
    });
  });

  it("supports login, cross-service session cookie, CORS credentials, and logout", async () => {
    const { app } = await setupTestIdApp();

    const anonSession = await app.request("/auth/session");
    expect(anonSession.status).toBe(200);
    expect(await anonSession.json()).toEqual({ authenticated: false, user: null });

    const badLogin = await postJson(app, "/auth/login", {
      handle: "admin",
      password: "wrong-password",
    });
    expect(badLogin.status).toBe(401);

    const loginRes = await postJson(app, "/auth/login", {
      handle: "ADMIN",
      password: "admin-secret-passphrase",
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(loginRes.headers.get("access-control-allow-credentials")).toBe("true");

    const setCookie = loginRes.headers.get("set-cookie");
    expect(setCookie).toContain("kibitz_session=");
    expect(setCookie).toContain("HttpOnly");
    const cookieHeader = extractCookiePair(setCookie);

    // Offline PWA origin (:5175 arbiter) can read session via credentials: include
    const sessionRes = await app.request("/auth/session", {
      headers: {
        cookie: cookieHeader,
        origin: "http://localhost:5175",
      },
    });
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.headers.get("access-control-allow-origin")).toBe("http://localhost:5175");
    const sessionBody = (await sessionRes.json()) as {
      authenticated: boolean;
      user: { handle: string; role: string } | null;
    };
    expect(sessionBody.authenticated).toBe(true);
    expect(sessionBody.user?.handle).toBe("admin");
    expect(sessionBody.user?.role).toBe("admin");

    // Rejects untrusted cross-origin POST
    const evilPost = await app.request("/auth/logout", {
      method: "POST",
      headers: { origin: "https://evil.example.com" },
    });
    expect(evilPost.status).toBe(403);

    const logoutRes = await app.request("/auth/logout", {
      method: "POST",
      headers: { origin: ORIGIN, cookie: cookieHeader },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("enforces invite-only registration, role restrictions, and single-use invite quotas", async () => {
    const { app } = await setupTestIdApp();
    const adminCookie = await loginAdmin(app);

    // Admin issues a single-use coach invite
    const coachInviteRes = await postJson(
      app,
      "/invites",
      { assignedRole: "coach", maxUses: 1 },
      { cookie: adminCookie },
    );
    expect(coachInviteRes.status).toBe(201);
    const { invite: coachInvite } = (await coachInviteRes.json()) as {
      invite: { code: string; assignedRole: string };
    };
    expect(coachInvite.assignedRole).toBe("coach");

    // Registration without valid invite fails
    const badReg = await postJson(app, "/auth/register", {
      inviteCode: "KBZ-FAKE-CODE",
      handle: "coach_alice",
      password: "strong-coach-password",
    });
    expect(badReg.status).toBe(400);

    // Registration with valid invite succeeds and sets session cookie
    const regRes = await postJson(app, "/auth/register", {
      inviteCode: coachInvite.code,
      handle: "coach_alice",
      password: "strong-coach-password",
    });
    expect(regRes.status).toBe(201);
    const coachCookie = extractCookiePair(regRes.headers.get("set-cookie"));

    // Reusing exhausted single-use invite fails
    const reuseRes = await postJson(app, "/auth/register", {
      inviteCode: coachInvite.code,
      handle: "coach_other",
      password: "strong-coach-password",
    });
    expect(reuseRes.status).toBe(400);

    // Coach cannot issue admin invites, but can issue student invites
    const forbiddenInvite = await postJson(
      app,
      "/invites",
      { assignedRole: "admin", maxUses: 1 },
      { cookie: coachCookie },
    );
    expect(forbiddenInvite.status).toBe(403);

    const studentInviteRes = await postJson(
      app,
      "/invites",
      { assignedRole: "student", maxUses: 2 },
      { cookie: coachCookie },
    );
    expect(studentInviteRes.status).toBe(201);
  });

  it("returns strictly identical 202 responses for double-blind /links/intent and activates only on reciprocal match", async () => {
    const { app, repo } = await setupTestIdApp();
    const passHash = await hashPassword("shared-test-passphrase", 4);
    const coach = repo.seedUser({ handle: "coach_alice", passwordHash: passHash, role: "coach" });
    const student = repo.seedUser({
      handle: "student_bob",
      passwordHash: passHash,
      role: "student",
    });

    const coachCookie = extractCookiePair(
      (await postJson(app, "/auth/login", { handle: coach.handle, password: "shared-test-passphrase" }))
        .headers.get("set-cookie"),
    );
    const studentCookie = extractCookiePair(
      (
        await postJson(app, "/auth/login", {
          handle: student.handle,
          password: "shared-test-passphrase",
        })
      ).headers.get("set-cookie"),
    );

    const firstRes = await postJson(
      app,
      "/links/intent",
      { targetHandle: "student_bob" },
      { cookie: coachCookie },
    );
    const missingTargetRes = await postJson(
      app,
      "/links/intent",
      { targetHandle: "nonexistent_user" },
      { cookie: coachCookie },
    );

    // Before reciprocal intent, neither user sees any active links
    const linksBefore = (await (
      await app.request("/links", { headers: { cookie: coachCookie } })
    ).json()) as { links: unknown[] };
    expect(linksBefore.links).toHaveLength(0);

    const reciprocalRes = await postJson(
      app,
      "/links/intent",
      { targetHandle: "COACH_ALICE" },
      { cookie: studentCookie },
    );

    expect(firstRes.status).toBe(202);
    expect(missingTargetRes.status).toBe(202);
    expect(reciprocalRes.status).toBe(202);

    const [firstBody, missingBody, reciprocalBody] = await Promise.all([
      firstRes.json(),
      missingTargetRes.json(),
      reciprocalRes.json(),
    ]);

    expect(firstBody).toEqual(missingBody);
    expect(firstBody).toEqual(reciprocalBody);

    // After reciprocal intent, both users see the active mutual link
    const coachLinks = (await (
      await app.request("/links", { headers: { cookie: coachCookie } })
    ).json()) as { links: Array<{ peerUserId: string; peerHandle: string; relation: string }> };
    expect(coachLinks.links).toHaveLength(1);
    expect(coachLinks.links[0]?.peerHandle).toBe("student_bob");
    expect(coachLinks.links[0]?.relation).toBe("student");

    // Revoking link removes it for both sides
    const revokeRes = await app.request(`/links/${student.id}`, {
      method: "DELETE",
      headers: { cookie: coachCookie, origin: ORIGIN },
    });
    expect(revokeRes.status).toBe(200);

    const studentLinksAfter = (await (
      await app.request("/links", { headers: { cookie: studentCookie } })
    ).json()) as { links: unknown[] };
    expect(studentLinksAfter.links).toHaveLength(0);
  });

  it("rejects and clears stale session cookies whose sub UUID no longer exists in users", async () => {
    const { app, authConfig } = await setupTestIdApp();
    const { token: staleToken } = await signSessionToken(
      {
        sub: "99999999-9999-4999-8999-999999999999",
        handle: "admin",
        role: "admin",
        programIds: [],
      },
      authConfig,
    );

    const sessionRes = await app.request("/auth/session", {
      headers: { cookie: `kibitz_session=${staleToken}` },
    });
    expect(sessionRes.status).toBe(200);
    expect(await sessionRes.json()).toEqual({ authenticated: false, user: null });
    expect(sessionRes.headers.get("set-cookie")).toContain("kibitz_session=");
    expect(sessionRes.headers.get("set-cookie")).toContain("Max-Age=0");

    const invitesRes = await app.request("/invites", {
      headers: { cookie: `kibitz_session=${staleToken}` },
    });
    expect(invitesRes.status).toBe(401);
    expect(invitesRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects an oversized login body with 413", async () => {
    const { app } = await setupTestIdApp();
    const res = await app.request("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ handle: "admin", password: "x".repeat(20 * 1024) }),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Request body too large." });
  });

  it("rate limits repeated logins for one handle with Retry-After", async () => {
    const repo = new InMemoryIdentityRepository();
    const adminHash = await hashPassword("admin-secret-passphrase", 4);
    repo.seedUser({ handle: "admin", passwordHash: adminHash, role: "admin" });
    const authConfig = resolveAuthConfig({
      AUTH_JWT_SECRET: "test-secret-with-at-least-thirty-two-bytes-length",
    });
    let clock = 1_700_000_000_000;
    const app = createIdApp({
      repository: repo,
      authConfig,
      bcryptCost: 4,
      rateLimits: { enabled: true, now: () => clock },
      trustProxy: true,
    });

    const attempt = (ip: string) =>
      postJson(app, "/auth/login", { handle: "admin", password: "admin-secret-passphrase" }, {
        "x-forwarded-for": ip,
      });

    for (let i = 0; i < 10; i++) {
      const res = await attempt("203.0.113.9");
      expect(res.status).toBe(200);
      clock += 1000;
    }
    const limited = await attempt("203.0.113.9");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();

    // A different client IP is unaffected.
    clock += 1000;
    expect((await attempt("203.0.113.10")).status).toBe(200);
  });

  it("returns the same 401 for unknown handles and wrong passwords, always running bcrypt", async () => {
    const verifier = vi.fn(async () => false);
    const { app } = await setupTestIdApp({ passwordVerifier: verifier });

    const unknown = await postJson(app, "/auth/login", {
      handle: "nobody",
      password: "whatever-password",
    });
    expect(unknown.status).toBe(401);
    expect(verifier).toHaveBeenCalledWith("whatever-password", DUMMY_PASSWORD_HASH);

    verifier.mockClear();
    const wrong = await postJson(app, "/auth/login", {
      handle: "admin",
      password: "wrong-password",
    });
    expect(wrong.status).toBe(401);
    const usedHash = verifier.mock.calls[0]?.[1];
    expect(usedHash).not.toBe(DUMMY_PASSWORD_HASH);
  });

  it("restricts coach invite creation to programs they belong to", async () => {
    const { app, repo } = await setupTestIdApp();
    const programId = "44444444-4444-4444-8444-444444444444";
    const foreignProgramId = "55555555-5555-4555-8555-555555555555";
    const unknownProgramId = "66666666-6666-4666-8666-666666666666";
    repo.seedProgram(programId);
    repo.seedProgram(foreignProgramId);

    const passHash = await hashPassword("coach-test-passphrase", 4);
    repo.seedUser({
      handle: "coach_alice",
      passwordHash: passHash,
      role: "coach",
      programIds: [programId],
    });

    const coachCookie = extractCookiePair(
      (await postJson(app, "/auth/login", { handle: "coach_alice", password: "coach-test-passphrase" }))
        .headers.get("set-cookie"),
    );

    const ownProgram = await postJson(
      app,
      "/invites",
      { assignedRole: "student", maxUses: 1, programId },
      { cookie: coachCookie },
    );
    expect(ownProgram.status).toBe(201);

    const foreignProgram = await postJson(
      app,
      "/invites",
      { assignedRole: "student", maxUses: 1, programId: foreignProgramId },
      { cookie: coachCookie },
    );
    expect(foreignProgram.status).toBe(403);
    expect(await foreignProgram.json()).toEqual({
      error: "Only admins can issue invites for programs they do not belong to.",
    });

    const unknownProgram = await postJson(
      app,
      "/invites",
      { assignedRole: "student", maxUses: 1, programId: unknownProgramId },
      { cookie: coachCookie },
    );
    expect(unknownProgram.status).toBe(403);
    expect(await unknownProgram.json()).toEqual({
      error: "Only admins can issue invites for programs they do not belong to.",
    });

    const adminCookie = await loginAdmin(app);
    const adminUnknownProgram = await postJson(
      app,
      "/invites",
      { assignedRole: "student", maxUses: 1, programId: unknownProgramId },
      { cookie: adminCookie },
    );
    expect(adminUnknownProgram.status).toBe(400);
    expect(await adminUnknownProgram.json()).toEqual({ error: "Unknown program." });
    const adminInvite = await postJson(
      app,
      "/invites",
      { assignedRole: "student", maxUses: 1, programId: foreignProgramId },
      { cookie: adminCookie },
    );
    expect(adminInvite.status).toBe(201);
  });

  it("rejects expired invites and scopes coach invite listings to their own codes", async () => {
    const { app, repo } = await setupTestIdApp();
    const passHash = await hashPassword("coach-test-passphrase", 4);
    const coach = repo.seedUser({
      handle: "coach_alice",
      passwordHash: passHash,
      role: "coach",
    });
    const adminCookie = await loginAdmin(app);

    const expired = await repo.createInvite({
      createdByUserId: coach.id,
      assignedRole: "student",
      maxUses: 1,
      expiresAt: new Date(Date.now() - 60_000),
    });
    const expiredRes = await postJson(app, "/auth/register", {
      inviteCode: expired.code,
      handle: "student_expired",
      password: "student-test-password",
    });
    expect(expiredRes.status).toBe(400);
    expect(await expiredRes.json()).toEqual({ error: "This invite code has expired." });

    await repo.createInvite({
      createdByUserId: coach.id,
      assignedRole: "student",
      maxUses: 1,
    });
    const coachCookie = extractCookiePair(
      (await postJson(app, "/auth/login", { handle: "coach_alice", password: "coach-test-passphrase" }))
        .headers.get("set-cookie"),
    );

    // Admin-created invite must not appear in the coach's listing.
    await postJson(
      app,
      "/invites",
      { assignedRole: "coach", maxUses: 1 },
      { cookie: adminCookie },
    );

    const coachInvites = (await (
      await app.request("/invites", { headers: { cookie: coachCookie } })
    ).json()) as { invites: Array<{ createdByUserId: string }> };
    expect(coachInvites.invites.length).toBeGreaterThan(0);
    expect(coachInvites.invites.every((invite) => invite.createdByUserId === coach.id)).toBe(true);

    const adminInvites = (await (
      await app.request("/invites", { headers: { cookie: adminCookie } })
    ).json()) as { invites: Array<{ createdByUserId: string }> };
    expect(adminInvites.invites.some((invite) => invite.createdByUserId === coach.id)).toBe(true);
    expect(adminInvites.invites.some((invite) => invite.createdByUserId !== coach.id)).toBe(true);
  });

  it("revokes sessions on logout by bumping tokenVersion", async () => {
    const { app, repo } = await setupTestIdApp();
    const adminCookie = await loginAdmin(app);
    const admin = await repo.findUserByHandle("admin");

    const logout = await postJson(app, "/auth/logout", {}, { cookie: adminCookie });
    expect(logout.status).toBe(200);
    expect(await repo.findUserById(admin?.id ?? "")).toMatchObject({ tokenVersion: 1 });

    const sessionRes = await app.request("/auth/session", {
      headers: { cookie: adminCookie },
    });
    expect(await sessionRes.json()).toEqual({ authenticated: false, user: null });
    expect(sessionRes.headers.get("set-cookie")).toContain("Max-Age=0");

    const invitesRes = await app.request("/invites", { headers: { cookie: adminCookie } });
    expect(invitesRes.status).toBe(401);
    expect(invitesRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects cookie-authenticated writes without Origin but allows Bearer callers", async () => {
    const { app, authConfig, repo } = await setupTestIdApp();
    const admin = await repo.findUserByHandle("admin");
    const adminCookie = await loginAdmin(app);

    const noOrigin = await app.request("/invites", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ assignedRole: "student", maxUses: 1 }),
    });
    expect(noOrigin.status).toBe(403);
    expect(await noOrigin.json()).toEqual({
      error: "Origin required for cookie-authenticated writes.",
    });

    const { token } = await signSessionToken(
      {
        sub: admin?.id ?? "",
        handle: "admin",
        role: "admin",
        programIds: [],
        ver: admin?.tokenVersion ?? 0,
      },
      authConfig,
    );
    const bearer = await app.request("/invites", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ assignedRole: "student", maxUses: 1 }),
    });
    expect(bearer.status).toBe(201);
  });

  it("does not leak existing handles when registering with an invalid invite code and validates link UUIDs", async () => {
    const { app } = await setupTestIdApp();

    const probeExisting = await postJson(app, "/auth/register", {
      inviteCode: "KBZ-BOGUS-CODE",
      handle: "admin",
      password: "a-valid-long-password",
    });
    expect(probeExisting.status).toBe(400);
    expect(await probeExisting.json()).toEqual({ error: "Invalid invite code." });

    const adminCookie = await loginAdmin(app);
    const badPeer = await app.request("/links/not-a-uuid", {
      method: "DELETE",
      headers: { cookie: adminCookie, origin: ORIGIN },
    });
    expect(badPeer.status).toBe(400);
  });
});
