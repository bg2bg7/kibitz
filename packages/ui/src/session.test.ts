import { describe, expect, it } from "vitest";
import {
  fetchKibitzSession,
  loginWithKibitzId,
  logoutKibitzSession,
  pullReadOnlyFromService,
} from "./session.js";

const USER = {
  sub: "11111111-1111-4111-8111-111111111111",
  handle: "coach_alice",
  role: "coach",
  programIds: [],
  ver: 0,
  iat: 100,
  exp: 9999999999,
};

const ENV = { VITE_ID_API_URL: "https://id.example.test" };

describe("@suite/ui session client", () => {
  it("maps a server 401 message for login failures", async () => {
    const result = await loginWithKibitzId(
      { handle: "coach_alice", password: "nope" },
      {
        env: ENV,
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: "Invalid handle or password." }), {
            status: 401,
            headers: { "content-type": "application/json" },
          }),
      },
    );
    expect(result).toEqual({ ok: false, error: "Invalid handle or password." });
  });

  it("reports an unreachable service on network failure", async () => {
    const result = await loginWithKibitzId(
      { handle: "coach_alice", password: "secret" },
      {
        env: ENV,
        fetchImpl: async () => {
          throw new Error("offline");
        },
      },
    );
    expect(result).toEqual({ ok: false, error: "Unable to reach Kibitz ID service." });
  });

  it("rejects malformed user bodies", async () => {
    const result = await loginWithKibitzId(
      { handle: "coach_alice", password: "secret" },
      {
        env: ENV,
        fetchImpl: async () =>
          new Response(JSON.stringify({ user: { handle: "coach_alice" } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      },
    );
    expect(result.ok).toBe(false);
  });

  it("accepts a well-formed session user", async () => {
    const result = await fetchKibitzSession({
      env: ENV,
      fetchImpl: async () =>
        new Response(JSON.stringify({ authenticated: true, user: USER }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    expect(result).toEqual({ authenticated: true, user: USER });
  });

  it("posts logout and pulls read-only data with credentials and no body", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith("/auth/logout")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ mode: "read_only_pull", items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    expect(await logoutKibitzSession({ env: ENV, fetchImpl })).toBe(true);
    expect(calls[0]?.url).toBe("https://id.example.test/auth/logout");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.credentials).toBe("include");

    const pull = await pullReadOnlyFromService<{ mode: string }>("hall", "/api/tournaments", {
      env: { VITE_HALL_API_URL: "https://hall.example.test" },
      fetchImpl,
    });
    expect(pull).toEqual({ ok: true, status: 200, data: { mode: "read_only_pull", items: [] } });
    const pullCall = calls[1];
    expect(pullCall?.url).toBe("https://hall.example.test/api/tournaments");
    expect(pullCall?.init?.method).toBe("GET");
    expect(pullCall?.init?.credentials).toBe("include");
    expect(pullCall?.init?.body).toBeUndefined();
  });
});
