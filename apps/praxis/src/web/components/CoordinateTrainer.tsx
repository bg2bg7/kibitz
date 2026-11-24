import { useCallback, useEffect, useRef, useState } from "react";
import type { KibitzSessionUser } from "@suite/ui";
import type { AssignedDrill } from "../api";
import { pickTargetSquare } from "../board";
import {
  accuracyPercent,
  DEFAULT_DRILL_CONFIG,
  formatConfigSummary,
  type DrillConfig,
} from "../format";
import { CoordinateBoard } from "./CoordinateBoard";
import { DrillConfigControls } from "./DrillConfigControls";

export interface TrainerResult {
  assignmentId: string | null;
  score: number;
  mistakes: number;
  config: DrillConfig;
}

export interface CoordinateTrainerProps {
  sessionUser: KibitzSessionUser | null;
  assignment?: AssignedDrill | null;
  onComplete: (result: TrainerResult) => void;
  onExitAssignment?: () => void;
  now?: () => number;
  random?: () => number;
}

const FEEDBACK_CLEAR_MS = 600;

export function CoordinateTrainer({
  sessionUser,
  assignment = null,
  onComplete,
  onExitAssignment,
  now = Date.now,
  random = Math.random,
}: CoordinateTrainerProps) {
  const [config, setConfig] = useState<DrillConfig>(DEFAULT_DRILL_CONFIG);
  const [running, setRunning] = useState(assignment !== null);
  const [deadline, setDeadline] = useState(() =>
    assignment ? now() + assignment.timeLimitSeconds * 1000 : 0,
  );
  const [remainingMs, setRemainingMs] = useState(
    () => (assignment?.timeLimitSeconds ?? DEFAULT_DRILL_CONFIG.timeLimitSeconds) * 1000,
  );
  const [target, setTarget] = useState<string | null>(() =>
    assignment ? pickTargetSquare(null, random) : null,
  );
  const [score, setScore] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [finished, setFinished] = useState(false);

  const effectiveConfig: DrillConfig = assignment
    ? {
        timeLimitSeconds: assignment.timeLimitSeconds,
        orientation: assignment.orientation,
        piecesVisible: assignment.piecesVisible,
        helperMarkers: assignment.helperMarkers,
      }
    : config;

  const nowRef = useRef(now);
  const randomRef = useRef(random);
  const completeRef = useRef(onComplete);
  const configRef = useRef(effectiveConfig);
  const assignmentIdRef = useRef<string | null>(assignment?.id ?? null);
  const scoreRef = useRef(0);
  const mistakesRef = useRef(0);
  const finishedRef = useRef(false);

  useEffect(() => {
    nowRef.current = now;
    randomRef.current = random;
    completeRef.current = onComplete;
    configRef.current = effectiveConfig;
    assignmentIdRef.current = assignment?.id ?? null;
  });

  const finish = useCallback(() => {
    if (finishedRef.current) {
      return;
    }
    finishedRef.current = true;
    setRunning(false);
    setFinished(true);
    setFeedback(null);
    setRemainingMs(0);
    completeRef.current({
      assignmentId: assignmentIdRef.current,
      score: scoreRef.current,
      mistakes: mistakesRef.current,
      config: configRef.current,
    });
  }, []);

  const start = useCallback(() => {
    const cfg = configRef.current;
    finishedRef.current = false;
    scoreRef.current = 0;
    mistakesRef.current = 0;
    setScore(0);
    setMistakes(0);
    setFeedback(null);
    setFinished(false);
    setTarget(pickTargetSquare(null, randomRef.current));
    setDeadline(nowRef.current() + cfg.timeLimitSeconds * 1000);
    setRemainingMs(cfg.timeLimitSeconds * 1000);
    setRunning(true);
  }, []);

  useEffect(() => {
    if (!running) {
      return;
    }
    const timer = setInterval(() => {
      const remain = Math.max(0, deadline - nowRef.current());
      setRemainingMs(remain);
      if (remain <= 0) {
        finish();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [running, deadline, finish]);

  useEffect(() => {
    if (feedback === null) {
      return;
    }
    const timer = setTimeout(() => setFeedback(null), FEEDBACK_CLEAR_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  function handleConfigChange(next: DrillConfig) {
    setConfig(next);
    if (!running) {
      setRemainingMs(next.timeLimitSeconds * 1000);
      setFinished(false);
    }
  }

  function handleSquareClick(square: string) {
    if (!running || target === null) {
      return;
    }
    if (square === target) {
      const nextScore = scoreRef.current + 1;
      scoreRef.current = nextScore;
      setScore(nextScore);
      setFeedback("correct");
      setTarget(pickTargetSquare(target, randomRef.current));
    } else {
      const nextMistakes = mistakesRef.current + 1;
      mistakesRef.current = nextMistakes;
      setMistakes(nextMistakes);
      setFeedback("wrong");
    }
  }

  return (
    <section className="rounded-2xl border border-stone-200/90 bg-white p-6 shadow-2xs">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Coordinate Trainer</h1>
        {assignment ? (
          <span className="text-sm font-medium text-slate-600">
            Assigned by @{assignment.coachHandle}
          </span>
        ) : null}
      </div>

      {assignment ? (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <span>{formatConfigSummary(effectiveConfig)}</span>
          {onExitAssignment ? (
            <button
              type="button"
              onClick={onExitAssignment}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-stone-50"
            >
              Exit to practice
            </button>
          ) : null}
        </div>
      ) : (
        <div className="mt-4">
          <DrillConfigControls
            config={config}
            onChange={handleConfigChange}
            disabled={running}
            idPrefix="practice"
          />
        </div>
      )}

      <div className="mt-5 grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl bg-slate-50 px-3 py-2">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Time</p>
          <p className="text-xl font-bold text-slate-900">{Math.ceil(remainingMs / 1000)}s</p>
        </div>
        <div className="rounded-xl bg-emerald-50 px-3 py-2">
          <p className="text-xs font-medium uppercase tracking-wide text-emerald-700">Score</p>
          <p className="text-xl font-bold text-emerald-900">{score}</p>
        </div>
        <div className="rounded-xl bg-rose-50 px-3 py-2">
          <p className="text-xs font-medium uppercase tracking-wide text-rose-700">Mistakes</p>
          <p className="text-xl font-bold text-rose-900">{mistakes}</p>
        </div>
      </div>

      <p
        aria-live="polite"
        className="mt-4 text-center text-3xl font-bold tracking-[0.05em] text-slate-900"
      >
        Target: {target ?? "—"}
      </p>
      <p className="mt-1 h-5 text-center text-sm font-medium text-slate-600" role="status">
        {feedback === "correct" ? "Correct!" : feedback === "wrong" ? "Not quite — try again." : ""}
      </p>

      {!running && !finished ? (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={start}
            className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700"
          >
            Start drill
          </button>
        </div>
      ) : null}

      {sessionUser === null ? (
        <p className="mt-3 text-center text-sm text-slate-600">
          Sign in to save scores and receive coach assignments.
        </p>
      ) : null}

      <div className="mt-5">
        <CoordinateBoard
          orientation={effectiveConfig.orientation}
          piecesVisible={effectiveConfig.piecesVisible}
          helperMarkers={effectiveConfig.helperMarkers}
          disabled={!running}
          onSquareClick={handleSquareClick}
        />
      </div>

      {finished ? (
        <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center text-sm text-emerald-900">
          <p className="font-semibold">Drill complete</p>
          <p className="mt-1">
            Score {score} · Mistakes {mistakes} · Accuracy {accuracyPercent(score, mistakes)}
          </p>
          <button
            type="button"
            onClick={start}
            className="mt-3 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
          >
            Play again
          </button>
        </div>
      ) : null}
    </section>
  );
}
