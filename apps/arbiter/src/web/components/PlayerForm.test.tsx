import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlayerForm } from "./PlayerForm.js";

describe("PlayerForm", () => {
  it("renders exactly the four player fields and group options", () => {
    const html = renderToStaticMarkup(
      createElement(PlayerForm, { onSubmit: async () => {}, onCancel: () => {} }),
    );
    for (const label of ["Full name", "KibitzID", "Group", "Rating"]) {
      expect(html).toContain(label);
    }
    for (const option of ["Pawns", "Knights", "Bishops", "Rooks"]) {
      expect(html).toContain(`>${option}</option>`);
    }
    expect(html).toContain("Unrated");
    expect(html).toContain("Save player");
    expect(html).not.toContain("Notes");
  });

  it("offers the update label when editing an existing player", () => {
    const html = renderToStaticMarkup(
      createElement(PlayerForm, {
        initialPlayer: {
          id: "player-ada",
          clubId: "club-alpha",
          fullName: "Ada Lovelace",
          kibitzId: "ada",
          group: "KNIGHTS",
          rating: 2100,
        },
        onSubmit: async () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toContain("Save changes");
    expect(html).toContain('value="Ada Lovelace"');
  });
});
