import { z } from "zod";

// ─── Shared ───────────────────────────────────────────────────────────────────

export const ProviderId = z.enum(["mono", "okra", "paystack", "flutterwave"]);
export type ProviderId = z.infer<typeof ProviderId>;

export const CurrencyCode = z.string().length(3); // ISO 4217

export const AccountType = z.enum([
  "checking",
  "savings",
  "credit",
  "investment",
  "loan",
  "other",
]);

// ─── Institution ──────────────────────────────────────────────────────────────

export const Institution = z.object({
  id: z.string(),
  name: z.string(),
  /** ISO 3166-1 alpha-2 */
  country: z.string().length(2).default("NG"),
  logo_url: z.string().url().nullable().default(null),
});
export type Institution = z.infer<typeof Institution>;

// ─── Account ─────────────────────────────────────────────────────────────────

export const Account = z.object({
  /** Mithril-canonical account ID */
  id: z.string(),
  provider: ProviderId,
  /** Provider's native account ID */
  provider_account_id: z.string(),
  name: z.string(),
  official_name: z.string().nullable(),
  type: AccountType,
  subtype: z.string().nullable(),
  currency: CurrencyCode,
  /** Last 4 digits / mask */
  mask: z.string().max(4).nullable(),
  institution: Institution,
  status: z.enum(["active", "inactive", "closed"]),
});
export type Account = z.infer<typeof Account>;

// ─── Balance ─────────────────────────────────────────────────────────────────

export const Balance = z.object({
  account_id: z.string(),
  /** Available balance (after pending transactions) */
  available: z.number().nullable(),
  /** Ledger / current balance */
  current: z.number(),
  /** Credit limit, for credit accounts */
  limit: z.number().nullable(),
  currency: CurrencyCode,
  /** ISO 8601 datetime at which balances were last refreshed */
  as_of: z.string().datetime(),
});
export type Balance = z.infer<typeof Balance>;

// ─── Transaction ─────────────────────────────────────────────────────────────

export const TransactionType = z.enum(["debit", "credit"]);
export const TransactionStatus = z.enum(["pending", "posted"]);

export const Transaction = z.object({
  /** Mithril-canonical transaction ID */
  id: z.string(),
  account_id: z.string(),
  /** Positive amount in the smallest currency unit */
  amount: z.number().positive(),
  currency: CurrencyCode,
  /** ISO 8601 date of the transaction */
  date: z.string().date(),
  description: z.string(),
  merchant_name: z.string().nullable(),
  /** Hierarchical category path, e.g. ["Food", "Restaurants"] */
  category: z.array(z.string()),
  type: TransactionType,
  status: TransactionStatus,
  provider: ProviderId,
  provider_transaction_id: z.string(),
  /** Original provider payload — useful for debugging / edge cases */
  raw: z.unknown().optional(),
});
export type Transaction = z.infer<typeof Transaction>;

// ─── Identity ────────────────────────────────────────────────────────────────

export const IdentityEmail = z.object({
  value: z.string().email(),
  type: z.enum(["personal", "work", "other"]).default("personal"),
  primary: z.boolean().default(false),
});

export const IdentityPhone = z.object({
  value: z.string(),
  type: z.enum(["mobile", "home", "work", "other"]).default("mobile"),
  primary: z.boolean().default(false),
});

export const IdentityAddress = z.object({
  street: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  country: z.string().length(2).default("NG"),
  postal_code: z.string().nullable(),
  primary: z.boolean().default(false),
});

export const Identity = z.object({
  account_id: z.string(),
  names: z.array(z.string()),
  emails: z.array(IdentityEmail),
  phones: z.array(IdentityPhone),
  addresses: z.array(IdentityAddress),
  /** Bank Verification Number (Nigeria-specific, 11 digits) */
  bvn: z.string().length(11).nullable(),
  date_of_birth: z.string().date().nullable(),
  gender: z.enum(["male", "female", "other"]).nullable(),
});
export type Identity = z.infer<typeof Identity>;

// ─── Request/Response envelopes ───────────────────────────────────────────────

export function success<T>(data: T, meta?: Record<string, unknown>) {
  return { ok: true, data, ...(meta ? { meta } : {}) } as const;
}

export function paginated<T>(
  data: T[],
  cursor: string | null,
  total?: number
) {
  return {
    ok: true,
    data,
    meta: { cursor, ...(total !== undefined ? { total } : {}) },
  } as const;
}
