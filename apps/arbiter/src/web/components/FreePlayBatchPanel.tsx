export interface FreePlayBatchPanelProps {
  canRate: boolean;
}

/**
 * Placeholder for the free-play batch form. The server endpoint and the `rateFreePlayBatch`
 * client already exist; only the entry form is still to land.
 */
export function FreePlayBatchPanel({ canRate }: FreePlayBatchPanelProps) {
  return (
    <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <h3 className="text-sm font-semibold text-slate-900">Free-play batch entry</h3>
      <p className="text-xs text-slate-600">
        Enter in-person club results in one batch. The form lands here next.
      </p>
      {canRate ? null : (
        <p className="text-xs font-medium text-slate-500">
          Only the head coach or an admin can rate games.
        </p>
      )}
    </div>
  );
}
