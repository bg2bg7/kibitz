import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KibitzSessionUser } from "@suite/ui";
import type { AssignedDrill } from "../api";
import { CoordinateTrainer } from "./CoordinateTrainer";

const STUDENT: KibitzSessionUser = {
  sub: "33333333-3333-4333-8333-333333333333",
  handle: "student_sam",
  role: "student",
  programIds: [],
  ver: 0,
  iat: 1,
  exp: 2,
};

function assignedDrill(overrides: Partial<AssignedDrill> = {}): AssignedDrill {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    coachHandle: "coach_alice",
    timeLimitSeconds: 60,
    orientation: "white",
    piecesVisible: true,
    helperMarkers: true,
    completedAt: null,
    bestScore: null,
    createdAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("CoordinateTrainer", () => {
  it("scores a correct click, advances the target, and counts a wrong click", () => {
    render(
      <CoordinateTrainer sessionUser={null} onComplete={vi.fn()} now={() => 0} random={() => 0} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start drill" }));
    expect(screen.getByText(/Target: a1/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "a1" }));
    expect(screen.getByText(/Target: b1/)).toBeTruthy();
    expect(screen.getByText("Score").nextElementSibling?.textContent).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "h8" }));
    expect(screen.getByText(/Target: b1/)).toBeTruthy();
    expect(screen.getByText("Mistakes").nextElementSibling?.textContent).toBe("1");
  });

  it("calls onComplete exactly once when the clock expires", () => {
    vi.useFakeTimers();
    let currentTime = 0;
    const onComplete = vi.fn();

    render(
      <CoordinateTrainer
        sessionUser={STUDENT}
        onComplete={onComplete}
        now={() => currentTime}
        random={() => 0}
      />,
    );

    fireEvent.change(screen.getByLabelText("Time limit"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Start drill" }));

    currentTime = 30_000;
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({
      assignmentId: null,
      score: 0,
      mistakes: 0,
      config: {
        timeLimitSeconds: 30,
        orientation: "white",
        piecesVisible: true,
        helperMarkers: true,
      },
    });
    expect(screen.getByText("Drill complete")).toBeTruthy();
  });

  it("auto-starts an assigned drill and exits back to practice", () => {
    const onExitAssignment = vi.fn();
    render(
      <CoordinateTrainer
        sessionUser={STUDENT}
        assignment={assignedDrill()}
        onComplete={vi.fn()}
        onExitAssignment={onExitAssignment}
        now={() => 0}
        random={() => 0}
      />,
    );

    expect(screen.getByText(/Assigned by @coach_alice/)).toBeTruthy();
    expect(screen.getByText(/60s · White at bottom · Pieces on · Markers on/)).toBeTruthy();
    expect(screen.getByText(/Target: a1/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Exit to practice" }));
    expect(onExitAssignment).toHaveBeenCalledTimes(1);
  });
});
