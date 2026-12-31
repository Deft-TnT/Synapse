// Only raise this when the client definitely did not receive an input.
// In particular a timeout after turn/start is never a safe rejection.
export class DeliveryRefused extends Error {}

export function deliveryFault(e: unknown) {
  return e instanceof DeliveryRefused
    ? { state: "FAILED", error: e.message }
    : { state: "DELIVERY_UNCERTAIN", error: String(e) };
}
