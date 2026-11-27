# Phase 1 · Sprint 1 — Sécurité et équipe : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sessions en base, 2FA TOTP obligatoire, invitations et gestion d'équipe, mot de passe oublié, limitation des tentatives et scripts d'administration, pour qu'une agence pilote puisse entrer en préproduction en toute sécurité.

**Architecture:** La logique vit dans des **services serveur testables sans Next** (`src/lib/server/auth/*.ts`, qui prennent des valeurs et renvoient des résultats, sans appeler `cookies()` ni `headers()`). Les actions serveur et les pages ne sont que de fines couches qui lisent le cookie et l'en-tête, appellent un service et redirigent. Les règles pures (mot de passe, hiérarchie des rôles, format des codes) sont dans `src/lib/domain/`, comme les règles métier existantes. `requireOrg()` reste le seul point d'entrée vers les données d'agence et exige désormais une 2FA validée.

**Tech Stack:** Next.js 16.4 (App Router, actions serveur, `proxy.ts`), Prisma 7.10 + PostgreSQL 16, Zod 4, bcryptjs, `otplib`, `qrcode`, Vitest 5, `tsx`.

**Spec:** [`docs/superpowers/specs/2026-11-27-phase1-sprint1-securite-equipe-design.md`](../specs/2026-11-27-phase1-sprint1-securite-equipe-design.md) — à lire avant toute tâche.

## Global Constraints

- Lire le guide concerné dans `node_modules/next/dist/docs/` avant d'écrire une page, une action, un appel à `cookies()`/`headers()` ou `redirect()` (voir `AGENTS.md`) : cette version de Next diffère de vos connaissances.
- Toute donnée d'agence passe par `requireOrg(slug)` et filtre sur `organizationId`. Le test `tests/tenant-isolation.test.ts` doit rester vert.
- Aucun jeton, code de secours ni secret TOTP n'est stocké en clair : jetons et codes → SHA-256 ; secret TOTP → AES-256-GCM avec `ENCRYPTION_KEY`.
- Jetons : 32 octets aléatoires, base64url. Session : 8 h absolues, 2 h d'inactivité, `lastSeenAt` mis à jour au plus une fois par minute. Invitation : 7 jours. Réinitialisation : 1 h, usage unique.
- Messages qui ne révèlent jamais l'existence d'un compte : `"Email ou mot de passe invalide."` pour la connexion ; `"Si un compte existe pour cette adresse, un email vient d'être envoyé."` pour le mot de passe oublié.
- Mot de passe : 12 à 128 caractères, ne contient pas la partie locale de l'email, absent de la liste courante embarquée ; bcrypt coût 12.
- TOTP : SHA-1, 6 chiffres, pas de 30 s, tolérance ±1 pas, anti-rejeu via `User.totpLastStep`. 10 codes de secours au format `xxxxx-xxxxx` (alphabet sans `0 O 1 l I`).
- Aucun contournement de la 2FA, même en développement.
- Textes d'interface en français ; style existant (classes `.card`, `.btn`, `.input`, `.label`).
- Variables d'environnement nouvelles : `ENCRYPTION_KEY` (32 octets base64), `APP_URL`, `MAIL_FROM`, `BREVO_API_KEY` (optionnelle hors production).
- Travailler sur la branche `feat/phase1-securite-equipe`. Un commit par tâche, message en français, terminé par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Avant chaque commit : `npm run lint`, `npm run typecheck` et `npm test` passent.

## Review Focus

1. **Session ouverte avant la 2FA et URL d'agence tapée à la main** : `/app/demo/dossiers` avec une session `mfaVerifiedAt = null` doit rediriger vers `/login/2fa`, jamais afficher de données (test en tâche 5).
2. **Code TOTP rejoué** : le même code valide accepté une deuxième fois dans sa fenêtre doit être refusé (test en tâche 3).
3. **Jeton d'invitation ou de réinitialisation réutilisé ou expiré** : la deuxième utilisation et l'utilisation après expiration échouent avec le message générique (tests en tâches 9 et 10).
4. **Dernier propriétaire** : rétrograder ou retirer le seul OWNER est refusé, y compris quand un ADMIN essaie de se promouvoir lui-même (tests en tâche 2 et 11).
5. **Email avec majuscules ou espaces** : `  Dirigeant@Exemple.FR ` doit retrouver le compte et l'invitation de `dirigeant@exemple.fr` (tests en tâches 2, 7 et 9).

---

## Structure des fichiers

| Fichier | Responsabilité |
|---|---|
| `src/lib/domain/auth-rules.ts` | Règles pures : `normalizeEmail`, `checkPassword`, `canManageRole`, `wouldLeaveNoOwner`, format des codes de secours |
| `src/lib/domain/common-passwords.ts` | Liste embarquée de mots de passe courants (~200 entrées, minuscules) |
| `src/lib/server/crypto.ts` | Jetons, SHA-256, chiffrement AES-256-GCM |
| `src/lib/server/auth/totp.ts` | Génération, vérification anti-rejeu, URI et QR code |
| `src/lib/server/auth/rate-limit.ts` | Fenêtre fixe dans Postgres |
| `src/lib/server/auth/security-events.ts` | Écriture de `SecurityEvent` |
| `src/lib/server/auth/sessions.ts` | Création, lecture, rotation, révocation des sessions (sans cookie) |
| `src/lib/server/session.ts` | Couche cookie au-dessus de `sessions.ts` (réécrit) |
| `src/lib/server/auth/login.ts` | Vérification mot de passe et 2FA, enrôlement, codes de secours |
| `src/lib/server/auth/password.ts` | Changement et réinitialisation du mot de passe |
| `src/lib/server/auth/invitations.ts` | Création, acceptation, annulation des invitations |
| `src/lib/server/auth/members.ts` | Changement de rôle, retrait, réinitialisation 2FA d'un membre |
| `src/lib/server/mail.ts` | Envoi console ou Brevo + modèles |
| `src/lib/server/env.ts` | Lecture et validation des variables d'environnement |
| `scripts/admin/*.ts` | `agence:creer`, `compte:reset-2fa`, `compte:desactiver`, `compte:reactiver` |
| `tests/helpers/factories.ts` | Création d'utilisateurs, d'agences et de sessions jetables pour les tests d'intégration |

---

### Task 1: Branche, dépendances, environnement et module crypto

**Files:**
- Create: `src/lib/server/env.ts`, `src/lib/server/crypto.ts`, `src/lib/server/crypto.test.ts`
- Modify: `package.json`, `.env.example`, `.env` (local, non commité), `.github/workflows/ci.yml` (bloc `env`)

**Interfaces:**
- Produces:
  - `env.ts` : `getEncryptionKey(): Buffer` (32 octets, sinon `Error("ENCRYPTION_KEY manquante ou invalide (32 octets en base64)")`), `getAppUrl(): string` (défaut `http://localhost:3000` hors production, obligatoire en production), `getMailConfig(): { from: string; brevoApiKey?: string }` (en production, absence de `BREVO_API_KEY` → erreur).
  - `crypto.ts` : `generateToken(): string`, `sha256(value: string): string` (hex), `encrypt(plain: string): string` (format `iv.tag.cipher` en base64url), `decrypt(payload: string): string`.

- [ ] **Step 1:** `git checkout -b feat/phase1-securite-equipe`, puis `npm install otplib qrcode` et `npm install -D @types/qrcode`. Ajouter `"agence:creer"`, `"compte:reset-2fa"`, `"compte:desactiver"`, `"compte:reactiver"` dans `scripts` (`tsx scripts/admin/<nom>.ts`).
- [ ] **Step 2:** Ajouter à `.env.example` : `ENCRYPTION_KEY="générez-avec-openssl-rand-base64-32"`, `APP_URL="http://localhost:3000"`, `MAIL_FROM="Mandato <no-reply@mandato.test>"`, `BREVO_API_KEY=""`. Mettre une vraie clé aléatoire dans `.env`. Ajouter `ENCRYPTION_KEY` (valeur de test fixe, 32 octets base64) et `APP_URL` au bloc `env` de la CI.
- [ ] **Step 3: Tests qui échouent** dans `crypto.test.ts` :
  - `generateToken produit 43 caractères base64url, différents à chaque appel`
  - `sha256("abc")` vaut `"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`
  - `decrypt(encrypt("JBSWY3DPEHPK3PXP"))` rend la valeur d'origine ; deux chiffrements du même texte diffèrent
  - un `payload` dont un caractère du chiffré a été modifié → `decrypt` lève une erreur
  - avec `process.env.ENCRYPTION_KEY = "trop-court"` → `getEncryptionKey` lève l'erreur ci-dessus
- [ ] **Step 4:** `npx vitest run src/lib/server/crypto.test.ts` → FAIL (module absent).
- [ ] **Step 5:** Implémenter `env.ts` et `crypto.ts` (`node:crypto` : `randomBytes`, `createHash`, `createCipheriv("aes-256-gcm")`, IV de 12 octets).
- [ ] **Step 6:** Relancer → PASS. Puis lint, typecheck, `npm test`.
- [ ] **Step 7:** Commit `feat(auth): module crypto et variables d'environnement`.

### Task 2: Règles pures d'authentification

**Files:**
- Create: `src/lib/domain/auth-rules.ts`, `src/lib/domain/common-passwords.ts`, `src/lib/domain/auth-rules.test.ts`

**Interfaces:**
- Consumes: `Role` de `src/lib/domain/permissions.ts`.
- Produces:
  - `normalizeEmail(raw: string): string` (trim + minuscules)
  - `checkPassword(password: string, email: string): { ok: true } | { ok: false; reason: string }`
  - `canManageRole(actor: Role, target: Role): boolean` : OWNER → tous ; ADMIN → MANAGER, AGENT, ACCOUNTANT, VIEWER ; autres → aucun
  - `wouldLeaveNoOwner(members: { userId: string; role: Role }[], change: { userId: string; newRole: Role | null }): boolean` (`null` = retrait)
  - `generateBackupCodes(): string[]` (10 codes `xxxxx-xxxxx`), `normalizeBackupCode(input: string): string` (minuscules, sans espaces, tiret réinséré)

- [ ] **Step 1: Tests qui échouent** dans `auth-rules.test.ts` :
  - `normalizeEmail("  Dirigeant@Exemple.FR ")` → `"dirigeant@exemple.fr"`
  - `checkPassword` refuse `"court"` (raison contenant `"12 caractères"`), 129 caractères, `"motdepasse123"` (liste courante), `"jean.dupont-2026!"` pour `jean.dupont@x.fr` ; accepte `"Cheval-Agrafe-Batterie-9"`
  - `canManageRole("ADMIN", "OWNER")` et `("ADMIN","ADMIN")` → false ; `("ADMIN","AGENT")` → true ; `("OWNER","ADMIN")` → true ; `("MANAGER","VIEWER")` → false
  - `wouldLeaveNoOwner` : un seul OWNER rétrogradé en ADMIN → true ; retiré (`null`) → true ; deux OWNER, l'un rétrogradé → false
  - `generateBackupCodes()` : 10 codes uniques, chacun correspond à `/^[a-hj-km-np-z2-9]{5}-[a-hj-km-np-z2-9]{5}$/`
  - `normalizeBackupCode(" ABCDE fghjk ")` → `"abcde-fghjk"`
- [ ] **Step 2:** `npx vitest run src/lib/domain/auth-rules.test.ts` → FAIL.
- [ ] **Step 3:** Implémenter (`crypto.getRandomValues` pour les codes ; la liste courante contient au moins `motdepasse`, `motdepasse123`, `azerty123456`, `password1234`, `123456789012`, `soleil123456` et les classiques).
- [ ] **Step 4:** Relancer → PASS.
- [ ] **Step 5:** Commit `feat(auth): règles pures (mot de passe, rôles, codes de secours)`.

### Task 3: Module TOTP

**Files:**
- Create: `src/lib/server/auth/totp.ts`, `src/lib/server/auth/totp.test.ts`

**Interfaces:**
- Produces:
  - `generateTotpSecret(): string` (base32)
  - `verifyTotp(secret: string, code: string, lastStep: number | null, now?: Date): { ok: true; step: number } | { ok: false }`
  - `totpUri(secret: string, email: string): string` (émetteur `Mandato`)
  - `totpQrDataUrl(uri: string): Promise<string>`
  - `currentTotp(secret: string, now?: Date): string` (pour le seed, les tests et la console de développement)

- [ ] **Step 1: Tests qui échouent** :
  - code courant accepté, `step` = `Math.floor(now/30000)`
  - code du pas précédent accepté (tolérance) ; code de 2 pas avant refusé
  - **anti-rejeu** : même code avec `lastStep` = son pas → `{ ok: false }`
  - code `"12345"`, `"abcdef"`, `" 123 456 "` : les deux premiers refusés, le troisième normalisé (espaces retirés) puis vérifié
  - `totpUri` commence par `otpauth://totp/Mandato:` et contient `issuer=Mandato`
- [ ] **Step 2:** Lancer → FAIL.
- [ ] **Step 3:** Implémenter avec `otplib` (`authenticator` ; `window: 1`). Le pas accepté se calcule en testant `now - 30 s`, `now`, `now + 30 s` pour savoir lequel correspond, et en refusant `step <= lastStep`.
- [ ] **Step 4:** Lancer → PASS.
- [ ] **Step 5:** Commit `feat(auth): TOTP avec anti-rejeu`.

### Task 4: Schéma, migration, seed et fabriques de test

**Files:**
- Modify: `prisma/schema.prisma`, `prisma/seed.ts`, `README.md` (section démo)
- Create: migration `prisma/migrations/<horodatage>_auth_securite/`, `tests/helpers/factories.ts`

**Interfaces:**
- Produces (schéma) : modèles `Session`, `Invitation`, `PasswordResetToken`, `BackupCode`, `RateLimit`, `SecurityEvent` exactement comme dans la spec. Sur `User` : retirer `totpSecret`, ajouter `totpSecretEnc String?`, `totpEnabledAt DateTime?`, `totpLastStep Int?`, `passwordChangedAt DateTime?`, `disabledAt DateTime?` ; `passwordHash` reste obligatoire. Relations `onDelete: Cascade` de `Session`, `PasswordResetToken`, `BackupCode` vers `User`, et de `Invitation` vers `Organization`.
- Produces (tests) : `factories.ts` exporte `createTestOrg(): Promise<Organization>` (slug `test-<aléatoire>`), `createTestUser(opts: { orgId?: string; role?: Role; withTotp?: boolean; password?: string }): Promise<{ user: User; password: string; totpSecret?: string }>`, `cleanupTestData(): Promise<void>` (supprime les organisations `test-*` et les utilisateurs `@test.invalid` avec leurs dépendances).
- Seed : constante exportée `DEMO_TOTP_SECRET = "JBSWY3DPEHPK3PXP"` ; tous les utilisateurs de démo ont `totpSecretEnc = encrypt(DEMO_TOTP_SECRET)` et `totpEnabledAt` ; le seed vide aussi les nouvelles tables ; il affiche le code TOTP courant en fin d'exécution.

- [ ] **Step 1:** Modifier le schéma, puis `npx prisma migrate dev --name auth_securite`.
- [ ] **Step 2:** Mettre à jour le seed et le README (secret de démo à scanner ou saisir dans une application d'authentification, et rappel que le seed affiche le code courant).
- [ ] **Step 3:** Écrire `factories.ts` (les emails de test finissent par `@test.invalid`).
- [ ] **Step 4:** `npm run db:seed` → message de succès avec le code TOTP ; `npm test` → les 21 tests existants passent toujours.
- [ ] **Step 5:** Commit `feat(auth): schéma des sessions, invitations et événements de sécurité`.

### Task 5: Sessions en base, événements de sécurité et `requireOrg`

**Files:**
- Create: `src/lib/server/auth/sessions.ts`, `src/lib/server/auth/security-events.ts`, `tests/sessions.test.ts`
- Modify (réécrit) : `src/lib/server/session.ts`. Modify : `src/lib/server/tenant.ts`, `src/app/app/page.tsx`

**Interfaces:**
- Consumes: `generateToken`, `sha256` (tâche 1) ; fabriques (tâche 4).
- Produces:
  - `sessions.ts` :
    - `type SessionInfo = { sessionId: string; userId: string; mfaVerified: boolean }`
    - `type ClientMeta = { ip?: string; userAgent?: string }`
    - `createSessionRecord(userId: string, meta: ClientMeta, now?: Date): Promise<{ token: string; sessionId: string }>`
    - `findSession(token: string, now?: Date): Promise<SessionInfo | null>` (null si inconnue, révoquée, expirée en absolu ou en inactivité, ou utilisateur désactivé ; met à jour `lastSeenAt` si plus d'une minute)
    - `markMfaVerifiedAndRotate(sessionId: string, meta: ClientMeta): Promise<{ token: string }>` (révoque l'ancienne, crée une nouvelle avec `mfaVerifiedAt`)
    - `revokeSession(sessionId: string): Promise<void>`, `revokeAllSessions(userId: string, exceptSessionId?: string): Promise<void>`
    - `listActiveSessions(userId: string): Promise<{ id: string; createdAt: Date; lastSeenAt: Date; ip: string | null; userAgent: string | null }[]>`
  - `security-events.ts` : `logSecurityEvent(type: SecurityEventType, data: { userId?: string; meta?: ClientMeta; metadata?: Record<string, unknown> }): Promise<void>` ; `SecurityEventType` est une union de chaînes : `LOGIN_SUCCESS`, `LOGIN_FAILED`, `MFA_ENROLLED`, `MFA_FAILED`, `MFA_SUCCESS`, `MFA_RESET`, `BACKUP_CODE_USED`, `BACKUP_CODES_REGENERATED`, `PASSWORD_CHANGED`, `PASSWORD_RESET_REQUESTED`, `PASSWORD_RESET`, `SESSION_REVOKED`, `RATE_LIMITED`, `ACCOUNT_DISABLED`, `ACCOUNT_ENABLED`.
  - `session.ts` (couche cookie) : `getClientMeta(): Promise<ClientMeta>` (premier élément de `x-forwarded-for`, `user-agent`), `startSession(userId: string): Promise<void>`, `readSession(): Promise<SessionInfo | null>`, `completeMfa(sessionId: string): Promise<void>` (pose le nouveau cookie), `endSession(): Promise<void>` (révoque + supprime le cookie). Cookie `session`, mêmes options qu'aujourd'hui, `maxAge` 8 h.
  - `requireOrg(slug)` : sans session → `redirect("/login")` ; session sans 2FA → `redirect("/login/2fa")` ; contrat inchangé sinon.

- [ ] **Step 1: Tests d'intégration qui échouent** dans `tests/sessions.test.ts` (base requise, `cleanupTestData` en `afterAll`) :
  - une session créée est retrouvée par son jeton ; seul le SHA-256 est en base (`tokenHash !== token`)
  - `findSession` rend `null` pour : session révoquée ; `now` = création + 8 h + 1 s ; `now` = dernier passage + 2 h + 1 s ; utilisateur avec `disabledAt`
  - `markMfaVerifiedAndRotate` : l'ancien jeton ne marche plus, le nouveau rend `mfaVerified: true`
  - `revokeAllSessions(userId, keepId)` : seule `keepId` reste active
  - `logSecurityEvent("LOGIN_FAILED", …)` crée une ligne
- [ ] **Step 2:** `npx vitest run tests/sessions.test.ts` → FAIL.
- [ ] **Step 3:** Implémenter `sessions.ts` et `security-events.ts`.
- [ ] **Step 4:** Relancer → PASS.
- [ ] **Step 5:** Réécrire `session.ts` en couche cookie ; adapter `tenant.ts` (redirection 2FA) et `app/page.tsx` (même règle). Adapter `logout` dans `src/app/actions/auth.ts` pour appeler `endSession()`.
- [ ] **Step 6:** Vérifier à la main (`npm run dev`) : un cookie `session` contenant un jeton de session non validée par 2FA, sur `/app/demo/dossiers`, redirige vers `/login/2fa` (la page arrive en tâche 7 : une 404 sur `/login/2fa` suffit ici à prouver la redirection). Ajouter dans `tests/sessions.test.ts` un test qui crée une session non validée et vérifie `findSession(...).mfaVerified === false`.
- [ ] **Step 7:** lint, typecheck, `npm test`. Commit `feat(auth): sessions en base et 2FA exigée par requireOrg`.

### Task 6: Limitation des tentatives

**Files:**
- Create: `src/lib/server/auth/rate-limit.ts`, `tests/rate-limit.test.ts`

**Interfaces:**
- Produces:
  - `hitRateLimit(key: string, limit: number, windowSeconds: number, now?: Date): Promise<{ allowed: boolean; retryAfterSeconds: number }>` (une seule requête SQL `INSERT … ON CONFLICT ("key") DO UPDATE` via `db.$queryRaw`, qui remet le compteur à 1 si la fenêtre est échue ; `allowed` = compteur ≤ limite)
  - `isRateLimited(key: string, limit: number, windowSeconds: number, now?: Date): Promise<boolean>` (lecture seule)
  - `resetRateLimit(key: string): Promise<void>`
  - Constantes `LIMITS = { loginEmail: [5, 900], loginIp: [30, 900], mfaUser: [10, 3600], resetEmail: [3, 3600], resetIp: [3, 3600], invitationIp: [20, 3600] } as const`. Le blocage de la 2FA par utilisateur dure 1 h (fenêtre de 3600 s).

- [ ] **Step 1: Tests qui échouent** :
  - 5 appels `hitRateLimit("t:<aléatoire>", 5, 900)` autorisés, le 6ᵉ refusé avec `retryAfterSeconds > 0`
  - avec `now` décalé de 901 s, de nouveau autorisé
  - 20 appels concurrents (`Promise.all`) avec une limite de 5 → exactement 5 autorisés
  - `resetRateLimit` remet à zéro
- [ ] **Step 2:** Lancer → FAIL.
- [ ] **Step 3:** Implémenter ; purge opportuniste : 1 appel sur 100 supprime les lignes dont la fenêtre a plus de 24 h.
- [ ] **Step 4:** Lancer → PASS.
- [ ] **Step 5:** Commit `feat(auth): limitation des tentatives dans Postgres`.

### Task 7: Module mail

**Files:**
- Create: `src/lib/server/mail.ts`, `src/lib/server/mail.test.ts`

**Interfaces:**
- Consumes: `getMailConfig`, `getAppUrl` (tâche 1).
- Produces:
  - `sendMail(msg: { to: string; subject: string; text: string; html: string }): Promise<void>` : sans `BREVO_API_KEY` → `console.info` du destinataire, du sujet et du texte ; avec la clé → `POST https://api.brevo.com/v3/smtp/email` (en-tête `api-key`), erreur levée si le statut n'est pas 2xx.
  - Modèles, chacun `(…) => { subject; text; html }` : `invitationEmail({ orgName, inviterName?, role, link })`, `passwordResetEmail({ link })`, `passwordChangedEmail()`, `mfaResetByAdminEmail({ orgName })`, `mfaLockedEmail()`.
  - Les liens sont construits avec `getAppUrl()` par l'appelant.

- [ ] **Step 1: Tests qui échouent** : sans clé, `sendMail` appelle `console.info` (espion Vitest) et ne fait pas de `fetch` ; avec clé, `fetch` (simulé) reçoit l'URL Brevo, l'en-tête `api-key` et le destinataire ; un 400 simulé fait lever une erreur ; `invitationEmail` contient le nom de l'agence et le lien.
- [ ] **Step 2:** Lancer → FAIL. **Step 3:** Implémenter (HTML minimal, échappement des valeurs interpolées). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(mail): envoi console ou Brevo et modèles`.

### Task 8: Connexion, défi 2FA et enrôlement

**Files:**
- Create: `src/lib/server/auth/login.ts`, `tests/login.test.ts`, `src/app/login/2fa/page.tsx`, `src/app/login/2fa/mfa-form.tsx`, `src/app/compte/2fa/activer/page.tsx`, `src/app/compte/2fa/activer/enroll-form.tsx`
- Modify: `src/app/actions/auth.ts`, `src/app/login/page.tsx` (bandeau démo : mentionner le code TOTP affiché par le seed), `src/proxy.ts` (matcher : ajouter `/compte/:path*` et `/login/2fa`)

**Interfaces:**
- Consumes: tâches 1 à 6.
- Produces (`login.ts`) :
  - `checkCredentials(email: string, password: string, meta: ClientMeta): Promise<{ ok: true; userId: string; needsEnrollment: boolean } | { ok: false; error: string }>` : normalise l'email ; applique `loginEmail` et `loginIp` ; bcrypt ; message unique ; journalise.
  - `verifySecondFactor(sessionId: string, userId: string, code: string, meta: ClientMeta): Promise<{ ok: true } | { ok: false; error: string; sessionRevoked: boolean }>` : refuse d'emblée si `mfaUser` est atteint ; essaie le TOTP (met à jour `totpLastStep`), sinon un code de secours non utilisé (le marque utilisé, journalise `BACKUP_CODE_USED`) ; un échec incrémente `Session.mfaAttempts` (5 → session révoquée) et `mfaUser` ; quand `mfaUser` est atteint, envoie `mfaLockedEmail` une seule fois.
  - `beginEnrollment(userId: string): Promise<{ secret: string; qrDataUrl: string; uri: string }>` (le secret est conservé chiffré dans un champ temporaire : **décision de plan** : on stocke `totpSecretEnc` avec `totpEnabledAt = null` ; l'enrôlement n'est effectif qu'avec `totpEnabledAt`)
  - `confirmEnrollment(userId: string, code: string): Promise<{ ok: true; backupCodes: string[] } | { ok: false; error: string }>` (pose `totpEnabledAt`, crée 10 `BackupCode` hashés)
- Actions (`src/app/actions/auth.ts`) : `login` → `checkCredentials`, `startSession`, redirection vers `/compte/2fa/activer` ou `/login/2fa` ; `submitMfa` → `verifySecondFactor` puis `completeMfa`, redirection vers la première agence ; `confirmEnroll` → `confirmEnrollment`, puis `completeMfa`, et la page affiche les codes de secours une seule fois avec un bouton « J'ai noté mes codes » vers `/app`.

- [ ] **Step 1: Tests d'intégration qui échouent** dans `tests/login.test.ts` :
  - bon mot de passe → `ok`, `needsEnrollment` vrai si pas de TOTP ; mauvais mot de passe et email inconnu → même `error` exact `"Email ou mot de passe invalide."`
  - email `"  USER@TEST.INVALID "` retrouve `user@test.invalid`
  - 6ᵉ échec en 15 min sur le même email → refusé même avec le bon mot de passe, message contenant `"Trop de tentatives"`
  - `verifySecondFactor` : code courant accepté ; **le même code rejoué refusé** ; code de secours accepté une fois puis refusé ; 5 mauvais codes → `sessionRevoked: true` et `findSession` rend `null`
  - 10 mauvais codes répartis sur 3 sessions → le 11ᵉ refusé même avec un bon code
  - `confirmEnrollment` avec un bon code → 10 codes renvoyés, 10 lignes `BackupCode` dont aucune ne contient le code en clair
- [ ] **Step 2:** Lancer → FAIL. **Step 3:** Implémenter `login.ts`. **Step 4:** PASS.
- [ ] **Step 5:** Pages et actions (lire d'abord les guides Next sur les formulaires et `redirect`). `/login/2fa` sans session → `/login` ; avec session déjà validée → `/app`. `/compte/2fa/activer` affiche le QR, le secret en texte (saisie manuelle) et un champ code.
- [ ] **Step 6:** Vérification manuelle dans le navigateur : connexion `responsable@demo.test` → `/login/2fa` → code du seed → tableau de bord ; un utilisateur sans TOTP (créé via `createTestUser` dans un script jetable ou après la tâche 9) passe par l'enrôlement.
- [ ] **Step 7:** lint, typecheck, `npm test`. Commit `feat(auth): connexion en deux étapes et enrôlement TOTP`.

### Task 9: Invitations et script `agence:creer`

**Files:**
- Create: `src/lib/server/auth/invitations.ts`, `tests/invitations.test.ts`, `src/app/invitation/[token]/page.tsx`, `src/app/invitation/[token]/accept-form.tsx`, `src/app/actions/invitations.ts`, `scripts/admin/agence-creer.ts`, `scripts/admin/_shared.ts`
- Modify: `src/proxy.ts` (ne pas protéger `/invitation`)

**Interfaces:**
- Consumes: tâches 1 à 8.
- Produces (`invitations.ts`) :
  - `createInvitation(input: { orgId: string; email: string; role: Role; invitedBy: { userId: string; role: Role } | null }): Promise<{ ok: true; link: string } | { ok: false; error: string }>` : `invitedBy = null` réservé au script ; contrôle `canManageRole` ; refuse si déjà membre (`"Cette personne est déjà membre de l'agence."`) ; révoque l'invitation active précédente pour le même email et la même agence ; envoie `invitationEmail` ; renvoie le lien `APP_URL/invitation/<jeton>`.
  - `lookupInvitation(token: string): Promise<{ id: string; orgName: string; email: string; role: Role; accountExists: boolean } | null>` (null si inconnue, expirée, acceptée ou révoquée)
  - `acceptInvitationNewAccount(token: string, input: { name: string; password: string }, meta: ClientMeta): Promise<{ ok: true; userId: string } | { ok: false; error: string }>` : crée l'utilisateur et l'adhésion dans une transaction, marque l'invitation acceptée ; `checkPassword` appliqué.
  - `acceptInvitationExistingAccount(token: string, userId: string): Promise<{ ok: true; orgSlug: string } | { ok: false; error: string }>` : exige que l'email de l'utilisateur connecté (2FA validée) corresponde à l'invitation.
  - `revokeInvitation(orgId: string, invitationId: string): Promise<void>`
  - Message générique pour tout jeton invalide : `"Invitation invalide ou expirée. Demandez-en une nouvelle à votre agence."`
- `scripts/admin/_shared.ts` : `loadEnv(argv: string[])` (charge `--env <fichier>` sinon `.env`), `parseArgs(argv)`, `adminDb()` (client Prisma autonome comme dans le seed). Les scripts n'importent pas de modules marqués `server-only` : `invitations.ts` et ses dépendances ne doivent donc pas l'importer, ou le script passe par un import qui en est exempt. **Décision de plan :** les services `src/lib/server/auth/*` n'importent pas `server-only` ; seul `session.ts` (cookies) le garde.
- `agence-creer.ts` : `--nom`, `--slug` (`/^[a-z0-9-]{3,40}$/`), `--email`, `--renvoyer` ; affiche le lien.

- [ ] **Step 1: Tests qui échouent** dans `tests/invitations.test.ts` :
  - un ADMIN qui invite un OWNER → refusé ; un OWNER → accepté
  - inviter un email déjà membre → refusé avec le message ci-dessus
  - réinviter le même email → l'ancien jeton devient invalide
  - `acceptInvitationNewAccount` crée l'utilisateur et l'adhésion ; **deuxième utilisation du même jeton → message générique** ; jeton expiré (`expiresAt` passé) → message générique
  - invitation pour `Dirigeant@Exemple.FR` acceptée par le compte existant `dirigeant@exemple.fr` → OK ; par un autre compte → refusé
- [ ] **Step 2:** Lancer → FAIL. **Step 3:** Implémenter. **Step 4:** PASS.
- [ ] **Step 5:** Page `/invitation/[token]` : compte inexistant → formulaire nom + mot de passe + confirmation, puis `startSession` et redirection vers `/compte/2fa/activer` ; compte existant → si non connecté, lien vers `/login?next=/invitation/<jeton>` (gérer `next` dans `login`, limité aux chemins relatifs commençant par `/`), si connecté avec 2FA, bouton « Rejoindre <agence> ». Limite `invitationIp` sur l'affichage et l'acceptation.
- [ ] **Step 6:** Script : `npm run agence:creer -- --nom "Agence Test" --slug agence-test --email owner@test.invalid` → lien affiché ; parcours complet dans le navigateur jusqu'au tableau de bord de l'agence vide.
- [ ] **Step 7:** lint, typecheck, `npm test`. Commit `feat(equipe): invitations et création d'agence par script`.

### Task 10: Mot de passe oublié et page Mon compte

**Files:**
- Create: `src/lib/server/auth/password.ts`, `tests/password.test.ts`, `src/app/mot-de-passe/oublie/page.tsx`, `src/app/mot-de-passe/nouveau/[token]/page.tsx`, `src/app/compte/page.tsx`, `src/app/actions/account.ts`
- Modify: `src/app/login/page.tsx` (lien « Mot de passe oublié ? »), layout d'agence (lien « Mon compte »)

**Interfaces:**
- Produces (`password.ts`) :
  - `requestPasswordReset(email: string, meta: ClientMeta): Promise<void>` (ne renvoie rien d'observable ; limites `resetEmail` et `resetIp` ; email seulement si le compte existe et n'est pas désactivé)
  - `resetPassword(token: string, newPassword: string, meta: ClientMeta): Promise<{ ok: true } | { ok: false; error: string }>` : `checkPassword` ; met à jour `passwordHash` et `passwordChangedAt` ; marque **tous** les jetons de l'utilisateur utilisés ; `revokeAllSessions` ; `passwordChangedEmail`. Jeton invalide → `"Lien invalide ou expiré. Refaites une demande."`
  - `changePassword(userId: string, sessionId: string, current: string, next: string): Promise<{ ok: true } | { ok: false; error: string }>` : révoque les autres sessions.
  - `regenerateBackupCodes(userId: string): Promise<string[]>` (placée dans `login.ts` si plus naturel, signature identique)
- Page `/compte` (session 2FA validée exigée) : changer le mot de passe, régénérer les codes de secours (affichage unique), liste des sessions actives avec « Révoquer » (la session courante est marquée et ne peut pas se révoquer depuis la liste).

- [ ] **Step 1: Tests qui échouent** : demande pour un email inconnu → aucune ligne créée, aucune erreur ; réinitialisation → ancien mot de passe refusé, nouveau accepté par `checkCredentials`, toutes les sessions révoquées ; **réutilisation du jeton → message générique** ; jeton de plus d'1 h → message générique ; 4ᵉ demande en 1 h pour le même email → aucun email supplémentaire (espion sur `sendMail`) ; `changePassword` avec un mauvais mot de passe actuel → refus, avec le bon → les autres sessions révoquées, pas la courante.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS.
- [ ] **Step 5:** Pages et actions ; la page « oublié » affiche toujours le même message de confirmation.
- [ ] **Step 6:** Vérification manuelle : demande → lien dans la console → nouveau mot de passe → reconnexion avec 2FA.
- [ ] **Step 7:** Commit `feat(auth): mot de passe oublié et page Mon compte`.

### Task 11: Écran Équipe (membres et invitations)

**Files:**
- Create: `src/lib/server/auth/members.ts`, `tests/members.test.ts`, `src/app/app/[org]/equipe/page.tsx`, `src/app/app/[org]/equipe/invite-form.tsx`, `src/app/actions/members.ts`
- Modify: `src/app/app/[org]/layout.tsx` (entrée « Équipe », visible si `ctx.can("org.members")`)

**Interfaces:**
- Consumes: `requireOrg`/`audit`, `canManageRole`, `wouldLeaveNoOwner`, `createInvitation`, `revokeInvitation`, `revokeAllSessions`.
- Produces (`members.ts`, chaque fonction reçoit `actor: { userId: string; role: Role }` et `orgId`) :
  - `changeMemberRole(orgId, actor, targetUserId, newRole): Promise<Result>` : refus sur soi-même ; `canManageRole(actor.role, ancienRôle)` **et** `canManageRole(actor.role, newRole)` ; `wouldLeaveNoOwner`.
  - `removeMember(orgId, actor, targetUserId): Promise<Result>` : mêmes contrôles ; si plus aucune adhésion → `revokeAllSessions`.
  - `resetMemberMfa(orgId, actor, targetUserId): Promise<Result>` : `canManageRole` ; **refus si la cible a une autre adhésion** (`"Ce compte appartient aussi à une autre agence : contactez le support Mandato."`) ; efface `totpSecretEnc`, `totpEnabledAt`, `totpLastStep`, les codes de secours ; révoque les sessions ; `mfaResetByAdminEmail` ; `logSecurityEvent("MFA_RESET")`.
  - `type Result = { ok: true } | { ok: false; error: string }`
  - Chaque succès écrit dans `AuditLog` (`member.role_changed`, `member.removed`, `member.mfa_reset`, `invitation.created`, `invitation.revoked`).
- Page : tableau des membres (nom, email, rôle, 2FA oui/non, dernière connexion = `max(Session.lastSeenAt)`), actions selon les droits ; invitations en attente (email, rôle, expiration, « Renvoyer », « Annuler ») ; formulaire d'invitation dont la liste des rôles est filtrée par `canManageRole`.

- [ ] **Step 1: Tests qui échouent** :
  - ADMIN qui passe un AGENT en MANAGER → OK ; ADMIN qui passe un AGENT en ADMIN → refusé ; ADMIN qui touche un OWNER → refusé
  - **seul OWNER qui se rétrograde → refusé (règle « soi-même ») ; deuxième OWNER qui rétrograde le seul autre OWNER restant après un retrait → refusé par `wouldLeaveNoOwner`**
  - retrait d'un membre sans autre agence → ses sessions révoquées ; membre d'une autre agence → sessions conservées
  - `resetMemberMfa` sur un membre multi-agences → refusé avec le message exact ; sinon TOTP effacé et sessions révoquées
  - un AGENT appelle n'importe laquelle de ces fonctions → refusé
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS.
- [ ] **Step 5:** Page et actions (chaque action rappelle `requireOrg(slug)` et `ctx.assert("org.members")`).
- [ ] **Step 6:** Vérification manuelle avec le compte OWNER créé en tâche 9 : inviter un AGENT, accepter dans une fenêtre privée, changer son rôle, réinitialiser sa 2FA, le retirer.
- [ ] **Step 7:** Commit `feat(equipe): gestion des membres et des invitations`.

### Task 12: Scripts d'administration du compte

**Files:**
- Create: `scripts/admin/compte-reset-2fa.ts`, `scripts/admin/compte-desactiver.ts`, `scripts/admin/compte-reactiver.ts`, `tests/admin-scripts.test.ts`
- Modify: `scripts/admin/_shared.ts` si besoin

**Interfaces:**
- Produces : fonctions exportées testables `resetMfaByEmail(email: string): Promise<boolean>`, `disableAccount(email: string): Promise<boolean>` (pose `disabledAt`, révoque toutes les sessions, `ACCOUNT_DISABLED`), `enableAccount(email: string): Promise<boolean>` ; chaque fichier appelle sa fonction quand il est exécuté directement, avec `--email` et `--env`. `false` = compte introuvable (le script l'affiche et sort avec le code 1).

- [ ] **Step 1: Tests qui échouent** : `disableAccount` → `findSession` rend `null` pour ses sessions et `checkCredentials` échoue avec le message générique ; `enableAccount` → connexion de nouveau possible ; `resetMfaByEmail` → `needsEnrollment` vrai à la connexion suivante.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter (et faire refuser la connexion des comptes désactivés dans `checkCredentials`). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(admin): scripts de désactivation et de réinitialisation 2FA`.

### Task 13: CI, documentation et vérification finale

**Files:**
- Modify: `.github/workflows/ci.yml`, `README.md`, `ROADMAP.md` (cocher les cases du sprint 1 réalisées), `.env.example`

- [ ] **Step 1:** Ajouter à la CI, après `npm ci` : `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --shadow-database-url "$SHADOW_DATABASE_URL" --exit-code` (vérifier la syntaxe exacte de Prisma 7 avec `npx prisma migrate diff --help` ; créer une base `recouvrement_shadow` dans le service Postgres via une étape `psql`).
- [ ] **Step 2:** Vérifier localement que la commande sort en 0, puis qu'elle échoue après l'ajout d'un champ fictif au schéma (retirer ensuite le champ).
- [ ] **Step 3:** README : nouvelles variables d'environnement ; connexion de démo avec le secret TOTP ; section « Administration » (`agence:creer`, `compte:*`, option `--env`) ; rappel que les liens d'email s'affichent dans la console sans clé Brevo.
- [ ] **Step 4:** Vérification complète : `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` → tous OK. Parcours manuel complet : création d'agence → invitation du propriétaire → mot de passe → enrôlement 2FA → invitation d'un gestionnaire → connexion du gestionnaire → mot de passe oublié → révocation de session.
- [ ] **Step 5:** Commit `chore: CI (dérive du schéma) et documentation du sprint 1`.
