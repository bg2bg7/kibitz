import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CoordinateBoard } from "./CoordinateBoard";

const BOARD_PIECES = ["♙", "♘", "♗", "♖", "♕", "♔", "♟", "♞", "♝", "♜", "♛", "♚"];

describe("CoordinateBoard", () => {
  it("renders 64 square buttons and reports clicks", () => {
    const onSquareClick = vi.fn();
    render(
      <CoordinateBoard
        orientation="white"
        piecesVisible
        helperMarkers
        onSquareClick={onSquareClick}
      />,
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(64);

    fireEvent.click(screen.getByRole("button", { name: "e4" }));
    expect(onSquareClick).toHaveBeenCalledWith("e4");
  });

  it("orders white orientation from a8 to h1 and black from h1 to a8", () => {
    const { rerender } = render(
      <CoordinateBoard
        orientation="white"
        piecesVisible={false}
        helperMarkers={false}
        onSquareClick={() => {}}
      />,
    );
    let buttons = screen.getAllByRole("button");
    expect(buttons[0]?.getAttribute("data-square")).toBe("a8");
    expect(buttons[63]?.getAttribute("data-square")).toBe("h1");

    rerender(
      <CoordinateBoard
        orientation="black"
        piecesVisible={false}
        helperMarkers={false}
        onSquareClick={() => {}}
      />,
    );
    buttons = screen.getAllByRole("button");
    expect(buttons[0]?.getAttribute("data-square")).toBe("h1");
    expect(buttons[63]?.getAttribute("data-square")).toBe("a8");
  });

  it("hides piece glyphs when pieces are hidden and edge labels when markers are off", () => {
    const { container, rerender } = render(
      <CoordinateBoard orientation="white" piecesVisible helperMarkers onSquareClick={() => {}} />,
    );
    expect(screen.getAllByText("♙")).toHaveLength(8);

    rerender(
      <CoordinateBoard
        orientation="white"
        piecesVisible={false}
        helperMarkers={false}
        onSquareClick={() => {}}
      />,
    );
    for (const glyph of BOARD_PIECES) {
      expect(screen.queryByText(glyph)).toBeNull();
    }
    expect(container.textContent).toBe("");
  });
});
