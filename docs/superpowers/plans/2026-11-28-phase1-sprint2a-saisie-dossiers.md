# Sprint 2A — saisie manuelle des dossiers et complétude : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** permettre à un gestionnaire de créer et compléter des dossiers (mandant, débiteur, créances ventilées) en mode assistant ou formulaire, avec regroupement par débiteur et mandant et classement automatique Prêt / Incomplet.

**Architecture:** toute la logique métier vit dans des fonctions pures (`src/lib/domain/`) réutilisables par l'import du morceau C ; un service serveur (`src/lib/server/dossiers/`) fait les écritures en une transaction sous verrou par mandant ; les deux modes de saisie sont deux présentations d'un même brouillon client qui appellent les mêmes actions serveur (aperçu puis validation).

**Tech Stack:** Next.js 16.4 (App Router, server actions, `useActionState`), Prisma 7.10 + adapter-pg, PostgreSQL 16, Zod 4, Vitest 5, Tailwind (classes `input`, `btn`, `btn-secondary`, `card`, `label` existantes).

**Spec:** `docs/superpowers/specs/2026-11-28-phase1-sprint2a-saisie-dossiers-design.md` (à lire en entier avant toute tâche ; ses §2, §8 et §9 font foi en cas de doute).

## Global Constraints

- Branche : `feat/phase1-sprint2-saisie-dossiers`. Ne jamais pousser sur `main`.
- Interface et messages en **français** ; dates affichées `jj/mm/aaaa` ; montants affichés avec `formatEUR`.
- Montants en **centimes entiers**, jamais de flottants.
- Dates « jour » (exigibilité, prise en charge) stockées à **minuit UTC** et comparées au jour près ; aucune conversion de fuseau à l'affichage.
- Toute requête métier filtre par `organizationId` issu de `requireOrg()` ; ne jamais faire confiance à un id envoyé par le client sans vérifier son agence **et son mandant**.
- Droits : création et modification de dossier, créance, débiteur = `dossier.write` ; coordonnées du mandant = `mandant.write`.
- `src/lib/domain/` n'importe ni `db` ni `server-only` (testable sans base, utilisable côté client).
- Tests en base : même garde que l'existant (`const hasDb = !!process.env.DATABASE_URL` + `describe.skipIf(!hasDb)`), données `test-*` / `@test.invalid`, nettoyage par `cleanupTestData()`.
- Avant chaque commit : `npm test`, `npm run typecheck`, `npm run lint` verts. Messages de commit en français, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Après une migration, redémarrer le serveur de dev (client Prisma en cache).

## Review Focus

1. **Formats de montant français** (`1 234,56`, espace insécable, `1.234,56`, trois décimales) : acceptés quand ils sont sans ambiguïté, **refusés avec un message** sinon, jamais mal convertis en silence → tests dans la tâche 2.
2. **Dates jour et fuseau** : une facture exigible le 01/01/2025 saisie à 00h30 heure de Paris reste au 01/01/2025 en base et à l'affichage → test `parseDateOnly` (tâche 2) et test de service (tâche 5).
3. **Même facture deux fois dans une même saisie**, ou facture d'un dossier clôturé : refusée avant toute écriture → tests tâche 5.
4. **Fuite entre mandants** : un débiteur d'un autre mandant (même agence) ou d'une autre agence n'apparaît jamais dans les propositions et ne peut pas être forcé par `existingDebtorId` → tests tâche 5.
5. **Double clic sur « Créer le dossier »** ou deux gestionnaires simultanés : jamais deux dossiers ouverts pour le même débiteur × mandant → test de concurrence tâche 5, bouton désactivé pendant l'envoi tâche 7.

---

### Task 1: Schéma, migration, seed et fabriques

**Files:**
- Modify: `prisma/schema.prisma`, `prisma/seed.ts`, `tests/helpers/factories.ts`, `tests/factories.test.ts`
- Create: `prisma/migrations/<horodatage>_sprint2_saisie_dossiers/migration.sql` (générée puis complétée à la main pour les reprises de données)
- Modify (compilation) : `src/lib/server/queries.ts`, `src/app/app/[org]/dossiers/[id]/page.tsx`, tout fichier qui lit `debtor.address` ou `dossier.mandantRef`

**Interfaces:**
- Produces (schéma) :
  - `Mandant` : `addressLine1 String?`, `addressLine2 String?`, `postalCode String?`, `city String?`, `country String @default("FR")`, relation `debtors Debtor[]`.
  - `Debtor` : suppression de `address` ; ajout de `mandantId String` (relation `Mandant`), `clientRef String?`, `clientRefKey String?`, mêmes cinq champs d'adresse que `Mandant` ; `@@unique([mandantId, clientRefKey])`, `@@unique([mandantId, siren])`, `@@index([organizationId, mandantId])`.
  - `Claim` : `mandantId String`, `invoiceRef String`, `invoiceKey String`, `entrustedAt DateTime`, `notifiedAt DateTime?` ; `@@unique([organizationId, mandantId, invoiceKey])`.
  - `Convention` : `oneDossierPerClaim Boolean @default(false)`.
  - `Dossier` : suppression de `mandantRef`.
  - Nouveau `DossierCounter { organizationId String; year Int; last Int; @@id([organizationId, year]) }` (relation `Organization`).
- Produces (tests) : `createTestMandant(orgId: string, opts?: { scope?: "B2B" | "B2C" | "MIXED"; withAddress?: boolean; validFrom?: Date; validTo?: Date | null; oneDossierPerClaim?: boolean }): Promise<{ mandant: Mandant; convention: Convention }>` dans `tests/helpers/factories.ts`.

- [ ] **Step 1 : Écrire le test de fabrique qui échoue** — dans `tests/factories.test.ts`, `it("createTestMandant crée un mandant avec adresse et une convention valide")` : vérifier `mandant.postalCode === "75001"`, `convention.debtorScope === "MIXED"` par défaut, `convention.oneDossierPerClaim === false`, puis `cleanupTestData()` supprime tout (aucun `mandant` restant pour l'agence).
- [ ] **Step 2 : Lancer** `npx vitest run tests/factories.test.ts` → FAIL (`createTestMandant` absent).
- [ ] **Step 3 : Modifier le schéma** comme dans *Interfaces*, puis `npx prisma migrate dev --create-only --name sprint2_saisie_dossiers`.
- [ ] **Step 4 : Compléter le SQL de migration** pour reprendre les données existantes, dans cet ordre : colonnes ajoutées d'abord nullables ; `Debtor.mandantId` = mandant de son dossier le plus ancien ; débiteurs sans dossier supprimés ; `Debtor.clientRef` / `clientRefKey` = `mandantRef` du dossier (clé : majuscules, sans espaces) ; `Debtor.addressLine1` = ancien `address` ; `Claim.mandantId` = mandant du dossier ; `Claim.invoiceRef` = `invoiceKey` = `'ANCIEN-' || id` ; `Claim.entrustedAt` = `Dossier.openedAt` ; puis `NOT NULL`, contraintes uniques, suppression de `Debtor.address` et `Dossier.mandantRef`.
- [ ] **Step 5 : Appliquer** `npx prisma migrate dev` puis vérifier la dérive : `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code` → code 0.
- [ ] **Step 6 : Mettre à jour le seed** : adresses structurées pour les mandants de démo et leurs débiteurs (`postalCode` à 5 chiffres, `city`), `Debtor.mandantId`, `clientRef` = `CLI-<n>`, `Claim.invoiceRef` = ancien libellé de facture (`F-2025-101`…), `invoiceKey` normalisé, `entrustedAt` = `openedAt` ; `DossierCounter` initialisé au dernier numéro utilisé ; garder la garde `seed-guard`. Corriger les lectures de `debtor.address` / `mandantRef` (fiche dossier : afficher l'adresse structurée ; code client lu sur le débiteur).
- [ ] **Step 7 : Implémenter `createTestMandant`** et ajouter `dossierCounter` à `cleanupTestData()` (avant `organization`).
- [ ] **Step 8 : Vérifier** `npx vitest run` (tout vert), `npm run typecheck`, `npm run db:seed` puis la fiche d'un dossier de démo s'affiche sans erreur.
- [ ] **Step 9 : Commit** `feat(donnees): schéma de saisie des dossiers (adresses, factures, compteur)`.

---

### Task 2: Normalisation, montants et dates

**Files:**
- Create: `src/lib/domain/normalize.ts`, `src/lib/domain/normalize.test.ts`

**Interfaces:**
- Consumes: `normalizeEmail` de `src/lib/domain/auth-rules.ts`.
- Produces :
  - `normalizeRefKey(input: string): string | null` — majuscules, tous les espaces supprimés ; chaîne vide → `null`. Sert au code client et au numéro de facture.
  - `normalizeSiren(input: string): string` — retire les espaces (la validation 9 chiffres reste dans les schémas Zod).
  - `normalizeName(input: string): string` — minuscules, accents retirés (NFD), tout caractère non lettre/chiffre → espace, espaces fusionnés, trim.
  - `normalizePhone(input: string): string` — chiffres seuls ; `+33` ou `0033` en tête → `0`.
  - `type PostalAddress = { addressLine1: string | null; addressLine2: string | null; postalCode: string | null; city: string | null; country: string }`
  - `isPostalAddressComplete(a: PostalAddress): boolean` — ligne 1, code postal et ville non vides ; si `country === "FR"`, code postal `^\d{5}$`.
  - `addressKey(a: PostalAddress): string | null` — `normalizeName(addressLine1) + "|" + postalCode`, `null` si incomplète.
  - `parseAmountCents(input: string): { ok: true; cents: number } | { ok: false; reason: string }`
  - `parseDateOnly(input: string): Date | null` — `AAAA-MM-JJ` uniquement → `Date` à minuit UTC ; date impossible (31/02) → `null`.
  - `formatDateOnly(d: Date): string` → `jj/mm/aaaa` lu en UTC.

- [ ] **Step 1 : Écrire les tests qui échouent** dans `normalize.test.ts` :
  - `parseAmountCents` : `"1 234,56"` → 123456 ; `"1 234,56"` et `"1 234,56"` → 123456 ; `"1234.56"` → 123456 ; `"1234,5"` → 123450 ; `"1234"` → 123400 ; `"0"` → 0 ; `"1 234 567,00"` → 123456700 ; refus (`ok: false`) pour `"1.234,56"`, `"12,345"`, `"-5"`, `"abc"`, `""`, `"1,2,3"`, `"12 34"`.
  - `parseDateOnly("2025-01-01")?.toISOString() === "2025-01-01T00:00:00.000Z"` ; `parseDateOnly("2025-02-31") === null` ; `parseDateOnly("01/01/2025") === null` ; `formatDateOnly(parseDateOnly("2025-01-01")!) === "01/01/2025"`.
  - `normalizeRefKey(" cli-0042 ") === "CLI-0042"`, `normalizeRefKey("  ") === null` ; `normalizeName("  Élodie  DUPONT-Martin ") === "elodie dupont martin"` ; `normalizePhone("+33 6 12 34 56 78") === "0612345678"`, `normalizePhone("0033612345678") === "0612345678"`.
  - `isPostalAddressComplete` : vrai pour `{ "1 rue A", null, "75001", "Paris", "FR" }`, faux sans ville, faux pour `postalCode "7501"` en FR, vrai pour `postalCode "1000"` avec `country "BE"`.
- [ ] **Step 2 : Lancer** `npx vitest run src/lib/domain/normalize.test.ts` → FAIL.
- [ ] **Step 3 : Implémenter** `normalize.ts`. Montants : expression stricte — partie entière soit `\d+`, soit `\d{1,3}([   ]\d{3})+`, puis éventuellement `[.,]\d{1,2}` ; calcul en entiers (pas de `Number * 100` sur la chaîne décimale).
- [ ] **Step 4 : Lancer** les tests → PASS.
- [ ] **Step 5 : Commit** `feat(domaine): normalisation des références, montants et dates`.

---

### Task 3: Conventions applicables, correspondance de débiteur, regroupement

**Files:**
- Create: `src/lib/domain/dossier-grouping.ts`, `src/lib/domain/dossier-grouping.test.ts`

**Interfaces:**
- Consumes: `DebtorType` (`types.ts`), `DossierStatus` et `isClosed` (`dossier-status.ts`), clés de la tâche 2.
- Produces :
  ```ts
  type DebtorScope = "B2B" | "B2C" | "MIXED";
  type ConventionLite = { id: string; validFrom: Date; validTo: Date | null; debtorScope: DebtorScope; oneDossierPerClaim: boolean };
  function applicableConventions(conventions: ConventionLite[], at: Date, debtorType: DebtorType): ConventionLite[];
  // validFrom <= at <= validTo (bornes incluses, validTo null = sans fin) ; B2B↔COMPANY, B2C↔CONSUMER, MIXED↔les deux.

  type DebtorKeys = { type: DebtorType; nameKey: string; clientRefKey: string | null; siren: string | null; emailKeys: string[]; phoneKeys: string[]; addressKey: string | null };
  type DebtorMatchRule = "CLIENT_REF" | "SIREN" | "CONSUMER_CONTACT";
  function matchDebtor(probe: DebtorKeys, candidates: (DebtorKeys & { id: string })[]): { debtorId: string; rule: DebtorMatchRule }[];

  type DossierLite = { id: string; status: DossierStatus; conventionId: string; openedAt: Date };
  type AttachmentAlert = "INSOLVENCY_DECLARE" | "JUDICIAL_SEPARATE" | "RENEGOTIATE" | "DISPUTE_OPEN";
  type AttachmentDecision =
    | { kind: "REJECT"; reason: "NO_CONVENTION" }
    | { kind: "ATTACH"; dossierId: string; alerts: AttachmentAlert[] }
    | { kind: "CHOOSE_DOSSIER"; dossierIds: string[] }            // du plus récent au plus ancien
    | { kind: "NEW"; conventionIds: string[]; alerts: AttachmentAlert[] }; // >1 id = le gestionnaire choisit
  function decideAttachment(dossiers: DossierLite[], applicable: ConventionLite[]): AttachmentDecision;
  function alertsForStatus(status: DossierStatus): AttachmentAlert[];

  type InvoiceDecisionInput = { invoiceKey: string; decision: AttachmentDecision; chosenConventionId?: string; chosenDossierId?: string };
  type EntryTarget =
    | { kind: "EXISTING"; dossierId: string; invoiceKeys: string[]; alerts: AttachmentAlert[] }
    | { kind: "NEW"; conventionId: string; invoiceKeys: string[]; alerts: AttachmentAlert[] };
  type EntryPlan = {
    targets: EntryTarget[];
    pending: { invoiceKey: string; need: "CONVENTION" | "DOSSIER"; options: string[] }[];
    rejected: { invoiceKey: string; reason: "NO_CONVENTION" | "INVALID_CHOICE" }[];
  };
  function planEntry(invoices: InvoiceDecisionInput[], conventions: ConventionLite[]): EntryPlan;
  ```
- Règles de `matchDebtor` (spec §2) : si `probe.clientRefKey` → uniquement les candidats de même `clientRefKey` ; sinon si `COMPANY` et `siren` → même SIREN ; sinon si `CONSUMER` → même `nameKey` **et** au moins un email, téléphone ou `addressKey` commun ; sinon `[]` (le nom seul ne suffit jamais, entreprise comprise).
- Règles de `decideAttachment` (spec §2) : `applicable` vide → `REJECT`. Dossiers clôturés ignorés. `TO_JUDICIAL` / `INSOLVENCY` jamais rattachables mais ajoutent `JUDICIAL_SEPARATE` / `INSOLVENCY_DECLARE` aux alertes d'un `NEW`. Rattachables : ouverts, autres statuts, `conventionId` dans `applicable` et convention sans `oneDossierPerClaim`. 1 rattachable → `ATTACH` avec `alertsForStatus` (`PROMISED`, `PAYMENT_PLAN` → `RENEGOTIATE` ; `DISPUTED` → `DISPUTE_OPEN`) ; plusieurs → `CHOOSE_DOSSIER` ; aucun → `NEW`.
- Règles de `planEntry` : `CHOOSE_DOSSIER` sans `chosenDossierId` → `pending` (`DOSSIER`) ; choix hors liste → `rejected` `INVALID_CHOICE`. `NEW` avec plusieurs conventions sans `chosenConventionId` → `pending` (`CONVENTION`). Les factures `NEW` de même convention partagent **une** cible `NEW`, sauf si cette convention a `oneDossierPerClaim` (une cible par facture). Les `ATTACH` vers le même dossier partagent une cible `EXISTING`. Alertes fusionnées sans doublon.

- [ ] **Step 1 : Écrire les tests qui échouent** : une ligne de test par ligne du tableau de regroupement de la spec (§2), plus : bornes de validité incluses ; convention B2B refusée pour un particulier ; `matchDebtor` nom seul → `[]` ; code client prioritaire sur le SIREN ; particulier homonyme avec un email commun → `CONSUMER_CONTACT` ; deux ouverts → `CHOOSE_DOSSIER` triés par `openedAt` décroissant ; `planEntry` : deux factures `NEW` même convention → 1 cible avec 2 factures ; même chose avec `oneDossierPerClaim` → 2 cibles ; deux conventions différentes → 2 cibles ; choix de dossier invalide → `rejected`.
- [ ] **Step 2 : Lancer** `npx vitest run src/lib/domain/dossier-grouping.test.ts` → FAIL.
- [ ] **Step 3 : Implémenter** `dossier-grouping.ts`.
- [ ] **Step 4 : Lancer** → PASS.
- [ ] **Step 5 : Commit** `feat(domaine): regroupement des créances par débiteur et mandant`.

---

### Task 4: Validation des créances, complétude, politique de modification

**Files:**
- Create: `src/lib/domain/completeness.ts`, `src/lib/domain/completeness.test.ts`, `src/lib/domain/dossier-entry-schema.ts`, `src/lib/domain/dossier-entry-schema.test.ts`
- Modify: `src/lib/domain/dossier-status.ts` (ajout `READY → INCOMPLETE`), `src/lib/domain/domain.test.ts`

**Interfaces:**
- Consumes: `checkComponent` (`claims.ts`), `prescriptionDate` / `prescriptionStatus` (`prescription.ts`), `ComplianceIssue` (`compliance.ts`), tâches 2 et 3.
- Produces (schéma partagé client / serveur, `dossier-entry-schema.ts`) :
  ```ts
  const ClaimLineEntrySchema   // { component: ClaimComponent; amount: string }  (montant saisi, converti par parseAmountCents)
  const ClaimEntrySchema       // { invoiceRef: string; label: string; originDate: string (AAAA-MM-JJ); entrustedAt: string; hasEnforceableTitle: boolean; lines: ClaimLineEntry[] (1+); chosenConventionId?: string; chosenDossierId?: string }
  const DebtorEntrySchema      // { existingDebtorId?: string; type: "COMPANY" | "CONSUMER"; name: string (1–200); siren?: "" | 9 chiffres; clientRef?: string; emails: email[]; phones: string[]; address: PostalAddress }
  const DossierEntrySchema     // { mandantId: string; debtor: DebtorEntry; invoices: ClaimEntry[] (1–50) }
  type DossierEntryInput = z.infer<typeof DossierEntrySchema>;
  type DebtorEntry = z.infer<typeof DebtorEntrySchema>; type ClaimEntry = z.infer<typeof ClaimEntrySchema>;
  function validateClaimEntry(claim: ClaimEntry, debtorType: DebtorType, today: Date): string[]; // messages bloquants
  ```
  `validateClaimEntry` refuse : numéro de facture vide ; montant illisible (raison de `parseAmountCents`) ; exigibilité ou prise en charge dans le futur ; prise en charge **antérieure** à l'exigibilité ; composante interdite (`checkComponent`, message existant) ; numéro de facture en double dans la même saisie (contrôle fait sur `DossierEntryInput` par `validateEntryInvoices(input, today): { index: number; messages: string[] }[]`).
- Produces (`completeness.ts`) :
  ```ts
  type CompletenessInput = {
    mandant: { address: PostalAddress };
    debtor: { type: DebtorType; name: string; emails: string[]; address: PostalAddress };
    convention: ConventionLite;
    claims: { invoiceRef: string; originDate: Date; entrustedAt: Date; hasEnforceableTitle: boolean; lastInterruptionAt: Date | null; lines: { component: ClaimComponent; amount: number }[] }[];
  };
  function dossierCompleteness(input: CompletenessInput, now?: Date): { issues: ComplianceIssue[]; warnings: ComplianceIssue[] };
  function autoStatus(current: DossierStatus, issueCount: number): DossierStatus | null; // seulement IMPORTED/INCOMPLETE/READY ; null si inchangé ou autre statut
  type EditPolicy = "FULL" | "LIMITED" | "READ_ONLY";
  function editPolicy(status: DossierStatus): EditPolicy; // IMPORTED/INCOMPLETE/READY → FULL ; clôturé → READ_ONLY ; sinon LIMITED
  ```
  Codes d'`issues` (messages en français, avec le numéro de facture quand il s'agit d'une créance) : `MANDANT_ADDRESS_MISSING`, `DEBTOR_NAME_MISSING`, `DEBTOR_CONTACT_MISSING`, `NO_CLAIM`, `CONVENTION_NOT_APPLICABLE`, `CONVENTION_SCOPE_MISMATCH`, `CLAIM_INVOICE_MISSING`, `CLAIM_PRINCIPAL_MISSING`, `CLAIM_FORBIDDEN_COMPONENT`, `CLAIM_PRESCRIBED`. Avertissement : `CLAIM_PRESCRIPTION_SOON`.

- [ ] **Step 1 : Écrire les tests qui échouent** :
  - `completeness.test.ts` : un dossier complet → `issues` vide ; un test par code (adresse du mandant incomplète ; débiteur sans email ni adresse complète ; aucune créance ; convention expirée à la date de prise en charge d'une des créances ; convention B2B pour un particulier ; principal à 0 ; indemnité 40 € chez un particulier ; créance prescrite (particulier, exigible il y a 2 ans et 1 jour) ; avertissement à 60 jours de la prescription) ; `autoStatus("READY", 1) === "INCOMPLETE"`, `autoStatus("INCOMPLETE", 0) === "READY"`, `autoStatus("IMPORTED", 0) === "READY"`, `autoStatus("AMICABLE", 3) === null`, `autoStatus("READY", 0) === null` ; `editPolicy` pour `READY`, `AMICABLE`, `CLOSED_PAID`.
  - `dossier-entry-schema.test.ts` : prise en charge avant exigibilité refusée ; exigibilité dans le futur refusée ; `RECOVERY_FEE` sans titre refusé ; `"1.234,56"` refusé ; deux factures `F-1` et `f 1` dans la même saisie → erreur sur la seconde ; une saisie valide passe `DossierEntrySchema.safeParse`.
  - `domain.test.ts` : `canTransition("READY", "INCOMPLETE") === true`.
- [ ] **Step 2 : Lancer** `npx vitest run src/lib/domain` → FAIL.
- [ ] **Step 3 : Implémenter** les deux modules et la transition.
- [ ] **Step 4 : Lancer** → PASS.
- [ ] **Step 5 : Commit** `feat(domaine): complétude des dossiers et validation des créances`.

---

### Task 5: Service de saisie (aperçu et enregistrement)

**Files:**
- Create: `src/lib/server/dossiers/entry.ts`, `src/lib/server/dossiers/reference.ts`, `src/lib/server/dossiers/sync.ts`, `tests/dossier-entry.test.ts`

**Interfaces:**
- Consumes: tâches 2 à 4, `db`.
- Produces :
  ```ts
  // reference.ts
  function nextDossierReference(tx: Prisma.TransactionClient, organizationId: string, now: Date): Promise<string>; // "DOS-2026-00042" : upsert atomique sur DossierCounter

  // sync.ts — recalcul après toute écriture
  function syncCompleteness(tx: Prisma.TransactionClient, organizationId: string, dossierId: string, now: Date): Promise<{ issues: ComplianceIssue[]; warnings: ComplianceIssue[]; status: DossierStatus }>;
  // applique autoStatus ; si le statut change : update + DossierEvent STATUS_CHANGED { from, to, reason: "COMPLETENESS" } actorType SYSTEM
  function loadCompleteness(organizationId: string, dossierId: string, now?: Date): Promise<{ issues: ComplianceIssue[]; warnings: ComplianceIssue[] }>; // lecture seule, pour la fiche

  // entry.ts
  type EntryActor = { organizationId: string; userId: string };
  type DebtorProposal = { debtorId: string; rule: DebtorMatchRule; name: string; dossiers: { id: string; reference: string; status: DossierStatus }[] };
  type EntryPreview = {
    debtorProposals: DebtorProposal[];           // vide si existingDebtorId fourni
    invoiceErrors: { index: number; messages: string[] }[];
    plan: EntryPlan;                             // vide si invoiceErrors non vide
    references: Record<string, string>;          // dossierId → référence, pour l'affichage
    fingerprint: string;                         // sha256 de JSON stable de { debtorId|null, plan }
  };
  function previewDossierEntry(organizationId: string, input: DossierEntryInput, now?: Date): Promise<EntryPreview>;
  type EntryResult =
    | { status: "OK"; dossiers: { dossierId: string; reference: string; created: boolean; invoiceRefs: string[]; alerts: AttachmentAlert[] }[] }
    | { status: "CHANGED"; preview: EntryPreview }
    | { status: "INVALID"; preview: EntryPreview };
  function commitDossierEntry(actor: EntryActor, input: DossierEntryInput, expectedFingerprint: string, now?: Date): Promise<EntryResult>;
  function lockMandant(tx: Prisma.TransactionClient, organizationId: string, mandantId: string): Promise<void>; // pg_advisory_xact_lock(hashtextextended(org:mandant, 0))
  ```
- Comportement imposé :
  - Mandant absent de l'agence → `ForbiddenError`. `existingDebtorId` d'un autre mandant ou d'une autre agence → `ForbiddenError`.
  - Candidats de correspondance : uniquement les débiteurs `{ organizationId, mandantId }`.
  - Facture dont la clé existe déjà pour ce mandant (**quel que soit le statut du dossier**, clôturé compris) → `invoiceErrors` « Facture déjà confiée (dossier DOS-…) ».
  - `commitDossierEntry` : une transaction ; `lockMandant` en premier ; recalcul complet de l'aperçu sous verrou ; empreinte différente → `CHANGED` sans écriture ; erreurs ou `pending` non vide → `INVALID`. Sinon : crée ou met à jour le débiteur (`DEBTOR_UPDATED` { before, after } sur chacun de ses dossiers ouverts si des champs changent), crée les dossiers `NEW` (`nextDossierReference`, statut `IMPORTED`, `DOSSIER_CREATED`), crée les créances (`CLAIM_ADDED` { invoiceRef, reason: "NEW" | "ATTACHED" }), un `ALERT` { code } par alerte, puis `syncCompleteness` sur chaque dossier touché. Une violation d'unicité Prisma (`P2002`) est traduite en `INVALID`.
  - Les actions d'audit (`audit()`) restent dans la couche action (tâche 7).

- [ ] **Step 1 : Écrire les tests en base qui échouent** dans `tests/dossier-entry.test.ts` (avec `createTestOrg`, `createTestUser`, `createTestMandant`) :
  - `crée un dossier IMPORTED puis le passe READY quand tout est complet` (référence au format `DOS-AAAA-NNNNN`, événements `DOSSIER_CREATED`, `CLAIM_ADDED`, `STATUS_CHANGED`).
  - `passe INCOMPLETE avec motifs quand le débiteur n'a aucun contact`.
  - `rattache une seconde facture au dossier ouvert du même débiteur (code client)` ; `crée un nouveau dossier si le dossier existant est clôturé` ; `rattache avec alerte RENEGOTIATE sur un dossier PAYMENT_PLAN` ; `nouveau dossier avec alerte INSOLVENCY_DECLARE`.
  - `deux factures de conventions différentes donnent deux dossiers`.
  - `refuse une facture déjà confiée, même dans un dossier CLOSED_WITHDRAWN`.
  - `ne propose jamais un débiteur d'un autre mandant ni d'une autre agence` et `refuse un existingDebtorId d'un autre mandant`.
  - `renvoie CHANGED si un collègue a créé le dossier entre l'aperçu et l'enregistrement`.
  - `deux enregistrements simultanés ne créent qu'un dossier ouvert` (`Promise.allSettled` de deux `commitDossierEntry` avec la même empreinte : un `OK` créé, l'autre `CHANGED` ; un seul dossier ouvert en base).
  - `deux numéros de dossier distincts sous création concurrente` (deux mandants différents en parallèle).
  - `une exigibilité "2025-01-01" est stockée 2025-01-01T00:00:00.000Z`.
- [ ] **Step 2 : Lancer** `npx vitest run tests/dossier-entry.test.ts` → FAIL.
- [ ] **Step 3 : Implémenter** `reference.ts`, `sync.ts`, `entry.ts`.
- [ ] **Step 4 : Lancer** → PASS ; puis `npx vitest run` complet.
- [ ] **Step 5 : Commit** `feat(dossiers): service de saisie avec regroupement et verrou par mandant`.

---

### Task 6: Service de modification (créances, débiteur, mandant)

**Files:**
- Create: `src/lib/server/dossiers/edits.ts`, `tests/dossier-edits.test.ts`

**Interfaces:**
- Consumes: tâches 4 et 5 (`lockMandant`, `syncCompleteness`, `editPolicy`, `validateClaimEntry`, `applicableConventions`).
- Produces :
  ```ts
  type EditResult = { status: "OK" } | { status: "REFUSED"; message: string; existingDossierId?: string };
  function addClaim(actor: EntryActor, dossierId: string, claim: ClaimEntry, now?: Date): Promise<EditResult>;
  function updateClaim(actor: EntryActor, claimId: string, claim: ClaimEntry, now?: Date): Promise<EditResult>;
  function deleteClaim(actor: EntryActor, claimId: string, now?: Date): Promise<EditResult>;
  function updateDebtor(actor: EntryActor, debtorId: string, data: Omit<DebtorEntry, "existingDebtorId">, now?: Date): Promise<EditResult>;
  function updateMandantContact(actor: EntryActor, mandantId: string, data: { name: string; siren: string | null; email: string | null; address: PostalAddress }, now?: Date): Promise<EditResult>;
  ```
- Règles (spec §7.5 et §9) :
  - `addClaim` : refus si dossier clôturé ; refus si la convention du dossier n'est pas applicable à la date de prise en charge (message invitant à créer un nouveau dossier) ; refus si facture déjà confiée (`existingDossierId`).
  - `updateClaim` : `FULL` → tout modifiable ; `LIMITED` → seul le libellé et la **baisse** des montants des lignes existantes (jamais sous `paid`), aucune ligne ajoutée, numéro de facture et dates verrouillés ; `READ_ONLY` → refus. Journal `CLAIM_UPDATED` { before, after }.
  - `deleteClaim` : seulement en `FULL` ; `CLAIM_DELETED` { before }.
  - `updateDebtor` : type et SIREN refusés si un dossier ouvert du débiteur n'est pas en `FULL` ; `DEBTOR_UPDATED` sur chacun de ses dossiers ouverts ; `syncCompleteness` sur chacun.
  - `updateMandantContact` : `syncCompleteness` sur ses dossiers `IMPORTED`, `INCOMPLETE`, `READY`.
  - Toutes : vérification `organizationId` ; `lockMandant` du mandant concerné ; `syncCompleteness` du ou des dossiers touchés.

- [ ] **Step 1 : Écrire les tests en base qui échouent** : un test par règle ci-dessus, dont `l'ajout de l'adresse du mandant fait passer ses dossiers INCOMPLETE → READY`, `changer un débiteur en particulier rend l'indemnité 40 € motif d'incomplétude sans supprimer la ligne`, `en AMICABLE, hausse de montant refusée et baisse acceptée`, `dossier clôturé en lecture seule`, et l'isolation (`claimId` d'une autre agence → `ForbiddenError`).
- [ ] **Step 2 : Lancer** `npx vitest run tests/dossier-edits.test.ts` → FAIL.
- [ ] **Step 3 : Implémenter** `edits.ts`.
- [ ] **Step 4 : Lancer** → PASS ; `npx vitest run` complet.
- [ ] **Step 5 : Commit** `feat(dossiers): modification des créances, du débiteur et du mandant`.

---

### Task 7: Actions serveur et mode formulaire

**Files:**
- Create: `src/app/actions/dossier-entry.ts`, `src/app/app/[org]/dossiers/nouveau/page.tsx`, `src/app/app/[org]/dossiers/nouveau/entry-draft.ts`, `src/app/app/[org]/dossiers/nouveau/entry-draft.test.ts`, `src/app/app/[org]/dossiers/nouveau/entry-shell.tsx`, `src/app/app/[org]/dossiers/nouveau/debtor-fields.tsx`, `src/app/app/[org]/dossiers/nouveau/invoice-fields.tsx`, `src/app/app/[org]/dossiers/nouveau/entry-review.tsx`, `src/app/app/[org]/dossiers/nouveau/entry-form.tsx`
- Modify: `src/app/app/[org]/dossiers/page.tsx` (bouton « Nouveau dossier » si `ctx.can("dossier.write")` ; message de liste vide sans mention de la ROADMAP)

**Interfaces:**
- Consumes: tâches 4 et 5.
- Produces :
  ```ts
  // actions (serveur) — l'entrée est un objet sérialisable, revalidé par DossierEntrySchema
  function previewEntryAction(orgSlug: string, input: unknown): Promise<{ error?: string; preview?: EntryPreview }>;
  function commitEntryAction(orgSlug: string, input: unknown, fingerprint: string): Promise<{ error?: string; result?: EntryResult }>;
  // requireOrg + assert("dossier.write") ; audit(ctx, "dossier.entry", { dossierIds }) sur OK ; Zod en échec → error en français

  // entry-draft.ts (client, pur)
  type EntryDraft = { mandantId: string; debtor: DebtorDraft; invoices: InvoiceDraft[] }; // champs en chaînes, tels que saisis
  type EntryMode = "assistant" | "formulaire";
  const ENTRY_MODE_COOKIE = "mandato-saisie-mode";
  function emptyDraft(today: string): EntryDraft;
  function draftToInput(draft: EntryDraft): { ok: true; input: DossierEntryInput } | { ok: false; fieldErrors: Record<string, string> };
  ```
- Comportement :
  - La page lit le cookie (`await cookies()`) : `assistant` par défaut. Elle charge les mandants de l'agence avec leurs conventions (période et type) et passe `mode` initial à `EntryShell`.
  - `EntryShell` détient le brouillon (`useReducer`) et le mode ; le sélecteur écrit le cookie (1 an, `path=/`, `SameSite=Lax`) ; changer de mode garde le brouillon. Ce tour ne rend que `EntryForm` ; l'assistant arrive en tâche 8.
  - `EntryForm` : blocs mandant, débiteur, factures (ajout / retrait de facture et de ligne ; composantes interdites non proposées selon le type et le titre ; case « Indemnité forfaitaire 40 € » pour une entreprise), aperçu (`previewEntryAction`) à la sortie des champs code client, SIREN, nom et contacts, puis bouton « Vérifier ».
  - `EntryReview` : propositions de débiteur (« Oui, c'est lui » renseigne `existingDebtorId` et reprend ses coordonnées ; « Non » l'efface), plan facture par facture (dossier créé ou référence du dossier complété, convention, alertes en clair), choix demandés (`pending`), erreurs par facture, puis « Créer le dossier » (désactivé pendant l'envoi). Sur `CHANGED` : message « La situation a changé, vérifiez à nouveau » et nouvel aperçu. Sur `OK` : redirection vers la fiche du premier dossier avec `?saisie=<ids séparés par des virgules>`.
  - Libellés des alertes : `INSOLVENCY_DECLARE` « Débiteur en procédure collective : cette créance doit aussi être déclarée. » ; `JUDICIAL_SEPARATE` « Un dossier de ce débiteur est au judiciaire : nouveau dossier séparé. » ; `RENEGOTIATE` « Promesse ou échéancier en cours : à renégocier avec le débiteur. » ; `DISPUTE_OPEN` « Litige en cours sur ce dossier. »

- [ ] **Step 1 : Écrire le test qui échoue** `entry-draft.test.ts` : `draftToInput(emptyDraft("2026-11-28"))` → `ok: false` avec erreurs sur mandant, nom, numéro de facture ; un brouillon rempli → `ok: true` dont `invoices[0].lines[0].amount === "1 234,56"` est accepté par `DossierEntrySchema` ; montant `"1.234,56"` → `fieldErrors["invoices.0.lines.0.amount"]`.
- [ ] **Step 2 : Lancer** `npx vitest run src/app` → FAIL.
- [ ] **Step 3 : Implémenter** les actions, `entry-draft.ts`, puis les composants et la page.
- [ ] **Step 4 : Vérifier** `npx vitest run`, `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] **Step 5 : Vérification au navigateur (session principale)** : connexion `responsable@demo.test`, « Nouveau dossier » en mode formulaire, création d'un dossier pour un nouveau débiteur entreprise avec deux factures → fiche du dossier ; seconde saisie avec le même code client → aperçu « rattaché au dossier DOS-… ».
- [ ] **Step 6 : Commit** `feat(dossiers): saisie d'un dossier en mode formulaire`.

---

### Task 8: Mode assistant

**Files:**
- Create: `src/app/app/[org]/dossiers/nouveau/entry-wizard.tsx`
- Modify: `src/app/app/[org]/dossiers/nouveau/entry-draft.ts`, `entry-draft.test.ts`, `entry-shell.tsx`

**Interfaces:**
- Consumes: tâche 7 (composants de blocs, `EntryDraft`, actions).
- Produces : `type WizardStep = 1 | 2 | 3 | 4;` et `function stepErrors(draft: EntryDraft, step: WizardStep): Record<string, string>;` (erreurs du seul bloc de l'étape, mêmes clés et messages que `draftToInput`).
- Comportement : étapes ① Mandant (avec ses conventions et leurs périodes, pour information) ② Débiteur (propositions de débiteur connu) ③ Créances ④ Vérification (`EntryReview`). « Continuer » n'avance que si `stepErrors` est vide ; « Retour » toujours possible ; indicateur d'étape cliquable vers les étapes déjà validées. Passer en mode formulaire et revenir conserve le brouillon et l'étape.

- [ ] **Step 1 : Écrire les tests qui échouent** : `stepErrors(emptyDraft(...), 1)` contient seulement l'erreur de mandant ; `stepErrors(draftAvecMandant, 2)` ne contient aucune clé `invoices.*` ; l'union des erreurs des étapes 1 à 3 égale les `fieldErrors` de `draftToInput` pour le même brouillon.
- [ ] **Step 2 : Lancer** `npx vitest run src/app` → FAIL.
- [ ] **Step 3 : Implémenter** `stepErrors` et `EntryWizard`, brancher le sélecteur dans `EntryShell`.
- [ ] **Step 4 : Vérifier** tests, typecheck, lint, build.
- [ ] **Step 5 : Vérification au navigateur (session principale)** : première visite → assistant ; parcours complet en 4 étapes pour un particulier (indemnité 40 € non proposée) ; passage en formulaire au milieu de l'étape ③ puis retour sans perte ; nouvelle visite → dernier mode retenu.
- [ ] **Step 6 : Commit** `feat(dossiers): saisie d'un dossier en mode assistant`.

---

### Task 9: Fiche dossier et coordonnées du mandant

**Files:**
- Create: `src/app/actions/dossier-edits.ts`, `src/app/app/[org]/dossiers/[id]/completeness-card.tsx`, `src/app/app/[org]/dossiers/[id]/claim-editor.tsx`, `src/app/app/[org]/dossiers/[id]/debiteur/page.tsx`, `src/app/app/[org]/mandants/[id]/page.tsx`
- Modify: `src/app/app/[org]/dossiers/[id]/page.tsx`, `src/lib/server/queries.ts`, `src/app/actions/mandants.ts`, `src/app/app/[org]/mandants/mandant-form.tsx`, `src/app/app/[org]/mandants/page.tsx`

**Interfaces:**
- Consumes: tâches 5 et 6, composants `invoice-fields` et `debtor-fields` de la tâche 7.
- Produces : actions `addClaimAction`, `updateClaimAction`, `deleteClaimAction`, `updateDebtorAction` (`dossier.write`) et `updateMandantAction` (`mandant.write`), chacune `(orgSlug: string, ...args) => Promise<{ error?: string }>` avec `audit()` et `revalidatePath` de la fiche.
- Comportement :
  - Fiche : bandeau de saisie lu dans `?saisie=` (dossiers de l'agence uniquement, liens vers chacun) ; bloc Complétude (`loadCompleteness`) avec motifs, avertissements et liens « Corriger » ; alertes (`ALERT`) en bandeau ; libellés français des nouveaux événements dans le journal ; boutons « Ajouter une créance », « Modifier », « Supprimer » selon `editPolicy` ; en `LIMITED`, champs verrouillés grisés avec la raison ; « Modifier le débiteur » → page `debiteur` (mention « s'applique à tous les dossiers de ce débiteur chez ce mandant », type et SIREN verrouillés si besoin).
  - Mandant : adresse dans le formulaire de création (`createMandant` l'enregistre) ; page `mandants/[id]` « Modifier les coordonnées » (nom, SIREN, email, adresse), lien depuis la liste ; le motif `MANDANT_ADDRESS_MISSING` y renvoie.

- [ ] **Step 1 : Écrire le test qui échoue** dans `tests/dossier-edits.test.ts` : `createMandant` avec adresse enregistre `postalCode` et `city` (appel du service ou de la fonction d'écriture utilisée par l'action, sans passer par `requireOrg`).
- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter** actions, composants et pages.
- [ ] **Step 4 : Vérifier** tests, typecheck, lint, build.
- [ ] **Step 5 : Vérification au navigateur (session principale)** : dossier Incomplet (débiteur sans contact) → « Corriger » → ajout d'un email → Prêt ; ajout d'une créance depuis la fiche ; en dossier Amiable, hausse de montant refusée ; adresse ajoutée à un mandant → ses dossiers Incomplets pour ce motif passent Prêts.
- [ ] **Step 6 : Commit** `feat(dossiers): fiche dossier modifiable et coordonnées du mandant`.

---

### Task 10: Documentation et vérification finale

**Files:**
- Modify: `ROADMAP.md` (cocher « Saisie et modification manuelle d'un dossier… » et « Contrôle de complétude automatique… »), `README.md` (section « Créer un dossier » : deux modes, règle de regroupement en trois lignes), `docs/superpowers/plans/2026-11-27-phase1-sprint1-securite-equipe-reprise.md` (ligne « sprint 2A fait, suite : morceau B »).

- [ ] **Step 1 : Mettre à jour** les trois documents.
- [ ] **Step 2 : Vérifier** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, et la dérive `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code` → tout vert, code 0.
- [ ] **Step 3 : Commit** `docs: sprint 2A — saisie manuelle et complétude`.
