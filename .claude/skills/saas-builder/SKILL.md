---
name: saas-builder
description: Guide de création d'un SaaS B2B de bout en bout — cadrage MVP, stack, multi-tenant, authentification et rôles, facturation Stripe, onboarding, RGPD, tests, CI/CD et checklist de lancement. Utilise ce skill dès que l'utilisateur veut créer, démarrer, structurer ou mettre en production un SaaS ou un MVP web, ajouter l'auth, les organisations/équipes, les abonnements, les plans tarifaires ou les limites d'usage, même s'il ne dit pas « SaaS ».
---

# SaaS Builder

Construire un SaaS dans un ordre qui évite les refontes : **cadrer → socle → métier → monétiser → lancer**.

## 1. Cadrage (toujours en premier)

Avant tout code, obtenir des réponses (demander si absentes) :
1. Cible : qui paie ? qui utilise ? (B2B PME, cabinets, grands comptes, B2C)
2. Problème principal et alternative actuelle (Excel, concurrent, rien)
3. La fonctionnalité « cœur » du MVP — une seule
4. Modèle de prix pressenti (par siège, par usage, forfait, % de valeur)
5. Contraintes : stack imposée, hébergement UE, délais

Produire `PRODUCT.md` à partir de `templates/PRODUCT.md`. Garder une section **Hors périmètre MVP** explicite.

## 2. Stack par défaut

Sauf préférence contraire de l'utilisateur :

| Besoin | Choix | Alternative |
|---|---|---|
| Front + back | Next.js (App Router) + TypeScript | Remix, Laravel, Django |
| UI | Tailwind + shadcn/ui | — |
| BDD | Postgres + Prisma | Drizzle, Supabase |
| Auth | Auth.js (ou Clerk si on veut aller vite) | Supabase Auth |
| Paiement | Stripe Billing | Paddle (gère la TVA pour vous) |
| Emails | Resend + React Email | Postmark, Brevo |
| Jobs / cron | Inngest ou pg-boss | BullMQ + Redis |
| Hébergement | Vercel + Neon, ou Scaleway/OVH si souveraineté UE | Railway, Render |
| Monitoring | Sentry + logs structurés | — |

Expliquer brièvement tout écart à ce tableau.

## 3. Ordre de construction du socle

1. **Multi-tenant** → lire `references/multi-tenant.md`
2. **Auth & rôles** → lire `references/auth-roles.md`
3. **Fonctionnalité cœur** (le métier, avec les skills de domaine éventuels)
4. **Facturation** → lire `references/stripe-billing.md`
5. **Onboarding** : checklist de premiers pas, données de démo, état vide utile sur chaque page
6. **Paramètres** : profil, organisation, membres, facturation, clés API
7. **Emails transactionnels** : bienvenue, invitation, reset mot de passe, échec de paiement, fin d'essai
8. **Back-office interne** : liste des orgs, impersonation journalisée, gestion d'abonnement

Partir de `templates/schema.prisma`.

## 4. Garde-fous non négociables

- Toute requête sur une donnée métier est filtrée par `organizationId` côté serveur, via un helper unique (jamais de confiance dans un id envoyé par le client). Un test vérifie qu'un user de l'org A ne lit pas l'org B.
- Autorisations vérifiées côté serveur à chaque action (pas seulement masquage UI).
- Secrets uniquement en variables d'environnement ; `.env.example` à jour, `.env` dans `.gitignore`.
- Webhooks : signature vérifiée + idempotence (table des événements traités).
- Validation des entrées avec Zod à toutes les frontières (API, server actions, webhooks).
- Montants en centimes (entiers), devise stockée ; dates en UTC.
- Suppression logique (`deletedAt`) pour les données métier, journal d'audit pour les actions sensibles.

## 5. RGPD & légal (SaaS français/UE)

- Hébergement des données en UE de préférence ; lister les sous-traitants (Stripe, Resend, Sentry…).
- Pages : mentions légales, CGU/CGV, politique de confidentialité, DPA (accord de sous-traitance) pour les clients B2B.
- Export et suppression des données d'une organisation.
- Bandeau cookies uniquement si traceurs non exemptés (préférer un analytics exempté type Plausible).

## 6. Qualité & déploiement

- Tests : Vitest (logique métier, isolation tenant, calculs), Playwright (inscription → création org → action cœur → paiement en mode test).
- CI GitHub Actions : lint, typecheck, tests, migrations vérifiées.
- Environnements : local, preview/staging, production — bases séparées.
- Migrations : jamais destructives en une étape (ajouter → migrer les données → retirer).
- Sauvegardes BDD automatiques et restauration testée.

## 7. Lancement

Suivre `references/launch-checklist.md`.

## Style de travail

- Livrer par tranches verticales qui fonctionnent (UI + API + BDD + test) plutôt que couche par couche.
- Après chaque étape : récapituler ce qui est fait, ce qui reste, et la prochaine étape proposée.
