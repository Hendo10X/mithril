import app from "./app";
import { env } from "./env";
import { logger } from "./services/logger";

const server = Bun.serve({
  port: env.PORT,
  fetch: app.fetch,
});

logger.info(
  { port: env.PORT, env: env.NODE_ENV },
  `Mithril API running on http://localhost:${env.PORT}`
);

export default server;
