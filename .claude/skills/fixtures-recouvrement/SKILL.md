---
name: fixtures-recouvrement
description: Génération de jeux de données fictifs et réalistes pour un SaaS de recouvrement — débiteurs B2B/B2C, factures, paiements partiels, retards, promesses, litiges — pour les tests, le seed de base de données et les démos commerciales, sans aucune donnée personnelle réelle. Utilise ce skill dès que l'utilisateur veut des données de test, un seed, une démo, des fixtures ou un environnement de démonstration pour son outil de recouvrement.
---

# Fixtures de recouvrement

## Règles
- **Aucune donnée réelle** : noms, emails et SIREN fictifs. Emails en `@example.com`, téléphones dans les plages fictives, SIREN générés mais marqués fictifs (ne pas utiliser de SIREN existants pour les démos publiques).
- Données **déterministes** (graine fixe) pour des tests reproductibles.
- Distributions réalistes, pas uniformes.

## Distributions de référence
- Montants : log-normale, médiane ~1 200 € TTC (B2B), ~150 € (B2C).
- Comportements débiteurs : 55 % bons payeurs (payent avant ou à J+5), 25 % payent après relance 1–2, 12 % retards longs (J+30 à J+90), 5 % litiges, 3 % irrécouvrables.
- Paiements partiels : ~8 % des factures.
- Promesses : 60 % tenues.
- Conditions de paiement : 30 j (60 %), 45 j fin de mois (25 %), à réception (15 %).

## Script
`scripts/generate_fixtures.py` produit des JSON (`debtors.json`, `invoices.json`, `payments.json`) :
```bash
python3 scripts/generate_fixtures.py --debtors 50 --months 12 --seed 42 --out ./fixtures
```
Adapter ensuite au seed de l'ORM (ex. `prisma/seed.ts` qui lit ces JSON).

## Scénarios de test à couvrir explicitement
- Facture payée entre la planification et l'envoi de la relance
- Paiement partiel puis solde
- Litige ouvert puis résolu (reprise des relances)
- Promesse non tenue
- Débiteur en procédure collective
- Échéance un week-end / jour férié
- Débiteur avec plusieurs factures à la même étape (regroupement)
- Débiteur consommateur (règles B2C)
