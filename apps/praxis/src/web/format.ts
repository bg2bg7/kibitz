export interface DrillConfig {
  timeLimitSeconds: number;
  orientation: "white" | "black";
  piecesVisible: boolean;
  helperMarkers: boolean;
}

export const DEFAULT_DRILL_CONFIG: DrillConfig = {
  timeLimitSeconds: 60,
  orientation: "white",
  piecesVisible: true,
  helperMarkers: true,
};

export const TIME_LIMIT_OPTIONS = [15, 20, 30, 45, 60, 90, 120, 180, 300, 600] as const;

export function formatConfigSummary(config: DrillConfig): string {
  const orientation = config.orientation === "white" ? "White at bottom" : "Black at bottom";
  const pieces = config.piecesVisible ? "Pieces on" : "Pieces off";
  const markers = config.helperMarkers ? "Markers on" : "Markers off";
  return `${config.timeLimitSeconds}s · ${orientation} · ${pieces} · ${markers}`;
}

export function formatCompleted(value: string | null): string {
  return value ? `Completed ${new Date(value).toLocaleDateString()}` : "Not completed";
}

export function formatBestScore(value: number | null): string {
  return value === null ? "Best score: —" : `Best score: ${value}`;
}

export function accuracyPercent(score: number, mistakes: number): string {
  const total = score + mistakes;
  if (total === 0) {
    return "0%";
  }
  return `${Math.round((score / total) * 100)}%`;
}
