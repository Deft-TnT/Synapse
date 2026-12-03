// Only processes and turns started by this relay can be interrupted.
const owned = new Map<string, () => Promise<void>>();
const key = (client: string, id: string) => JSON.stringify([client, id]);
export function trackTurn(
  client: string,
  id: string,
  stop: () => Promise<void>,
) {
  owned.set(key(client, id), stop);
  return () => {
    if (owned.get(key(client, id)) === stop) owned.delete(key(client, id));
  };
}
export async function interruptOwned(client: string, id: string) {
  const stop = owned.get(key(client, id));
  if (!stop)
    return "No local handle for the exact native turn. Workflow cancelled; native stop unconfirmed.";
  try {
    await stop();
    return "Cancellation requested for the bound native turn.";
  } catch {
    return "Native cancellation unconfirmed.";
  }
}
