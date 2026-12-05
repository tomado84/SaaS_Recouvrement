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

Générez `ENCRYPTION_KEY` dans `.env` (32 octets en base64, par exemple avec `openssl rand -base64 32` ou `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`), puis :

```bash
npm install
```

```bash
npx prisma migrate dev
```

```bash
npm run db:seed
```

Le seed efface toute la base avant d'insérer la démo : il refuse de tourner (code 1) si `NODE_ENV=production` ou si `DATABASE_URL` ne vise pas une base locale (`localhost`, `127.0.0.1`, `::1`, ou le service `postgres` seulement en intégration continue, avec `CI=true`). Aucune dérogation n'est prévue.

```bash
npm run dev
```

Ouvrez http://localhost:3000 et connectez-vous avec `gestionnaire@demo.test` (gestionnaire) ou `responsable@demo.test` (responsable, peut valider les mises en demeure), mot de passe `demo1234`. Les comptes de démonstration ont la double authentification (TOTP) activée avec le secret `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` : saisissez-le (ou scannez un QR code qui le contient) dans une application d'authentification pour obtenir les codes à 6 chiffres. `npm run db:seed` affiche aussi le code actuel en fin d'exécution. Après le mot de passe, la connexion demande ce code (page `/login/2fa`) ; un compte sans 2FA est d'abord conduit à son enrôlement (`/compte/2fa/activer`). Toutes les données de démonstration sont fictives.

### Variables d'environnement

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Connexion PostgreSQL |
| `ENCRYPTION_KEY` | Clé AES-256-GCM (32 octets en base64) qui chiffre les secrets TOTP ; obligatoire |
| `APP_URL` | URL publique de l'application, utilisée dans les liens des emails (invitation, réinitialisation) |
| `MAIL_FROM` | Expéditeur des emails |
| `BREVO_API_KEY` | Clé API Brevo ; facultative hors production. Sans elle, les emails (liens d'invitation et de réinitialisation) sont affichés dans la console du serveur |
| `TRUSTED_PROXY_HOPS` | Nombre de proxys de confiance devant l'application (entier ; 0 par défaut hors production, valeur explicite obligatoire en production) ; voir « Déploiement » |

Ces variables sont vérifiées au démarrage du serveur (`src/instrumentation.ts`) : une `ENCRYPTION_KEY` absente ou qui n'est pas exactement 32 octets en base64 standard, ou, en production, une `APP_URL`, une `BREVO_API_KEY` ou un `TRUSTED_PROXY_HOPS` manquant, ou un `TRUSTED_PROXY_HOPS` qui n'est pas un entier, empêchent le démarrage.

## Déploiement

### Adresse IP du client (`TRUSTED_PROXY_HOPS`)

L'adresse IP du client sert aux limites de tentatives par IP (connexion, mot de passe oublié, invitations) et au journal de sécurité. Elle est lue dans l'en-tête `X-Forwarded-For`, que chaque proxy complète en **ajoutant à la fin** l'adresse de son interlocuteur : les premiers éléments sont donc écrits par le client et falsifiables. `TRUSTED_PROXY_HOPS` indique combien de proxys de confiance se trouvent devant l'application ; l'adresse retenue est l'élément situé à cette position en partant de la fin.

- `0` (valeur par défaut, développement) : l'en-tête est ignoré. L'IP est inconnue : pas de limite par IP (les limites par email et par compte restent actives), pas d'IP dans le journal.
- `1` : un répartiteur de charge devant l'application (cas habituel) ; le dernier élément est retenu.
- `2` : par exemple un CDN puis un répartiteur de charge ; l'avant-dernier élément est retenu.

Une valeur trop grande permet à un client de choisir son IP ; une valeur trop petite fait compter tous les clients sous l'IP du proxy. Les adresses IPv6 sont regroupées par préfixe /64 dans les clés de limitation. En production, la variable doit être écrite explicitement (`0` compris) : le serveur refuse de démarrer sans elle.

**L'application ne doit être joignable QUE par le proxy de confiance** (port de `next start` fermé à Internet, réseau privé ou règle de pare-feu n'acceptant que le répartiteur). `next start` ne remplit `X-Forwarded-For` avec l'adresse de la connexion que si l'en-tête est absent : un client qui joindrait directement l'application pourrait donc choisir l'IP retenue en envoyant lui-même l'en-tête.

## Administration

Le service est opéré par un exploitant : les agences ne s'inscrivent pas elles-mêmes, elles sont créées par script puis le propriétaire est invité par email. Les scripts s'exécutent sur la base visée par `.env` ; `--env <fichier>` charge un autre fichier d'environnement (il prend le pas sur les variables du shell) et chaque script affiche la base cible et `APP_URL` avant d'agir. Avec `--env`, ou dès que `DATABASE_URL` vise une base distante, `APP_URL` est obligatoire : le script s'arrête sinon (les liens d'invitation pointeraient vers `http://localhost:3000`).

```bash
npm run agence:creer -- --nom "Recouvrement Martin SAS" --slug martin --email dirigeant@exemple.fr
npm run agence:creer -- --slug martin --renvoyer          # nouvelle invitation du propriétaire
npm run compte:reset-2fa -- --email membre@exemple.fr     # réinitialise la 2FA (aucun email envoyé)
npm run compte:desactiver -- --email membre@exemple.fr    # bloque la connexion et révoque les sessions
npm run compte:reactiver -- --email membre@exemple.fr
npm run agence:creer -- --slug martin --renvoyer --env .env.preprod   # exemple avec --env
```

La réinitialisation de la 2FA par l'exploitant n'envoie pas d'email : prévenez le titulaire par un autre canal.

## Créer un dossier

Menu **Dossiers → Nouveau dossier** (droit `dossier.write`). Deux modes, au choix : l'**assistant** (4 étapes guidées, proposé par défaut) et le **formulaire** (une seule page). Le dernier choix est mémorisé. Les deux modes appliquent les mêmes règles.

Règle de regroupement : **un dossier par débiteur et par mandant**.
- Une nouvelle créance rejoint le dossier ouvert du même débiteur chez le même mandant (même code client, ou même SIREN) ; chaque créance garde sa propre horloge. Un particulier n'est jamais reconnu sur le seul nom : la correspondance est proposée, le gestionnaire confirme.
- Nouveau dossier si le dossier existant est clôturé, en procédure judiciaire ou collective (avec alerte), si la convention applicable diffère, ou si la convention impose un dossier par facture. Jamais de regroupement entre deux mandants.
- Une même facture (même numéro, même mandant) n'existe qu'une fois, même dans un dossier clôturé.

Chaque dossier est classé **Prêt** ou **Incomplet** et la fiche liste les motifs (adresse du mandant manquante, convention non valide à la date de prise en charge, aucun moyen de contact, créance prescrite ou avec une composante interdite, etc.). Seuls les dossiers **Importé**, **Incomplet** et **Prêt** changent de statut automatiquement à chaque modification ; au-delà (dossier en relance, suspendu…), les motifs s'affichent en avertissement sur la fiche sans changer le statut. « Prêt » et l'entrée en relance (« Amiable » depuis Prêt ou Suspendu) restent refusés tant qu'il reste des motifs.

Une fois le dossier en relance (à partir de `AMICABLE`) : les coordonnées du débiteur restent modifiables, les montants d'une créance peuvent seulement diminuer (une hausse = nouvelle créance), aucune créance ne se supprime, et le type et le SIREN du débiteur sont verrouillés. Avant, tout est modifiable.

## Commandes

| Commande | Rôle |
|---|---|
| `npm test` | Tests unitaires des règles métier + test d'isolation entre agences (base requise) |
| `npm run typecheck` | Vérification TypeScript |
| `npm run lint` | ESLint |
| `npm run build` | Build de production |
| `npm run db:migrate` | Nouvelle migration Prisma |
| `npm run db:seed` | Recharge les données de démonstration (efface la base ; base locale uniquement, jamais en production) |

## Architecture

```
prisma/schema.prisma        Modèle de données (multi-tenant : organizationId partout)
src/lib/domain/             Règles métier pures et testées (conformité, prescription, imputation, honoraires…)
src/lib/server/             Accès aux données : db, session, requireOrg() (isolation), requêtes
src/lib/server/auth/        Authentification : mots de passe, 2FA TOTP, invitations, réinitialisation, limitation de tentatives
scripts/admin/              Scripts d'exploitation (création d'agence, comptes)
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
