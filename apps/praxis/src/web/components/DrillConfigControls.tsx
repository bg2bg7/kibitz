import { TIME_LIMIT_OPTIONS, type DrillConfig } from "../format";

export interface ConfigControlsProps {
  config: DrillConfig;
  onChange: (next: DrillConfig) => void;
  disabled?: boolean;
  idPrefix: string;
}

export function DrillConfigControls({
  config,
  onChange,
  disabled = false,
  idPrefix,
}: ConfigControlsProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        Time limit
        <select
          value={config.timeLimitSeconds}
          onChange={(event) =>
            onChange({ ...config, timeLimitSeconds: Number(event.target.value) })
          }
          disabled={disabled}
          className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-stone-100 disabled:text-slate-500"
        >
          {TIME_LIMIT_OPTIONS.map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds} seconds
            </option>
          ))}
        </select>
      </label>

      <fieldset
        className="flex flex-col gap-1 text-sm font-medium text-slate-700"
        disabled={disabled}
      >
        <legend className="mb-1">Orientation</legend>
        <label className="flex items-center gap-2 font-normal">
          <input
            type="radio"
            name={`${idPrefix}-orientation`}
            value="white"
            checked={config.orientation === "white"}
            onChange={() => onChange({ ...config, orientation: "white" })}
          />
          White at bottom
        </label>
        <label className="flex items-center gap-2 font-normal">
          <input
            type="radio"
            name={`${idPrefix}-orientation`}
            value="black"
            checked={config.orientation === "black"}
            onChange={() => onChange({ ...config, orientation: "black" })}
          />
          Black at bottom
        </label>
      </fieldset>

      <label className="flex items-center gap-2 text-sm font-normal text-slate-700">
        <input
          type="checkbox"
          checked={config.piecesVisible}
          onChange={(event) => onChange({ ...config, piecesVisible: event.target.checked })}
          disabled={disabled}
        />
        Show pieces
      </label>

      <label className="flex items-center gap-2 text-sm font-normal text-slate-700">
        <input
          type="checkbox"
          checked={config.helperMarkers}
          onChange={(event) => onChange({ ...config, helperMarkers: event.target.checked })}
          disabled={disabled}
        />
        Show coordinate markers
      </label>
    </div>
  );
}
