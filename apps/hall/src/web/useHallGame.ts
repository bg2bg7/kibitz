import { useCallback, useEffect, useReducer, useRef } from "react";
import type { MoveInput } from "@suite/chess-core";
import { botMoveDelayMs, botReplyDelayMs, pickRandomLegalMove, pickRandomPhrase } from "./bot";
import { createInitialHallState, getChatPhase, hallReducer, type ChatPhase, type HallState } from "./game";
import { isOpeningPhrase, isPostgamePhrase } from "./phrases";

/** Clock refresh interval; only re-renders, the reducer computes elapsed time from `now`. */
const CLOCK_TICK_MS = 200;

export interface HallGameController {
  state: HallState;
  /** Chat phase as of the last processed clock tick; the UI never reads the wall clock in render. */
  phase: ChatPhase;
  playMove: (move: MoveInput) => void;
  startGame: () => void;
  resign: () => void;
  sendPhrase: (text: string) => void;
}

function isPhraseForPhase(
  phase: ChatPhase,
  text: string,
): phase is "opening" | "postgame" {
  if (phase === "opening") return isOpeningPhrase(text);
  if (phase === "postgame") return isPostgamePhrase(text);
  return false;
}

export function useHallGame(): HallGameController {
  const [state, dispatch] = useReducer(hallReducer, undefined, createInitialHallState);
  const replyTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const clockRunning = state.status === "playing" && state.activeSide !== null && state.lastTickAt !== null;

  useEffect(() => {
    if (!clockRunning) return;
    const interval = setInterval(() => {
      dispatch({ type: "tick", now: Date.now() });
    }, CLOCK_TICK_MS);
    return () => clearInterval(interval);
  }, [clockRunning]);

  const botTurn = state.status === "playing" && state.turn === "b";
  const botFen = state.fen;

  useEffect(() => {
    if (!botTurn) return;
    const move = pickRandomLegalMove(botFen);
    if (!move) return;
    const timeout = setTimeout(() => {
      dispatch({ type: "bot_move", move, now: Date.now() });
    }, botMoveDelayMs());
    return () => clearTimeout(timeout);
  }, [botTurn, botFen]);

  const clearReplyTimers = useCallback(() => {
    for (const timer of replyTimersRef.current) clearTimeout(timer);
    replyTimersRef.current.clear();
  }, []);

  useEffect(() => clearReplyTimers, [clearReplyTimers]);

  const playMove = useCallback((move: MoveInput) => {
    dispatch({ type: "player_move", move, now: Date.now() });
  }, []);

  const startGame = useCallback(() => {
    clearReplyTimers();
    dispatch({ type: "start", now: Date.now() });
  }, [clearReplyTimers]);

  const resign = useCallback(() => {
    dispatch({ type: "resign", now: Date.now() });
  }, []);

  const sendPhrase = useCallback(
    (text: string) => {
      const now = Date.now();
      const phase = getChatPhase(state, now);
      if (!isPhraseForPhase(phase, text)) return;
      dispatch({ type: "player_phrase", text, now });

      const reply = pickRandomPhrase(phase, text);
      const timer = setTimeout(() => {
        replyTimersRef.current.delete(timer);
        dispatch({ type: "bot_phrase", text: reply, now: Date.now() });
      }, botReplyDelayMs());
      replyTimersRef.current.add(timer);
    },
    [state],
  );

  // The clock effect refreshes `lastTickAt` every `CLOCK_TICK_MS` while a game is live, so it is the
  // freshest timestamp available at render time without calling Date.now() during render.
  const phase = getChatPhase(state, state.lastTickAt ?? 0);

  return { state, phase, playMove, startGame, resign, sendPhrase };
}
