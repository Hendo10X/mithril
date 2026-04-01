import { env } from "../env";

// AES-256-GCM — authenticated encryption for provider access tokens at rest.
// IV is 12 bytes (96 bits), prepended to the ciphertext, all base64url-encoded.

const ALG = { name: "AES-GCM", length: 256 } as const;
const IV_LENGTH = 12;

async function importKey(): Promise<CryptoKey> {
  const raw = Buffer.from(env.ENCRYPTION_KEY, "hex");
  return crypto.subtle.importKey("raw", raw, ALG, false, ["encrypt", "decrypt"]);
}

export async function encrypt(plaintext: string): Promise<string> {
  const key = await importKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encoded = new TextEncoder().encode(plaintext);

  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);

  // Prepend IV: base64url(iv + ciphertext)
  const combined = new Uint8Array(IV_LENGTH + ciphertext.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(ciphertext), IV_LENGTH);

  return Buffer.from(combined).toString("base64url");
}

export async function decrypt(encoded: string): Promise<string> {
  const key = await importKey();
  const combined = Buffer.from(encoded, "base64url");
  const iv = combined.subarray(0, IV_LENGTH);
  const ciphertext = combined.subarray(IV_LENGTH);

  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext
  );

  return new TextDecoder().decode(plaintext);
}
