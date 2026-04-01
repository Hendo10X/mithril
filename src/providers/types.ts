import type { Account, Balance, Transaction, Identity, ProviderId } from "../schemas";

// ─── Provider interface ───────────────────────────────────────────────────────

export interface TransactionOptions {
  accountId: string;
  from?: string;  // ISO 8601 date
  to?: string;
  cursor?: string;
  limit?: number;
}

export interface LinkTokenResult {
  /** Provider-specific widget token to hand to the frontend */
  widgetToken: string;
  provider: ProviderId;
  expiresAt: Date;
}

export interface ExchangeResult {
  /** Provider access token — will be encrypted at rest */
  accessToken: string;
  /** Provider's consent reference for CBN audit trail */
  consentRef?: string;
  expiresAt?: Date;
}

export interface ProviderHealth {
  provider: ProviderId;
  healthy: boolean;
  latencyMs?: number;
  checkedAt: Date;
}

/**
 * Every provider adapter must implement this interface.
 * All methods receive the decrypted provider access token for that connection.
 */
export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly name: string;
  readonly supportedScopes: string[];

  /** Create a short-lived widget/link token for the end-user consent flow */
  createLinkToken(opts: {
    customerId: string;
    scopes: string[];
    redirectUrl?: string;
  }): Promise<LinkTokenResult>;

  /** Exchange a public token (from the widget callback) for a persistent access token */
  exchangePublicToken(publicToken: string): Promise<ExchangeResult>;

  /** List all accounts visible under this access token */
  getAccounts(accessToken: string): Promise<Account[]>;

  /** Get the balance for a specific account */
  getBalance(accessToken: string, accountId: string): Promise<Balance>;

  /** Get transaction history */
  getTransactions(
    accessToken: string,
    opts: TransactionOptions
  ): Promise<{ transactions: Transaction[]; cursor: string | null }>;

  /** Get account holder identity / KYC data */
  getIdentity(accessToken: string, accountId: string): Promise<Identity>;

  /** Probe provider availability */
  healthCheck(): Promise<boolean>;
}

// ─── Errors ───────────────────────────────────────────────────────────────────

export class ProviderError extends Error {
  constructor(
    public readonly provider: ProviderId,
    public readonly code: string,
    message: string,
    public readonly retryable: boolean = false,
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export class ProviderUnavailableError extends ProviderError {
  constructor(provider: ProviderId) {
    super(provider, "PROVIDER_UNAVAILABLE", `${provider} is currently unavailable`, true, 503);
    this.name = "ProviderUnavailableError";
  }
}

export class InvalidTokenError extends ProviderError {
  constructor(provider: ProviderId) {
    super(provider, "INVALID_TOKEN", `Access token rejected by ${provider}`, false, 401);
    this.name = "InvalidTokenError";
  }
}
