/**
 * Flutterwave adapter.
 *
 * Flutterwave is a pan-African payments gateway. Like Paystack, it doesn't
 * offer a consumer open-banking read API (account/transaction data from
 * third-party accounts). This adapter covers:
 *
 *  - Virtual account / sub-account data
 *  - Transaction history from your Flutterwave dashboard
 *  - Bank account resolution (BVN, account number verification)
 *
 * Full open-banking coverage (Mono/Okra scope) is NOT available through
 * Flutterwave's current API surface.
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

const BASE_URL = "https://api.flutterwave.com/v3";

async function flwFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.FLW_SECRET_KEY ?? ""}`,
        ...(options.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    throw new ProviderUnavailableError("flutterwave");
  }

  if (res.status === 401) throw new InvalidTokenError("flutterwave");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new ProviderError(
      "flutterwave",
      (err as { code?: string }).code ?? "FLW_ERROR",
      `Flutterwave API error ${res.status}`,
      res.status >= 500,
      res.status
    );
  }

  const json = (await res.json()) as { status: string; data: T; message: string };
  if (json.status !== "success") {
    throw new ProviderError("flutterwave", "FLW_FAILURE", json.message, false, 400);
  }
  return json.data;
}

export const flutterwaveAdapter: ProviderAdapter = {
  id: "flutterwave",
  name: "Flutterwave",
  supportedScopes: ["accounts", "transactions"],

  async createLinkToken({ customerId }) {
    return {
      widgetToken: `flw_direct_${customerId}`,
      provider: "flutterwave" as const,
      expiresAt: new Date(Date.now() + 3600_000),
    } satisfies LinkTokenResult;
  },

  async exchangePublicToken(publicToken) {
    return { accessToken: publicToken } satisfies ExchangeResult;
  },

  async getAccounts(_accessToken) {
    // List virtual accounts / sub-accounts associated with the FLW key
    const data = await flwFetch<Array<{
      id: number;
      account_number: string;
      bank_name: string;
      bank_code: string;
      account_name: string;
      currency: string;
      amount: number;
    }>>("/virtual-account-numbers");

    return (Array.isArray(data) ? data : []).map((a) => ({
      id: `flw_${a.id}`,
      provider: "flutterwave" as const,
      provider_account_id: String(a.id),
      name: a.account_name,
      official_name: a.account_name,
      type: "checking" as const,
      subtype: "virtual",
      currency: a.currency ?? "NGN",
      mask: a.account_number?.slice(-4) ?? null,
      institution: {
        id: a.bank_code,
        name: a.bank_name,
        country: "NG",
        logo_url: null,
      },
      status: "active" as const,
    })) satisfies Account[];
  },

  async getBalance(_accessToken, accountId) {
    const data = await flwFetch<{
      currency: string;
      available_balance: number;
      ledger_balance: number;
    }>(`/balances/NGN`);

    return {
      account_id: accountId,
      available: data?.available_balance ?? null,
      current: data?.ledger_balance ?? 0,
      limit: null,
      currency: data?.currency ?? "NGN",
      as_of: new Date().toISOString(),
    } satisfies Balance;
  },

  async getTransactions(_accessToken, opts) {
    const params = new URLSearchParams({
      count: String(opts.limit ?? 100),
      ...(opts.from ? { from: opts.from } : {}),
      ...(opts.to ? { to: opts.to } : {}),
      ...(opts.cursor ? { page: opts.cursor } : {}),
    });

    const data = await flwFetch<{
      summary: unknown[];
      transactions: Array<{
        id: number;
        tx_ref: string;
        flw_ref: string;
        amount: number;
        currency: string;
        created_at: string;
        narration: string;
        type: string;
        status: string;
      }>;
      page_info: { current_page: number; total_pages: number };
    }>(`/transactions?${params}`);

    const txns = data?.transactions ?? [];
    const transactions: Transaction[] = txns.map((t) => ({
      id: `flw_${t.id}`,
      account_id: opts.accountId,
      amount: Math.abs(t.amount),
      currency: t.currency ?? "NGN",
      date: t.created_at?.split("T")[0] ?? new Date().toISOString().split("T")[0],
      description: t.narration ?? t.tx_ref,
      merchant_name: null,
      category: [],
      type: (t.type?.toLowerCase().includes("debit") ? "debit" : "credit") as "debit" | "credit",
      status: t.status === "successful" ? ("posted" as const) : ("pending" as const),
      provider: "flutterwave" as const,
      provider_transaction_id: String(t.id),
      raw: t,
    }));

    return {
      transactions,
      cursor:
        data?.page_info?.current_page < data?.page_info?.total_pages
          ? String(data.page_info.current_page + 1)
          : null,
    };
  },

  async getIdentity(_accessToken, accountId) {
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
      const res = await fetch(`${BASE_URL}/banks/NG`, {
        headers: { Authorization: `Bearer ${env.FLW_SECRET_KEY ?? ""}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  },
};
