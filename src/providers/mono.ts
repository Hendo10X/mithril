import { nanoid } from "nanoid";
import type { Account, Balance, Transaction, Identity } from "../schemas";
import type {
  ProviderAdapter,
  LinkTokenResult,
  ExchangeResult,
  TransactionOptions,
} from "./types";
import { ProviderError, ProviderUnavailableError, InvalidTokenError } from "./types";
import { env } from "../env";

const BASE_URL = "https://api.withmono.com";

async function monoFetch<T>(
  path: string,
  options: RequestInit & { accessToken?: string } = {}
): Promise<T> {
  const { accessToken, ...init } = options;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "mono-sec-key": env.MONO_SECRET_KEY ?? "",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new ProviderUnavailableError("mono");
  }

  if (res.status === 401) throw new InvalidTokenError("mono");
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ProviderError(
      "mono",
      (body as { error?: string }).error ?? "MONO_ERROR",
      `Mono API error ${res.status}`,
      res.status >= 500,
      res.status
    );
  }

  return res.json() as Promise<T>;
}

export const monoAdapter: ProviderAdapter = {
  id: "mono",
  name: "Mono",
  supportedScopes: ["accounts", "balance", "transactions", "identity"],

  async createLinkToken({ customerId, scopes }) {
    const data = await monoFetch<{ token: string; expires: string }>(
      "/v2/connect/session/initiate",
      {
        method: "POST",
        body: JSON.stringify({
          app: env.MONO_APP_SECRET,
          scope: scopes.join(","),
          reference: customerId,
        }),
      }
    );
    return {
      widgetToken: data.token,
      provider: "mono" as const,
      expiresAt: new Date(data.expires),
    } satisfies LinkTokenResult;
  },

  async exchangePublicToken(publicToken) {
    const data = await monoFetch<{ id: string; created_at: string }>(
      "/v1/account/auth",
      {
        method: "POST",
        body: JSON.stringify({ code: publicToken }),
      }
    );
    return {
      accessToken: data.id,
    } satisfies ExchangeResult;
  },

  async getAccounts(accessToken) {
    const data = await monoFetch<{
      meta: { data_status: string };
      account: {
        _id: string;
        name: string;
        currency: string;
        type: string;
        accountNumber: string;
        balance: number;
        institution: { name: string; bankCode: string; type: string };
      };
    }>("/v1/accounts", { accessToken });

    const a = data.account;
    return [
      {
        id: `mono_${a._id}`,
        provider: "mono" as const,
        provider_account_id: a._id,
        name: a.name,
        official_name: null,
        type: normalizeAccountType(a.type),
        subtype: a.type,
        currency: a.currency ?? "NGN",
        mask: a.accountNumber?.slice(-4) ?? null,
        institution: {
          id: a.institution.bankCode,
          name: a.institution.name,
          country: "NG",
          logo_url: null,
        },
        status: "active" as const,
      } satisfies Account,
    ];
  },

  async getBalance(accessToken, _accountId) {
    const data = await monoFetch<{
      balance: number;
      currency: string;
      meta: { data_status: string };
    }>("/v1/accounts/balance", { accessToken });

    return {
      account_id: _accountId,
      available: data.balance / 100,
      current: data.balance / 100,
      limit: null,
      currency: data.currency ?? "NGN",
      as_of: new Date().toISOString(),
    } satisfies Balance;
  },

  async getTransactions(accessToken, opts) {
    const params = new URLSearchParams();
    if (opts.from) params.set("start", opts.from);
    if (opts.to) params.set("end", opts.to);
    if (opts.limit) params.set("paginate", "true");
    if (opts.cursor) params.set("page", opts.cursor);

    const data = await monoFetch<{
      data: Array<{
        _id: string;
        amount: number;
        date: string;
        narration: string;
        type: "debit" | "credit";
        category: string;
        balance: number;
      }>;
      meta: { next: string | null; previous: string | null; total: number };
      paging: { total: number; page: number; previous: string | null; next: string | null };
    }>(`/v2/accounts/transactions?${params}`, { accessToken });

    const transactions: Transaction[] = (data.data ?? []).map((t) => ({
      id: `mono_${t._id}`,
      account_id: opts.accountId,
      amount: Math.abs(t.amount / 100),
      currency: "NGN",
      date: t.date.split("T")[0],
      description: t.narration,
      merchant_name: null,
      category: t.category ? [t.category] : [],
      type: t.type,
      status: "posted" as const,
      provider: "mono" as const,
      provider_transaction_id: t._id,
      raw: t,
    }));

    return { transactions, cursor: data.paging?.next ?? null };
  },

  async getIdentity(accessToken, accountId) {
    const data = await monoFetch<{
      fullName: string;
      email: string;
      phone: string;
      gender: string;
      dob: string;
      maritalStatus: string;
      bvn: string;
      address: { street: string; city: string; state: string };
    }>("/v1/accounts/identity", { accessToken });

    return {
      account_id: accountId,
      names: data.fullName ? [data.fullName] : [],
      emails: data.email
        ? [{ value: data.email, type: "personal" as const, primary: true }]
        : [],
      phones: data.phone
        ? [{ value: data.phone, type: "mobile" as const, primary: true }]
        : [],
      addresses: data.address
        ? [
            {
              street: data.address.street ?? null,
              city: data.address.city ?? null,
              state: data.address.state ?? null,
              country: "NG",
              postal_code: null,
              primary: true,
            },
          ]
        : [],
      bvn: data.bvn ?? null,
      date_of_birth: data.dob ? data.dob.split("T")[0] : null,
      gender:
        (data.gender?.toLowerCase() as "male" | "female" | "other") ?? null,
    } satisfies Identity;
  },

  async healthCheck() {
    try {
      const res = await fetch(`${BASE_URL}/v1/status`, {
        headers: { "mono-sec-key": env.MONO_SECRET_KEY ?? "" },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  },
};

function normalizeAccountType(
  raw: string
): "checking" | "savings" | "credit" | "investment" | "loan" | "other" {
  const t = raw?.toLowerCase();
  if (t?.includes("saving")) return "savings";
  if (t?.includes("current") || t?.includes("checking")) return "checking";
  if (t?.includes("credit")) return "credit";
  if (t?.includes("loan")) return "loan";
  if (t?.includes("invest")) return "investment";
  return "other";
}
