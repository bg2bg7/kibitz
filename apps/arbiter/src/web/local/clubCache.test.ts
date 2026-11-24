import { beforeEach, describe, expect, it } from "vitest";
import type { Club } from "../../shared/arbiter.js";
import {
  clearClubCache,
  isCacheAvailable,
  loadClubCache,
  parseCachedClubs,
  saveClubCache,
} from "./clubCache.js";

const club: Club = {
  id: "club-alpha",
  name: "Alpha",
  coachUserId: "coach-alice-id",
  coachHandle: "coach_alice",
  access: "admin",
  assistants: [{ userId: "coach-amy-id", handle: "coach_amy" }],
  players: [
    {
      id: "player-ada",
      clubId: "club-alpha",
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      group: "KNIGHTS",
      rating: 2100,
    },
  ],
  createdAt: "2026-02-01T00:00:00.000Z",
  updatedAt: "2026-02-02T00:00:00.000Z",
};

describe("clubCache", () => {
  beforeEach(async () => {
    await clearClubCache();
  });

  it("round-trips a club snapshot after clearing", async () => {
    await saveClubCache("viewer-sub", [club]);
    await expect(loadClubCache()).resolves.toEqual({ viewerSub: "viewer-sub", clubs: [club] });
  });

  it("rejects unusable snapshots", () => {
    expect(parseCachedClubs(null)).toBeNull();
    expect(parseCachedClubs("arbiter-club-cache")).toBeNull();
    expect(parseCachedClubs({ schemaVersion: 2, viewerSub: "x", clubs: [] })).toBeNull();
    expect(parseCachedClubs({ viewerSub: "", clubs: [] })).toBeNull();
    expect(parseCachedClubs({ schemaVersion: 1, viewerSub: "x", clubs: "nope" })).toBeNull();
  });

  it("drops clubs missing identity fields and repairs tolerant player fields", () => {
    const parsed = parseCachedClubs({
      schemaVersion: 1,
      viewerSub: "viewer-sub",
      clubs: [
        { id: "", name: "Dropped", coachUserId: "u", coachHandle: "h", access: "coach" },
        {
          id: "club-kept",
          name: "Kept",
          coachUserId: "u",
          coachHandle: "coach_alice",
          access: "coach",
          players: [
            {
              id: "player-ok",
              fullName: "Ada",
              kibitzId: "ada",
              group: "KNIGHTS",
              rating: 2100,
            },
            { id: "player-wild", fullName: "Grace", group: "DRAGONS", rating: "nope" },
            { id: "player-bad", fullName: "" },
          ],
        },
        { id: "club-no-handle", name: "Missing coach handle", coachUserId: "u", access: "admin" },
        { id: "club-bad-access", name: "Bad access", coachUserId: "u", coachHandle: "h" },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.viewerSub).toBe("viewer-sub");
    expect(parsed?.clubs.map((entry) => entry.id)).toEqual(["club-kept"]);
    expect(parsed?.clubs[0]?.players).toEqual([
      {
        id: "player-ok",
        clubId: "club-kept",
        fullName: "Ada",
        kibitzId: "ada",
        group: "KNIGHTS",
        rating: 2100,
      },
      {
        id: "player-wild",
        clubId: "club-kept",
        fullName: "Grace",
        kibitzId: "",
        group: "PAWNS",
        rating: null,
      },
    ]);
  });

  it("keeps only assistants with a user id and handle", () => {
    const parsed = parseCachedClubs({
      schemaVersion: 1,
      viewerSub: "viewer-sub",
      clubs: [
        {
          ...club,
          assistants: [{ userId: "a", handle: "coach_amy" }, { userId: "b" }, { handle: "c" }],
        },
      ],
    });
    expect(parsed?.clubs[0]?.assistants).toEqual([{ userId: "a", handle: "coach_amy" }]);
  });

  it("reports cache availability for the current runtime", () => {
    expect(isCacheAvailable()).toBe(typeof indexedDB !== "undefined" && indexedDB !== null);
  });
});
