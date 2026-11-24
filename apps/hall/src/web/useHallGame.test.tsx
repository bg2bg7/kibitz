import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASE_CLOCK_MS } from "./game.js";
import { useHallGame } from "./useHallGame.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useHallGame", () => {
  it("starts the clock when the player starts a game", () => {
    const { result } = renderHook(() => useHallGame());
    expect(result.current.state.status).toBe("idle");

    act(() => {
      result.current.startGame();
    });

    expect(result.current.state.status).toBe("playing");
    expect(result.current.state.activeSide).toBe("w");
    expect(result.current.state.clocks.w).toBe(BASE_CLOCK_MS);
  });

  it("advances the active clock and last tick timestamp on each tick", () => {
    const { result } = renderHook(() => useHallGame());
    act(() => {
      result.current.startGame();
    });
    const startedAt = result.current.state.lastTickAt;

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.state.lastTickAt).toBeGreaterThan(startedAt ?? 0);
    expect(result.current.state.clocks.w).toBeLessThan(BASE_CLOCK_MS);
    expect(result.current.state.clocks.w).toBeGreaterThan(BASE_CLOCK_MS - 1500);
  });

  it("applies a player move to the board", () => {
    const { result } = renderHook(() => useHallGame());
    act(() => {
      result.current.startGame();
    });

    act(() => {
      result.current.playMove({ from: "e2", to: "e4" });
    });

    expect(result.current.state.lastMove?.san).toBe("e4");
    expect(result.current.state.turn).toBe("b");
    expect(result.current.state.fen).not.toContain("PPPPPPPP");
  });

  it("ends the game on resignation", () => {
    const { result } = renderHook(() => useHallGame());
    act(() => {
      result.current.startGame();
    });

    act(() => {
      result.current.resign();
    });

    expect(result.current.state.status).toBe("over");
    expect(result.current.state.result).toBe("loss");
    expect(result.current.state.termination).toBe("resignation");
  });

  it("ignores phrases outside their chat phase", () => {
    const { result } = renderHook(() => useHallGame());

    act(() => {
      result.current.sendPhrase("Good luck!");
    });
    expect(result.current.state.messages).toHaveLength(0);

    act(() => {
      result.current.startGame();
    });
    act(() => {
      result.current.sendPhrase("Good game!");
    });
    expect(result.current.state.messages).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(25_000);
    });
    act(() => {
      result.current.sendPhrase("Good luck!");
    });
    expect(result.current.state.messages).toHaveLength(0);
  });
});
