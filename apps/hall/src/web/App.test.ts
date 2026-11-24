import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KibitzSessionUser } from "@suite/ui";
import { App } from "./App";
import { HallGameView } from "./components/HallGame";
import { createInitialHallState, hallReducer, type HallState } from "./game";

const USER: KibitzSessionUser = {
  sub: "11111111-1111-4111-8111-111111111111",
  handle: "coach_alice",
  role: "coach",
  programIds: [],
  ver: 0,
  iat: 1_700_000_000,
  exp: 1_900_000_000,
};

function renderGame(state: HallState, phase: "none" | "opening" | "postgame"): string {
  return renderToStaticMarkup(
    createElement(HallGameView, {
      user: USER,
      state,
      phase,
      onMove: () => {},
      onStart: () => {},
      onResign: () => {},
      onPhrase: () => {},
    }),
  );
}

describe("@suite/hall web", () => {
  it("gates the board behind a Kibitz ID session when signed out", () => {
    const html = renderToStaticMarkup(createElement(App, { initialSessionUser: null }));
    expect(html).toContain("Sign in to enter Hall");
    expect(html).toContain("Kibitz ID");
    expect(html).toContain('href="http://localhost:5170"');
    expect(html).not.toContain('data-testid="chess-board"');
  });

  it("renders the bot practice board for a signed-in player", () => {
    const html = renderToStaticMarkup(createElement(App, { initialSessionUser: USER }));
    expect(html).toContain("@coach_alice");
    expect(html).toContain("Random Mover");
    expect(html).toContain("Challenge random bot");
    expect(html).toContain("5:00");
    expect(html).toContain("Canned phrases");
    expect(html).toContain('data-testid="chess-board"');
    expect(html).not.toContain("<textarea");
  });

  it("shows only opening phrases during the first 20 seconds", () => {
    const playing = hallReducer(createInitialHallState(), { type: "start", now: 1000 });
    const html = renderGame(playing, "opening");
    expect(html).toContain("Good luck!");
    expect(html).toContain("Take your time.");
    expect(html).not.toContain("Good game!");
    expect(html).not.toContain("Rematch?");
  });

  it("shows only postgame phrases after the game ends", () => {
    const over = hallReducer(
      hallReducer(createInitialHallState(), { type: "start", now: 1000 }),
      { type: "resign", now: 2000 },
    );
    const html = renderGame(over, "postgame");
    expect(html).toContain("You lose — resignation.");
    expect(html).toContain("Good game!");
    expect(html).toContain("Rematch?");
    expect(html).not.toContain("Good luck!");
  });

  it("offers no free-text input in the game view", () => {
    const playing = hallReducer(createInitialHallState(), { type: "start", now: 1000 });
    const html = renderGame(playing, "opening");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<input");
    expect(html).toContain("No free text.");
  });
});
