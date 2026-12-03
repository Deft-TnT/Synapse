import { Sun, Moon, Monitor as Screen } from "lucide-react";
import type { Theme } from "./state";
import { update } from "./preferences";
export function ThemePicker({
  value,
  short = false,
}: {
  value: Theme;
  short?: boolean;
}) {
  return (
    <div
      className={"segments theme " + (short ? "compact" : "")}
      role="group"
      aria-label="外观主题"
    >
      {(
        [
          ["light", "浅色", Sun],
          ["dark", "深色", Moon],
          ["system", "跟随系统", Screen],
        ] as const
      ).map(([id, label, I]) => (
        <button
          key={id}
          title={label}
          aria-label={label}
          aria-pressed={value === id}
          onClick={() => update({ theme: id })}
        >
          <I size={14} />
          {!short && label}
        </button>
      ))}
    </div>
  );
}
