---
name: recouvrement-domain
description: Référentiel métier du recouvrement de créances (credit management) — vocabulaire, cycle de vie d'une créance, statuts, modèle de données et règles de calcul. Utilise ce skill dès qu'il s'agit de concevoir, coder ou discuter d'une fonctionnalité de recouvrement, relance de factures impayées, gestion du poste client, balance âgée, litiges, promesses de paiement ou échéanciers, afin de garder un modèle cohérent dans tout le produit.
---

# Domaine : recouvrement de créances

Ce skill est la **source de vérité métier**. Les autres skills (relances, conformité, KPI, scoring) s'appuient sur ce modèle.

## Vocabulaire

| Terme | Définition |
|---|---|
| Créancier | Le client du SaaS, à qui l'argent est dû |
| Débiteur | Celui qui doit payer (client du créancier) |
| Créance | Somme due, matérialisée par une ou plusieurs factures |
| Échéance | Date limite de paiement |
| Encours | Total restant dû par un débiteur |
| Balance âgée | Encours ventilé par ancienneté de retard |
| Relance amiable | Démarches sans juge (emails, appels, courriers) |
| Mise en demeure | Interpellation formelle, fait courir les intérêts, préalable au judiciaire |
| Précontentieux | Phase amiable renforcée (souvent externalisée) |
| Contentieux | Phase judiciaire (injonction de payer, assignation) |
| Promesse de paiement | Engagement daté du débiteur |
| Échéancier | Plan de paiement fractionné accordé |
| Litige | Contestation (qualité, montant, livraison) qui suspend les relances |
| Lettrage | Rapprochement paiement ↔ facture |
| Irrécouvrable | Créance passée en perte |

## Cycle de vie d'une facture

```
DRAFT → ISSUED → DUE_SOON → OVERDUE → IN_COLLECTION → FORMAL_NOTICE → LITIGATION
                     │          │             │               │              │
                     └──────────┴─────────────┴───────────────┴──────────────┴─→ PAID | PARTIALLY_PAID | WRITTEN_OFF | CANCELLED
États transverses : DISPUTED (suspend les relances), PROMISED (promesse en cours), PAYMENT_PLAN
```

Règles :
- `OVERDUE` est **calculé** (`dueDate < today && amountDue > 0`), pas saisi.
- Un paiement partiel réduit `amountDue` ; la facture reste dans son état de recouvrement.
- `DISPUTED` ou `PROMISED` met en pause le scénario de relance ; reprise automatique si la promesse n'est pas tenue (date + tolérance).
- Toute transition est historisée (`InvoiceEvent`) avec auteur et motif.

## Modèle de données (extrait Prisma)

```prisma
model Debtor {
  id             String   @id @default(cuid())
  organizationId String
  type           DebtorType // COMPANY | CONSUMER — change le régime juridique
  name           String
  siren          String?
  email          String?
  phone          String?
  address        Json?
  externalId     String?  // id dans le logiciel comptable
  riskScore      Int?
  invoices       Invoice[]
  contacts       Contact[]
  @@unique([organizationId, externalId])
}

model Invoice {
  id             String   @id @default(cuid())
  organizationId String
  debtorId       String
  number         String
  issueDate      DateTime
  dueDate        DateTime
  currency       String   @default("EUR")
  amountTotal    Int      // centimes TTC
  amountPaid     Int      @default(0)
  status         InvoiceStatus
  disputed       Boolean  @default(false)
  scenarioId     String?
  externalId     String?
  @@unique([organizationId, number])
  @@index([organizationId, dueDate])
}

model Payment        { id String @id  organizationId String  amount Int  paidAt DateTime  method String  allocations PaymentAllocation[] }
model PaymentAllocation { paymentId String  invoiceId String  amount Int  @@id([paymentId, invoiceId]) }
model Reminder       { id String @id  invoiceId String  channel String  step Int  scheduledAt DateTime  sentAt DateTime?  status String  templateId String }
model Promise        { id String @id  invoiceId String  amount Int  promisedDate DateTime  keptAt DateTime? }
model Dispute        { id String @id  invoiceId String  reason String  openedAt DateTime  resolvedAt DateTime?  resolution String? }
model InvoiceEvent   { id String @id  invoiceId String  type String  fromStatus String?  toStatus String?  actorId String?  payload Json?  createdAt DateTime @default(now()) }
```

## Calculs de référence

- `amountDue = amountTotal - amountPaid` (centimes, jamais de flottants).
- `daysOverdue = max(0, today - dueDate)` en jours calendaires, fuseau de l'organisation.
- Tranches de balance âgée : non échu, 1–30, 31–60, 61–90, 91–180, > 180 jours.
- Pénalités et indemnités : voir skill `conformite-recouvrement-fr` (dépend du type de débiteur).

## Points d'attention

- Toujours distinguer `COMPANY` et `CONSUMER` : le droit applicable diffère fortement.
- Un débiteur peut avoir plusieurs contacts (comptabilité, signataire) : la relance cible le bon.
- Ne jamais relancer une facture en litige ou déjà payée — vérifier l'état juste avant l'envoi (synchronisation comptable possiblement en retard).
