import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { debtorBaseOf, type ClaimEntry, type DebtorEntry, type DossierEntryInput } from "@/lib/domain/dossier-entry-schema";
import type { DossierStatus } from "@/lib/domain/dossier-status";
import { db } from "@/lib/server/db";
import { ForbiddenError } from "@/lib/server/tenant";
import { commitDossierEntry, previewDossierEntry, type EntryActor } from "@/lib/server/dossiers/entry";
import { addClaim, deleteClaim, updateClaim, updateDebtor, updateMandantContact } from "@/lib/server/dossiers/edits";
import { loadCompleteness } from "@/lib/server/dossiers/sync";
import { transitionDossierStatus } from "@/lib/server/dossiers/transitions";
import { cleanupTestData, createTestMandant, createTestOrg, createTestUser } from "./helpers/factories";

const hasDb = !!process.env.DATABASE_URL;
const rnd = () => randomBytes(4).toString("hex");
const NOW = new Date("2026-11-28T10:00:00.000Z");

const NO_ADDRESS = { addressLine1: null, addressLine2: null, postalCode: null, city: null, country: "FR" };
const PARIS = { addressLine1: "1 rue de la Paix", addressLine2: null, postalCode: "75001", city: "Paris", country: "FR" };

function company(opts: Partial<DebtorEntry> = {}): DebtorEntry {
  return {
    type: "COMPANY",
    name: "Boulangerie Martin",
    clientRef: `C-${rnd()}`,
    emails: ["compta@test.invalid"],
    phones: [],
    address: { addressLine1: "3 rue des Lilas", addressLine2: null, postalCode: "69001", city: "Lyon", country: "FR" },
    ...opts,
  };
}

function invoice(opts: Partial<ClaimEntry> = {}): ClaimEntry {
  return {
    invoiceRef: `F-${rnd()}`,
    label: "Facture de prestations",
    originDate: "2026-06-01",
    entrustedAt: "2026-11-01",
    hasEnforceableTitle: false,
    lines: [{ component: "PRINCIPAL", amount: "1 000,00" }],
    ...opts,
  };
}

async function setup(opts: Parameters<typeof createTestMandant>[1] = {}) {
  const org = await createTestOrg();
  const { user } = await createTestUser({ orgId: org.id, role: "AGENT" });
  const { mandant, convention } = await createTestMandant(org.id, opts);
  const actor: EntryActor = { organizationId: org.id, userId: user.id };
  return { org, user, mandant, convention, actor };
}

/**
 * Comme le client : un débiteur retenu est envoyé avec l'instantané chargé (debtorBase), lu ici
 * en base juste avant l'appel si le test ne l'a pas fourni.
 */
async function withBase(input: DossierEntryInput): Promise<DossierEntryInput> {
  const id = input.debtor.existingDebtorId;
  if (id === undefined || input.debtorBase !== undefined) return input;
  const row = await db.debtor.findUnique({ where: { id } });
  return row ? { ...input, debtorBase: debtorBaseOf(row) } : input;
}
const commitWithBase = async (actor: EntryActor, input: DossierEntryInput, fingerprint: string, now: Date) =>
  commitDossierEntry(actor, await withBase(input), fingerprint, now);

/** Crée un dossier par le service de saisie et renvoie son id, son débiteur et sa première créance. */
async function createDossier(actor: EntryActor, mandantId: string, debtor: DebtorEntry = company(), invoices: ClaimEntry[] = [invoice()]) {
  const input: DossierEntryInput = { mandantId, debtor, invoices };
  const preview = await previewDossierEntry(actor.organizationId, input, NOW);
  const r = await commitWithBase(actor, input, preview.fingerprint, NOW);
  if (r.status !== "OK") throw new Error(`attendu OK, reçu ${r.status}`);
  const dossierId = r.dossiers[0].dossierId;
  const dossier = await db.dossier.findUniqueOrThrow({ where: { id: dossierId } });
  const claims = await db.claim.findMany({ where: { dossierId }, orderBy: { id: "asc" } });
  return { dossierId, debtorId: dossier.debtorId, claimId: claims[0].id };
}

async function setStatus(dossierId: string, status: DossierStatus) {
  await db.dossier.update({ where: { id: dossierId }, data: { status } });
}
const statusOf = async (dossierId: string) => (await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).status;
const eventsOf = (dossierId: string, type: string) =>
  db.dossierEvent.findMany({ where: { dossierId, type }, orderBy: { createdAt: "asc" } });
const linesOf = (claimId: string) => db.claimLine.findMany({ where: { claimId }, orderBy: { id: "asc" } });

const warnings: string[] = [];
process.on("warning", (w) => warnings.push(`${w.name}: ${w.message}`));

describe.skipIf(!hasDb)("modification des dossiers", () => {
  afterAll(async () => {
    await cleanupTestData();
  });

  // ───────── addClaim ─────────

  it("ajout à un dossier PROMISED : accepté, avec alerte RENEGOTIATE (comme à la saisie)", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id);
    await setStatus(dossierId, "PROMISED");
    expect(await addClaim(actor, dossierId, invoice(), NOW)).toEqual({ status: "OK" });
    expect((await eventsOf(dossierId, "ALERT")).map((e) => e.payload)).toEqual([{ code: "RENEGOTIATE" }]);
  });

  it("ajout alors que le débiteur a un dossier en procédure collective : alerte INSOLVENCY_DECLARE", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await createDossier(actor, mandant.id, debtor);
    await setStatus(first.dossierId, "INSOLVENCY");
    const second = await createDossier(actor, mandant.id, { ...debtor, existingDebtorId: first.debtorId });
    await db.dossierEvent.deleteMany({ where: { dossierId: second.dossierId, type: "ALERT" } });
    expect(await addClaim(actor, second.dossierId, invoice(), NOW)).toEqual({ status: "OK" });
    expect((await eventsOf(second.dossierId, "ALERT")).map((e) => e.payload)).toEqual([{ code: "INSOLVENCY_DECLARE" }]);
  });

  it("ajoute une créance au dossier, journalise CLAIM_ADDED et dénormalise le mandant", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id);
    const inv = invoice({ lines: [{ component: "PRINCIPAL", amount: "250,50" }] });

    expect(await addClaim(actor, dossierId, inv, NOW)).toEqual({ status: "OK" });

    const claims = await db.claim.findMany({ where: { dossierId }, orderBy: { id: "asc" } });
    expect(claims).toHaveLength(2);
    const added = claims.find((c) => c.invoiceRef === inv.invoiceRef)!;
    expect(added.mandantId).toBe(mandant.id);
    expect(added.invoiceKey).toBe(inv.invoiceRef.toUpperCase());
    expect((await linesOf(added.id)).map((l) => l.amount)).toEqual([25050]);
    const events = await eventsOf(dossierId, "CLAIM_ADDED");
    expect(events.at(-1)!.payload).toEqual({ invoiceRef: inv.invoiceRef, reason: "ATTACHED" });
    expect(events.at(-1)!.actorId).toBe(actor.userId);
  });

  it("ajout : refus sur un dossier clôturé", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id);
    await setStatus(dossierId, "CLOSED_PAID");
    const r = await addClaim(actor, dossierId, invoice(), NOW);
    expect(r.status).toBe("REFUSED");
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
  });

  it("ajout : refus si la convention ne s'applique pas à la date de prise en charge", async () => {
    const { actor, mandant } = await setup({ validFrom: new Date("2026-10-01T00:00:00Z") });
    const { dossierId } = await createDossier(actor, mandant.id);
    const r = await addClaim(actor, dossierId, invoice({ originDate: "2026-06-01", entrustedAt: "2026-09-15" }), NOW);
    expect(r.status).toBe("REFUSED");
    if (r.status === "REFUSED") {
      expect(r.message).toMatch(/nouveau dossier/);
      expect(r.newDossier).toBe(true);
    }
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
  });

  it("ajout : refus si la convention ne couvre pas le type de débiteur (motif distinct de la date)", async () => {
    const { actor, mandant } = await setup({ scope: "B2B" });
    const { dossierId, debtorId } = await createDossier(actor, mandant.id);
    await db.debtor.update({ where: { id: debtorId }, data: { type: "CONSUMER", siren: null } });
    const r = await addClaim(actor, dossierId, invoice(), NOW);
    expect(r).toMatchObject({ status: "REFUSED", newDossier: true });
    if (r.status === "REFUSED") {
      expect(r.message).toMatch(/ne couvre pas ce type de débiteur/);
      expect(r.message).not.toMatch(/prise en charge le/);
    }
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
  });

  for (const [status, alert] of [["TO_JUDICIAL", /judiciaire/], ["INSOLVENCY", /procédure collective.*déclarée/]] as const) {
    it(`ajout : refus sur un dossier ${status}, nouveau dossier à créer avec l'alerte de procédure`, async () => {
      const { actor, mandant } = await setup();
      const { dossierId } = await createDossier(actor, mandant.id);
      await setStatus(dossierId, status);
      const r = await addClaim(actor, dossierId, invoice(), NOW);
      expect(r).toMatchObject({ status: "REFUSED", newDossier: true });
      if (r.status === "REFUSED") {
        expect(r.message).toMatch(/nouveau dossier/);
        expect(r.message).toMatch(alert);
      }
      expect(await db.claim.count({ where: { dossierId } })).toBe(1);
      expect(await eventsOf(dossierId, "ALERT")).toHaveLength(0);
    });
  }

  it("ajout sur un dossier TO_JUDICIAL d'une facture déjà confiée : motif « déjà confiée », pas « nouveau dossier »", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const first = await createDossier(actor, mandant.id, company(), [inv]);
    const { dossierId } = await createDossier(actor, mandant.id);
    await setStatus(dossierId, "TO_JUDICIAL");
    const r = await addClaim(actor, dossierId, inv, NOW);
    expect(r).toMatchObject({ status: "REFUSED", existingDossierId: first.dossierId });
    if (r.status === "REFUSED") expect(r.newDossier).toBeUndefined();
  });

  it("ajout : refus quand la convention impose un dossier par facture", async () => {
    const { actor, mandant } = await setup({ oneDossierPerClaim: true });
    const { dossierId } = await createDossier(actor, mandant.id);
    const r = await addClaim(actor, dossierId, invoice(), NOW);
    expect(r).toMatchObject({ status: "REFUSED", newDossier: true });
    if (r.status === "REFUSED") expect(r.message).toMatch(/un dossier par facture/);
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
  });

  it("ajout alors qu'un autre dossier du débiteur est au judiciaire : accepté, alerte JUDICIAL_SEPARATE", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await createDossier(actor, mandant.id, debtor);
    await setStatus(first.dossierId, "TO_JUDICIAL");
    const second = await createDossier(actor, mandant.id, { ...debtor, existingDebtorId: first.debtorId });
    await db.dossierEvent.deleteMany({ where: { dossierId: second.dossierId, type: "ALERT" } });
    expect(await addClaim(actor, second.dossierId, invoice(), NOW)).toEqual({ status: "OK" });
    expect((await eventsOf(second.dossierId, "ALERT")).map((e) => e.payload)).toEqual([{ code: "JUDICIAL_SEPARATE" }]);
  });

  it("ajout : refus d'une facture déjà confiée, avec le dossier existant", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const first = await createDossier(actor, mandant.id, company(), [inv]);
    const second = await createDossier(actor, mandant.id, company());
    const r = await addClaim(actor, second.dossierId, { ...inv, invoiceRef: ` ${inv.invoiceRef.toLowerCase()}` }, NOW);
    expect(r).toMatchObject({ status: "REFUSED", existingDossierId: first.dossierId });
    if (r.status === "REFUSED") expect(r.newDossier).toBeUndefined();
  });

  it("ajout : refus d'une saisie invalide", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id);
    const r = await addClaim(actor, dossierId, invoice({ lines: [{ component: "PRINCIPAL", amount: "abc" }] }), NOW);
    expect(r.status).toBe("REFUSED");
  });

  // ───────── updateClaim ─────────

  it("avant relance : tout est modifiable, CLAIM_UPDATED { before, after }", async () => {
    const { actor, mandant } = await setup();
    const { dossierId, claimId } = await createDossier(actor, mandant.id);
    const before = await db.claim.findUniqueOrThrow({ where: { id: claimId } });
    const next = invoice({
      invoiceRef: `G-${rnd()}`, label: "Nouveau libellé", originDate: "2026-05-01", entrustedAt: "2026-11-02",
      lines: [{ component: "PRINCIPAL", amount: "2 000,00" }, { component: "INTEREST", amount: "12,34" }],
    });

    expect(await updateClaim(actor, claimId, next, NOW)).toEqual({ status: "OK" });

    const after = await db.claim.findUniqueOrThrow({ where: { id: claimId } });
    expect(after.invoiceRef).toBe(next.invoiceRef);
    expect(after.invoiceKey).toBe(next.invoiceRef.toUpperCase());
    expect(after.originDate.toISOString()).toBe("2026-05-01T00:00:00.000Z");
    expect((await linesOf(claimId)).map((l) => [l.component, l.amount])).toEqual([["PRINCIPAL", 200000], ["INTEREST", 1234]]);
    const [event] = await eventsOf(dossierId, "CLAIM_UPDATED");
    expect(event.payload).toEqual({
      before: {
        invoiceRef: before.invoiceRef, label: "Facture de prestations", originDate: "2026-06-01", entrustedAt: "2026-11-01",
        hasEnforceableTitle: false, lines: [{ component: "PRINCIPAL", amount: 100000 }],
      },
      after: {
        invoiceRef: next.invoiceRef, label: "Nouveau libellé", originDate: "2026-05-01", entrustedAt: "2026-11-02",
        hasEnforceableTitle: false, lines: [{ component: "PRINCIPAL", amount: 200000 }, { component: "INTEREST", amount: 1234 }],
      },
    });
  });

  it("avant relance : refus d'un numéro de facture déjà confié", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const first = await createDossier(actor, mandant.id, company(), [inv]);
    const second = await createDossier(actor, mandant.id, company());
    const r = await updateClaim(actor, second.claimId, invoice({ invoiceRef: inv.invoiceRef }), NOW);
    expect(r).toMatchObject({ status: "REFUSED", existingDossierId: first.dossierId });
  });

  it("en AMICABLE, hausse de montant refusée et baisse acceptée", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId } = await createDossier(actor, mandant.id, company(), [inv]);
    await setStatus(dossierId, "AMICABLE");

    const up = await updateClaim(actor, claimId, { ...inv, lines: [{ component: "PRINCIPAL", amount: "1 000,01" }] }, NOW);
    expect(up.status).toBe("REFUSED");
    expect((await linesOf(claimId))[0].amount).toBe(100000);

    const down = await updateClaim(actor, claimId, { ...inv, label: "Libellé corrigé", lines: [{ component: "PRINCIPAL", amount: "900" }] }, NOW);
    expect(down).toEqual({ status: "OK" });
    expect((await linesOf(claimId))[0].amount).toBe(90000);
    expect((await db.claim.findUniqueOrThrow({ where: { id: claimId } })).label).toBe("Libellé corrigé");
    expect(await statusOf(dossierId)).toBe("AMICABLE");
    expect(await eventsOf(dossierId, "CLAIM_UPDATED")).toHaveLength(1);
  });

  it("en relance : numéro, dates, ajout de ligne et montant sous l'encaissé refusés", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId } = await createDossier(actor, mandant.id, company(), [inv]);
    await setStatus(dossierId, "FORMAL_NOTICE");
    const [line] = await linesOf(claimId);
    await db.claimLine.update({ where: { id: line.id }, data: { paid: 30000 } });

    const refused = [
      { ...inv, invoiceRef: `${inv.invoiceRef}-B` },
      { ...inv, originDate: "2026-05-01" },
      { ...inv, entrustedAt: "2026-11-02" },
      { ...inv, lines: [...inv.lines, { component: "INTEREST" as const, amount: "10" }] },
      { ...inv, lines: [{ component: "PRINCIPAL" as const, amount: "299,99" }] },
    ];
    for (const claim of refused) expect((await updateClaim(actor, claimId, claim, NOW)).status).toBe("REFUSED");
    expect(await updateClaim(actor, claimId, { ...inv, lines: [{ component: "PRINCIPAL", amount: "300" }] }, NOW)).toEqual({ status: "OK" });
    expect((await linesOf(claimId)).map((l) => l.amount)).toEqual([30000]);
  });

  it("dossier clôturé en lecture seule", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId, debtorId } = await createDossier(actor, mandant.id, company(), [inv]);
    await setStatus(dossierId, "CLOSED_WITHDRAWN");
    expect((await updateClaim(actor, claimId, { ...inv, label: "x" }, NOW)).status).toBe("REFUSED");
    expect((await deleteClaim(actor, claimId, NOW)).status).toBe("REFUSED");
    expect((await addClaim(actor, dossierId, invoice(), NOW)).status).toBe("REFUSED");
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
    // Le débiteur reste modifiable (pas de dossier ouvert), sans journal sur le dossier clôturé.
    expect(await updateDebtor(actor, debtorId, company({ name: "Autre nom" }), NOW)).toEqual({ status: "OK" });
    expect(await eventsOf(dossierId, "DEBTOR_UPDATED")).toHaveLength(0);
  });

  // ───────── deleteClaim ─────────

  it("suppression avant relance : CLAIM_DELETED { before } et dossier sans créance INCOMPLETE", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId } = await createDossier(actor, mandant.id, company(), [inv]);
    expect(await statusOf(dossierId)).toBe("READY");

    expect(await deleteClaim(actor, claimId, NOW)).toEqual({ status: "OK" });
    expect(await db.claim.count({ where: { id: claimId } })).toBe(0);
    expect(await db.claimLine.count({ where: { claimId } })).toBe(0);
    const [event] = await eventsOf(dossierId, "CLAIM_DELETED");
    expect(event.payload).toMatchObject({ before: { invoiceRef: inv.invoiceRef, lines: [{ component: "PRINCIPAL", amount: 100000 }] } });
    expect(await statusOf(dossierId)).toBe("INCOMPLETE");
  });

  it("suppression refusée à partir de AMICABLE", async () => {
    const { actor, mandant } = await setup();
    const { dossierId, claimId } = await createDossier(actor, mandant.id);
    await setStatus(dossierId, "AMICABLE");
    expect((await deleteClaim(actor, claimId, NOW)).status).toBe("REFUSED");
    expect(await db.claim.count({ where: { id: claimId } })).toBe(1);
  });

  // ───────── updateDebtor ─────────

  it("met à jour le débiteur et journalise DEBTOR_UPDATED sur chacun de ses dossiers ouverts", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const { dossierId, debtorId } = await createDossier(actor, mandant.id, debtor);
    // Deux autres dossiers du même débiteur, créés directement (un en relance, un clôturé).
    const other = await db.dossier.create({
      data: {
        organizationId: actor.organizationId, mandantId: mandant.id, debtorId,
        conventionId: (await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).conventionId,
        reference: `DOS-T-${rnd()}`, status: "AMICABLE",
      },
    });
    const closed = await db.dossier.create({
      data: {
        organizationId: actor.organizationId, mandantId: mandant.id, debtorId, conventionId: other.conventionId,
        reference: `DOS-T-${rnd()}`, status: "CLOSED_PAID",
      },
    });

    expect(await updateDebtor(actor, debtorId, { ...debtor, emails: ["nouveau@test.invalid"] }, NOW)).toEqual({ status: "OK" });

    expect((await db.debtor.findUniqueOrThrow({ where: { id: debtorId } })).emails).toEqual(["nouveau@test.invalid"]);
    const [event] = await eventsOf(dossierId, "DEBTOR_UPDATED");
    expect(event.payload).toMatchObject({ before: { emails: ["compta@test.invalid"] }, after: { emails: ["nouveau@test.invalid"] } });
    expect(await eventsOf(other.id, "DEBTOR_UPDATED")).toHaveLength(1);
    expect(await eventsOf(closed.id, "DEBTOR_UPDATED")).toHaveLength(0);
  });

  it("type et SIREN refusés si un dossier ouvert du débiteur est en relance", async () => {
    const { actor, mandant } = await setup();
    const debtor = company({ siren: "123456789" });
    const { dossierId, debtorId } = await createDossier(actor, mandant.id, debtor);
    await setStatus(dossierId, "AMICABLE");

    expect((await updateDebtor(actor, debtorId, { ...debtor, siren: "987654321" }, NOW)).status).toBe("REFUSED");
    expect((await updateDebtor(actor, debtorId, { ...debtor, type: "CONSUMER" }, NOW)).status).toBe("REFUSED");
    expect((await db.debtor.findUniqueOrThrow({ where: { id: debtorId } })).siren).toBe("123456789");
    // Les coordonnées restent modifiables.
    expect(await updateDebtor(actor, debtorId, { ...debtor, phones: ["06 12 34 56 78"] }, NOW)).toEqual({ status: "OK" });
  });

  it("refuse un code client déjà porté par un autre débiteur du mandant", async () => {
    const { actor, mandant } = await setup();
    const a = company();
    await createDossier(actor, mandant.id, a);
    const b = company();
    const { debtorId } = await createDossier(actor, mandant.id, b);
    const r = await updateDebtor(actor, debtorId, { ...b, clientRef: a.clientRef }, NOW);
    expect(r.status).toBe("REFUSED");
    // Modification : rien à « confirmer », message adapté.
    if (r.status === "REFUSED") expect(r.message).toBe("Ce code client appartient déjà au débiteur Boulangerie Martin : corrigez le code client.");

    const s = await updateDebtor(actor, debtorId, { ...b, siren: "552100554" }, NOW);
    expect(s.status).toBe("OK");
    const c = company({ siren: "552100554" });
    const third = await createDossier(actor, mandant.id, { ...c, siren: "" });
    const t = await updateDebtor(actor, third.debtorId, c, NOW);
    expect(t.status === "REFUSED" && t.message).toBe(
      `Ce SIREN appartient déjà au débiteur Boulangerie Martin : corrigez le SIREN ou retrouvez ce débiteur par son code client (${b.clientRef}).`,
    );
  });

  it("changer un débiteur en particulier rend l'indemnité 40 € motif d'incomplétude sans supprimer la ligne", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const inv = invoice({ lines: [{ component: "PRINCIPAL", amount: "1 000" }, { component: "FIXED_INDEMNITY", amount: "40" }] });
    const { dossierId, debtorId, claimId } = await createDossier(actor, mandant.id, debtor, [inv]);
    expect(await statusOf(dossierId)).toBe("READY");

    expect(await updateDebtor(actor, debtorId, { ...debtor, type: "CONSUMER" }, NOW)).toEqual({ status: "OK" });

    expect(await statusOf(dossierId)).toBe("INCOMPLETE");
    expect((await linesOf(claimId)).map((l) => l.component)).toEqual(["PRINCIPAL", "FIXED_INDEMNITY"]);
    const c = await loadCompleteness(actor.organizationId, dossierId, NOW);
    expect(c.issues.map((i) => i.code)).toContain("CLAIM_FORBIDDEN_COMPONENT");
  });

  // ───────── updateMandantContact ─────────

  it("l'ajout de l'adresse du mandant fait passer ses dossiers INCOMPLETE → READY", async () => {
    const { actor, mandant } = await setup({ withAddress: false });
    const a = await createDossier(actor, mandant.id);
    const b = await createDossier(actor, mandant.id);
    expect(await statusOf(a.dossierId)).toBe("INCOMPLETE");
    await setStatus(b.dossierId, "AMICABLE");

    const r = await updateMandantContact(actor, mandant.id, { name: " Mandant renommé ", siren: "123 456 789", email: "Contact@Test.Invalid", address: PARIS }, NOW);
    expect(r).toEqual({ status: "OK" });

    expect(await statusOf(a.dossierId)).toBe("READY");
    expect(await statusOf(b.dossierId)).toBe("AMICABLE");
    const m = await db.mandant.findUniqueOrThrow({ where: { id: mandant.id } });
    expect(m).toMatchObject({ name: "Mandant renommé", siren: "123456789", email: "contact@test.invalid", addressLine1: "1 rue de la Paix", postalCode: "75001", city: "Paris" });
  });

  it("retirer l'adresse du mandant repasse ses dossiers READY en INCOMPLETE", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id);
    expect(await statusOf(dossierId)).toBe("READY");
    expect(await updateMandantContact(actor, mandant.id, { name: mandant.name, siren: null, email: null, address: NO_ADDRESS }, NOW)).toEqual({ status: "OK" });
    expect(await statusOf(dossierId)).toBe("INCOMPLETE");
  });

  // ───────── Isolation ─────────

  it("refuse les identifiants d'une autre agence (ForbiddenError)", async () => {
    const { actor, mandant } = await setup();
    const { dossierId, claimId, debtorId } = await createDossier(actor, mandant.id);
    const intruder = await setup();
    const other = intruder.actor;

    await expect(updateClaim(other, claimId, invoice(), NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(deleteClaim(other, claimId, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(addClaim(other, dossierId, invoice(), NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateDebtor(other, debtorId, company(), NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateMandantContact(other, mandant.id, { name: "x", siren: null, email: null, address: PARIS }, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
  });

  // ───────── transition manuelle vers Prêt ─────────

  it("transition : « Prêt » refusé tant que le dossier est incomplet", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id, company({ emails: [], address: NO_ADDRESS }));
    expect(await statusOf(dossierId)).toBe("INCOMPLETE");
    const r = await transitionDossierStatus(actor, dossierId, "READY", null, NOW);
    expect(r.status).toBe("REFUSED");
    if (r.status === "REFUSED") expect(r.message).toMatch(/ne peut pas passer à Prêt.*moyen de contact/);
    expect(await statusOf(dossierId)).toBe("INCOMPLETE");
    expect(await eventsOf(dossierId, "STATUS_CHANGED")).toHaveLength(1); // seulement celui de la création
  });

  it("transition : « Prêt » accepté pour un dossier complet, refusé s'il ne l'est plus", async () => {
    const { actor, mandant } = await setup();
    const { dossierId, debtorId } = await createDossier(actor, mandant.id);
    await setStatus(dossierId, "ON_HOLD");
    expect(await transitionDossierStatus(actor, dossierId, "READY", null, NOW)).toEqual({ status: "OK" });
    expect(await statusOf(dossierId)).toBe("READY");
    const last = (await eventsOf(dossierId, "STATUS_CHANGED")).at(-1)!;
    expect(last).toMatchObject({ actorType: "USER", actorId: actor.userId, payload: { from: "ON_HOLD", to: "READY", reason: null } });

    await setStatus(dossierId, "ON_HOLD");
    await db.debtor.update({ where: { id: debtorId }, data: { emails: [], addressLine1: null } });
    expect((await transitionDossierStatus(actor, dossierId, "READY", null, NOW)).status).toBe("REFUSED");
    expect(await statusOf(dossierId)).toBe("ON_HOLD");
  });

  it("transition : « Amiable » depuis un « Prêt » périmé est refusé et le dossier repasse Incomplet", async () => {
    const { actor, mandant } = await setup();
    const { dossierId, debtorId } = await createDossier(actor, mandant.id);
    expect(await statusOf(dossierId)).toBe("READY");
    // Le débiteur perd ses contacts par un autre chemin (ex. import) sans recalcul de complétude.
    await db.debtor.update({ where: { id: debtorId }, data: { emails: [], addressLine1: null } });

    const r = await transitionDossierStatus(actor, dossierId, "AMICABLE", null, NOW);
    expect(r.status).toBe("REFUSED");
    if (r.status === "REFUSED") expect(r.message).toMatch(/ne peut pas passer à Amiable.*moyen de contact/);
    expect(await statusOf(dossierId)).toBe("INCOMPLETE");
    expect((await eventsOf(dossierId, "STATUS_CHANGED")).at(-1)!.payload).toEqual({ from: "READY", to: "INCOMPLETE", reason: "COMPLETENESS" });
  });

  it("transition : « Amiable » depuis Suspendu exige un dossier complet ; accepté s'il l'est", async () => {
    const { actor, mandant } = await setup();
    const { dossierId, debtorId } = await createDossier(actor, mandant.id);
    await setStatus(dossierId, "ON_HOLD");
    await db.debtor.update({ where: { id: debtorId }, data: { emails: [], addressLine1: null } });
    expect((await transitionDossierStatus(actor, dossierId, "AMICABLE", null, NOW)).status).toBe("REFUSED");
    expect(await statusOf(dossierId)).toBe("ON_HOLD");

    await db.debtor.update({ where: { id: debtorId }, data: { emails: ["retour@test.invalid"] } });
    expect(await transitionDossierStatus(actor, dossierId, "AMICABLE", null, NOW)).toEqual({ status: "OK" });
    expect(await statusOf(dossierId)).toBe("AMICABLE");
  });

  it("Amiable → Suspendu → Prêt refusé : un dossier engagé reste en modification limitée", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId, debtorId } = await createDossier(actor, mandant.id, company({ siren: "552100554" }), [inv]);
    expect(await statusOf(dossierId)).toBe("READY");
    expect((await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).engagedAt).toBeNull();

    expect(await transitionDossierStatus(actor, dossierId, "AMICABLE", null, NOW)).toEqual({ status: "OK" });
    expect((await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).engagedAt).toEqual(NOW);
    expect(await transitionDossierStatus(actor, dossierId, "ON_HOLD", null, NOW)).toEqual({ status: "OK" });

    const r = await transitionDossierStatus(actor, dossierId, "READY", null, NOW);
    expect(r.status).toBe("REFUSED");
    expect(await statusOf(dossierId)).toBe("ON_HOLD");

    // Suspendu engagé : hausse, suppression, type et SIREN refusés.
    expect((await updateClaim(actor, claimId, { ...inv, lines: [{ component: "PRINCIPAL", amount: "1 000,01" }] }, NOW)).status).toBe("REFUSED");
    expect((await deleteClaim(actor, claimId, NOW)).status).toBe("REFUSED");
    expect((await updateDebtor(actor, debtorId, company({ siren: "732829320" }), NOW)).status).toBe("REFUSED");
    expect(await db.claim.count({ where: { id: claimId } })).toBe(1);

    // Retour en relance : engagedAt n'est pas déplacé.
    const later = new Date("2026-11-29T10:00:00.000Z");
    expect(await transitionDossierStatus(actor, dossierId, "AMICABLE", null, later)).toEqual({ status: "OK" });
    expect((await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).engagedAt).toEqual(NOW);
  });

  it("Suspendu avant toute relance : tout reste modifiable (§9), type et SIREN compris", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId, debtorId } = await createDossier(actor, mandant.id, company({ siren: "552100554" }), [inv]);
    expect(await transitionDossierStatus(actor, dossierId, "ON_HOLD", null, NOW)).toEqual({ status: "OK" });
    expect(await updateClaim(actor, claimId, { ...inv, lines: [{ component: "PRINCIPAL", amount: "1 200" }] }, NOW)).toEqual({ status: "OK" });
    expect(await updateDebtor(actor, debtorId, company({ siren: "732829320" }), NOW)).toEqual({ status: "OK" });
    expect(await deleteClaim(actor, claimId, NOW)).toEqual({ status: "OK" });
    expect(await statusOf(dossierId)).toBe("ON_HOLD");
  });

  it("un dossier engagé revenu « Prêt » par un autre chemin reste en modification limitée", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const { dossierId, claimId } = await createDossier(actor, mandant.id, company(), [inv]);
    await db.dossier.update({ where: { id: dossierId }, data: { engagedAt: NOW } });
    expect(await statusOf(dossierId)).toBe("READY");
    expect((await updateClaim(actor, claimId, { ...inv, lines: [{ component: "PRINCIPAL", amount: "1 000,01" }] }, NOW)).status).toBe("REFUSED");
    expect((await deleteClaim(actor, claimId, NOW)).status).toBe("REFUSED");
  });

  it("transition : refus d'une transition interdite et d'un dossier d'une autre agence", async () => {
    const { actor, mandant } = await setup();
    const { dossierId } = await createDossier(actor, mandant.id);
    expect((await transitionDossierStatus(actor, dossierId, "CLOSED_PAID", null, NOW)).status).toBe("REFUSED");
    const other = await setup();
    await expect(transitionDossierStatus(other.actor, dossierId, "AMICABLE", null, NOW)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("n'émet aucun avertissement Node (requêtes séquentielles sur la transaction)", () => {
    expect(warnings.filter((w) => w.includes("client.query()"))).toEqual([]);
  });
});
