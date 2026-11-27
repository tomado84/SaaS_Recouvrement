import { timingSafeEqual } from "node:crypto";
import { generateSecret, generateSync, generateURI } from "otplib";
import QRCode from "qrcode";

const ISSUER = "Mandato";
const PERIOD = 30;
const DIGITS = 6;

function codeForStep(secret: string, step: number): string {
  return generateSync({
    secret,
    strategy: "totp",
    algorithm: "sha1",
    digits: DIGITS,
    period: PERIOD,
    epoch: step * PERIOD,
  });
}

function stepOf(now: Date): number {
  return Math.floor(now.getTime() / (PERIOD * 1000));
}

export function generateTotpSecret(): string {
  return generateSecret();
}

export function currentTotp(secret: string, now: Date = new Date()): string {
  return codeForStep(secret, stepOf(now));
}

export function verifyTotp(
  secret: string,
  code: string,
  lastStep: number | null,
  now: Date = new Date(),
): { ok: true; step: number } | { ok: false } {
  const normalized = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return { ok: false };
  const submitted = Buffer.from(normalized);
  const current = stepOf(now);
  let matched: number | null = null;
  // Les trois pas sont toujours évalués pour garder un temps constant.
  for (const step of [current - 1, current, current + 1]) {
    const expected = Buffer.from(codeForStep(secret, step));
    if (timingSafeEqual(expected, submitted) && matched === null) {
      matched = step;
    }
  }
  if (matched === null) return { ok: false };
  if (lastStep !== null && matched <= lastStep) return { ok: false };
  return { ok: true, step: matched };
}

export function totpUri(secret: string, email: string): string {
  return generateURI({
    strategy: "totp",
    issuer: ISSUER,
    label: email,
    secret,
    algorithm: "sha1",
    digits: DIGITS,
    period: PERIOD,
  });
}

export function totpQrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri);
}
