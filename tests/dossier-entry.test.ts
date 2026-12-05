import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { debtorBaseOf, type DossierEntryInput, type DebtorEntry, type ClaimEntry } from "@/lib/domain/dossier-entry-schema";
import type { DossierStatus } from "@/lib/domain/dossier-status";
import { db } from "@/lib/server/db";
import { ForbiddenError } from "@/lib/server/tenant";
import { commitDossierEntry, previewDossierEntry, type EntryActor } from "@/lib/server/dossiers/entry";
import { cleanupTestData, createTestMandant, createTestOrg, createTestUser } from "./helpers/factories";

const hasDb = !!process.env.DATABASE_URL;
const rnd = () => randomBytes(4).toString("hex");
const NOW = new Date("2026-11-28T10:00:00.000Z");

const NO_ADDRESS = { addressLine1: null, addressLine2: null, postalCode: null, city: null, country: "FR" };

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
    lines: [{ component: "PRINCIPAL", amount: "1 234,56" }],
    ...opts,
  };
}

const entry = (mandantId: string, debtor: DebtorEntry, invoices: ClaimEntry[]): DossierEntryInput => ({ mandantId, debtor, invoices });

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

/** Aperçu puis enregistrement avec l'empreinte de l'aperçu. */
async function previewAndCommit(actor: EntryActor, input: DossierEntryInput) {
  const preview = await previewDossierEntry(actor.organizationId, input, NOW);
  return commitWithBase(actor, input, preview.fingerprint, NOW);
}

async function okResult(actor: EntryActor, input: DossierEntryInput) {
  const r = await previewAndCommit(actor, input);
  if (r.status !== "OK") throw new Error(`attendu OK, reçu ${r.status} : ${JSON.stringify(r.preview)}`);
  return r;
}

async function setStatus(dossierId: string, status: DossierStatus) {
  await db.dossier.update({ where: { id: dossierId }, data: { status } });
}

const eventsOf = (dossierId: string) => db.dossierEvent.findMany({ where: { dossierId }, orderBy: { createdAt: "asc" } });

/**
 * Ouvre deux connexions du pool avant un test concurrent : sinon la seconde transaction attend
 * l'ouverture de sa connexion, démarre après la fin de la première et la concurrence n'est pas exercée.
 */
async function warmPool() {
  await Promise.all([db.$executeRaw`SELECT pg_sleep(0.05)`, db.$executeRaw`SELECT pg_sleep(0.05)`]);
}

// Avertissements Node (ex. pg « client.query() when the client is already executing a query »).
const warnings: string[] = [];
process.on("warning", (w) => warnings.push(`${w.name}: ${w.message}`));

async function debtorIdOf(dossierId: string) {
  return (await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).debtorId;
}

describe.skipIf(!hasDb)("saisie de dossier", () => {
  afterAll(async () => {
    await cleanupTestData();
  });

  it("crée un dossier IMPORTED puis le passe READY quand tout est complet", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const r = await okResult(actor, entry(mandant.id, company(), [inv]));

    expect(r.dossiers).toHaveLength(1);
    const d = r.dossiers[0];
    expect(d.created).toBe(true);
    expect(d.reference).toMatch(/^DOS-2026-\d{5}$/);
    expect(d.invoiceRefs).toEqual([inv.invoiceRef]);

    const dossier = await db.dossier.findUniqueOrThrow({ where: { id: d.dossierId }, include: { claims: { include: { lines: true } } } });
    expect(dossier.status).toBe("READY");
    expect(dossier.claims[0].lines[0].amount).toBe(123456);

    const events = await eventsOf(d.dossierId);
    expect(events.map((e) => e.type).sort()).toEqual(["CLAIM_ADDED", "DOSSIER_CREATED", "STATUS_CHANGED"]);
    const byType = (t: string) => events.find((e) => e.type === t)!;
    expect(byType("DOSSIER_CREATED").actorType).toBe("USER");
    expect(byType("DOSSIER_CREATED").actorId).toBe(actor.userId);
    expect(byType("CLAIM_ADDED").payload).toEqual({ invoiceRef: inv.invoiceRef, reason: "NEW" });
    expect(byType("STATUS_CHANGED").actorType).toBe("SYSTEM");
    expect(byType("STATUS_CHANGED").payload).toEqual({ from: "IMPORTED", to: "READY", reason: "COMPLETENESS" });
  });

  it("passe INCOMPLETE avec motifs quand le débiteur n'a aucun contact", async () => {
    const { actor, mandant } = await setup();
    const r = await okResult(actor, entry(mandant.id, company({ emails: [], address: NO_ADDRESS }), [invoice()]));
    const dossier = await db.dossier.findUniqueOrThrow({ where: { id: r.dossiers[0].dossierId } });
    expect(dossier.status).toBe("INCOMPLETE");
    const { loadCompleteness } = await import("@/lib/server/dossiers/sync");
    const c = await loadCompleteness(actor.organizationId, dossier.id, NOW);
    expect(c.issues.map((i) => i.code)).toEqual(["DEBTOR_CONTACT_MISSING"]);
  });

  it("rattache une seconde facture au dossier ouvert du même débiteur (code client)", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));

    // Le gestionnaire saisit le même code client : proposition, puis confirmation.
    const probe = entry(mandant.id, { ...debtor, clientRef: ` ${debtor.clientRef!.toLowerCase()} ` }, [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, probe, NOW);
    expect(preview.debtorProposals).toHaveLength(1);
    expect(preview.debtorProposals[0].rule).toBe("CLIENT_REF");
    expect(preview.debtorProposals[0].dossiers.map((x) => x.id)).toEqual([first.dossiers[0].dossierId]);

    const confirmed = { ...probe, debtor: { ...probe.debtor, existingDebtorId: preview.debtorProposals[0].debtorId } };
    const second = await okResult(actor, confirmed);
    expect(second.dossiers).toHaveLength(1);
    expect(second.dossiers[0]).toMatchObject({ dossierId: first.dossiers[0].dossierId, created: false, alerts: [] });
    expect(await db.claim.count({ where: { dossierId: first.dossiers[0].dossierId } })).toBe(2);
    const events = await eventsOf(first.dossiers[0].dossierId);
    expect(events.filter((e) => e.type === "CLAIM_ADDED").map((e) => (e.payload as { reason: string }).reason)).toEqual(["NEW", "ATTACHED"]);
  });

  it("crée un nouveau dossier si le dossier existant est clôturé", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    await setStatus(first.dossiers[0].dossierId, "CLOSED_PAID");
    const debtorId = (await db.dossier.findUniqueOrThrow({ where: { id: first.dossiers[0].dossierId } })).debtorId;

    const second = await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]));
    expect(second.dossiers[0].created).toBe(true);
    expect(second.dossiers[0].dossierId).not.toBe(first.dossiers[0].dossierId);
  });

  it("rattache avec alerte RENEGOTIATE sur un dossier PAYMENT_PLAN", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const dossierId = first.dossiers[0].dossierId;
    await setStatus(dossierId, "PAYMENT_PLAN");
    const debtorId = (await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).debtorId;

    const second = await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]));
    expect(second.dossiers[0]).toMatchObject({ dossierId, created: false, alerts: ["RENEGOTIATE"] });
    const alerts = (await eventsOf(dossierId)).filter((e) => e.type === "ALERT");
    expect(alerts.map((e) => e.payload)).toEqual([{ code: "RENEGOTIATE" }]);
    // Statut avancé : pas de bascule automatique.
    expect((await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).status).toBe("PAYMENT_PLAN");
  });

  it("nouveau dossier avec alerte INSOLVENCY_DECLARE", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    await setStatus(first.dossiers[0].dossierId, "INSOLVENCY");
    const debtorId = (await db.dossier.findUniqueOrThrow({ where: { id: first.dossiers[0].dossierId } })).debtorId;

    const second = await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]));
    expect(second.dossiers[0]).toMatchObject({ created: true, alerts: ["INSOLVENCY_DECLARE"] });
    const alerts = (await eventsOf(second.dossiers[0].dossierId)).filter((e) => e.type === "ALERT");
    expect(alerts.map((e) => e.payload)).toEqual([{ code: "INSOLVENCY_DECLARE" }]);
  });

  it("rattachement à un dossier ouvert alors qu'un autre est en procédure collective : INSOLVENCY_DECLARE", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    await setStatus(first.dossiers[0].dossierId, "INSOLVENCY");
    const debtorId = await debtorIdOf(first.dossiers[0].dossierId);
    const second = await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]));
    const secondId = second.dossiers[0].dossierId;
    await setStatus(secondId, "AMICABLE");

    const third = await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]));
    expect(third.dossiers[0]).toMatchObject({ dossierId: secondId, created: false, alerts: ["INSOLVENCY_DECLARE"] });
    const alerts = (await eventsOf(secondId)).filter((e) => e.type === "ALERT").map((e) => e.payload);
    expect(alerts).toEqual([{ code: "INSOLVENCY_DECLARE" }, { code: "INSOLVENCY_DECLARE" }]);
  });

  it("CHOOSE_DOSSIER vers un dossier PAYMENT_PLAN : alerte RENEGOTIATE", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const a = first.dossiers[0].dossierId;
    const debtorId = await debtorIdOf(a);
    // Deux dossiers ouverts de la même convention : le second naît pendant que le premier est au judiciaire.
    await setStatus(a, "TO_JUDICIAL");
    const second = await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]));
    const b = second.dossiers[0].dossierId;
    await setStatus(a, "AMICABLE");
    await setStatus(b, "PAYMENT_PLAN");

    const input = entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, input, NOW);
    expect(preview.plan.pending.map((p) => p.need)).toEqual(["DOSSIER"]);
    const chosen = { ...input, invoices: [{ ...input.invoices[0], chosenDossierId: b }] };
    const r = await okResult(actor, chosen);
    expect(r.dossiers[0]).toMatchObject({ dossierId: b, created: false, alerts: ["RENEGOTIATE"] });
    // La première alerte (JUDICIAL_SEPARATE) date de la création de b.
    expect((await eventsOf(b)).filter((e) => e.type === "ALERT").map((e) => e.payload))
      .toEqual([{ code: "JUDICIAL_SEPARATE" }, { code: "RENEGOTIATE" }]);
  });

  it("particulier même nom + contact : la proposition doit être confirmée ou refusée avant l'enregistrement", async () => {
    const { actor, mandant } = await setup();
    const consumer = (): DebtorEntry => ({
      type: "CONSUMER", name: "Jeanne Durand", emails: ["jeanne@test.invalid"], phones: [],
      address: { addressLine1: "5 rue Haute", addressLine2: null, postalCode: "69002", city: "Lyon", country: "FR" },
    });
    const first = await okResult(actor, entry(mandant.id, consumer(), [invoice()]));
    const knownId = await debtorIdOf(first.dossiers[0].dossierId);

    // Ni « Oui » ni « Non » : refus en français, rien n'est écrit.
    const silent = entry(mandant.id, consumer(), [invoice()]);
    const r = await previewAndCommit(actor, silent);
    expect(r.status).toBe("INVALID");
    if (r.status === "OK") return;
    expect(r.preview.debtorProposals.map((p) => p.debtorId)).toEqual([knownId]);
    expect(r.preview.debtorErrors.join()).toMatch(/déjà connu.*Oui.*Non/);
    expect(await db.debtor.count({ where: { mandantId: mandant.id } })).toBe(1);

    // « Non » : un nouveau débiteur est créé, en connaissance de cause.
    const declined = { ...silent, declinedDebtorIds: [knownId] };
    const ok = await okResult(actor, declined);
    expect(ok.dossiers[0].created).toBe(true);
    expect(await db.debtor.count({ where: { mandantId: mandant.id } })).toBe(2);
  });

  it("deux factures de conventions différentes donnent deux dossiers", async () => {
    const { actor, mandant, convention } = await setup({ validTo: new Date("2026-06-30T00:00:00Z") });
    const second = await db.convention.create({
      data: {
        organizationId: actor.organizationId, mandantId: mandant.id, reference: `CONV-${rnd()}`,
        signedAt: new Date("2026-07-01T00:00:00Z"), validFrom: new Date("2026-07-01T00:00:00Z"),
        debtorScope: "MIXED", feeRateBps: 1200, allocationOrder: ["PRINCIPAL"],
      },
    });
    const r = await okResult(actor, entry(mandant.id, company(), [
      invoice({ originDate: "2026-03-01", entrustedAt: "2026-04-01" }),
      invoice({ originDate: "2026-08-01", entrustedAt: "2026-09-01" }),
    ]));
    expect(r.dossiers).toHaveLength(2);
    const conventions = await db.dossier.findMany({ where: { id: { in: r.dossiers.map((d) => d.dossierId) } }, select: { conventionId: true } });
    expect(conventions.map((c) => c.conventionId).sort()).toEqual([convention.id, second.id].sort());
    expect(new Set(r.dossiers.map((d) => d.reference)).size).toBe(2);
  });

  it("refuse une facture déjà confiée, même dans un dossier CLOSED_WITHDRAWN", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice();
    const first = await okResult(actor, entry(mandant.id, company(), [inv]));
    await setStatus(first.dossiers[0].dossierId, "CLOSED_WITHDRAWN");

    const again = entry(mandant.id, company(), [{ ...inv, invoiceRef: inv.invoiceRef.toLowerCase() }]);
    const preview = await previewDossierEntry(actor.organizationId, again, NOW);
    expect(preview.invoiceErrors).toEqual([{ index: 0, messages: [`Facture déjà confiée (dossier ${first.dossiers[0].reference})`] }]);
    expect(preview.plan.targets).toEqual([]);

    const r = await commitWithBase(actor, again, preview.fingerprint, NOW);
    expect(r.status).toBe("INVALID");
    expect(await db.claim.count({ where: { mandantId: mandant.id } })).toBe(1);
  });

  it("signale les erreurs de saisie des factures (montant, dates)", async () => {
    const { actor, mandant } = await setup();
    const bad = entry(mandant.id, company(), [invoice({ lines: [{ component: "PRINCIPAL", amount: "12,345" }] })]);
    const preview = await previewDossierEntry(actor.organizationId, bad, NOW);
    expect(preview.invoiceErrors).toHaveLength(1);
    expect(preview.invoiceErrors[0].index).toBe(0);
    const r = await commitWithBase(actor, bad, preview.fingerprint, NOW);
    expect(r.status).toBe("INVALID");
    expect(await db.dossier.count({ where: { mandantId: mandant.id } })).toBe(0);
  });

  it("ne propose jamais un débiteur d'un autre mandant ni d'une autre agence", async () => {
    const { actor, mandant } = await setup();
    const debtor = company({ siren: "123456789" });
    await okResult(actor, entry(mandant.id, debtor, [invoice()]));

    // Autre mandant de la même agence.
    const { mandant: other } = await createTestMandant(actor.organizationId);
    const p1 = await previewDossierEntry(actor.organizationId, entry(other.id, debtor, [invoice()]), NOW);
    expect(p1.debtorProposals).toEqual([]);

    // Autre agence.
    const b = await setup();
    const p2 = await previewDossierEntry(b.actor.organizationId, entry(b.mandant.id, debtor, [invoice()]), NOW);
    expect(p2.debtorProposals).toEqual([]);

    // Mandant d'une autre agence : refusé.
    await expect(previewDossierEntry(b.actor.organizationId, entry(mandant.id, debtor, [invoice()]), NOW)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuse un existingDebtorId d'un autre mandant", async () => {
    const { actor, mandant } = await setup();
    const first = await okResult(actor, entry(mandant.id, company(), [invoice()]));
    const debtorId = (await db.dossier.findUniqueOrThrow({ where: { id: first.dossiers[0].dossierId } })).debtorId;
    const { mandant: other } = await createTestMandant(actor.organizationId);

    const input = entry(other.id, company({ existingDebtorId: debtorId }), [invoice()]);
    await expect(previewDossierEntry(actor.organizationId, input, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(commitDossierEntry(actor, input, "x", NOW)).rejects.toBeInstanceOf(ForbiddenError);

    const b = await setup();
    const foreign = entry(b.mandant.id, company({ existingDebtorId: debtorId }), [invoice()]);
    await expect(previewDossierEntry(b.actor.organizationId, foreign, NOW)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("met à jour le débiteur existant et journalise DEBTOR_UPDATED sur ses dossiers ouverts", async () => {
    const { actor, mandant } = await setup();
    const debtor = company({ emails: [] });
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const dossierId = first.dossiers[0].dossierId;
    const debtorId = (await db.dossier.findUniqueOrThrow({ where: { id: dossierId } })).debtorId;

    await okResult(actor, entry(mandant.id, { ...debtor, existingDebtorId: debtorId, emails: ["nouveau@test.invalid"] }, [invoice()]));
    expect((await db.debtor.findUniqueOrThrow({ where: { id: debtorId } })).emails).toEqual(["nouveau@test.invalid"]);
    const updated = (await eventsOf(dossierId)).filter((e) => e.type === "DEBTOR_UPDATED");
    expect(updated).toHaveLength(1);
    const payload = updated[0].payload as { before: { emails: string[] }; after: { emails: string[] } };
    expect(payload.before.emails).toEqual([]);
    expect(payload.after.emails).toEqual(["nouveau@test.invalid"]);
  });

  it("débiteur retenu modifié par un collègue depuis son chargement : CHANGED avec les coordonnées à jour, rien n'est écrasé", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const debtorId = await debtorIdOf(first.dossiers[0].dossierId);
    const loaded = debtorBaseOf(await db.debtor.findUniqueOrThrow({ where: { id: debtorId } }));

    // Le collègue change l'email après le chargement ; le gestionnaire modifie seulement le téléphone.
    await db.debtor.update({ where: { id: debtorId }, data: { emails: ["collegue@test.invalid"] } });
    const mine = { ...entry(mandant.id, { ...debtor, existingDebtorId: debtorId, phones: ["0102030405"] }, [invoice()]), debtorBase: loaded };
    const preview = await previewDossierEntry(actor.organizationId, mine, NOW);
    const r = await commitDossierEntry(actor, mine, preview.fingerprint, NOW);
    expect(r.status).toBe("CHANGED");
    if (r.status !== "CHANGED") return;
    expect(r.debtor?.emails).toEqual(["collegue@test.invalid"]);
    const stored = await db.debtor.findUniqueOrThrow({ where: { id: debtorId } });
    expect(stored.emails).toEqual(["collegue@test.invalid"]);
    expect(stored.phones).toEqual([]);
    expect(await db.claim.count({ where: { dossierId: first.dossiers[0].dossierId } })).toBe(1);
  });

  it("débiteur retenu sans instantané chargé : CHANGED avec les coordonnées actuelles", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const debtorId = await debtorIdOf(first.dossiers[0].dossierId);
    const input = entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, input, NOW);
    const r = await commitDossierEntry(actor, input, preview.fingerprint, NOW);
    expect(r.status === "CHANGED" && r.debtor?.name).toBe(debtor.name);
  });

  it("n'écrit que les champs du débiteur modifiés par rapport à l'instantané chargé", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const dossierId = first.dossiers[0].dossierId;
    const debtorId = await debtorIdOf(dossierId);
    // Valeur enregistrée sous une forme que la saisie normaliserait (ex. reprise de données).
    await db.debtor.update({ where: { id: debtorId }, data: { emails: ["Compta@Test.Invalid"] } });
    const loaded = debtorBaseOf(await db.debtor.findUniqueOrThrow({ where: { id: debtorId } }));

    const mine = { ...entry(mandant.id, { ...debtor, existingDebtorId: debtorId, emails: loaded.emails, phones: ["0102030405"] }, [invoice()]), debtorBase: loaded };
    await okResult(actor, mine);
    const stored = await db.debtor.findUniqueOrThrow({ where: { id: debtorId } });
    expect(stored.phones).toEqual(["0102030405"]);
    expect(stored.emails).toEqual(["Compta@Test.Invalid"]); // non modifié par le gestionnaire : non réécrit
    const payload = (await eventsOf(dossierId)).filter((e) => e.type === "DEBTOR_UPDATED")[0].payload as { before: { phones: string[] }; after: { phones: string[]; emails: string[] } };
    expect(payload.before.phones).toEqual([]);
    expect(payload.after).toMatchObject({ phones: ["0102030405"], emails: ["Compta@Test.Invalid"] });
  });

  it("renvoie CHANGED si un collègue a créé le dossier entre l'aperçu et l'enregistrement", async () => {
    const { actor, mandant, org } = await setup();
    const { user: colleague } = await createTestUser({ orgId: org.id, role: "AGENT" });
    const debtor = company();
    const mine = entry(mandant.id, debtor, [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, mine, NOW);
    expect(preview.debtorProposals).toEqual([]);

    await okResult({ organizationId: org.id, userId: colleague.id }, entry(mandant.id, debtor, [invoice()]));

    const r = await commitWithBase(actor, mine, preview.fingerprint, NOW);
    expect(r.status).toBe("CHANGED");
    if (r.status !== "CHANGED") return;
    expect(r.preview.debtorProposals).toHaveLength(1);
    expect(await db.dossier.count({ where: { mandantId: mandant.id } })).toBe(1);
    expect(await db.debtor.count({ where: { mandantId: mandant.id } })).toBe(1);
  });

  it("renvoie CHANGED si un dossier est apparu pour le débiteur confirmé", async () => {
    const { actor, mandant } = await setup();
    const debtor = company();
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const firstId = first.dossiers[0].dossierId;
    const debtorId = (await db.dossier.findUniqueOrThrow({ where: { id: firstId } })).debtorId;
    await setStatus(firstId, "CLOSED_PAID");

    const mine = entry(mandant.id, { ...debtor, existingDebtorId: debtorId }, [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, mine, NOW);
    expect(preview.plan.targets[0].kind).toBe("NEW");
    await setStatus(firstId, "AMICABLE"); // réouverture simulée : le plan devient un rattachement

    const r = await commitWithBase(actor, mine, preview.fingerprint, NOW);
    expect(r.status).toBe("CHANGED");
    if (r.status === "CHANGED") expect(r.preview.plan.targets[0]).toMatchObject({ kind: "EXISTING", dossierId: firstId });
  });

  it("deux enregistrements simultanés ne créent qu'un dossier ouvert", async () => {
    const { actor, mandant } = await setup();
    const input = entry(mandant.id, company(), [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, input, NOW);

    await warmPool();
    const results = await Promise.allSettled([
      commitWithBase(actor, input, preview.fingerprint, NOW),
      commitWithBase(actor, input, preview.fingerprint, NOW),
    ]);
    const statuses = results.map((r) => (r.status === "fulfilled" ? r.value.status : `rejected: ${String(r.reason)}`)).sort();
    expect(statuses).toEqual(["CHANGED", "OK"]);
    const ok = results.find((r) => r.status === "fulfilled" && r.value.status === "OK");
    expect(ok?.status === "fulfilled" && ok.value.status === "OK" && ok.value.dossiers[0].created).toBe(true);
    expect(await db.dossier.count({ where: { mandantId: mandant.id, status: { notIn: ["CLOSED_PAID", "CLOSED_PARTIAL", "CLOSED_UNRECOVERABLE", "CLOSED_WITHDRAWN", "CLOSED_PRESCRIBED"] } } })).toBe(1);
  });

  it("deux numéros de dossier distincts sous création concurrente", async () => {
    const { actor, mandant } = await setup();
    const { mandant: other } = await createTestMandant(actor.organizationId);
    await warmPool();
    const results = await Promise.all([
      previewAndCommit(actor, entry(mandant.id, company(), [invoice()])),
      previewAndCommit(actor, entry(other.id, company(), [invoice()])),
    ]);
    const refs = results.map((r) => (r.status === "OK" ? r.dossiers[0].reference : r.status));
    expect(refs[0]).toMatch(/^DOS-2026-\d{5}$/);
    expect(refs[1]).toMatch(/^DOS-2026-\d{5}$/);
    expect(refs[0]).not.toBe(refs[1]);
  });

  it("une exigibilité \"2025-01-01\" est stockée 2025-01-01T00:00:00.000Z", async () => {
    const { actor, mandant } = await setup();
    const inv = invoice({ originDate: "2025-01-01", entrustedAt: "2026-02-15" });
    const r = await okResult(actor, entry(mandant.id, company(), [inv]));
    const claim = await db.claim.findFirstOrThrow({ where: { dossierId: r.dossiers[0].dossierId } });
    expect(claim.originDate.toISOString()).toBe("2025-01-01T00:00:00.000Z");
    expect(claim.entrustedAt.toISOString()).toBe("2026-02-15T00:00:00.000Z");
    expect(claim.invoiceKey).toBe(inv.invoiceRef.toUpperCase());
  });
  it("verrouille type et SIREN quand un dossier ouvert du débiteur est en relance", async () => {
    const { actor, mandant } = await setup();
    const debtor = company({ siren: "552100554" });
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const dossierId = first.dossiers[0].dossierId;
    const debtorId = await debtorIdOf(dossierId);
    await setStatus(dossierId, "AMICABLE");

    const sirenChange = entry(mandant.id, { ...debtor, existingDebtorId: debtorId, siren: "732829320" }, [invoice()]);
    const p1 = await previewDossierEntry(actor.organizationId, sirenChange, NOW);
    expect(p1.debtorErrors).toEqual([`Le SIREN du débiteur ne peut plus être modifié : le dossier ${first.dossiers[0].reference} est en relance.`]);
    expect((await commitWithBase(actor, sirenChange, p1.fingerprint, NOW)).status).toBe("INVALID");

    const typeChange = entry(mandant.id, { ...debtor, existingDebtorId: debtorId, type: "CONSUMER" }, [invoice()]);
    const p2 = await previewDossierEntry(actor.organizationId, typeChange, NOW);
    expect(p2.debtorErrors).toContain(`Le type du débiteur ne peut plus être modifié : le dossier ${first.dossiers[0].reference} est en relance.`);
    expect((await commitWithBase(actor, typeChange, p2.fingerprint, NOW)).status).toBe("INVALID");

    const stored = await db.debtor.findUniqueOrThrow({ where: { id: debtorId } });
    expect({ type: stored.type, siren: stored.siren }).toEqual({ type: "COMPANY", siren: "552100554" });
    expect(await db.claim.count({ where: { dossierId } })).toBe(1);
  });

  it("autorise le changement de SIREN tant que les dossiers ouverts sont avant AMICABLE", async () => {
    const { actor, mandant } = await setup();
    const debtor = company({ siren: "552100554" });
    const first = await okResult(actor, entry(mandant.id, debtor, [invoice()]));
    const debtorId = await debtorIdOf(first.dossiers[0].dossierId);

    const input = entry(mandant.id, { ...debtor, existingDebtorId: debtorId, siren: "732829320" }, [invoice()]);
    expect((await previewDossierEntry(actor.organizationId, input, NOW)).debtorErrors).toEqual([]);
    await okResult(actor, input);
    expect((await db.debtor.findUniqueOrThrow({ where: { id: debtorId } })).siren).toBe("732829320");
  });

  it("signale un code client ou un SIREN déjà porté par un autre débiteur du mandant", async () => {
    const { actor, mandant } = await setup();
    const known = company({ name: "Garage Durand", siren: "552100554" });
    const first = await okResult(actor, entry(mandant.id, known, [invoice()]));
    const knownId = await debtorIdOf(first.dossiers[0].dossierId);

    // Proposition par code client refusée : nouveau débiteur impossible, avec message.
    const sameRef = entry(mandant.id, company({ name: "Autre", clientRef: known.clientRef }), [invoice()]);
    const p1 = await previewDossierEntry(actor.organizationId, sameRef, NOW);
    expect(p1.debtorProposals.map((p) => p.rule)).toEqual(["CLIENT_REF"]);
    expect(p1.debtorErrors).toEqual(["Ce code client appartient déjà au débiteur Garage Durand : confirmez-le ou corrigez le code."]);
    expect((await commitWithBase(actor, sameRef, p1.fingerprint, NOW)).status).toBe("INVALID");
    // Proposition refusée : plus rien à confirmer.
    const refusedRef = await previewDossierEntry(actor.organizationId, { ...sameRef, declinedDebtorIds: [knownId] }, NOW);
    expect(refusedRef.debtorErrors).toEqual(["Ce code client appartient déjà au débiteur Garage Durand : corrigez le code client."]);

    // SIREN déjà porté, code client inconnu : proposé par le SIREN (code client différent), à confirmer.
    const sameSiren = entry(mandant.id, company({ name: "Autre", siren: "552100554" }), [invoice()]);
    const p2 = await previewDossierEntry(actor.organizationId, sameSiren, NOW);
    expect(p2.debtorProposals.map((p) => ({ debtorId: p.debtorId, rule: p.rule, clientRefDiffers: p.clientRefDiffers, clientRef: p.clientRef })))
      .toEqual([{ debtorId: knownId, rule: "SIREN", clientRefDiffers: true, clientRef: known.clientRef }]);
    expect(p2.debtorErrors).toEqual(["Ce SIREN appartient déjà au débiteur Garage Durand : confirmez-le ou corrigez le SIREN."]);
    expect((await commitWithBase(actor, sameSiren, p2.fingerprint, NOW)).status).toBe("INVALID");
    // Proposition refusée : le SIREN est alors bien erroné.
    const p2b = await previewDossierEntry(actor.organizationId, { ...sameSiren, declinedDebtorIds: [knownId] }, NOW);
    expect(p2b.debtorErrors).toEqual([
      `Ce SIREN appartient déjà au débiteur Garage Durand : corrigez le SIREN ou retrouvez ce débiteur par son code client (${known.clientRef}).`,
    ]);

    // Débiteur confirmé auquel on donne le code client d'un autre.
    const other = await okResult(actor, entry(mandant.id, company({ name: "Café Leroy" }), [invoice()]));
    const otherId = await debtorIdOf(other.dossiers[0].dossierId);
    const steal = entry(mandant.id, company({ name: "Café Leroy", existingDebtorId: otherId, clientRef: known.clientRef }), [invoice()]);
    const p3 = await previewDossierEntry(actor.organizationId, steal, NOW);
    expect(p3.debtorErrors).toEqual(["Ce code client appartient déjà au débiteur Garage Durand : corrigez le code client."]);

    // SIREN seul (sans code client) : proposé, donc à confirmer.
    const sirenOnly = entry(mandant.id, company({ name: "Autre", siren: "552100554", clientRef: "" }), [invoice()]);
    const p4 = await previewDossierEntry(actor.organizationId, sirenOnly, NOW);
    expect(p4.debtorProposals.map((p) => p.rule)).toEqual(["SIREN"]);
    expect(p4.debtorErrors).toEqual(["Ce SIREN appartient déjà au débiteur Garage Durand : confirmez-le ou corrigez le SIREN."]);
    expect((await commitWithBase(actor, steal, p3.fingerprint, NOW)).status).toBe("INVALID");

    // Le débiteur confirmé lui-même ne se signale pas.
    const self = entry(mandant.id, { ...known, existingDebtorId: knownId }, [invoice()]);
    expect((await previewDossierEntry(actor.organizationId, self, NOW)).debtorErrors).toEqual([]);
    expect(await db.debtor.count({ where: { mandantId: mandant.id } })).toBe(2);
  });

  it("particulier avec un code client inconnu : proposé par nom + contact, jamais rattaché d'office", async () => {
    const { actor, mandant } = await setup();
    const jean = (clientRef?: string): DebtorEntry => ({
      type: "CONSUMER", name: "Jean Dupont", emails: ["jean@test.invalid"], phones: [], ...(clientRef !== undefined && { clientRef }),
      address: { addressLine1: "5 rue Haute", addressLine2: null, postalCode: "69002", city: "Lyon", country: "FR" },
    });
    const first = await okResult(actor, entry(mandant.id, jean(), [invoice()]));
    const knownId = await debtorIdOf(first.dossiers[0].dossierId);

    // Nouveau contrat, code C-2 : proposition à confirmer, avec le code client signalé différent.
    const probe = entry(mandant.id, jean("C-2"), [invoice()]);
    const r = await previewAndCommit(actor, probe);
    expect(r.status).toBe("INVALID");
    if (r.status === "OK") return;
    expect(r.preview.debtorProposals.map((p) => ({ debtorId: p.debtorId, rule: p.rule, clientRefDiffers: p.clientRefDiffers, clientRef: p.clientRef })))
      .toEqual([{ debtorId: knownId, rule: "CONSUMER_CONTACT", clientRefDiffers: true, clientRef: null }]);
    expect(await db.debtor.count({ where: { mandantId: mandant.id } })).toBe(1);

    // Confirmée : la facture rejoint le dossier ouvert et le code saisi complète le débiteur.
    const ok = await okResult(actor, { ...probe, debtor: { ...probe.debtor, existingDebtorId: knownId } });
    expect(ok.dossiers[0]).toMatchObject({ dossierId: first.dossiers[0].dossierId, created: false });
    expect(await db.debtor.findUniqueOrThrow({ where: { id: knownId } })).toMatchObject({ clientRef: "C-2", clientRefKey: "C-2" });
    expect(await db.debtor.count({ where: { mandantId: mandant.id } })).toBe(1);

    // Un autre code ensuite (C-3) : toujours proposé, l'existant (C-2) est annoncé.
    const p3 = await previewDossierEntry(actor.organizationId, entry(mandant.id, jean("C-3"), [invoice()]), NOW);
    expect(p3.debtorProposals.map((p) => ({ clientRefDiffers: p.clientRefDiffers, clientRef: p.clientRef }))).toEqual([{ clientRefDiffers: true, clientRef: "C-2" }]);
  });

  it("débiteur confirmé qui a déjà un code client : un autre code saisi est refusé, jamais substitué", async () => {
    const { actor, mandant } = await setup();
    const known = company({ clientRef: "C-1" });
    const first = await okResult(actor, entry(mandant.id, known, [invoice()]));
    const knownId = await debtorIdOf(first.dossiers[0].dossierId);

    const input = entry(mandant.id, { ...known, clientRef: "C-2", existingDebtorId: knownId }, [invoice()]);
    const r = await previewAndCommit(actor, input);
    expect(r.status).toBe("INVALID");
    if (r.status === "OK") return;
    expect(r.preview.debtorErrors.join()).toMatch(/a déjà le code client C-1/);
    expect((await db.debtor.findUniqueOrThrow({ where: { id: knownId } })).clientRef).toBe("C-1");
    // Vider le code ne l'efface pas non plus depuis la saisie.
    const cleared = await previewDossierEntry(actor.organizationId, entry(mandant.id, { ...known, clientRef: "", existingDebtorId: knownId }, [invoice()]), NOW);
    expect(cleared.debtorErrors.join()).toMatch(/a déjà le code client C-1/);
    // Même code (casse et espaces près) : accepté.
    await okResult(actor, entry(mandant.id, { ...known, clientRef: " c-1 ", existingDebtorId: knownId }, [invoice()]));
  });

  it("numéro de dossier : année du jour de Paris (1er janvier 00 h 30 à Paris)", async () => {
    const { actor, mandant } = await setup();
    const newYear = new Date("2026-12-31T23:30:00.000Z"); // 2027-01-01 00:30 à Paris
    const input = entry(mandant.id, company(), [invoice()]);
    const preview = await previewDossierEntry(actor.organizationId, input, newYear);
    const r = await commitWithBase(actor, input, preview.fingerprint, newYear);
    expect(r.status).toBe("OK");
    if (r.status === "OK") expect(r.dossiers[0].reference).toMatch(/^DOS-2027-\d{5}$/);
  });

  it("enregistre le pays du débiteur en majuscules", async () => {
    const { actor, mandant } = await setup();
    const r = await okResult(actor, entry(mandant.id, company({
      address: { addressLine1: "1 rue Neuve", addressLine2: null, postalCode: "1000", city: "Bruxelles", country: " be " },
    }), [invoice()]));
    expect((await db.debtor.findUniqueOrThrow({ where: { id: await debtorIdOf(r.dossiers[0].dossierId) } })).country).toBe("BE");
  });

  it("propose par code client un débiteur enregistré avec un autre type", async () => {
    const { actor, mandant } = await setup();
    const known = company();
    const first = await okResult(actor, entry(mandant.id, known, [invoice()]));
    const knownId = await debtorIdOf(first.dossiers[0].dossierId);

    const asConsumer = entry(mandant.id, { ...known, type: "CONSUMER", name: "Jean Martin" }, [invoice()]);
    const p = await previewDossierEntry(actor.organizationId, asConsumer, NOW);
    expect(p.debtorProposals.map((x) => ({ debtorId: x.debtorId, rule: x.rule }))).toEqual([{ debtorId: knownId, rule: "CLIENT_REF" }]);
  });

  it("n'émet aucun avertissement Node (requêtes séquentielles sur la transaction)", () => {
    expect(warnings.filter((w) => w.includes("client.query()"))).toEqual([]);
  });
});
