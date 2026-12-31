import type { Session } from "@agent-hud/protocol";
import antigravity from "@agent-hud/hud/assets/antigravity.png";
import chatgpt from "@agent-hud/hud/assets/chatgpt.png";
import deepseek from "@agent-hud/hud/assets/deepseek.png";
import claude from "@agent-hud/hud/assets/claude.png";
import { agents } from "./state";
const images: Record<string, string> = {
  antigravity,
  chatgpt,
  deepseek,
  claude,
};
export const Icon = ({ id }: { id: string }) => (
  <img
    className="agent-icon"
    data-agent={id}
    draggable={false}
    alt=""
    src={images[agents.find((a) => a.id === id)?.icon ?? ""]}
  />
);
export type Open = (id: string, session?: Session | string) => void;
