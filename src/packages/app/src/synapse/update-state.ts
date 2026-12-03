export type Release =
  | { status: "available"; version: string; notes?: string; page: string }
  | { status: "current" | "unconfigured" };
export type UpdateState =
  | Release
  | { status: "idle" | "checking" }
  | { status: "downloading"; received: number; total?: number }
  | { status: "installed" }
  | { status: "error"; message: string };
export class UpdateController {
  private state: UpdateState = { status: "idle" };
  private listeners = new Set<() => void>();
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(value: UpdateState) {
    this.state = value;
    for (const notify of this.listeners) notify();
  }
  async check(fetchRelease: () => Promise<Release>) {
    if (["checking", "downloading", "installed"].includes(this.state.status))
      return;
    this.set({ status: "checking" });
    try {
      this.set(await fetchRelease());
    } catch (err) {
      this.set({
        status: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  async install(
    apply: (
      version: string,
      tick: (received: number, total?: number) => void,
    ) => Promise<void>,
  ) {
    if (this.state.status !== "available") return;
    const version = this.state.version;
    const tick = (received: number, total?: number) =>
      this.set({ status: "downloading", received, total });
    tick(0);
    try {
      await apply(version, tick);
      this.set({ status: "installed" });
    } catch (err) {
      this.set({
        status: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
