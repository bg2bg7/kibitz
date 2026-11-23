import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlayerForm } from "./PlayerForm";

describe("PlayerForm", () => {
  it("renders every field label and group option", () => {
    const html = renderToStaticMarkup(
      createElement(PlayerForm, { onSubmit: () => {}, onCancel: () => {} }),
    );
    for (const label of ["Full name", "KibitzID", "Group", "Rating", "Notes"]) {
      expect(html).toContain(label);
    }
    for (const option of ["Pawns", "Knights", "Bishops", "Rooks"]) {
      expect(html).toContain(`>${option}</option>`);
    }
    expect(html).toContain("Unrated");
    expect(html).toContain("Save player");
  });
});
