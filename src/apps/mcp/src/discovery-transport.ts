import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

type Message = Parameters<StdioServerTransport["send"]>[0];

// Modern clients (e.g. DSH 0.4) may use discovery + subscriptions/listen
// without an initialized notification. Count a real tools/list reply only.
// No stdin tee, no startup heartbeat, and no work on discovery-only probes.
export class DiscoveryTransport extends StdioServerTransport {
  listed?: () => Promise<boolean>;
  override async send(message: Message) {
    await super.send(message);
    if (!this.listed || !("result" in message)) return;
    const list = message.result?.tools;
    if (!Array.isArray(list) || !list.some((t) => t?.name === "delegate_task"))
      return;
    const authenticate = this.listed;
    this.listed = undefined;
    void authenticate();
  }
}
