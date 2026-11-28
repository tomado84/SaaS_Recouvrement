import "server-only";
import type { PostalAddress } from "@/lib/domain/normalize";
import { db } from "./db";

/** Saisie validée d'un nouveau mandant (contrôles de format faits par l'action). */
export type MandantRecordInput = {
  name: string;
  siren: string | null;
  email: string | null;
  address: PostalAddress;
  convention: {
    reference: string;
    signedAt: Date;
    debtorScope: "B2B" | "B2C" | "MIXED";
    feeRateBps: number;
    remittanceDays: number;
  };
};

const trimOrNull = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t === "" ? null : t;
};

/** Crée un mandant de l'agence, avec son adresse postale et sa première convention. */
export async function createMandantRecord(organizationId: string, data: MandantRecordInput) {
  const c = data.convention;
  return db.mandant.create({
    data: {
      organizationId,
      name: data.name.trim(),
      siren: trimOrNull(data.siren),
      email: trimOrNull(data.email),
      addressLine1: trimOrNull(data.address.addressLine1),
      addressLine2: trimOrNull(data.address.addressLine2),
      postalCode: trimOrNull(data.address.postalCode),
      city: trimOrNull(data.address.city),
      country: trimOrNull(data.address.country) ?? "FR",
      conventions: {
        create: {
          organizationId,
          reference: c.reference,
          signedAt: c.signedAt,
          validFrom: c.signedAt,
          debtorScope: c.debtorScope,
          feeRateBps: c.feeRateBps,
          remittanceDays: c.remittanceDays,
          allocationOrder: ["PRINCIPAL", "INTEREST", "PENALTY", "FIXED_INDEMNITY", "OTHER"],
        },
      },
    },
  });
}
