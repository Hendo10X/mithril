import { nanoid } from "nanoid";
import { eq, and, isNull, sql } from "drizzle-orm";
import { db, apiKeys, workspaces, usageLogs } from "../db";

// ─── Key generation ───────────────────────────────────────────────────────────

const KEY_PREFIX = "mth_";
const KEY_LENGTH = 40; // characters after prefix

/**
 * Generates a new API key, hashes it with SHA-256, stores the hash.
 * Returns the raw key ONCE — it cannot be recovered after this call.
 */
export async function createApiKey(opts: {
  workspaceId: string;
  name: string;
  tier?: "free" | "growth" | "enterprise";
}) {
  const rawKey = `${KEY_PREFIX}${nanoid(KEY_LENGTH)}`;
  const keyHash = await hashKey(rawKey);
  const keyPrefix = rawKey.slice(0, KEY_PREFIX.length + 8);
  const id = nanoid();

  const monthlyLimit =
    opts.tier === "enterprise" ? 10_000_000
    : opts.tier === "growth"  ? 100_000
    : 5_000;

  await db.insert(apiKeys).values({
    id,
    workspaceId: opts.workspaceId,
    keyHash,
    keyPrefix,
    name: opts.name,
    tier: opts.tier ?? "free",
    monthlyLimit,
  });

  return { id, rawKey, keyPrefix };
}

export async function hashKey(raw: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw)
  );
  return Buffer.from(buf).toString("hex");
}

// ─── Validation ───────────────────────────────────────────────────────────────

export interface ValidatedKey {
  id: string;
  workspaceId: string;
  tier: string;
  monthlyLimit: number;
}

export async function validateApiKey(
  raw: string
): Promise<ValidatedKey | null> {
  const keyHash = await hashKey(raw);

  const [row] = await db
    .select({
      id: apiKeys.id,
      workspaceId: apiKeys.workspaceId,
      tier: apiKeys.tier,
      monthlyLimit: apiKeys.monthlyLimit,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
    .limit(1);

  return row ?? null;
}

// ─── Usage tracking ───────────────────────────────────────────────────────────

export async function recordUsage(opts: {
  workspaceId: string;
  apiKeyId: string;
  endpoint: string;
  provider?: string;
  statusCode: number;
  latencyMs?: number;
}) {
  await db.insert(usageLogs).values({
    id: nanoid(),
    workspaceId: opts.workspaceId,
    apiKeyId: opts.apiKeyId,
    endpoint: opts.endpoint,
    provider: opts.provider ?? null,
    statusCode: opts.statusCode,
    latencyMs: opts.latencyMs ?? null,
  });
}

/**
 * Count API calls made by a workspace in the current calendar month.
 */
export async function getMonthlyUsage(workspaceId: string): Promise<number> {
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);

  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(usageLogs)
    .where(
      and(
        eq(usageLogs.workspaceId, workspaceId),
        sql`${usageLogs.createdAt} >= ${start.toISOString()}`
      )
    );

  return Number(row?.count ?? 0);
}

// ─── Workspace bootstrap ──────────────────────────────────────────────────────

export async function createWorkspace(name: string) {
  const id = nanoid();
  await db.insert(workspaces).values({ id, name });
  return { id };
}
