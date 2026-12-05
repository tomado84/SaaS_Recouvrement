# Phase 1 · Sprint 1 — Sécurité et équipe (design)

> Date : 27 novembre 2026 · Statut : à valider
> Références : [`ROADMAP.md`](../../../ROADMAP.md) (phase 1, sprint 1), [`PRODUCT.md`](../../../PRODUCT.md) (rôles, 2FA obligatoire), skill `saas-builder` (`references/auth-roles.md`).
> Le sprint 2 (import de portefeuille) fera l'objet d'un design séparé.

## Intention

Jalon M1 (8 janvier 2027) : une agence pilote utilise Mandato en préproduction avec son vrai portefeuille. Avant d'y mettre des données réelles de débiteurs (dont des consommateurs) et des informations sur des fonds de tiers, l'accès doit être digne d'une profession réglementée :

- seules des personnes invitées entrent ;
- chacune s'authentifie avec un mot de passe **et** un second facteur (TOTP) ;
- un compte compromis peut être coupé immédiatement ;
- chaque événement de sécurité est tracé.

**Décision de Tomas : pas d'inscription publique.** Tomas ouvre le compte de chaque agence avec elle. Le propriétaire de l'agence reçoit une invitation, puis invite lui-même son équipe.

## Objectifs

1. **Sessions stockées en base** (choix de Tomas), révocables individuellement ou en bloc.
2. **2FA TOTP obligatoire** pour tout le personnel, avec 10 codes de secours à usage unique. Aucune donnée d'agence n'est accessible sans 2FA validée.
3. **Création d'une agence par script** (`npm run agence:creer`) : crée l'organisation et une invitation `OWNER`, affiche le lien.
4. **Invitations** par email, avec un rôle ; acceptation par lien ; gestion des membres (liste, changement de rôle, retrait, invitations en attente, renvoi, annulation).
5. **Mot de passe oublié** par lien email ; la réinitialisation révoque toutes les sessions de l'utilisateur.
6. **Limitation des tentatives** sur la connexion, la 2FA et les demandes de réinitialisation.
7. **Journal de sécurité** par utilisateur, en plus du journal d'audit par agence existant.
8. **CI** : ajouter la détection d'un schéma Prisma désynchronisé des migrations.

## Non-objectifs

- Inscription publique, essai gratuit, page tarifs.
- SSO, WebAuthn / passkeys, 2FA par SMS.
- Back-office interne (phase 5) : le script le remplace pour l'instant.
- Accès externes mandant et débiteur (phases 3 et 4).
- Facturation Stripe.
- **Préproduction Scaleway** : nécessite un compte ouvert par Tomas. Elle fera l'objet d'une étape séparée dès que le compte existe (voir « Reste à faire hors code »).
- Import de portefeuille (sprint 2).

## Anti-objectifs (échec même si « ça marche »)

- Un chemin quelconque vers des données d'agence sans 2FA validée, y compris une option « désactiver la 2FA en développement » qui pourrait atteindre la production.
- Révéler si une adresse email a un compte (connexion, mot de passe oublié, invitation).
- Stocker en clair un jeton de session, d'invitation, de réinitialisation, un code de secours ou un secret TOTP.
- Un utilisateur qui obtient un rôle supérieur au sien, ou une agence sans aucun propriétaire.

## Contraintes

- Stack existante : Next.js 16 (App Router, actions serveur, `proxy.ts`), Prisma 7 sur PostgreSQL 16, Zod 4, bcryptjs, Vitest. Lire `node_modules/next/dist/docs/` avant d'écrire du code Next (voir `AGENTS.md`).
- Toute donnée métier reste derrière `requireOrg()` ; sa signature et son contrat restent inchangés pour les pages existantes.
- Pas de nouvelle infrastructure (pas de Redis) : tout tient dans Postgres.
- Brevo n'est pas encore configuré : l'envoi d'email doit fonctionner sans clé (console en local).
- Textes de l'interface en français.

## Approches considérées

| Approche | Avantages | Limites | Décision |
|---|---|---|---|
| **Sessions en base** : cookie = identifiant aléatoire, session dans une table | Révocation par appareil ou en bloc, état « 2FA en attente » porté par la session, liste des sessions actives, audit riche | Réécrire `session.ts` ; une lecture en base par requête (déjà le cas avec `requireOrg`) | **Retenue par Tomas** |
| Cookie signé actuel + `sessionVersion` sur l'utilisateur | Changement minimal | Pas de révocation par appareil ni de liste des sessions ; audit pauvre | Écartée |
| Auth.js | Prévu dans PRODUCT.md | Mal adapté à mot de passe + TOTP ; remplace du code qui marche | Écartée |

## Design

### Modèle de données (nouvelles tables et champs)

```prisma
model Session {
  id            String    @id @default(cuid())
  tokenHash     String    @unique      // SHA-256 du jeton du cookie
  userId        String
  createdAt     DateTime  @default(now())
  lastSeenAt    DateTime  @default(now())
  expiresAt     DateTime                // absolu : création + 8 h
  mfaVerifiedAt DateTime?               // null = 2FA en attente
  mfaAttempts   Int       @default(0)
  revokedAt     DateTime?
  userAgent     String?
  ip            String?
  user          User      @relation(...)
  @@index([userId])
}

model Invitation {
  id             String    @id @default(cuid())
  organizationId String
  email          String                 // en minuscules
  role           Role
  tokenHash      String    @unique
  invitedById    String?                // null = créée par le script
  expiresAt      DateTime               // + 7 jours
  acceptedAt     DateTime?
  revokedAt      DateTime?
  createdAt      DateTime  @default(now())
  @@index([organizationId])
}

model PasswordResetToken {
  id        String    @id @default(cuid())
  userId    String
  tokenHash String    @unique
  expiresAt DateTime                    // + 1 h
  usedAt    DateTime?
  createdAt DateTime  @default(now())
}

model BackupCode {
  id       String    @id @default(cuid())
  userId   String
  codeHash String
  usedAt   DateTime?
}

model RateLimit {
  key         String   @id             // ex. "login:email:<email>", "login:ip:<ip>"
  windowStart DateTime
  count       Int
}

model SecurityEvent {
  id        String   @id @default(cuid())
  userId    String?
  type      String                      // LOGIN_SUCCESS, LOGIN_FAILED, MFA_ENROLLED, MFA_FAILED, ...
  ip        String?
  userAgent String?
  metadata  Json?
  createdAt DateTime @default(now())
  @@index([userId, createdAt])
}
```

`User` : `totpSecret` devient `totpSecretEnc` (chiffré), ajout de `totpEnabledAt DateTime?`, `totpLastStep Int?`, `passwordChangedAt DateTime?`, `disabledAt DateTime?`. `passwordHash` **reste obligatoire** : la ligne `User` n'est créée qu'à l'acceptation de l'invitation, quand la personne choisit son mot de passe **[appel du designer]**. Une invitation en attente n'existe que dans `Invitation` ; « cet email a déjà un compte » signifie donc toujours un vrai compte avec mot de passe.

### Jetons et secrets

- Tous les jetons (session, invitation, réinitialisation) : 32 octets aléatoires en base64url. Seul le SHA-256 est stocké ; comparaison par recherche sur le hash.
- Codes de secours : 10 codes de 10 caractères lisibles (groupes `xxxxx-xxxxx`), hashés (SHA-256), affichés une seule fois, régénérables (ce qui invalide les anciens).
- Secret TOTP : chiffré AES-256-GCM avec `ENCRYPTION_KEY` (32 octets en base64, nouvelle variable d'environnement, vérifiée au démarrage comme `SESSION_SECRET`). Ce module servira aussi au chiffrement des IBAN (phase 3).
- Enrôlement : le secret proposé est dérivé de la session (HMAC-SHA-256, clé tirée d'`ENCRYPTION_KEY` par HKDF) et n'est enregistré, chiffré, qu'à la confirmation ; il est stable dans une même session et différent dans toute autre. La confirmation révoque les autres sessions du compte dont la 2FA n'est pas validée.
- TOTP : bibliothèque `otplib`, SHA-1, 6 chiffres, 30 s, tolérance ±1 pas. QR code généré côté serveur (bibliothèque `qrcode`) en data URL. Un même code ne peut pas être rejoué : on mémorise le dernier pas accepté (`totpLastStep Int?` sur `User`).

### Sessions

- Cookie `session` : `httpOnly`, `sameSite=lax`, `secure` en production, `path=/`, durée 8 h, contient le jeton brut.
- `readSession()` renvoie `{ sessionId, userId, mfaVerified }` si la session existe, n'est ni révoquée ni expirée, et si l'utilisateur n'est pas désactivé. Met à jour `lastSeenAt` au plus une fois par minute.
- Expiration d'inactivité : 2 h sans activité → session expirée **[appel du designer : 2 h, ajustable]**.
- Le jeton est **renouvelé** (nouvelle session, ancienne révoquée) à la validation de la 2FA, pour éviter la fixation de session.
- `requireOrg()` exige `mfaVerified` ; sinon redirection vers `/login/2fa` (ou `/compte/2fa/activer` si l'utilisateur n'a pas encore de TOTP). C'est le seul garde-fou : aucune page d'agence ne le contourne.
- `proxy.ts` reste un contrôle optimiste (présence du cookie).

### Parcours de connexion

```
/login (email + mot de passe)
  ├─ échec → message unique « Email ou mot de passe invalide. »
  └─ succès → session créée avec mfaVerifiedAt = null
        ├─ TOTP activé   → /login/2fa : code TOTP ou code de secours
        │                    ├─ succès → session renouvelée, mfaVerifiedAt posé → /app/<org>
        │                    └─ 5 échecs sur la session → session révoquée → /login
        └─ TOTP absent   → /compte/2fa/activer (QR + saisie d'un code) → codes de secours affichés → /app/<org>
```

`/compte` (accessible à toute session 2FA validée) : changer son mot de passe (exige l'actuel ; révoque les autres sessions), régénérer ses codes de secours, voir et révoquer ses sessions actives.

### Création d'une agence (script)

`npm run agence:creer -- --nom "Recouvrement Martin SAS" --slug martin --email dirigeant@exemple.fr`

- Crée l'organisation (slug unique, validé) et une `Invitation` rôle `OWNER` sans `invitedById`.
- Envoie l'email d'invitation via le module mail, **et** affiche le lien dans le terminal (Tomas peut le transmettre en direct pendant la séance d'ouverture).
- Le même script accepte `--renvoyer` pour régénérer l'invitation du propriétaire si elle a expiré.
- Tous les scripts d'administration (`agence:*`, `compte:*`) s'exécutent depuis le poste de Tomas avec `tsx`, en lisant `DATABASE_URL`, `ENCRYPTION_KEY`, `APP_URL` et la configuration mail dans le `.env` ou un fichier passé par `--env <fichier>` (ex. `.env.preprod`, ignoré par git) **[appel du designer]**. Ils ne sont pas embarqués dans l'image déployée. Sans clé Brevo, ils affichent le lien au lieu d'échouer.

### Invitations et membres

- Page `/app/<org>/equipe` : membres (nom, email, rôle, 2FA activée oui/non, dernière connexion), invitations en attente.
- Droit `org.members` (OWNER, ADMIN) pour inviter, changer un rôle, retirer, annuler ou renvoyer une invitation.
- Règles de rôle :
  - Seul un OWNER peut inviter ou promouvoir en OWNER ou ADMIN ; un ADMIN gère MANAGER, AGENT, ACCOUNTANT, VIEWER.
  - On ne peut pas modifier son propre rôle ni se retirer soi-même.
  - Une agence garde toujours au moins un OWNER (refus de rétrograder ou retirer le dernier).
- Une invitation pour un email déjà membre de l'agence est refusée ; une seule invitation active par email et par agence (réinviter remplace l'ancienne).
- Acceptation `/invitation/<jeton>` :
  - jeton valide → si l'email n'a pas encore de compte : formulaire nom + mot de passe → compte créé → enrôlement 2FA → membre de l'agence ;
  - si l'email a déjà un compte (cas d'un gestionnaire travaillant pour deux agences) : connexion + 2FA d'abord, puis l'adhésion est ajoutée ;
  - jeton expiré, révoqué ou déjà utilisé → page générique « Invitation invalide ou expirée, demandez-en une nouvelle ».
- Retrait d'un membre : suppression de la `Membership` (l'accès tombe immédiatement via `requireOrg`). S'il n'appartient plus à aucune agence, toutes ses sessions sont révoquées ; sinon elles restent valables pour ses autres agences **[appel du designer]**.
- Réinitialisation de la 2FA d'un membre (téléphone perdu) depuis l'écran Équipe **[appel du designer]** :
  - même échelle que les invitations : un OWNER peut réinitialiser n'importe quel autre membre, un ADMIN seulement MANAGER, AGENT, ACCOUNTANT, VIEWER ;
  - **refusée si le membre appartient à une autre agence**, car le secret TOTP est attaché au compte et une agence ne doit pas pouvoir affaiblir l'accès à une autre ; le message invite à contacter le support (Tomas) ;
  - effet : efface son TOTP et ses codes de secours, révoque ses sessions, notifie l'utilisateur par email ; il devra s'enrôler à nouveau.
  - Cas hors écran (propriétaire seul, membre multi-agences) : `npm run compte:reset-2fa -- --email ...` par Tomas.
- Désactivation d'un compte (compromission) **[appel du designer]** : réservée à Tomas, globale à toutes les agences, par `npm run compte:desactiver -- --email ...` (pose `disabledAt`, révoque toutes les sessions) et `npm run compte:reactiver`. Une agence coupe l'accès chez elle en retirant le membre, ce qui est immédiat.
- Tout est tracé dans `AuditLog` de l'agence.

### Mot de passe

- Règle : au moins 12 caractères, au plus **72 octets UTF-8** (limite de bcrypt, qui ignore sans erreur la suite ; une lettre accentuée, `€` ou un emoji comptent pour 2 à 4 octets) **[décision de la vague de corrections : remplace « au plus 128 caractères »]** ; la connexion n'applique pas cette règle, les comptes existants ne sont pas touchés ; refus s'il contient l'email ou fait partie d'une petite liste de mots de passe courants embarquée **[appel du designer : pas d'appel à un service externe type HaveIBeenPwned]**.
- Hachage : bcrypt, coût 12.
- « Mot de passe oublié » `/mot-de-passe/oublie` : réponse identique que l'email existe ou non ; jeton 1 h, à usage unique. La page `/mot-de-passe/nouveau/<jeton>` fixe le nouveau mot de passe, invalide les autres jetons de l'utilisateur et **révoque toutes ses sessions**. La 2FA reste exigée à la connexion suivante.

### Limitation des tentatives

Fenêtre fixe stockée dans `RateLimit`, mise à jour atomique (`INSERT … ON CONFLICT … DO UPDATE`) :

| Action | Clé | Limite |
|---|---|---|
| Connexion | par email | 5 échecs / 15 min |
| Connexion | par IP | 30 tentatives / 15 min |
| 2FA | par session | 5 échecs → session révoquée |
| 2FA | par utilisateur | 10 échecs / heure → 2FA bloquée 1 h pour ce compte, email d'alerte à l'utilisateur **[appel du designer]** : sans cette limite, un attaquant qui connaît le mot de passe rouvrirait une session à chaque série de 5 essais. Le blocage possible du vrai utilisateur est accepté, car il signale un mot de passe compromis. |
| Mot de passe oublié | par email et par IP | 3 / heure |
| Acceptation d'invitation | par IP | 20 / heure |

Au-delà : même message qu'un échec, plus « Trop de tentatives, réessayez dans quelques minutes ». IP lue dans `x-forwarded-for` selon `TRUSTED_PROXY_HOPS` (nombre de proxys de confiance) : élément situé à cette position en partant de la fin (le dernier avec 1) ; avec 0, l'en-tête est ignoré et l'IP est inconnue (pas de limite par IP). Variable obligatoire en production (0 accepté) ; l'application ne doit être joignable que par le proxy. Les IPv6 sont regroupées par /64 dans les clés de limitation. Les compteurs de plus de 2 h sont purgés. Les lignes expirées sont purgées opportunément.

### Emails

- Module `src/lib/server/mail.ts` : `sendMail({ to, subject, text, html })`.
- Transport choisi par l'environnement : `BREVO_API_KEY` présent → API transactionnelle Brevo (`fetch`) ; sinon → affichage dans la console (sujet, destinataire, lien). En production, l'absence de clé est une erreur au démarrage.
- `MAIL_FROM` et `APP_URL` (pour construire les liens) : nouvelles variables d'environnement.
- Modèles : invitation, mot de passe oublié, mot de passe modifié (notification), 2FA réinitialisée par un administrateur (notification). Texte sobre, en français.

### Journal de sécurité

`SecurityEvent` pour : connexion réussie/échouée, 2FA activée/échouée/réinitialisée, code de secours utilisé, mot de passe changé/réinitialisé, session révoquée, limite atteinte. Pas d'écran dédié dans ce sprint ; consultation en base.

### Données de démonstration et tests

- Le seed crée les utilisateurs de démo **avec un TOTP déjà activé** sur un secret fixe documenté dans le README (à ajouter à une application d'authentification). Aucun contournement de la 2FA dans le code.
- Tests unitaires (sans base) : jetons et hash, chiffrement/déchiffrement, vérification TOTP et anti-rejeu, codes de secours, règles de rôles pour les invitations, règle de mot de passe.
- Tests d'intégration (base de démo) : session révoquée/expirée refusée ; `requireOrg` refuse une session sans 2FA ; limitation des tentatives ; réinitialisation qui révoque les sessions ; invitation acceptée une seule fois ; dernier OWNER protégé. Le test d'isolation existant reste vert.
- Le test de bout en bout navigateur (Playwright) est prévu en phase 3 ; ici, vérification manuelle des parcours dans le navigateur.

### CI

Ajouter une étape qui échoue si `prisma/schema.prisma` diffère des migrations (`prisma migrate diff --from-migrations … --to-schema-datamodel … --exit-code`), et passer `ENCRYPTION_KEY` dans l'environnement CI.

## Laissé au constructeur

- Découpage des composants, noms de fichiers des pages et actions (en suivant les conventions existantes : `src/app/actions/*.ts`, règles pures dans `src/lib/domain/`, accès données dans `src/lib/server/`).
- Mise en page des écrans, dans le style actuel (Tailwind, classes `.btn`, `.input`, `.label`).
- Migration des données de démo existantes (le seed est rejoué ; aucune donnée de production n'existe).

## Reste à faire hors code (Tomas)

- Ouvrir un compte **Brevo**, vérifier le domaine d'envoi, fournir `BREVO_API_KEY` et `MAIL_FROM`.
- Ouvrir un compte **Scaleway** (organisation, projet « préproduction ») : la mise en place de la préproduction sera une étape séparée.
- Choisir le nom de domaine de préproduction (pour `APP_URL`).
