import { fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChessBoard } from "./ChessBoard.js";

describe("ChessBoard interactions", () => {
  it("selects a piece and calls onMove for a legal destination", async () => {
    const onMove = vi.fn();
    const user = userEvent.setup();
    render(<ChessBoard interactive onMove={onMove} />);

    await user.click(screen.getByRole("button", { name: "Square e2" }));
    await user.click(screen.getByRole("button", { name: "Square e4" }));

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith({ from: "e2", to: "e4" });
  });

  it("does not call onMove for an illegal destination", async () => {
    const onMove = vi.fn();
    const user = userEvent.setup();
    render(<ChessBoard interactive onMove={onMove} />);

    await user.click(screen.getByRole("button", { name: "Square e2" }));
    await user.click(screen.getByRole("button", { name: "Square e5" }));

    expect(onMove).not.toHaveBeenCalled();
  });

  it("opens the promotion dialog and sends the chosen piece", async () => {
    const onMove = vi.fn();
    const user = userEvent.setup();
    render(
      <ChessBoard
        fen="7k/4P3/8/8/8/8/8/K7 w - - 0 1"
        interactive
        onMove={onMove}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Square e7" }));
    await user.click(screen.getByRole("button", { name: "Square e8" }));

    expect(screen.getByRole("dialog", { name: "Choose promotion piece" })).toBeInTheDocument();
    expect(onMove).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Promote to q" }));

    expect(onMove).toHaveBeenCalledWith({ from: "e7", to: "e8", promotion: "q" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("toggles a highlight on right-click and an arrow on right-drag", () => {
    const onToggleHighlight = vi.fn();
    const onToggleArrow = vi.fn();
    render(
      <ChessBoard
        onToggleHighlight={onToggleHighlight}
        onToggleArrow={onToggleArrow}
      />,
    );

    const e4 = screen.getByRole("button", { name: "Square e4" });
    fireEvent.mouseDown(e4, { button: 2 });
    fireEvent.mouseUp(e4, { button: 2 });
    expect(onToggleHighlight).toHaveBeenCalledWith("e4", "G");

    const e2 = screen.getByRole("button", { name: "Square e2" });
    fireEvent.mouseDown(e2, { button: 2 });
    fireEvent.mouseUp(e4, { button: 2 });
    expect(onToggleArrow).toHaveBeenCalledWith("e2", "e4", "G");
  });

  it("renders the fallback position for an invalid FEN without throwing", () => {
    render(<ChessBoard fen="not-a-fen" />);

    expect(screen.getByTestId("chess-board")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Square / })).toHaveLength(64);
    expect(screen.getByRole("button", { name: "Square e1" })).toHaveTextContent("♚");
  });
});
