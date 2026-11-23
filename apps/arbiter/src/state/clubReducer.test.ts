import { describe, expect, it } from "vitest";
import type { Club, Player } from "../domain/club";
import { EMPTY_ARBITER_STATE, clubReducer, findActiveClub, type ArbiterState } from "./clubReducer";

const alpha: Club = { id: "club-alpha", name: "Alpha", players: [] };
const beta: Club = { id: "club-beta", name: "Beta", players: [] };
const ada: Player = {
  id: "player-ada",
  fullName: "Ada Lovelace",
  kibitzId: "ada",
  group: "KNIGHTS",
  rating: 2100,
  notes: "Club champion",
};

function hydrateBoth(activeClubId: string | null = alpha.id): ArbiterState {
  return clubReducer(EMPTY_ARBITER_STATE, { type: "hydrate", clubs: [alpha, beta], activeClubId });
}

describe("clubReducer", () => {
  it("hydrates clubs and resolves the active club", () => {
    expect(hydrateBoth(beta.id).activeClubId).toBe(beta.id);
    expect(hydrateBoth("club-missing").activeClubId).toBe(alpha.id);
    expect(hydrateBoth(null).activeClubId).toBe(alpha.id);
    expect(clubReducer(EMPTY_ARBITER_STATE, { type: "hydrate", clubs: [], activeClubId: null }))
      .toEqual({ clubs: [], activeClubId: null });
  });

  it("adds, updates, and deletes players on the active club", () => {
    const withPlayer = clubReducer(hydrateBoth(), {
      type: "addPlayer",
      clubId: alpha.id,
      player: ada,
    });
    expect(findActiveClub(withPlayer)?.players).toEqual([ada]);

    const updated = clubReducer(withPlayer, {
      type: "updatePlayer",
      clubId: alpha.id,
      playerId: ada.id,
      draft: { fullName: "Ada L.", kibitzId: "ada", group: "ROOKS", rating: null, notes: "" },
    });
    expect(updated.clubs[0]?.players[0]).toEqual({
      ...ada,
      fullName: "Ada L.",
      group: "ROOKS",
      rating: null,
      notes: "",
    });

    const removed = clubReducer(updated, {
      type: "deletePlayer",
      clubId: alpha.id,
      playerId: ada.id,
    });
    expect(removed.clubs[0]?.players).toEqual([]);
  });

  it("switches the active club without touching club data", () => {
    const state = clubReducer(hydrateBoth(), { type: "selectClub", clubId: beta.id });
    expect(state.activeClubId).toBe(beta.id);
    expect(state.clubs).toEqual([alpha, beta]);
    expect(findActiveClub(state)?.name).toBe("Beta");
  });

  it("appends new clubs and makes them active", () => {
    const gamma: Club = { id: "club-gamma", name: "Gamma", players: [] };
    const state = clubReducer(hydrateBoth(), { type: "addClub", club: gamma });
    expect(state.clubs.map((club) => club.id)).toEqual([alpha.id, beta.id, gamma.id]);
    expect(state.activeClubId).toBe(gamma.id);
  });

  it("renames a club but ignores blank names", () => {
    const renamed = clubReducer(hydrateBoth(), {
      type: "renameClub",
      clubId: beta.id,
      name: "  Riverside  ",
    });
    expect(renamed.clubs[1]?.name).toBe("Riverside");
    expect(
      clubReducer(hydrateBoth(), { type: "renameClub", clubId: beta.id, name: "   " }),
    ).toEqual(hydrateBoth());
  });

  it("re-selects a remaining club when the active club is deleted", () => {
    const deleted = clubReducer(hydrateBoth(), { type: "deleteClub", clubId: alpha.id });
    expect(deleted.clubs.map((club) => club.id)).toEqual([beta.id]);
    expect(deleted.activeClubId).toBe(beta.id);

    const emptied = clubReducer(deleted, { type: "deleteClub", clubId: beta.id });
    expect(emptied).toEqual({ clubs: [], activeClubId: null });
    expect(findActiveClub(emptied)).toBeNull();
  });

  it("returns the original state object for unknown ids", () => {
    const state = hydrateBoth();
    expect(clubReducer(state, { type: "selectClub", clubId: "club-nope" })).toBe(state);
    expect(clubReducer(state, { type: "renameClub", clubId: "club-nope", name: "X" })).toBe(state);
    expect(clubReducer(state, { type: "deleteClub", clubId: "club-nope" })).toBe(state);
    expect(
      clubReducer(state, { type: "addPlayer", clubId: "club-nope", player: ada }),
    ).toBe(state);
    expect(
      clubReducer(state, {
        type: "updatePlayer",
        clubId: alpha.id,
        playerId: "player-nope",
        draft: { fullName: "X", kibitzId: "", group: "PAWNS", rating: null, notes: "" },
      }),
    ).toBe(state);
    expect(
      clubReducer(state, { type: "deletePlayer", clubId: alpha.id, playerId: "player-nope" }),
    ).toBe(state);
  });
});
