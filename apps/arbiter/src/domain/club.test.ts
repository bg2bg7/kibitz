import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAYER_GROUP,
  PLAYER_GROUP_LABELS,
  PLAYER_GROUPS,
  createClub,
  createPlayer,
  isPlayerGroup,
  parseRatingInput,
  playerDraftFromPlayer,
  type PlayerGroup,
} from "./club";

const draft = {
  fullName: "  Ada Lovelace  ",
  kibitzId: " ada ",
  group: "KNIGHTS" as PlayerGroup,
  rating: 2100,
  notes: "  Club champion  ",
};

describe("club domain", () => {
  it("exposes the player group keys and their display labels", () => {
    expect(PLAYER_GROUPS).toEqual(["PAWNS", "KNIGHTS", "BISHOPS", "ROOKS"]);
    expect(PLAYER_GROUPS.map((group) => PLAYER_GROUP_LABELS[group])).toEqual([
      "Pawns",
      "Knights",
      "Bishops",
      "Rooks",
    ]);
    expect(DEFAULT_PLAYER_GROUP).toBe("PAWNS");
  });

  it("falls back to an Untitled Club for a blank name", () => {
    const club = createClub("   ");
    expect(club.name).toBe("Untitled Club");
    expect(club.players).toEqual([]);
    expect(club.id.startsWith("club-")).toBe(true);
  });

  it("trims player fields while preserving group and rating", () => {
    const player = createPlayer(draft);
    expect(player.fullName).toBe("Ada Lovelace");
    expect(player.kibitzId).toBe("ada");
    expect(player.notes).toBe("Club champion");
    expect(player.group).toBe("KNIGHTS");
    expect(player.rating).toBe(2100);
    expect(player.id.startsWith("player-")).toBe(true);
    expect(playerDraftFromPlayer(player)).toEqual({
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      group: "KNIGHTS",
      rating: 2100,
      notes: "Club champion",
    });
  });

  it("parses rating input tolerantly", () => {
    expect(parseRatingInput("")).toBeNull();
    expect(parseRatingInput("   ")).toBeNull();
    expect(parseRatingInput("2100.4")).toBe(2100);
    expect(parseRatingInput("nope")).toBeNull();
  });

  it("guards the player group union", () => {
    expect(isPlayerGroup("KNIGHTS")).toBe(true);
    expect(isPlayerGroup("DRAGONS")).toBe(false);
    expect(isPlayerGroup(undefined)).toBe(false);
  });
});
