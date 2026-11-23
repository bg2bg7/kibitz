import { ChessPosition, INITIAL_FEN, type MoveInput } from "@suite/chess-core";
import { isOpeningPhrase, isPostgamePhrase } from "./phrases";

/** 5+0: five minutes per side, no increment. */
export const BASE_CLOCK_MS = 5 * 60 * 1000;
/** Canned opening phrases are available only for the first 20 seconds of the game. */
export const OPENING_CHAT_WINDOW_MS = 20_000;

export type Side = "w" | "b";
export type HallStatus = "idle" | "playing" | "over";
export type ChatPhase = "none" | "opening" | "postgame";
export type Termination = "checkmate" | "draw" | "timeout" | "resignation";
/** Result from the human player's point of view; the human always plays White. */
export type GameResult = "win" | "loss" | "draw";

export interface LastMove {
  from: string;
  to: string;
  san: string;
}

export interface ChatMessage {
  id: number;
  author: "player" | "bot";
  text: string;
  phase: "opening" | "postgame";
  at: number;
}

export interface HallState {
  status: HallStatus;
  fen: string;
  turn: Side;
  lastMove: LastMove | null;
  clocks: { w: number; b: number };
  activeSide: Side | null;
  lastTickAt: number | null;
  openingEndsAt: number | null;
  messages: ChatMessage[];
  nextMessageId: number;
  result: GameResult | null;
  termination: Termination | null;
}

export type HallAction =
  | { type: "start"; now: number }
  | { type: "player_move"; move: MoveInput; now: number }
  | { type: "bot_move"; move: MoveInput; now: number }
  | { type: "tick"; now: number }
  | { type: "player_phrase"; text: string; now: number }
  | { type: "bot_phrase"; text: string; now: number }
  | { type: "resign"; now: number };

export function createInitialHallState(): HallState {
  return {
    status: "idle",
    fen: INITIAL_FEN,
    turn: "w",
    lastMove: null,
    clocks: { w: BASE_CLOCK_MS, b: BASE_CLOCK_MS },
    activeSide: null,
    lastTickAt: null,
    openingEndsAt: null,
    messages: [],
    nextMessageId: 1,
    result: null,
    termination: null,
  };
}

export function formatClock(ms: number): string {
  const totalSec = Math.ceil(Math.max(0, ms) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function getChatPhase(state: HallState, now: number): ChatPhase {
  if (state.status === "over") return "postgame";
  if (state.status === "playing" && state.openingEndsAt !== null && now < state.openingEndsAt) {
    return "opening";
  }
  return "none";
}

/** Subtracts elapsed time from the running clock. Returns the flagged side, or null. */
function deductClock(
  state: HallState,
  now: number,
): { clocks: { w: number; b: number }; flagged: Side | null } {
  const side = state.activeSide;
  const lastTickAt = state.lastTickAt;
  if (side === null || lastTickAt === null) return { clocks: state.clocks, flagged: null };

  const elapsed = Math.max(0, now - lastTickAt);
  const remaining = state.clocks[side] - elapsed;
  const clocks = { ...state.clocks, [side]: Math.max(0, remaining) };
  return { clocks, flagged: remaining <= 0 ? side : null };
}

function finish(state: HallState, result: GameResult, termination: Termination): HallState {
  return {
    ...state,
    status: "over",
    activeSide: null,
    lastTickAt: null,
    result,
    termination,
  };
}

function finishOnFlag(state: HallState, clocks: { w: number; b: number }, flagged: Side): HallState {
  return finish({ ...state, clocks }, flagged === "w" ? "loss" : "win", "timeout");
}

/** Finishes from the resulting position: checkmate or draw. */
function finishFromPosition(state: HallState, moverIsWhite: boolean): HallState {
  if (state.status !== "playing") return state;
  const position = new ChessPosition(state.fen);
  if (!position.isGameOver) return state;
  if (position.isCheckmate) {
    return finish(state, moverIsWhite ? "win" : "loss", "checkmate");
  }
  return finish(state, "draw", "draw");
}

function appendMessage(
  state: HallState,
  author: ChatMessage["author"],
  text: string,
  phase: "opening" | "postgame",
  now: number,
): HallState {
  return {
    ...state,
    messages: [...state.messages, { id: state.nextMessageId, author, text, phase, at: now }],
    nextMessageId: state.nextMessageId + 1,
  };
}

export function hallReducer(state: HallState, action: HallAction): HallState {
  switch (action.type) {
    case "start": {
      return {
        ...createInitialHallState(),
        status: "playing",
        activeSide: "w",
        lastTickAt: action.now,
        openingEndsAt: action.now + OPENING_CHAT_WINDOW_MS,
      };
    }

    case "tick": {
      if (state.status !== "playing" || state.activeSide === null || state.lastTickAt === null) {
        return state;
      }
      const { clocks, flagged } = deductClock(state, action.now);
      if (flagged) return finishOnFlag(state, clocks, flagged);
      return { ...state, clocks, lastTickAt: action.now };
    }

    case "player_move": {
      if (state.status !== "playing" || state.turn !== "w") return state;
      const { clocks, flagged } = deductClock(state, action.now);
      if (flagged) return finishOnFlag(state, clocks, flagged);

      const position = new ChessPosition(state.fen);
      const applied = position.tryMove(action.move);
      if (!applied || applied.color !== "w") return state;

      const moved: HallState = {
        ...state,
        fen: applied.fen,
        turn: "b",
        lastMove: { from: applied.from, to: applied.to, san: applied.san },
        clocks,
        activeSide: "b",
        lastTickAt: action.now,
      };
      return finishFromPosition(moved, true);
    }

    case "bot_move": {
      if (state.status !== "playing" || state.turn !== "b") return state;
      const { clocks, flagged } = deductClock(state, action.now);
      if (flagged) return finishOnFlag(state, clocks, flagged);

      const position = new ChessPosition(state.fen);
      const applied = position.tryMove(action.move);
      if (!applied || applied.color !== "b") return state;

      const moved: HallState = {
        ...state,
        fen: applied.fen,
        turn: "w",
        lastMove: { from: applied.from, to: applied.to, san: applied.san },
        clocks,
        activeSide: "w",
        lastTickAt: action.now,
      };
      return finishFromPosition(moved, false);
    }

    case "player_phrase": {
      const phase = getChatPhase(state, action.now);
      if (phase === "none") return state;
      const allowed =
        phase === "opening" ? isOpeningPhrase(action.text) : isPostgamePhrase(action.text);
      if (!allowed) return state;
      return appendMessage(state, "player", action.text, phase, action.now);
    }

    case "bot_phrase": {
      const phase = getChatPhase(state, action.now);
      if (phase === "none") return state;
      const allowed =
        phase === "opening" ? isOpeningPhrase(action.text) : isPostgamePhrase(action.text);
      if (!allowed) return state;
      return appendMessage(state, "bot", action.text, phase, action.now);
    }

    case "resign": {
      if (state.status !== "playing") return state;
      return finish(state, "loss", "resignation");
    }

    default:
      return state;
  }
}
