import type { Account, Balance, Transaction, Identity } from "../schemas";
import type {
  ProviderAdapter,
  LinkTokenResult,
  ExchangeResult,
  TransactionOptions,
} from "./types";
import { ProviderError, ProviderUnavailableError, InvalidTokenError } from "./types";
import { env } from "../env";

const BASE_URL = "https://api.okra.ng/v2";

async function okraFetch<T>(
  path: string,
  body: Record<string, unknown> = {}
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.OKRA_SECRET ?? ""}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ProviderUnavailableError("okra");
  }

  if (res.status === 401) throw new InvalidTokenError("okra");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new ProviderError(
      "okra",
      (err as { error?: string }).error ?? "OKRA_ERROR",
      `Okra API error ${res.status}`,
      res.status >= 500,
      res.status
    );
  }

  const json = (await res.json()) as { status: string; data: T };
  if (json.status !== "success") {
    throw new ProviderError("okra", "OKRA_FAILURE", "Okra returned non-success status", false, 400);
  }
  return json.data;
}

export const okraAdapter: ProviderAdapter = {
  id: "okra",
  name: "Okra",
  supportedScopes: ["accounts", "balance", "transactions", "identity"],

  async createLinkToken({ customerId, scopes }) {
    const data = await okraFetch<{ token: string; expiry: string }>(
      "/widget/token/create",
      {
        clientToken: env.OKRA_CLIENT_TOKEN,
        user_id: customerId,
        products: scopes,
      }
    );
    return {
      widgetToken: data.token,
      provider: "okra" as const,
      expiresAt: new Date(data.expiry ?? Date.now() + 3600_000),
    } satisfies LinkTokenResult;
  },

  async exchangePublicToken(publicToken) {
    // Okra uses the record ID directly — no exchange step needed
    return { accessToken: publicToken } satisfies ExchangeResult;
  },

  async getAccounts(accessToken) {
    const data = await okraFetch<{
      account: Array<{
        _id: string;
        nuban: string;
        name: string;
        currency_code: string;
        type: string;
        status: string;
        bank: { name: string; slug: string };
      }>;
    }>("/accounts/getByCustomer", { customer_id: accessToken });

    return (data.account ?? []).map((a) => ({
      id: `okra_${a._id}`,
      provider: "okra" as const,
      provider_account_id: a._id,
      name: a.name,
      official_name: null,
      type: normalizeOkraType(a.type),
      subtype: a.type,
      currency: a.currency_code ?? "NGN",
      mask: a.nuban?.slice(-4) ?? null,
      institution: {
        id: a.bank.slug,
        name: a.bank.name,
        country: "NG",
        logo_url: null,
      },
      status: a.status === "active" ? ("active" as const) : ("inactive" as const),
    })) satisfies Account[];
  },

  async getBalance(accessToken, accountId) {
    const data = await okraFetch<{
      balance: Array<{
        available_balance: number;
        ledger_balance: number;
        currency_code: string;
        updated_at: string;
      }>;
    }>("/balance/getByCustomer", { customer_id: accessToken });

    const b = data.balance?.[0];
    return {
      account_id: accountId,
      available: b?.available_balance ?? null,
      current: b?.ledger_balance ?? 0,
      limit: null,
      currency: b?.currency_code ?? "NGN",
      as_of: b?.updated_at ?? new Date().toISOString(),
    } satisfies Balance;
  },

  async getTransactions(accessToken, opts) {
    const data = await okraFetch<{
      transaction: Array<{
        _id: string;
        amount: number;
        date: string;
        notes: string;
        credit_debit: "Credit" | "Debit";
        category: string;
        status: string;
      }>;
      pagination: { pageSize: number; after: string | null };
    }>("/transactions/getByCustomer", {
      customer_id: accessToken,
      from: opts.from,
      to: opts.to,
      limit: opts.limit ?? 100,
      page: opts.cursor ? Number(opts.cursor) : 1,
    });

    const transactions: Transaction[] = (data.transaction ?? []).map((t) => ({
      id: `okra_${t._id}`,
      account_id: opts.accountId,
      amount: Math.abs(t.amount),
      currency: "NGN",
      date: t.date.split("T")[0],
      description: t.notes,
      merchant_name: null,
      category: t.category ? [t.category] : [],
      type: (t.credit_debit === "Credit" ? "credit" : "debit") as "credit" | "debit",
      status: "posted" as const,
      provider: "okra" as const,
      provider_transaction_id: t._id,
      raw: t,
    }));

    return { transactions, cursor: data.pagination?.after ?? null };
  },

  async getIdentity(accessToken, accountId) {
    const data = await okraFetch<{
      identity: Array<{
        fullname: string;
        email: string;
        phone: string;
        bvn: string;
        dob: string;
        gender: string;
        address: string;
      }>;
    }>("/identity/getByCustomer", { customer_id: accessToken });

    const id = data.identity?.[0];
    return {
      account_id: accountId,
      names: id?.fullname ? [id.fullname] : [],
      emails: id?.email
        ? [{ value: id.email, type: "personal" as const, primary: true }]
        : [],
      phones: id?.phone
        ? [{ value: id.phone, type: "mobile" as const, primary: true }]
        : [],
      addresses: id?.address
        ? [
            {
              street: id.address,
              city: null,
              state: null,
              country: "NG",
              postal_code: null,
              primary: true,
            },
          ]
        : [],
      bvn: id?.bvn ?? null,
      date_of_birth: id?.dob ? id.dob.split("T")[0] : null,
      gender: (id?.gender?.toLowerCase() as "male" | "female" | "other") ?? null,
    } satisfies Identity;
  },

  async healthCheck() {
    try {
      const res = await fetch(`${BASE_URL}/status`, {
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  },
};

function normalizeOkraType(
  raw: string
): "checking" | "savings" | "credit" | "investment" | "loan" | "other" {
  const t = raw?.toLowerCase();
  if (t?.includes("saving")) return "savings";
  if (t?.includes("current")) return "checking";
  if (t?.includes("credit")) return "credit";
  return "other";
}
