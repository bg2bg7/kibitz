import { useMemo } from "react";
import { ChessPosition, INITIAL_FEN, type PieceSymbol } from "@suite/chess-core";
import { getDisplaySquares, isDarkSquare } from "../board";

const GLYPHS: Record<PieceSymbol, { white: string; black: string }> = {
  p: { white: "♙", black: "♟" },
  n: { white: "♘", black: "♞" },
  b: { white: "♗", black: "♝" },
  r: { white: "♖", black: "♜" },
  q: { white: "♕", black: "♛" },
  k: { white: "♔", black: "♚" },
};

export interface CoordinateBoardProps {
  orientation: "white" | "black";
  piecesVisible: boolean;
  helperMarkers: boolean;
  disabled?: boolean;
  onSquareClick: (square: string) => void;
}

export function CoordinateBoard({
  orientation,
  piecesVisible,
  helperMarkers,
  disabled = false,
  onSquareClick,
}: CoordinateBoardProps) {
  const displaySquares = getDisplaySquares(orientation);

  const pieceBySquare = useMemo(() => {
    const pieces = new Map<string, { color: "w" | "b"; type: PieceSymbol }>();
    for (const piece of new ChessPosition(INITIAL_FEN).getPieces()) {
      pieces.set(piece.square, { color: piece.color, type: piece.type });
    }
    return pieces;
  }, []);

  const rankLabels = displaySquares
    .filter((_, index) => index % 8 === 0)
    .map((square) => square.charAt(1));
  const fileLabels = displaySquares.slice(0, 8).map((square) => square.charAt(0));

  return (
    <div className="mx-auto w-full max-w-[28rem]">
      <div className={`grid gap-y-1 ${helperMarkers ? "grid-cols-[1.25rem_1fr]" : "grid-cols-1"}`}>
        {helperMarkers ? (
          <div
            aria-hidden="true"
            className="grid grid-rows-8 text-[0.7rem] font-medium text-slate-600"
          >
            {rankLabels.map((rank) => (
              <span key={rank} className="flex items-center justify-center">
                {rank}
              </span>
            ))}
          </div>
        ) : null}

        <div className="grid grid-cols-8 overflow-hidden rounded-md border border-stone-500/60">
          {displaySquares.map((square) => {
            const piece = piecesVisible ? pieceBySquare.get(square) : undefined;
            const glyph = piece
              ? GLYPHS[piece.type][piece.color === "w" ? "white" : "black"]
              : null;
            return (
              <button
                key={square}
                type="button"
                data-square={square}
                aria-label={square}
                onClick={() => onSquareClick(square)}
                disabled={disabled}
                className={`relative flex aspect-square items-center justify-center ${
                  isDarkSquare(square) ? "bg-[#b58863]" : "bg-[#f0d9b5]"
                } ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
              >
                {glyph ? (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none text-2xl leading-none sm:text-3xl ${
                      piece?.color === "w"
                        ? "text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]"
                        : "text-slate-900"
                    }`}
                  >
                    {glyph}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {helperMarkers ? (
        <div
          aria-hidden="true"
          className="ml-[1.25rem] grid grid-cols-8 text-center text-[0.7rem] font-medium text-slate-600"
        >
          {fileLabels.map((file) => (
            <span key={file}>{file}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
