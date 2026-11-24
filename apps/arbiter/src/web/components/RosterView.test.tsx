import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Player } from "../../shared/arbiter.js";
import { RosterView } from "./RosterView.js";

const ada: Player = {
  id: "player-ada",
  clubId: "club-alpha",
  fullName: "Ada Lovelace",
  kibitzId: "ada",
  group: "KNIGHTS",
  rating: 2100,
};

describe("RosterView", () => {
  it("renders the player's details and row actions when callbacks are provided", () => {
    const html = renderToStaticMarkup(
      createElement(RosterView, { players: [ada], onEdit: () => {}, onDelete: () => {} }),
    );
    expect(html).toContain("Ada Lovelace");
    expect(html).toContain("ada");
    expect(html).toContain("Knights");
    expect(html).toContain("2100");
    expect(html).toContain("Edit");
    expect(html).toContain("Delete");
    expect(html).not.toContain("Notes");
  });

  it("renders a read-only roster without edit or delete controls", () => {
    const html = renderToStaticMarkup(createElement(RosterView, { players: [ada] }));
    expect(html).toContain("Ada Lovelace");
    expect(html).not.toContain("Edit");
    expect(html).not.toContain("Delete");
    expect(html).not.toContain(">Actions<");
  });

  it("renders an empty-roster hint", () => {
    const html = renderToStaticMarkup(createElement(RosterView, { players: [] }));
    expect(html).toContain(
      "No players yet. Add your first player to build this club&#x27;s roster.",
    );
  });
});
