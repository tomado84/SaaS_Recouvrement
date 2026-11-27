---
name: recouvrement-domain
description: Référentiel métier du recouvrement de créances pour compte de tiers (sociétés de recouvrement, puis études de commissaires de justice) — vocabulaire, mandants et conventions, cycle de vie d'un dossier, créances, imputation des paiements, honoraires, reversements et fonds de tiers, modèle de données et règles de calcul. Utilise ce skill dès qu'il s'agit de concevoir, coder ou discuter d'une fonctionnalité du produit : dossiers, débiteurs, mandants, imports de portefeuille, relances, paiements, échéanciers, litiges, reversements, honoraires ou portails, afin de garder un modèle cohérent dans tout le produit.
---

# Domaine : recouvrement pour compte de tiers

Ce skill est la **source de vérité métier** du produit (voir `PRODUCT.md`). Nos clients sont des **mandataires** : ils recouvrent des créances qui **ne leur appartiennent pas**, pour le compte de **mandants**.

- Cible de lancement : **sociétés de recouvrement amiable** (régime R124-1 à R124-7 CPCE).
- V2 : **études de commissaires de justice** (amiable + judiciaire). Concevoir le modèle pour qu'il les accueille sans refonte (statut judiciaire, titre exécutoire, actes).

Règles juridiques : voir `conformite-recouvrement-fr`.

## Acteurs

| Acteur | Dans le produit | Rôle |
|---|---|---|
| Agence / étude | `Organization` (tenant) | Notre client, mandataire |
| Personnel | `User` + `Membership` (OWNER, ADMIN, MANAGER, AGENT, ACCOUNTANT, VIEWER) | Traite les dossiers |
| Mandant | `Mandant` | Créancier d'origine qui confie ses créances |
| Utilisateur mandant | `MandantUser` (accès externe, portail) | Dépose et suit ses dossiers |
| Débiteur | `Debtor` (COMPANY \| CONSUMER) | Doit payer ; accès au portail par lien sécurisé |

Les accès mandant et débiteur sont des **types d'accès séparés**, jamais des rôles internes : un utilisateur mandant ne voit que les dossiers de son mandant, un débiteur que son propre dossier.

## Vocabulaire

| Terme | Définition |
|---|---|
| Mandat / convention | Contrat écrit mandant ↔ agence : créances confiées, rémunération, frais, modalités et délai de reversement |
| Portefeuille | Lot de créances confiées en une fois (souvent un import) |
| Dossier | Unité de travail : **un débiteur pour un mandant**, regroupant une ou plusieurs créances |
| Créance (`Claim`) | Somme due, ventilée en principal, intérêts, accessoires (pénalités, indemnité 40 € B2B) |
| Titre exécutoire | Jugement, ordonnance d'injonction de payer revêtue de la formule exécutoire, etc. ; ouvre l'exécution forcée (V2) |
| Encaissement | Paiement reçu sur le **compte dédié** de l'agence |
| Imputation | Répartition d'un encaissement entre créances et composantes |
| Honoraires | Rémunération de l'agence (souvent % des sommes encaissées), facturée **au mandant** |
| Reversement | Virement au mandant des sommes encaissées, nettes des honoraires si la convention le prévoit |
| Fonds de tiers | Sommes encaissées pour le compte des mandants, qui n'appartiennent pas à l'agence |
| Quittance | Justificatif remis au débiteur pour tout paiement |
| Promesse | Engagement daté et chiffré du débiteur |
| Échéancier | Plan de paiement fractionné accepté |
| Litige | Contestation de la créance ; suspend les actions et remonte au mandant |
| Clôture | Fin du dossier : soldé, irrécouvrable, retiré par le mandant, prescrit, transmis au judiciaire |

## Cycle de vie d'un dossier

```
IMPORTED → (contrôle de complétude) → READY → AMICABLE ──────────────► CLOSED_PAID
                     │                            │  ▲                 CLOSED_PARTIAL
                     └► INCOMPLETE                ▼  │                 CLOSED_UNRECOVERABLE
                                          FORMAL_NOTICE                CLOSED_WITHDRAWN (retrait mandant)
                                                  │                    CLOSED_PRESCRIBED
                                                  ▼                    
                                   TO_JUDICIAL (validation humaine) → JUDICIAL (V2, études)
États transverses (suspendent le scénario) : DISPUTED, PROMISED, PAYMENT_PLAN, INSOLVENCY (procédure collective), ON_HOLD (demande du mandant)
```

Règles :
- `READY` exige : convention du mandant complète, débiteur typé B2B/B2C, au moins un moyen de contact, créance ventilée, non prescrite.
- Toute transition est enregistrée dans `DossierEvent` (journal **immuable**, auteur, motif, horodatage) — c'est la preuve en cas de contestation du débiteur ou du mandant.
- Passage en `FORMAL_NOTICE` et `TO_JUDICIAL` : **validation humaine** (MANAGER ou plus).
- Un paiement total clôt le dossier ; un paiement partiel le laisse dans son état et réduit le solde.
- Promesse non tenue (date + tolérance paramétrable) → retour automatique dans le scénario.

## Modèle de données (extrait Prisma)

```prisma
enum DebtorType { COMPANY CONSUMER }
enum ClaimComponent { PRINCIPAL INTEREST PENALTY FIXED_INDEMNITY OTHER }

model Mandant {
  id             String   @id @default(cuid())
  organizationId String
  name           String
  siren          String?
  iban           String?          // pour les reversements (chiffré)
  conventions    Convention[]
  dossiers       Dossier[]
  @@index([organizationId])
}

model Convention {
  id               String   @id @default(cuid())
  organizationId   String
  mandantId        String
  reference        String
  signedAt         DateTime
  validFrom        DateTime
  validTo          DateTime?
  debtorScope      String           // B2B | B2C | MIXED
  feeRateBps       Int              // honoraires en points de base (1500 = 15 %)
  feeFixedCents    Int?             // forfait éventuel par dossier
  feeBase          String           // ALL_COLLECTED | PRINCIPAL_ONLY
  netting          Boolean          // honoraires déduits du reversement ?
  remittanceDays   Int              // délai de reversement convenu
  remittanceFreq   String           // ON_RECEIPT | WEEKLY | MONTHLY
  allocationOrder  ClaimComponent[] // ordre d'imputation
  documentKey      String           // PDF signé de la convention
  @@index([organizationId, mandantId])
}

model Dossier {
  id             String   @id @default(cuid())
  organizationId String
  mandantId      String
  conventionId   String
  debtorId       String
  reference      String           // n° interne
  mandantRef     String?          // n° chez le mandant
  status         String
  assigneeId     String?
  scenarioId     String?
  openedAt       DateTime @default(now())
  closedAt       DateTime?
  closeReason    String?
  claims         Claim[]
  @@unique([organizationId, reference])
  @@index([organizationId, status])
}

model Debtor {
  id             String   @id @default(cuid())
  organizationId String
  type           DebtorType
  name           String
  siren          String?
  birthDate      DateTime?        // seulement si nécessaire (homonymes), minimisation RGPD
  emails         String[]
  phones         String[]
  address        Json?
  riskScore      Int?
  @@index([organizationId])
}

model Claim {
  id             String   @id @default(cuid())
  organizationId String
  dossierId      String
  label          String           // ex. « Facture F-2026-0042 »
  originDate     DateTime         // date d'exigibilité (point de départ prescription)
  lastInterruptionAt DateTime?    // dernier acte interruptif connu
  hasEnforceableTitle Boolean @default(false)
  lines          ClaimLine[]
}

model ClaimLine {               // une ligne par composante
  id        String @id @default(cuid())
  claimId   String
  component ClaimComponent
  amount    Int                   // centimes, montant réclamé
  paid      Int    @default(0)
}

model BankAccount     { id String @id  organizationId String  label String  isDedicated Boolean  iban String }
model BankTransaction { id String @id  organizationId String  bankAccountId String  bookedAt DateTime  amount Int  label String  externalId String  status String  @@unique([bankAccountId, externalId]) }
model Allocation      { id String @id  organizationId String  transactionId String  claimLineId String  amount Int  createdAt DateTime @default(now()) }
model Remittance      { id String @id  organizationId String  mandantId String  periodStart DateTime  periodEnd DateTime  grossCollected Int  fees Int  netRemitted Int  status String  paidAt DateTime? }
model FeeInvoice      { id String @id  organizationId String  mandantId String  remittanceId String?  number String  amountHt Int  vat Int  amountTtc Int }
model Promise         { id String @id  dossierId String  amount Int  promisedDate DateTime  keptAt DateTime? }
model PaymentPlan     { id String @id  dossierId String  installments Json  status String  acceptedAt DateTime }
model Dispute         { id String @id  dossierId String  reason String  openedAt DateTime  resolvedAt DateTime?  resolution String? }
model DossierEvent    { id String @id @default(cuid())  organizationId String  dossierId String  type String  actorType String  actorId String?  payload Json?  createdAt DateTime @default(now()) }
```

Tous les modèles portent `organizationId` (isolation multi-tenant, voir `saas-builder`).

## Règles de calcul

### Solde
`solde_dossier = Σ (ClaimLine.amount − ClaimLine.paid)` — centimes entiers, jamais de flottants.

### Imputation d'un encaissement
1. Rapprocher la transaction d'un dossier (référence de paiement unique par dossier dans le libellé → montant + nom → file manuelle).
2. Répartir selon `Convention.allocationOrder`, créance la plus ancienne d'abord, sauf imputation désignée par le débiteur. **[À valider juridiquement : règles d'imputation du Code civil, art. 1342-10]**
3. Jamais de composante interdite (ex. frais de recouvrement d'un consommateur sans titre) : elle ne peut pas exister en `ClaimLine` — bloqué à la création.
4. Émettre une **quittance** au débiteur.

### Honoraires et reversement
```
base       = feeBase == PRINCIPAL_ONLY ? encaissé_sur_principal : encaissé_total
honoraires = round(base × feeRateBps / 10 000) + feeFixedCents (si clôture et prévu)
reversé    = netting ? encaissé_total − honoraires (TTC) : encaissé_total
```
- Un reversement couvre les encaissements **effectifs** (fonds disponibles) de la période.
- Alerte si un encaissement n'est pas reversé dans `remittanceDays`.
- Rapprochement obligatoire : `Σ fonds de tiers en compte = Σ encaissements non encore reversés` — un écart bloque la clôture de période.

### Prescription
`date_prescription = (lastInterruptionAt ?? originDate) + durée(debtor.type)` — 2 ans consommateur, 5 ans B2B. Voir `conformite-recouvrement-fr` pour les actes interruptifs.

## Points d'attention
- Un débiteur peut avoir des dossiers chez **plusieurs mandants** de la même agence : les regrouper pour le contact (un seul appel), mais **ne jamais mélanger** les informations d'un mandant dans un message concernant un autre.
- Ne jamais partager un débiteur ou son historique entre deux organisations (tenants).
- Revérifier l'état du dossier juste avant chaque envoi (paiement arrivé, litige, retrait par le mandant).
- Retrait d'un dossier par le mandant : arrêt immédiat, encaissements ultérieurs reversés quand même.
