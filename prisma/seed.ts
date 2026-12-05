/**
 * Données de démonstration 100 % fictives (emails @demo.test / @example.com, SIREN inventés).
 * Lancer : npm run db:seed
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type ClaimComponent, type DossierStatus } from "../src/generated/prisma/client";
import { encrypt } from "../src/lib/server/crypto";
import { currentTotp } from "../src/lib/server/auth/totp";
import { DEMO_TOTP_SECRET } from "./demo-constants";
import { seedGuardError } from "./seed-guard";

export { DEMO_TOTP_SECRET };

const guard = seedGuardError();
if (guard) {
  console.error(guard);
  process.exit(1);
}

const db = new PrismaClient({ adapter: new PrismaPg(process.env.DATABASE_URL!) });

let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

const FIRST = ["Camille", "Louis", "Emma", "Hugo", "Léa", "Jules", "Chloé", "Lucas", "Manon", "Nathan"];
const LAST = ["Martin", "Bernard", "Dubois", "Moreau", "Laurent", "Simon", "Michel", "Leroy"];
const COMPANIES = ["Atelier Horizon SAS", "Studio Lumen SARL", "Groupe Boréal SA", "Maison Cèdre SAS", "Agence Nova SARL", "Cabinet Orion"];
const STATUSES: DossierStatus[] = ["AMICABLE", "AMICABLE", "AMICABLE", "READY", "FORMAL_NOTICE", "PROMISED", "DISPUTED", "PAYMENT_PLAN", "CLOSED_PAID", "CLOSED_PARTIAL"];

async function createOrg(slug: string, name: string, withCompliance: boolean) {
  return db.organization.create({
    data: {
      slug, name, siren: "900000001", address: "1 rue de l'Exemple, 75000 Paris",
      ...(withCompliance && {
        insurerName: "Assurances Exemple", insurancePolicyNumber: "RC-000123",
        insuranceExpiresAt: new Date("2027-12-31"), prosecutorDeclaredAt: new Date("2024-02-01"),
        bankAccounts: { create: { label: "Compte fonds de tiers", iban: "FR7600000000000000000000000", isDedicated: true } },
      }),
    },
  });
}

async function main() {
  await db.$transaction([
    db.allocation.deleteMany(), db.bankTransaction.deleteMany(), db.bankAccount.deleteMany(), db.remittance.deleteMany(),
    db.dossierEvent.deleteMany(), db.paymentPromise.deleteMany(), db.dispute.deleteMany(), db.claimLine.deleteMany(),
    db.claim.deleteMany(), db.dossierCounter.deleteMany(), db.dossier.deleteMany(), db.debtor.deleteMany(), db.convention.deleteMany(), db.mandant.deleteMany(),
    db.auditLog.deleteMany(), db.session.deleteMany(), db.invitation.deleteMany(), db.passwordResetToken.deleteMany(),
    db.backupCode.deleteMany(), db.rateLimit.deleteMany(), db.securityEvent.deleteMany(),
    db.membership.deleteMany(), db.user.deleteMany(), db.organization.deleteMany(),
  ]);

  const passwordHash = await bcrypt.hash("demo1234", 10);
  const totpSecretEnc = encrypt(DEMO_TOTP_SECRET);
  const org = await createOrg("demo", "Recouvrement Démo SAS", true);
  const other = await createOrg("autre-agence", "Autre Agence (isolation)", false);

  const users = [
    { email: "responsable@demo.test", name: "Responsable Démo", role: "MANAGER" as const, org },
    { email: "gestionnaire@demo.test", name: "Gestionnaire Démo", role: "AGENT" as const, org },
    { email: "autre@demo.test", name: "Utilisateur autre agence", role: "OWNER" as const, org: other },
  ];
  for (const u of users) {
    await db.user.create({ data: { email: u.email, name: u.name, passwordHash, totpSecretEnc, totpEnabledAt: new Date(), memberships: { create: { organizationId: u.org.id, role: u.role } } } });
  }

  const mandantsData = [
    { name: "Énergie Verte Exemple", scope: "B2C" as const, fee: 1800 },
    { name: "Fournitures Pro Exemple", scope: "B2B" as const, fee: 1200 },
    { name: "Bailleur Exemple", scope: "MIXED" as const, fee: 1500 },
  ];

  let ref = 1;
  for (const m of mandantsData) {
    const mandant = await db.mandant.create({
      data: {
        organizationId: org.id, name: m.name, email: `contact+${ref}@example.com`,
        addressLine1: `${10 + ref} rue du Mandant`, postalCode: "75008", city: "Paris",
        conventions: { create: { organizationId: org.id, reference: `CONV-${ref}`, signedAt: daysAgo(400), validFrom: daysAgo(400), debtorScope: m.scope, feeRateBps: m.fee, allocationOrder: ["PRINCIPAL", "INTEREST", "PENALTY", "FIXED_INDEMNITY", "OTHER"] } },
      },
      include: { conventions: true },
    });
    for (let i = 0; i < 10; i++) {
      const consumer = m.scope === "B2C" || (m.scope === "MIXED" && rand() < 0.5);
      const debtor = await db.debtor.create({
        data: {
          organizationId: org.id, mandantId: mandant.id, clientRef: `CLI-${ref}`, clientRefKey: `CLI-${ref}`,
          type: consumer ? "CONSUMER" : "COMPANY",
          name: consumer ? `${pick(FIRST)} ${pick(LAST)}` : pick(COMPANIES),
          siren: consumer ? null : String(800000000 + Math.floor(rand() * 99999999)),
          emails: [`debiteur${ref}@example.com`], phones: [`+33 6 39 98 ${10 + (ref % 90)} ${10 + i}`],
          addressLine1: `${1 + i} avenue Fictive`, postalCode: "69003", city: "Lyon",
        },
      });
      const status = pick(STATUSES);
      const principal = Math.round(5000 + rand() * (consumer ? 60000 : 400000));
      const ageDays = Math.floor(60 + rand() * (consumer ? 680 : 900));
      const lines: { component: ClaimComponent; amount: number; paid: number }[] = [{ component: "PRINCIPAL", amount: principal, paid: 0 }];
      if (!consumer) lines.push({ component: "FIXED_INDEMNITY", amount: 4000, paid: 0 }, { component: "PENALTY", amount: Math.round(principal * 0.03), paid: 0 });
      if (status === "CLOSED_PAID") lines.forEach((l) => (l.paid = l.amount));
      if (status === "CLOSED_PARTIAL" || status === "PAYMENT_PLAN") lines[0].paid = Math.round(principal * 0.4);

      const invoiceRef = `F-${2024 + (ref % 3)}-${100 + ref}`;
      const entrustedAt = daysAgo(Math.min(ageDays - 30, 300));
      const dossier = await db.dossier.create({
        data: {
          organizationId: org.id, mandantId: mandant.id, conventionId: mandant.conventions[0].id, debtorId: debtor.id,
          reference: `DOS-2026-${String(ref).padStart(4, "0")}`, status,
          openedAt: entrustedAt,
          // Tout dossier de la démo sauf « Prêt » est déjà passé en relance.
          engagedAt: status === "READY" ? null : entrustedAt,
          claims: { create: { organizationId: org.id, mandantId: mandant.id, invoiceRef, invoiceKey: invoiceRef.toUpperCase().replace(/\s+/g, ""), entrustedAt, label: `Facture ${invoiceRef}`, originDate: daysAgo(ageDays), lines: { create: lines } } },
        },
      });
      await db.dossierEvent.createMany({
        data: [
          { organizationId: org.id, dossierId: dossier.id, type: "IMPORTED", actorType: "SYSTEM", payload: { message: "Dossier importé depuis le portefeuille du mandant" }, createdAt: daysAgo(60) },
          { organizationId: org.id, dossierId: dossier.id, type: "NOTE", actorType: "USER", payload: { note: "Premier contact téléphonique : messagerie." }, createdAt: daysAgo(20) },
        ],
      });
      ref++;
    }
  }

  // Un dossier dans l'autre agence pour vérifier l'isolation.
  const om = await db.mandant.create({ data: { organizationId: other.id, name: "Mandant autre agence", conventions: { create: { organizationId: other.id, reference: "CONV-X", signedAt: daysAgo(10), validFrom: daysAgo(10), debtorScope: "B2B", feeRateBps: 1000 } } }, include: { conventions: true } });
  const od = await db.debtor.create({ data: { organizationId: other.id, mandantId: om.id, type: "COMPANY", name: "Débiteur confidentiel SAS", emails: [], phones: [] } });
  await db.dossier.create({ data: { organizationId: other.id, mandantId: om.id, conventionId: om.conventions[0].id, debtorId: od.id, reference: "DOS-X-0001", status: "AMICABLE", engagedAt: daysAgo(5) } });

  await db.dossierCounter.create({ data: { organizationId: org.id, year: 2026, last: ref - 1 } });
  await db.dossierCounter.create({ data: { organizationId: other.id, year: 2026, last: 1 } });

  console.log(`Seed OK : ${ref - 1} dossiers dans « ${org.name} ». Connexion : gestionnaire@demo.test / demo1234`);
  console.log(`2FA de démo — secret à saisir dans une application d'authentification : ${DEMO_TOTP_SECRET}`);
  console.log(`Code TOTP actuel : ${currentTotp(DEMO_TOTP_SECRET)} (valable ~30 s)`);
}

main().finally(() => db.$disconnect());
