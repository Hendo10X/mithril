/**
 * Paystack adapter.
 *
 * Paystack is primarily a payments processor. It exposes account/identity data
 * through its Transfers API (resolving account numbers) and the Identity API
 * (BVN lookup, address verification). It does NOT provide a full open-banking
 * data API like Mono/Okra, so:
 *
 *  - createLinkToken / exchangePublicToken aren't needed (no widget flow)
 *  - getAccounts returns recipient account data
 *  - getTransactions returns the business's payment history, NOT end-user txns
 *
 * This adapter is included for completeness and for cases where a Mithril
 * customer wants to validate Nigerian bank accounts or look up transfers.
 */

import type { Account, Balance, Transaction, Identity } from "../schemas";
import type {
  ProviderAdapter,
  LinkTokenResult,
  ExchangeResult,
  TransactionOptions,
} from "./types";
import { ProviderError, ProviderUnavailableError, InvalidTokenError } from "./types";
import { env } from "../env";

const BASE_URL = "https://api.paystack.co";

async function paystackFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY ?? ""}`,
        ...(options.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    throw new ProviderUnavailableError("paystack");
  }

  if (res.status === 401) throw new InvalidTokenError("paystack");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new ProviderError(
      "paystack",
      (err as { error?: string }).error ?? "PAYSTACK_ERROR",
      `Paystack API error ${res.status}`,
      res.status >= 500,
      res.status
    );
  }

  const json = (await res.json()) as { status: boolean; data: T; message: string };
  if (!json.status) {
    throw new ProviderError("paystack", "PAYSTACK_FAILURE", json.message, false, 400);
  }
  return json.data;
}

export const paystackAdapter: ProviderAdapter = {
  id: "paystack",
  name: "Paystack",
  // Paystack's data scope is limited vs dedicated open-banking providers
  supportedScopes: ["accounts", "balance", "transactions"],

  async createLinkToken({ customerId }) {
    // Paystack uses a direct API key model — no widget link flow.
    // We return a synthetic token so the registry can still treat it uniformly.
    return {
      widgetToken: `paystack_direct_${customerId}`,
      provider: "paystack" as const,
      expiresAt: new Date(Date.now() + 3600_000),
    } satisfies LinkTokenResult;
  },

  async exchangePublicToken(publicToken) {
    return { accessToken: publicToken } satisfies ExchangeResult;
  },

  async getAccounts(accessToken) {
    // accessToken here is expected to be a Paystack customer ID or reference
    const data = await paystackFetch<Array<{
      id: number;
      account_name: string;
      account_number: string;
      bank: { name: string; slug: string; id: number };
      currency: string;
    }>>(`/customer/${accessToken}/bank-accounts`);

    return (data ?? []).map((a) => ({
      id: `paystack_${a.id}`,
      provider: "paystack" as const,
      provider_account_id: String(a.id),
      name: a.account_name,
      official_name: a.account_name,
      type: "checking" as const,
      subtype: null,
      currency: a.currency ?? "NGN",
      mask: a.account_number?.slice(-4) ?? null,
      institution: {
        id: a.bank.slug,
        name: a.bank.name,
        country: "NG",
        logo_url: null,
      },
      status: "active" as const,
    })) satisfies Account[];
  },

  async getBalance(_accessToken, accountId) {
    // Paystack does not expose live balances for third-party accounts.
    // Return a stub balance to keep the interface consistent.
    return {
      account_id: accountId,
      available: null,
      current: 0,
      limit: null,
      currency: "NGN",
      as_of: new Date().toISOString(),
    } satisfies Balance;
  },

  async getTransactions(accessToken, opts) {
    const params = new URLSearchParams({
      perPage: String(opts.limit ?? 100),
      ...(opts.from ? { from: opts.from } : {}),
      ...(opts.to ? { to: opts.to } : {}),
      ...(opts.cursor ? { page: opts.cursor } : {}),
    });

    const data = await paystackFetch<{
      data: Array<{
        id: number;
        reference: string;
        amount: number;
        currency: string;
        paid_at: string;
        created_at: string;
        status: string;
        gateway_response: string;
        channel: string;
        metadata: unknown;
      }>;
      meta: { next_cursor: string | null };
    }>(`/transaction?${params}`);

    // data from paystackFetch is the `data` field; Paystack list endpoint wraps differently
    const rawData = data as unknown;
    const txns: Array<{
      id: number;
      reference: string;
      amount: number;
      currency: string;
      paid_at: string;
      status: string;
    }> = Array.isArray(rawData) ? rawData : ((rawData as { data?: unknown[] }).data ?? []) as Array<{
      id: number;
      reference: string;
      amount: number;
      currency: string;
      paid_at: string;
      status: string;
    }>;
    const transactions: Transaction[] = (txns as Array<{
      id: number;
      reference: string;
      amount: number;
      currency: string;
      paid_at: string;
      status: string;
    }>).map((t) => ({
      id: `paystack_${t.id}`,
      account_id: opts.accountId,
      amount: t.amount / 100,
      currency: t.currency ?? "NGN",
      date: t.paid_at?.split("T")[0] ?? new Date().toISOString().split("T")[0],
      description: t.reference,
      merchant_name: null,
      category: [],
      type: "credit" as const,
      status: t.status === "success" ? ("posted" as const) : ("pending" as const),
      provider: "paystack" as const,
      provider_transaction_id: String(t.id),
      raw: t,
    }));

    return { transactions, cursor: null };
  },

  async getIdentity(_accessToken, accountId) {
    // Paystack identity requires a separate BVN lookup product
    return {
      account_id: accountId,
      names: [],
      emails: [],
      phones: [],
      addresses: [],
      bvn: null,
      date_of_birth: null,
      gender: null,
    } satisfies Identity;
  },

  async healthCheck() {
    try {
      const res = await fetch(`${BASE_URL}/bank`, {
        headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY ?? ""}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  },
};
