import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAYER_GROUP,
  PLAYER_GROUP_LABELS,
  PLAYER_GROUPS,
  isPlayerGroup,
  parseRatingInput,
  playerDraftFromPlayer,
  type Player,
} from "./arbiter.js";

const ada: Player = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  clubId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  fullName: "Ada Lovelace",
  kibitzId: "ada",
  group: "KNIGHTS",
  rating: 2100,
};

describe("arbiter shared domain", () => {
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

  it("guards the player group union", () => {
    expect(isPlayerGroup("KNIGHTS")).toBe(true);
    expect(isPlayerGroup("DRAGONS")).toBe(false);
    expect(isPlayerGroup(undefined)).toBe(false);
  });

  it("parses rating input tolerantly", () => {
    expect(parseRatingInput("")).toBeNull();
    expect(parseRatingInput("   ")).toBeNull();
    expect(parseRatingInput("2100.4")).toBe(2100);
    expect(parseRatingInput("nope")).toBeNull();
  });

  it("builds a draft with exactly the four stored player fields", () => {
    const draft = playerDraftFromPlayer(ada);
    expect(draft).toEqual({
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      group: "KNIGHTS",
      rating: 2100,
    });
    expect(Object.keys(draft).sort()).toEqual(["fullName", "group", "kibitzId", "rating"]);
  });
});
