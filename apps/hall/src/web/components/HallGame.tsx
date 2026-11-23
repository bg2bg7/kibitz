import { ChessBoard } from "@suite/board-ui";
import type { MoveInput } from "@suite/chess-core";
import type { KibitzSessionUser } from "@suite/ui";
import { formatClock, type ChatPhase, type HallState } from "../game";
import { OPENING_PHRASES, POSTGAME_PHRASES } from "../phrases";
import { useHallGame } from "../useHallGame";

export interface HallGameViewProps {
  user: KibitzSessionUser;
  state: HallState;
  phase: ChatPhase;
  onMove: (move: MoveInput) => void;
  onStart: () => void;
  onResign: () => void;
  onPhrase: (text: string) => void;
}

const BOT_NAME = "Random Mover";

function statusLine(state: HallState): string {
  if (state.status === "idle") return "Challenge the random mover to begin. You play White.";
  if (state.status === "playing") {
    return state.turn === "w" ? "Your move." : `${BOT_NAME} is thinking…`;
  }
  switch (state.result) {
    case "win":
      return state.termination === "timeout" ? "You win — timeout." : "You win — checkmate.";
    case "loss":
      if (state.termination === "timeout") return "You lose — timeout.";
      if (state.termination === "resignation") return "You lose — resignation.";
      return "You lose — checkmate.";
    default:
      return "Draw.";
  }
}

function ClockPill({
  side,
  ms,
  active,
}: {
  side: "White" | "Black";
  ms: number;
  active: boolean;
}) {
  const label = formatClock(ms);
  return (
    <span
      aria-label={`${side} clock ${label}`}
      className={`inline-flex min-w-[4.5rem] justify-center rounded-lg border px-3 py-1.5 font-mono text-lg font-semibold tabular-nums ${
        active
          ? "border-slate-900 bg-slate-900 text-white"
          : "border-slate-200 bg-white text-slate-700"
      }`}
    >
      {label}
    </span>
  );
}

export function HallGameView({
  user,
  state,
  phase,
  onMove,
  onStart,
  onResign,
  onPhrase,
}: HallGameViewProps) {
  const phasePhrases: readonly string[] | null =
    phase === "opening" ? OPENING_PHRASES : phase === "postgame" ? POSTGAME_PHRASES : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-6">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">{BOT_NAME}</p>
            <p className="text-xs text-slate-500">Random legal mover · Black</p>
          </div>
          <ClockPill side="Black" ms={state.clocks.b} active={state.activeSide === "b"} />
        </div>

        <ChessBoard
          fen={state.fen}
          orientation="white"
          lastMove={state.lastMove}
          interactive={state.status === "playing" && state.turn === "w"}
          onMove={onMove}
        />

        <div className="mt-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">@{user.handle}</p>
            <p className="text-xs text-slate-500">You · White</p>
          </div>
          <ClockPill side="White" ms={state.clocks.w} active={state.activeSide === "w"} />
        </div>
      </section>

      <aside className="flex flex-col gap-4">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-base font-bold tracking-tight text-slate-900">Bot practice</h2>
          <p className="mt-1 text-xs text-slate-500">5+0 · no increment</p>
          <p className="text-xs text-slate-500">You play White.</p>

          <p role="status" className="mt-3 text-sm font-medium text-slate-800">
            {statusLine(state)}
          </p>

          <div className="mt-4">
            {state.status === "idle" ? (
              <button
                type="button"
                onClick={onStart}
                className="inline-flex w-full justify-center rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Challenge random bot
              </button>
            ) : state.status === "playing" ? (
              <button
                type="button"
                onClick={onResign}
                className="inline-flex w-full justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                Resign
              </button>
            ) : (
              <button
                type="button"
                onClick={onStart}
                className="inline-flex w-full justify-center rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Play again
              </button>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-base font-bold tracking-tight text-slate-900">Canned phrases</h2>
          <p className="mt-1 text-xs text-slate-500">
            No free text. Opening: first 20 seconds. Postgame: after the game ends.
          </p>
          {phasePhrases ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {phasePhrases.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => onPhrase(text)}
                  className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:bg-slate-50"
                >
                  {text}
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              Canned phrases open for the first 20 seconds and after the game.
            </p>
          )}

          <ul aria-live="polite" className="mt-4 space-y-2">
            {state.messages.map((message) => (
              <li key={message.id} className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                <span className="block font-semibold text-slate-700">
                  {message.author === "player" ? "You" : BOT_NAME}
                </span>
                <span className="text-slate-800">{message.text}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-500 shadow-2xs">
          <h2 className="text-sm font-semibold text-slate-900">How this works</h2>
          <p className="mt-1">
            Random legal moves are chosen in your browser. Clocks run locally; no game leaves this
            device.
          </p>
        </section>
      </aside>
    </div>
  );
}

export interface HallGameProps {
  user: KibitzSessionUser;
}

export function HallGame({ user }: HallGameProps) {
  const { state, phase, playMove, startGame, resign, sendPhrase } = useHallGame();

  return (
    <HallGameView
      user={user}
      state={state}
      phase={phase}
      onMove={playMove}
      onStart={startGame}
      onResign={resign}
      onPhrase={sendPhrase}
    />
  );
}
