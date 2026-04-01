import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(3000),

  // PostgreSQL
  DATABASE_URL: z.string().min(1),

  // 32-byte hex key for AES-256-GCM (provider token encryption)
  ENCRYPTION_KEY: z.string().length(64),

  // Mono
  MONO_SECRET_KEY: z.string().optional(),
  MONO_APP_SECRET: z.string().optional(),

  // Okra
  OKRA_CLIENT_TOKEN: z.string().optional(),
  OKRA_SECRET: z.string().optional(),

  // Paystack
  PAYSTACK_SECRET_KEY: z.string().optional(),

  // Flutterwave
  FLW_SECRET_KEY: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:");
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
