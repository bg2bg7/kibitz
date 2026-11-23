import { PLAYER_GROUP_LABELS, type Player } from "../domain/club";

export interface RosterViewProps {
  players: readonly Player[];
  onEdit: (player: Player) => void;
  onDelete: (player: Player) => void;
}

export function RosterView({ players, onEdit, onDelete }: RosterViewProps) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
      <table className="w-full min-w-[42rem] border-collapse text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="px-3 py-2">
              Full name
            </th>
            <th scope="col" className="px-3 py-2">
              KibitzID
            </th>
            <th scope="col" className="px-3 py-2">
              Group
            </th>
            <th scope="col" className="px-3 py-2">
              Rating
            </th>
            <th scope="col" className="px-3 py-2">
              Notes
            </th>
            <th scope="col" className="px-3 py-2">
              Actions
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {players.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-6 text-center text-xs text-slate-400">
                No players yet. Add your first player to build this club&apos;s roster.
              </td>
            </tr>
          ) : (
            players.map((player) => (
              <tr key={player.id} className="hover:bg-slate-50">
                <td className="px-3 py-2 font-medium text-slate-900">{player.fullName}</td>
                <td className="px-3 py-2 text-slate-600">{player.kibitzId || "—"}</td>
                <td className="px-3 py-2 text-slate-600">{PLAYER_GROUP_LABELS[player.group]}</td>
                <td className="px-3 py-2 tabular-nums text-slate-600">{player.rating ?? "—"}</td>
                <td className="max-w-[18rem] truncate px-3 py-2 text-slate-600">
                  {player.notes || "—"}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onEdit(player)}
                      className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(player)}
                      className="rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
