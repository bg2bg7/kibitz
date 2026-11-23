import { describe, expect, it } from "vitest";
import type { Club } from "../domain/club";
import { loadArbiterState, parseArbiterState, saveArbiterState } from "./clubStorage";

const club: Club = {
  id: "club-alpha",
  name: "Alpha",
  players: [
    {
      id: "player-ada",
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      group: "KNIGHTS",
      rating: 2100,
      notes: "Club champion",
    },
  ],
};

describe("clubStorage", () => {
  it("round-trips the whole snapshot", async () => {
    await saveArbiterState({ clubs: [club], activeClubId: club.id });
    const loaded = await loadArbiterState();
    expect(loaded).toEqual({ clubs: [club], activeClubId: club.id });
  });

  it("rejects unusable snapshots", () => {
    expect(parseArbiterState(null)).toBeNull();
    expect(parseArbiterState("arbiter-state")).toBeNull();
    expect(parseArbiterState({ schemaVersion: 2, clubs: [] })).toBeNull();
    expect(parseArbiterState({ clubs: [] })).toBeNull();
    expect(parseArbiterState({ schemaVersion: 1, clubs: "nope" })).toBeNull();
  });

  it("keeps valid clubs and repairs tolerant fields", () => {
    const parsed = parseArbiterState({
      schemaVersion: 1,
      activeClubId: "club-missing",
      clubs: [
        { id: "", name: "Dropped" },
        { id: "club-kept", name: "Kept" },
        {
          id: "club-repaired",
          name: "Repaired",
          players: [
            { id: "player-ok", fullName: "Ada", kibitzId: "ada", group: "KNIGHTS", rating: 2100, notes: "n" },
            { id: "player-wild", fullName: "Grace", group: "DRAGONS", rating: "nope" },
            { id: "player-bad", fullName: "" },
          ],
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.clubs.map((entry) => entry.id)).toEqual(["club-kept", "club-repaired"]);
    expect(parsed?.clubs[0]?.players).toEqual([]);
    expect(parsed?.clubs[1]?.players).toEqual([
      { id: "player-ok", fullName: "Ada", kibitzId: "ada", group: "KNIGHTS", rating: 2100, notes: "n" },
      { id: "player-wild", fullName: "Grace", kibitzId: "", group: "PAWNS", rating: null, notes: "" },
    ]);
    expect(parsed?.activeClubId).toBe("club-kept");
  });

  it("treats a valid empty snapshot as empty rather than corrupt", () => {
    expect(parseArbiterState({ schemaVersion: 1, clubs: [], activeClubId: null })).toEqual({
      clubs: [],
      activeClubId: null,
    });
  });
});
