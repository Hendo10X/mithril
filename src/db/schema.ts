import {
  pgTable,
  text,
  timestamp,
  integer,
  jsonb,
  index,
} from "drizzle-orm/pg-core";

// ─── Workspaces ──────────────────────────────────────────────────────────────
// A workspace = one company/team using the Mithril API
export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── API Keys ─────────────────────────────────────────────────────────────────
export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    keyHash: text("key_hash").notNull().unique(), // SHA-256 of raw key
    keyPrefix: text("key_prefix").notNull(),       // first 12 chars for display
    name: text("name").notNull(),
    tier: text("tier", { enum: ["free", "growth", "enterprise"] })
      .notNull()
      .default("free"),
    monthlyLimit: integer("monthly_limit").notNull().default(5000),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [index("api_keys_workspace_idx").on(t.workspaceId)]
);

// ─── Connections ──────────────────────────────────────────────────────────────
// A connection = end-user consent grant linking a customer to a provider account
export const connections = pgTable(
  "connections",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    customerId: text("customer_id").notNull(), // opaque ID from the workspace
    provider: text("provider", {
      enum: ["mono", "okra", "paystack", "flutterwave"],
    }).notNull(),
    // Encrypted provider access token (AES-256-GCM, base64url encoded)
    accessTokenEnc: text("access_token_enc").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    // CBN-compliant consent metadata
    consentRef: text("consent_ref"),           // provider's own consent reference
    grantedAt: timestamp("granted_at").defaultNow().notNull(),
    expiresAt: timestamp("expires_at"),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [
    index("connections_workspace_customer_idx").on(t.workspaceId, t.customerId),
    index("connections_provider_idx").on(t.provider),
  ]
);

// ─── Link Sessions ────────────────────────────────────────────────────────────
// Short-lived sessions used during the consent/link flow
export const linkSessions = pgTable("link_sessions", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspaces.id),
  customerId: text("customer_id").notNull(),
  providers: jsonb("providers").$type<string[]>().notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── Usage Logs ───────────────────────────────────────────────────────────────
export const usageLogs = pgTable(
  "usage_logs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    apiKeyId: text("api_key_id").notNull(),
    endpoint: text("endpoint").notNull(),
    provider: text("provider"),
    statusCode: integer("status_code").notNull(),
    latencyMs: integer("latency_ms"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("usage_workspace_month_idx").on(t.workspaceId, t.createdAt),
    index("usage_apikey_idx").on(t.apiKeyId),
  ]
);
