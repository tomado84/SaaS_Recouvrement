# Mandato — SaaS de recouvrement pour compte de tiers

Logiciel de gestion du recouvrement amiable pour les **sociétés de recouvrement** (puis, en V2, les études de commissaires de justice) : mandants et conventions, dossiers, relances conformes, encaissements, reversements.

- Fiche produit : [`PRODUCT.md`](PRODUCT.md)
- Feuille de route et calendrier : [`ROADMAP.md`](ROADMAP.md)

## Démarrage local

Prérequis : Node.js 22, Docker (ou un PostgreSQL 16 local).

```bash
docker compose up -d
```

```bash
cp .env.example .env
```

Remplacez `SESSION_SECRET` dans `.env` (par exemple avec `openssl rand -base64 32`), puis :

```bash
npm install
```

```bash
npx prisma migrate dev
```

```bash
npm run db:seed
```

```bash
npm run dev
```

Ouvrez http://localhost:3000 et connectez-vous avec `gestionnaire@demo.test` (gestionnaire) ou `responsable@demo.test` (responsable, peut valider les mises en demeure), mot de passe `demo1234`. Les comptes de démonstration ont la double authentification (TOTP) activée avec le secret `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` : saisissez-le (ou scannez un QR code qui le contient) dans une application d'authentification pour obtenir les codes à 6 chiffres. `npm run db:seed` affiche aussi le code actuel en fin d'exécution. Après le mot de passe, la connexion demande ce code (page `/login/2fa`) ; un compte sans 2FA est d'abord conduit à son enrôlement (`/compte/2fa/activer`). Toutes les données de démonstration sont fictives.

## Commandes

| Commande | Rôle |
|---|---|
| `npm test` | Tests unitaires des règles métier + test d'isolation entre agences (base requise) |
| `npm run typecheck` | Vérification TypeScript |
| `npm run lint` | ESLint |
| `npm run build` | Build de production |
| `npm run db:migrate` | Nouvelle migration Prisma |
| `npm run db:seed` | Recharge les données de démonstration (efface la base) |

## Architecture

```
prisma/schema.prisma        Modèle de données (multi-tenant : organizationId partout)
src/lib/domain/             Règles métier pures et testées (conformité, prescription, imputation, honoraires…)
src/lib/server/             Accès aux données : db, session, requireOrg() (isolation), requêtes
src/app/actions/            Actions serveur (validation Zod, contrôle des droits, journal)
src/app/app/[org]/          Écrans de l'agence
tests/                      Tests d'intégration (isolation multi-tenant)
.claude/skills/             Skills Claude Code du projet (métier, conformité, SaaS…)
```

Règles du projet : toute requête métier passe par `requireOrg()` et filtre sur `organizationId` ; montants en centimes ; droits vérifiés côté serveur ; les références juridiques sont des repères à faire valider par un avocat.

## Skills Claude Code

| Skill | Rôle |
|---|---|
| `saas-builder` | Socle SaaS : cadrage, stack, multi-tenant, auth, Stripe, RGPD, CI/CD, lancement |
| `recouvrement-domain` | Modèle métier du recouvrement pour compte de tiers |
| `conformite-recouvrement-fr` | Règles juridiques (R124-1 à R124-7, L111-8, B2C, prescription) et RGPD |
| `scenarios-relance` | Workflows de relance et moteur d'exécution |
| `redaction-relances` | Modèles d'emails, SMS, scripts d'appel, mises en demeure |
| `integrations-compta` | Connecteurs comptables, paiement, lettrage |
| `scoring-risque-debiteur` | Score de risque et priorisation |
| `kpi-recouvrement` | Indicateurs et tableaux de bord |
| `go-to-market-saas` | Positionnement, pricing, acquisition |
| `fixtures-recouvrement` | Données fictives pour tests et démos |
