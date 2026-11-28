import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getEncryptionKey } from "./env";

/** Jeton aléatoire de 32 octets, encodé en base64url (43 caractères). */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Empreinte SHA-256 en hexadécimal : seule forme stockée des jetons et codes de secours. */
export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** AES-256-GCM. Format : `iv.tag.chiffré`, chaque segment en base64url. */
export function encrypt(plain: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv, { authTagLength: TAG_BYTES });
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 3) throw new Error("Données chiffrées invalides");
  const [iv, tag, data] = parts.map((p) => Buffer.from(p, "base64url"));
  // IV de 12 octets et étiquette complète de 16 octets : une étiquette tronquée affaiblirait l'authentification.
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error("Données chiffrées invalides");
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
