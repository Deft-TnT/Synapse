import type { Snapshot } from "@agent-hud/protocol";
export function QuotaSettings({
  s,
  busy,
  setIntervalMinutes,
  connectAgy,
}: {
  s: Snapshot | null;
  busy: boolean;
  setIntervalMinutes: (value: number) => void;
  connectAgy: (paths: string[]) => void;
}) {
  return (
    <section className="settings-group">
      <h3>额度更新</h3>
      <div className="setting-row">
        <span>自动刷新周期</span>
        <select
          aria-label="额度自动刷新周期"
          disabled={!s || busy}
          value={s?.settings.quotaRefreshMinutes ?? 3}
          onChange={(e) => setIntervalMinutes(Number(e.target.value))}
        >
          {[1, 3, 5, 10].map((n) => (
            <option key={n} value={n}>
              {n} 分钟
            </option>
          ))}
        </select>
      </div>
      <div className="setting-row">
        <span>Antigravity 官方 agy CLI 状态行</span>
        <input
          type="checkbox"
          aria-label="连接 agy CLI 状态行"
          checked={!!s?.settings.antigravityCliSettings?.length}
          disabled={!s || busy || s.mode === "demo"}
          onChange={() =>
            connectAgy(
              s?.settings.antigravityCliSettings?.length
                ? []
                : ["~/.gemini/antigravity-cli/settings.json"],
            )
          }
        />
      </div>
    </section>
  );
}
