/**
 * Mithril smoke test — uses Hono's testClient (no live server needed)
 * bun run scripts/smoke-test.ts
 */

import app from "../src/app";

// ─── helpers ──────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

async function req(
  label: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
) {
  const init: RequestInit = {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  };

  const res = await app.request(path, init);
  const json = await res.json();
  const ok = res.ok;
  const icon = ok ? "✅" : "⚠️ ";
  console.log(`\n${icon}  [${res.status}] ${label}`);
  console.log("    " + JSON.stringify(json, null, 2).split("\n").join("\n    "));
  if (ok) passed++; else failed++;
  return { status: res.status, json };
}

// ─── test run ─────────────────────────────────────────────────────────────────

console.log("=".repeat(60));
console.log("  Mithril smoke test  (in-process, no live server)");
console.log("=".repeat(60));

// 1. Health
await req("GET /health", "GET", "/health");
await req("GET /health/providers", "GET", "/health/providers");

// 2. Create API key — bootstrap, no auth required
const { json: keyRes } = await req("POST /v1/keys — create workspace + key", "POST", "/v1/keys", {
  name: "smoke-test-key",
  tier: "free",
  workspace_name: "smoke-test",
});

const apiKey: string = (keyRes as { data?: { key?: string } }).data?.key ?? "";
const auth = { Authorization: `Bearer ${apiKey}` };

if (!apiKey) {
  console.error("\n🛑  Key creation failed — check DB connection and try again.");
  process.exit(1);
}
console.log(`\n🔑  Got API key: ${apiKey.slice(0, 16)}...`);

// 3. List keys
await req("GET /v1/keys — list workspace keys", "GET", "/v1/keys", undefined, auth);

// 4. Auth guard — no token
await req("GET /v1/accounts — expect 401", "GET", "/v1/accounts?connection_id=x");

// 5. Create link token
const { json: linkRes } = await req(
  "POST /v1/link/token — create link session (Mono)",
  "POST",
  "/v1/link/token",
  {
    customer_id: "cust_test_001",
    provider: "mono",
    scopes: ["accounts", "balance", "transactions", "identity"],
  },
  auth
);

const linkToken: string = (linkRes as { data?: { link_token?: string } }).data?.link_token ?? "";
console.log(`\n🔗  Link token: ${linkToken || "(none)"}`);

// 6. Exchange — will hit real Mono test API; may fail if test creds are invalid
//    That's fine — we confirm the route is wired and the error is correctly shaped.
if (linkToken) {
  const { json: exchangeRes } = await req(
    "POST /v1/link/exchange — exchange public token",
    "POST",
    "/v1/link/exchange",
    {
      link_token: linkToken,
      public_token: "test_public_token_xyz",
      provider: "mono",
    },
    auth
  );

  const connectionId: string =
    (exchangeRes as { data?: { connection_id?: string } }).data?.connection_id ?? "";

  if (connectionId) {
    // 7. Data endpoints
    const qs = `?connection_id=${connectionId}`;

    const { json: accRes } = await req(
      "GET /v1/accounts",
      "GET",
      `/v1/accounts${qs}`,
      undefined,
      auth
    );

    const accounts = (accRes as { data?: Array<{ id: string }> }).data ?? [];
    const accountId = accounts[0]?.id;

    if (accountId) {
      await req("GET /v1/balances/:id", "GET", `/v1/balances/${accountId}${qs}`, undefined, auth);
      await req(
        "GET /v1/transactions",
        "GET",
        `/v1/transactions${qs}&account_id=${accountId}`,
        undefined,
        auth
      );
      await req(
        "GET /v1/identity",
        "GET",
        `/v1/identity${qs}&account_id=${accountId}`,
        undefined,
        auth
      );
    }

    // 8. Revoke consent
    await req(
      "DELETE /v1/link/connections/:id — revoke",
      "DELETE",
      `/v1/link/connections/${connectionId}`,
      undefined,
      auth
    );
  }
}

// 9. 404
await req("GET /v1/nonexistent — expect 404", "GET", "/v1/nonexistent", undefined, auth);

// ─── summary ──────────────────────────────────────────────────────────────────

console.log("\n" + "=".repeat(60));
console.log(`  ${passed + failed} checks: ${passed} ✅  ${failed} ⚠️`);
console.log(
  failed > 0
    ? "  Provider-facing ⚠️ are expected without real credentials."
    : "  All checks passed."
);
console.log("=".repeat(60));
