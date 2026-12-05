# Sprint 1 — note de reprise (mise à jour le 28 novembre 2026)

> À lire en premier à la prochaine session, avec le [plan](2026-11-27-phase1-sprint1-securite-equipe.md) et le [design](../specs/2026-11-27-phase1-sprint1-securite-equipe-design.md).
> Branche : `feat/phase1-securite-equipe` (poussée). **Sprint 1 terminé** (tâches 1 à 13, revue finale, vague de corrections). PR vers `main` pas encore ouverte (à créer depuis GitHub). Prochaine étape : design du sprint 2 (import de portefeuille) via `superpowers:brainstorming`.

## Où on en est

| Tâche | État | Commits |
|---|---|---|
| 1 Crypto et environnement | ✅ relue | `8a555ce` |
| 2 Règles pures (mot de passe, rôles, codes de secours) | ✅ relue | `d6f311e` |
| 3 TOTP avec anti-rejeu | ✅ relue | `199a3de` |
| 4 Schéma, migration, seed, fabriques de test | ✅ relue (1 correction) | `660b4fc`, `6c8c83f` |
| 5 Sessions en base, `requireOrg` exige la 2FA | ✅ relue | `218a8a7` |
| 6 Limitation des tentatives | ✅ relue | `e74a1b4` |
| 7 Module mail (console / Brevo) | ✅ relue | `f276df1` |
| 8 Connexion en deux étapes et enrôlement | ✅ relue (1 correction) + vérifiée au navigateur | `2aba935`, `d232e91` |
| 9 Invitations et `agence:creer` | ✅ | `2d18e97`, `cceecab` |
| 10 Mot de passe oublié et Mon compte | ✅ | `dc90a53`, `2fa26f0` |
| 11 Écran Équipe | ✅ | `112a33a` |
| 12 Scripts d'administration | ✅ | `73e083c` |
| 13 CI, documentation, vérification finale | ✅ | `fc3777f` |
| Revue finale de la branche : corrections | ✅ (voir ci-dessous) | `4ea8714` … dernier commit de la passe |
| Corrections mineures restantes (liste plus bas) | ⏳ reportées | |

État vérifié le 28/11 (tête `f27e98b`) : 210 tests verts, typecheck, lint et build OK. Vérifiés au navigateur : invitation → création de compte → enrôlement 2FA → agence ; mot de passe oublié ; Mon compte ; Équipe ; déconnexion.

## Comment reprendre

1. Démarrer Postgres (voir « Environnement local ») et `git switch feat/phase1-securite-equipe`.
2. Ouvrir la PR vers `main` si ce n'est pas fait (texte prêt dans `PR-sprint1-securite-equipe.md`, hors dépôt, à mettre à jour : il décrit encore la moitié du sprint).
3. Sprint 2 : repartir de `superpowers:brainstorming` (design séparé). Le registre détaillé du sprint 1 est dans `.superpowers/sdd/2026-11-27-phase1-sprint1-securite-equipe/progress.md` (ignoré par git, présent seulement sur ce poste) ; les décisions qui comptent pour la suite sont recopiées ci-dessous.

## Décisions prises en cours d'exécution (valables pour les tâches 9 à 13)

Elles complètent ou modifient le plan ; elles priment sur son texte quand ils divergent.

- **Secret TOTP de démo** : `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` (otplib 13 refuse les secrets de moins de 16 octets). Constante dans `prisma/demo-constants.ts`.
- **Scripts d'administration** : noms de fichiers `scripts/admin/{agence-creer,compte-reset-2fa,compte-desactiver,compte-reactiver}.ts` (entrées npm déjà présentes). Les services `src/lib/server/auth/sessions.ts`, `security-events.ts` et `login.ts` importent `db`, qui importe `server-only`. Décision : lancer les scripts avec `tsx --conditions=react-server …` pour que `server-only` se résolve en module vide et réutiliser les services tels quels. **À vérifier dès la tâche 9** ; sinon prévoir un client dédié (`adminDb()`).
- **Limitation des tentatives : réserver avant de vérifier.** Chaque essai est compté *avant* le contrôle (connexion : clés email et IP avant bcrypt ; 2FA : compteur de session conditionnel puis clé `mfa:user`), et le compteur est remis à zéro en cas de succès. Les tâches 9 et 10 doivent appliquer le même schéma pour `invitationIp`, `resetEmail` et `resetIp`.
- **Clés de limitation** : `login:email:<email normalisé>`, `login:ip:<ip>` (ignorée si IP inconnue), `mfa:user:<userId>`. Suivre ce format pour les nouvelles clés (`reset:email:…`, `reset:ip:…`, `invitation:ip:…`).
- **`requireOrg`** redirige toute session sans 2FA vers `/login/2fa` ; c'est cette page qui envoie vers `/compte/2fa/activer` si l'utilisateur n'a pas encore de TOTP.
- **Enrôlement** refusé côté serveur si `totpEnabledAt` est déjà posé (anti-contournement). Les codes de secours ne transitent que par l'état de l'action, jamais par une URL ou un cookie.
- **Rotation de session** à la validation 2FA : la nouvelle session garde l'`expiresAt` d'origine (8 h depuis la connexion).
- **`readSession`** appelle `await connection()` avant tout calcul de date (exigence Next 16).
- **Tests** : les fichiers s'exécutent en série (`fileParallelism: false`) ; les données de test utilisent des agences `test-*` et des emails `@test.invalid`, nettoyés par `cleanupTestData()`.
- **Pas de navigateur pour les sous-agents** : les vérifications manuelles du plan sont faites par la session principale (dans le navigateur intégré).

## Corrections de la revue finale (appliquées)

- Invitations : un ADMIN ne peut plus annuler ni rétrograder une invitation OWNER/ADMIN en réinvitant la même adresse ; chaque invitation remplacée (réinvitation, « Renvoyer », `agence:creer --renvoyer`) est auditée `invitation.revoked` (`replacedBy`).
- Démarrage : `src/instrumentation.ts` vérifie `ENCRYPTION_KEY` (base64 strict, 32 octets), `APP_URL` et la configuration email (Brevo obligatoire en production) ; rien n'est vérifié pendant `next build`.
- Sessions : révocation dans la même transaction que la réinitialisation de la 2FA (agence et exploitant), du mot de passe (oubli et changement), la désactivation du compte et le retrait de la dernière agence (`revokeAllSessions(userId, except?, now?, tx?)`).
- `markMfaVerifiedAndRotate` refuse un compte désactivé et une session inactive ; `endSession` révoque par `tokenHash` (`revokeSessionByToken`), même une session expirée.
- `crypto.ts` : IV de 12 octets et étiquette de 16 octets exigés (`authTagLength: 16`).
- IP client : `clientIpFromForwardedFor` selon `TRUSTED_PROXY_HOPS` (élément à N positions de la fin de `x-forwarded-for` ; 0 = en-tête ignoré ; obligatoire en production) ; forme contrôlée par `parseIp` ; clés de limitation IPv6 regroupées par /64 (`ipRateLimitKey`).
- Seed : refusé en production et hors base locale (`localhost`, `127.0.0.1`, `::1` ; `postgres` seulement avec `CI=true`), sans dérogation.
- Mot de passe : 12 caractères au moins, 72 octets UTF-8 au plus (troncature de bcrypt).
- Enrôlement 2FA : secret dérivé de la session, enregistré seulement à la confirmation, qui révoque les autres sessions non validées.
- Session PostgreSQL en UTC (`createPgAdapter`, `-c TimeZone=UTC`) ; paramètres de date des requêtes brutes typés `::timestamp(3)`.
- Scripts d'administration : `APP_URL` obligatoire avec `--env` ou une base distante.

## Corrections mineures à traiter lors de la passe finale

Traité par la vague de corrections (décembre 2026) : liens `http(s)` et sujet sur une ligne dans `mail.ts`, session déjà validée refusée en 2FA, échec de `completeMfa` intercepté, clé IP avant clé email, tests manquants (sauf `endSession`), secret d'enrôlement stable (lié à la session), purge journalisée et dates typées, `jose`/`SESSION_SECRET` supprimés, `metadata` typé `InputJsonValue`.

Reste :
- Les suites de tests en base passent silencieusement sans `DATABASE_URL` : échouer explicitement en CI.
- Test manquant : `endSession` en base (couche cookie).
- À arbitrer par Tomas : remise à zéro du compteur 2FA du compte par une connexion réussie (M4), « dernière activité » visible d'une agence à l'autre (M6), blocage d'un compte par son seul email (M11).

## Points ouverts hors code

- **IP client** : fixer `TRUSTED_PROXY_HOPS` au déploiement Scaleway (1 derrière le répartiteur, à confirmer ; une IP accompagnée d'un port est refusée) et n'exposer l'application qu'au répartiteur.
- **Avertissement Next en développement** sur les pages d'agence (« `connection()` hors `<Suspense>` ») : c'est la dette déjà inscrite dans la ROADMAP (passage au streaming en phase 2). Les pages fonctionnent.
- **À faire par Tomas** : comptes Brevo (clé API, domaine d'envoi) et Scaleway (préproduction), choix du domaine de préproduction.

## Environnement local (Windows, ce poste)

- Node.js 26 installé (`C:\Program Files\nodejs`). Dans Git Bash : `export PATH="/c/Program Files/nodejs:$PATH"`.
- PostgreSQL 16 portable dans `C:\Users\tomas\projets\saas projet\pg16` (hors dépôt), port 5432, identifiants du `.env.example`. Il ne redémarre pas seul :

```powershell
& "C:\Users\tomas\projets\saas projet\pg16\package\native\bin\pg_ctl.exe" -D "C:\Users\tomas\projets\saas projet\pg16\data" -l "C:\Users\tomas\projets\saas projet\pg16\pg.log" start
```

- `.env` local contient une vraie `ENCRYPTION_KEY` (non commité).
- Après une migration, redémarrer le serveur de dev : il garde en mémoire l'ancien client Prisma.
- Code TOTP de démo du moment : `npm run db:seed` l'affiche (attention : le seed efface la base), ou `npx tsx -e 'import {currentTotp} from "./src/lib/server/auth/totp"; console.log(currentTotp("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"))'`.

> **Sprint 2A (saisie manuelle des dossiers et complétude) : fait** sur la branche `feat/phase1-sprint2-saisie-dossiers` ([plan](2026-11-28-phase1-sprint2a-saisie-dossiers.md), [design](../specs/2026-11-28-phase1-sprint2a-saisie-dossiers-design.md)). Revue finale de la branche faite et corrigée (401 tests). Suite : morceau B (conventions versionnées avec PDF signé).

## Sprint 2A — points différés (à reprendre au bon moment)

Avant l'import (morceau C) :
- Recherche du débiteur à la sortie de champ : aujourd'hui un aperçu complet avec facture fictive ; prévoir une recherche dédiée.
- Chargement de tous les débiteurs du mandant sous verrou, compteur de dossiers qui sérialise l'agence : à revoir pour les volumes d'import.
- Garantir en base que `Claim.mandantId` = mandant du dossier (clé étrangère composite).
- Forme de `CHOOSE_DOSSIER` : `dossiers: {id, status}[]` + `alerts` (l'import doit l'utiliser).
- Brouillon avec débiteur retenu mais sans instantané `debtorBase` : boucle de « situation changée » possible.

Avant le sprint paiements :
- `updateClaim` (mode complet) et `deleteClaim` sans garde quand une ligne a déjà des paiements (`paid > 0`).

Avant toute base réelle :
- La migration ne dédoublonne pas les SIREN d'un même mandant avant la contrainte d'unicité ; débiteurs hérités rattachés à deux mandants (données de démo seulement).
- Reprise de `Dossier.engagedAt` (migration `20261205120000_dossier_engaged_at`) : un dossier déjà passé en relance puis revenu Prêt / Incomplet (ancien contournement I1) reste non engagé (la reprise par événement ne vise que ON_HOLD) ; un dossier clos sans relance reçoit `engagedAt = openedAt` (date fausse). À corriger par une migration complémentaire avant une reprise de données réelles.

Petits points :
- Page « Modifier le débiteur » : pas de contrôle d'instantané (dernière écriture gagne) ; pas de garde service quand tous les dossiers du débiteur sont clôturés.
- Bandeau d'alertes jamais effacé (RENEGOTIATE reste après renégociation).
- `todayInParis` repose sur le format `en-CA` (passer à `formatToParts`).
- Téléphone « +33 (0)6… » mal normalisé ; ligne d'adresse sans lettres donne une clé « |75001 » (n'aboutit qu'à une proposition manquée).
- Divers nettoyages : helpers exportés depuis `entry.ts`, `trimOrNull` dupliqué, audit des transitions (« from » lu hors transaction), `to` non validé par `z.enum`.


## Vérification des sprints 1 et 2A (5 décembre 2026)

Revue indépendante des deux sprints, corrections par sous-agents relues, contrôle au navigateur (2FA et enrôlement, saisie par l'assistant en largeur mobile, refus Équipe, isolation entre agences, formulaire mandant). 482 tests, typecheck, lint, build verts.
- Sprint 2A : `Dossier.engagedAt` (un dossier passé en relance ne redevient jamais Prêt ni modifiable en entier), `addClaim` suit la règle de regroupement, code client inconnu → proposition par SIREN ou nom + contact, indemnité 40 € contrôlée côté serveur, pays ISO, année du numéro au jour de Paris, formulaires mandant, intitulés accessibles, ligne de créance sur mobile, pourcentages français, libellé d'import, bouton « Ajouter au dossier ».
- Sprint 1 : `TRUSTED_PROXY_HOPS`, 72 octets, secret d'enrôlement lié à la session, révocations, purge `RateLimit`, session Postgres en UTC, etc. Ces commits auth ont été reportés (cherry-pick) sur `feat/phase1-securite-equipe` (worktree `../wt-sprint1`, non poussé, vérification `tsc`/tests à refaire là).
- Mineurs différés : code client identique à la casse près réécrit avec un `DEBTOR_UPDATED` (requête forgée seulement) ; code client changé par un collègue pendant la saisie → erreur au lieu de CHANGED ; tests manquants (nouveau dossier prérempli avec code, rebase puis « Non ») ; pooler PgBouncer et `options=-c TimeZone` à vérifier chez Scaleway ; page d'enrôlement en 500 si la session devient invalide ; cookie de session sans préfixe `__Host-`.
- À trancher par Tomas : une facture supprimée ou renumérotée avant relance redevient-elle saisissable (aujourd'hui oui) ?
