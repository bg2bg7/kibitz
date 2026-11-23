import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Player } from "../domain/club";
import { RosterView } from "./RosterView";

const ada: Player = {
  id: "player-ada",
  fullName: "Ada Lovelace",
  kibitzId: "ada",
  group: "KNIGHTS",
  rating: 2100,
  notes: "Club champion",
};

describe("RosterView", () => {
  it("renders the player's details and row actions", () => {
    const html = renderToStaticMarkup(
      createElement(RosterView, { players: [ada], onEdit: () => {}, onDelete: () => {} }),
    );
    expect(html).toContain("Ada Lovelace");
    expect(html).toContain("ada");
    expect(html).toContain("Knights");
    expect(html).toContain("2100");
    expect(html).toContain("Club champion");
    expect(html).toContain("Edit");
    expect(html).toContain("Delete");
  });

  it("renders an empty-roster hint", () => {
    const html = renderToStaticMarkup(
      createElement(RosterView, { players: [], onEdit: () => {}, onDelete: () => {} }),
    );
    expect(html).toContain(
      "No players yet. Add your first player to build this club&#x27;s roster.",
    );
  });
});
