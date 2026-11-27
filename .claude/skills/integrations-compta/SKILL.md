---
name: integrations-compta
description: Intégrations entre un SaaS de recouvrement et les logiciels comptables, ERP et solutions de paiement (Pennylane, Sage, Cegid, QuickBooks, Xero, Odoo, Stripe, GoCardless, open banking) — import des factures et débiteurs, synchronisation des paiements, lettrage, webhooks et liens de paiement. Utilise ce skill dès que l'utilisateur veut connecter, synchroniser ou importer des données comptables, encaisser en ligne ou rapprocher des paiements.
---

# Intégrations comptables et paiement

## Architecture : connecteurs derrière une interface commune

```ts
interface AccountingConnector {
  provider: "pennylane" | "sage" | "quickbooks" | "xero" | "odoo" | "csv";
  listDebtors(since?: Date): AsyncIterable<ExternalDebtor>;
  listInvoices(since?: Date): AsyncIterable<ExternalInvoice>;
  listPayments(since?: Date): AsyncIterable<ExternalPayment>;
}
```
- Une table `Connection` par organisation : provider, tokens OAuth **chiffrés**, `lastSyncAt`, statut.
- Mapping externe → interne via `externalId` + `@@unique([organizationId, externalId])` → upserts idempotents.
- La compta reste la **source de vérité** pour factures et paiements ; le SaaS est source de vérité pour relances, promesses et litiges.

## Synchronisation
1. Import initial (paginé, en job de fond, avec progression affichée).
2. Incrémental : webhooks si disponibles, sinon polling toutes les 15–60 min sur `updated_since`.
3. **Avant chaque relance**, si la dernière synchro date de plus d'1 h → synchro ciblée de la facture (éviter de relancer une facture payée).
4. Gérer : avoirs, factures annulées, paiements partiels, multi-devises, suppression côté compta.

## Ordre de priorité suggéré (marché PME France)
1. **Import CSV/Excel** (universel, indispensable dès le MVP) avec assistant de mapping de colonnes.
2. Pennylane (API publique, très répandu en PME/startups).
3. Odoo, QuickBooks, Xero (API OAuth documentées).
4. Sage / Cegid (souvent via partenaires ou agrégateurs).
Alternative : agrégateur d'API comptables (ex. Chift, Codat, Rutter) pour couvrir plusieurs logiciels d'un coup — à comparer en coût.

## Paiement
- **Stripe** : Payment Links ou Checkout par facture (`metadata.invoiceId`), cartes + SEPA ; webhook `checkout.session.completed` → `Payment` + allocation.
- **GoCardless** : prélèvement SEPA, utile pour les échéanciers.
- **Virement** : afficher IBAN + référence unique par facture ; rapprochement via open banking (agrégateurs agréés DSP2, ex. Bridge, Powens) en lisant les libellés.
- Encaissement : l'argent va **directement sur le compte du créancier** (Stripe Connect en mode standard/express) — éviter que le SaaS détienne les fonds (sinon régime d'agent de paiement + recouvrement pour compte de tiers).

## Lettrage automatique
Ordre de matching : référence exacte de la facture dans le libellé → montant exact + débiteur → montant cumulé de plusieurs factures → sinon file « à rapprocher manuellement ».

## Réforme de la facturation électronique
Les entreprises doivent recevoir les factures électroniques via une plateforme agréée depuis septembre 2026, l'émission étant échelonnée. Les statuts de cycle de vie (dont « encaissée ») transmis par ces plateformes sont une source de données précieuse : prévoir un connecteur PA. Vérifier le calendrier en vigueur.

## Tests
Fixtures de réponses API par provider, tests d'idempotence (double import), token expiré → refresh, rate limit → retry avec backoff.
