import type { ProviderId } from "../schemas";
import type { ProviderAdapter } from "./types";
import { monoAdapter } from "./mono";
import { okraAdapter } from "./okra";
import { paystackAdapter } from "./paystack";
import { flutterwaveAdapter } from "./flutterwave";

// ─── Registry ─────────────────────────────────────────────────────────────────

const adapters = new Map<ProviderId, ProviderAdapter>([
  ["mono", monoAdapter],
  ["okra", okraAdapter],
  ["paystack", paystackAdapter],
  ["flutterwave", flutterwaveAdapter],
]);

export function getAdapter(id: ProviderId): ProviderAdapter {
  const adapter = adapters.get(id);
  if (!adapter) throw new Error(`Unknown provider: ${id}`);
  return adapter;
}

/**
 * Ordered priority list for automatic failover.
 * Mono and Okra are the primary open-banking providers; Paystack and
 * Flutterwave are fallbacks for payment-history use cases.
 */
export const FAILOVER_PRIORITY: ProviderId[] = [
  "mono",
  "okra",
  "paystack",
  "flutterwave",
];

export { adapters };
