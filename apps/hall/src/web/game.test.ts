import { describe, expect, it } from "vitest";
import {
  BASE_CLOCK_MS,
  OPENING_CHAT_WINDOW_MS,
  createInitialHallState,
  formatClock,
  getChatPhase,
  hallReducer,
  type HallState,
} from "./game";

function started(now = 1000): HallState {
  return hallReducer(createInitialHallState(), { type: "start", now });
}

describe("hall game reducer", () => {
  it("starts idle with full clocks, no messages, and no chat phase", () => {
    const state = createInitialHallState();
    expect(state.status).toBe("idle");
    expect(state.clocks).toEqual({ w: BASE_CLOCK_MS, b: BASE_CLOCK_MS });
    expect(BASE_CLOCK_MS).toBe(300000);
    expect(state.messages).toEqual([]);
    expect(state.result).toBeNull();
    expect(state.termination).toBeNull();
    expect(state.lastMove).toBeNull();
    expect(getChatPhase(state, 0)).toBe("none");
  });

  it("starts the clock and the 20 second opening window at challenge time", () => {
    const state = started(1000);
    expect(state.status).toBe("playing");
    expect(state.activeSide).toBe("w");
    expect(state.openingEndsAt).toBe(1000 + OPENING_CHAT_WINDOW_MS);
    expect(getChatPhase(state, 20999)).toBe("opening");
    expect(getChatPhase(state, 21000)).toBe("none");
  });

  it("applies player and bot moves and charges each side's clock", () => {
    const afterWhite = hallReducer(started(1000), {
      type: "player_move",
      move: { from: "e2", to: "e4" },
      now: 2000,
    });
    expect(afterWhite.turn).toBe("b");
    expect(afterWhite.lastMove?.san).toBe("e4");
    expect(afterWhite.clocks).toEqual({ w: 299000, b: BASE_CLOCK_MS });
    expect(afterWhite.activeSide).toBe("b");

    const afterBlack = hallReducer(afterWhite, {
      type: "bot_move",
      move: { from: "g8", to: "f6" },
      now: 3000,
    });
    expect(afterBlack.turn).toBe("w");
    expect(afterBlack.clocks).toEqual({ w: 299000, b: 299000 });
    expect(afterBlack.activeSide).toBe("w");
  });

  it("finishes on fool's mate as a checkmate loss for White", () => {
    let state = started(1000);
    state = hallReducer(state, { type: "player_move", move: { from: "f2", to: "f3" }, now: 2000 });
    state = hallReducer(state, { type: "bot_move", move: { from: "e7", to: "e5" }, now: 2500 });
    state = hallReducer(state, { type: "player_move", move: { from: "g2", to: "g4" }, now: 3000 });
    state = hallReducer(state, { type: "bot_move", move: { from: "d8", to: "h4" }, now: 3500 });

    expect(state.status).toBe("over");
    expect(state.result).toBe("loss");
    expect(state.termination).toBe("checkmate");
    expect(state.activeSide).toBeNull();
    expect(getChatPhase(state, 3500)).toBe("postgame");
  });

  it("flags the running side when its clock runs out", () => {
    const whiteFlag = hallReducer(started(1000), { type: "tick", now: 1000 + 300001 });
    expect(whiteFlag.status).toBe("over");
    expect(whiteFlag.termination).toBe("timeout");
    expect(whiteFlag.result).toBe("loss");
    expect(whiteFlag.clocks.w).toBe(0);

    let blackTurn = hallReducer(started(1000), {
      type: "player_move",
      move: { from: "e2", to: "e4" },
      now: 2000,
    });
    blackTurn = hallReducer(blackTurn, { type: "tick", now: 2000 + 300001 });
    expect(blackTurn.status).toBe("over");
    expect(blackTurn.termination).toBe("timeout");
    expect(blackTurn.result).toBe("win");
    expect(blackTurn.clocks.b).toBe(0);
  });

  it("does not apply a move whose clock already expired", () => {
    const expired = hallReducer(started(1000), {
      type: "player_move",
      move: { from: "e2", to: "e4" },
      now: 1000 + 300001,
    });
    expect(expired.status).toBe("over");
    expect(expired.termination).toBe("timeout");
    expect(expired.fen).toBe(createInitialHallState().fen);
  });

  it("resigns as a loss and restarts clean", () => {
    let state = started(1000);
    state = hallReducer(state, { type: "player_phrase", text: "Good luck!", now: 2000 });
    expect(state.messages).toHaveLength(1);

    state = hallReducer(state, { type: "resign", now: 3000 });
    expect(state.status).toBe("over");
    expect(state.result).toBe("loss");
    expect(state.termination).toBe("resignation");
    expect(state.messages).toHaveLength(1);

    const restarted = hallReducer(state, { type: "start", now: 4000 });
    expect(restarted.status).toBe("playing");
    expect(restarted.clocks).toEqual({ w: BASE_CLOCK_MS, b: BASE_CLOCK_MS });
    expect(restarted.messages).toEqual([]);
    expect(restarted.result).toBeNull();
    expect(restarted.lastMove).toBeNull();
    expect(restarted.lastTickAt).toBe(4000);
  });

  it("gates canned phrases by phase and by catalog membership", () => {
    const playing = started(1000);

    const lateOpening = hallReducer(playing, {
      type: "player_phrase",
      text: "Good luck!",
      now: 21000,
    });
    expect(lateOpening.messages).toEqual([]);

    const earlyPostgame = hallReducer(playing, {
      type: "player_phrase",
      text: "Good game!",
      now: 2000,
    });
    expect(earlyPostgame.messages).toEqual([]);

    const freeText = hallReducer(playing, {
      type: "player_phrase",
      text: "hello there",
      now: 2000,
    });
    expect(freeText.messages).toEqual([]);

    const opening = hallReducer(playing, { type: "player_phrase", text: "Good luck!", now: 2000 });
    expect(opening.messages).toEqual([
      { id: 1, author: "player", text: "Good luck!", phase: "opening", at: 2000 },
    ]);
    expect(opening.nextMessageId).toBe(2);

    const over = hallReducer(opening, { type: "resign", now: 3000 });
    const postgame = hallReducer(over, { type: "player_phrase", text: "Good game!", now: 4000 });
    expect(postgame.messages.at(-1)).toEqual({
      id: 2,
      author: "player",
      text: "Good game!",
      phase: "postgame",
      at: 4000,
    });

    const wrongPhaseAfter = hallReducer(over, {
      type: "player_phrase",
      text: "Good luck!",
      now: 4000,
    });
    expect(wrongPhaseAfter.messages).toHaveLength(1);
  });

  it("accepts bot phrases only while their catalog matches the current phase", () => {
    const playing = started(1000);
    const openingReply = hallReducer(playing, { type: "bot_phrase", text: "Have fun!", now: 2000 });
    expect(openingReply.messages).toEqual([
      { id: 1, author: "bot", text: "Have fun!", phase: "opening", at: 2000 },
    ]);

    const lateReply = hallReducer(playing, { type: "bot_phrase", text: "Have fun!", now: 21000 });
    expect(lateReply.messages).toEqual([]);

    const over = hallReducer(playing, { type: "resign", now: 3000 });
    const postgameReply = hallReducer(over, { type: "bot_phrase", text: "Well played.", now: 4000 });
    expect(postgameReply.messages.at(-1)).toMatchObject({ author: "bot", phase: "postgame" });

    const openingAfterGame = hallReducer(over, { type: "bot_phrase", text: "Have fun!", now: 4000 });
    expect(openingAfterGame.messages).toEqual([]);
  });

  it("formats clocks as m:ss, rounding up partial seconds", () => {
    expect(formatClock(300000)).toBe("5:00");
    expect(formatClock(61000)).toBe("1:01");
    expect(formatClock(1)).toBe("0:01");
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(-500)).toBe("0:00");
  });
});
