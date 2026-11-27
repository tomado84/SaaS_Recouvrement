# Facturation Stripe

## Modèle
- Produits/prix définis dans Stripe ; leur `priceId` référencé dans une config versionnée (`lib/plans.ts`) avec les limites de chaque plan.
- Un `Customer` Stripe par **organisation** (pas par utilisateur).

```ts
export const PLANS = {
  free:    { priceId: null,               limits: { seats: 1,  items: 50 } },
  starter: { priceId: "price_xxx_month",  limits: { seats: 3,  items: 1000 } },
  pro:     { priceId: "price_yyy_month",  limits: { seats: 10, items: 10000 } },
} as const;
```

## Flux
1. Checkout Session (mode `subscription`, `client_reference_id = orgId`, essai éventuel).
2. Webhooks à traiter : `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_failed`.
3. Mettre à jour la table `Subscription` (status, plan, currentPeriodEnd) **uniquement depuis les webhooks**.
4. Customer Portal Stripe pour changer de plan, moyen de paiement, factures.

## Règles
- Vérifier la signature (`stripe.webhooks.constructEvent`) sur le corps brut.
- Idempotence : stocker `event.id` traité, ignorer les doublons.
- Accès produit selon `status in (active, trialing)` ; période de grâce sur `past_due`.
- Limites d'usage vérifiées côté serveur au moment de la création.
- TVA : activer Stripe Tax, collecter le n° de TVA intracommunautaire des clients B2B UE (autoliquidation).
- Factures conformes : Stripe génère les factures ; vérifier les mentions légales françaises (SIREN, TVA, adresse). Anticiper la réforme de la facturation électronique (réception obligatoire pour toutes les entreprises depuis sept. 2026, émission échelonnée) : vérifier si une plateforme agréée (PA) est nécessaire.
- Tester avec Stripe CLI : `stripe listen --forward-to localhost:3000/api/webhooks/stripe`.
