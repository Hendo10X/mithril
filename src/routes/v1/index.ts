import { Hono } from "hono";
import { authMiddleware } from "../../middleware/auth";
import { rateLimitMiddleware } from "../../middleware/rate-limit";
import linkRouter from "./link";
import accountsRouter from "./accounts";
import balancesRouter from "./balances";
import transactionsRouter from "./transactions";
import identityRouter from "./identity";
import keysRouter from "./keys";

const v1 = new Hono();

// /v1/keys — POST is unauthenticated bootstrap; GET + DELETE self-authenticate
// (see keys.ts — authMiddleware is applied per-handler there)
v1.route("/keys", keysRouter);

// All data routes require a valid API key + monthly quota check
const protected_ = new Hono();
protected_.use("*", authMiddleware);
protected_.use("*", rateLimitMiddleware);
protected_.route("/link", linkRouter);
protected_.route("/accounts", accountsRouter);
protected_.route("/balances", balancesRouter);
protected_.route("/transactions", transactionsRouter);
protected_.route("/identity", identityRouter);

v1.route("/", protected_);

export default v1;
