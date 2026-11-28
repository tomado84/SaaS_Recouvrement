# Feuille de route et plan calendaire

> Référence produit : [`PRODUCT.md`](PRODUCT.md). Hypothèse de capacité : **1 développeur à temps plein assisté par Claude Code**, sprints de 2 semaines à partir du **lundi 30 novembre 2026**. Les dates sont des cibles ; on réajuste à chaque fin de phase.

## Vue d'ensemble

```mermaid
gantt
    title Mandato — du squelette au lancement commercial
    dateFormat  YYYY-MM-DD
    axisFormat  %d %b
    section Produit
    Phase 0 · Ébauche (fait)                 :done,   p0, 2026-11-27, 1d
    Phase 1 · Socle sécurisé et import        :active, p1, 2026-11-30, 2027-01-08
    Phase 2 · Relances amiables conformes     :        p2, 2027-01-11, 2027-02-19
    Phase 3 · Paiement et fonds de tiers      :        p3, 2027-02-22, 2027-04-02
    Phase 4 · Reversements et portail mandant :        p4, 2027-04-05, 2027-05-14
    Phase 5 · Mise en production commerciale  :        p5, 2027-05-17, 2027-06-25
    V2 · Canaux et données (T3)               :        v2a, 2027-07-05, 2027-09-30
    V2 · Module commissaires de justice (T4)  :        v2b, 2027-10-01, 2027-12-17
    section Jalons
    M1 · Socle en préproduction               :milestone, m1, 2027-01-08, 0d
    M2 · 1re relance réelle chez un pilote    :milestone, m2, 2027-02-19, 0d
    M3 · Boucle d'encaissement complète       :milestone, m3, 2027-04-02, 0d
    M4 · MVP complet                          :milestone, m4, 2027-05-14, 0d
    M5 · Lancement commercial                 :milestone, m5, 2027-07-01, 0d
    section En parallèle
    Entretiens clients et recrutement pilotes :        c1, 2026-11-30, 2027-02-19
    Validation juridique (avocat)             :        c2, 2026-12-07, 2027-02-12
    Pilotes accompagnés                       :        c3, 2027-02-22, 2027-06-25
```

| Phase | Dates | Jalon | Résultat visible |
|---|---|---|---|
| 0 | 27 nov. 2026 | — | Ébauche : dossiers, mandants, conformité, règles métier testées |
| 1 | 30 nov. → 8 janv. 2027 | **M1** | Une agence peut s'inscrire, sécuriser son compte et importer un portefeuille |
| 2 | 11 janv. → 19 févr. | **M2** | Les premières relances conformes partent chez un client pilote |
| 3 | 22 févr. → 2 avr. | **M3** | Le débiteur paie en ligne, le paiement est rapproché et imputé |
| 4 | 5 avr. → 14 mai | **M4** | Le mandant reçoit ses reversements et suit ses dossiers : MVP complet |
| 5 | 17 mai → 25 juin | **M5 (1er juil.)** | Abonnements payants, RGPD, sécurité auditée, ouverture commerciale |
| V2 | juil. → déc. 2027 | — | Courrier/LRE, téléphonie, scoring, API, puis commissaires de justice |

Les congés de fin d'année (21 déc. → 1er janv.) sont absorbés par la phase 1, qui dure 6 semaines au lieu de 4.

---

## Phase 0 — Ébauche ✅ (27 novembre 2026)

- [x] Next.js 16 + TypeScript + Tailwind, Postgres + Prisma 7, Zod
- [x] Schéma : organisations, membres et rôles, mandants, conventions, débiteurs, dossiers, créances ventilées, journal, promesses, litiges, comptes bancaires, transactions, imputations, reversements
- [x] Session signée (cookie httpOnly) et proxy de redirection
- [x] Isolation multi-tenant par `requireOrg()` + test automatisé
- [x] Règles métier testées (21 tests) : frais interdits sans titre (L111-8), indemnité 40 € réservée au B2B, prescription 2/5/10 ans et interruption, imputation, honoraires et reversement, conditions R124-2, mentions R124-4, fenêtres de contact et jours fériés, cycle de vie, droits
- [x] Écrans : connexion, tableau de bord, liste et fiche dossier (changement de statut, notes), mandants + création avec convention, conformité de l'agence
- [x] Données de démonstration fictives

## Phase 1 — Socle sécurisé et import (30 nov. 2026 → 8 janv. 2027)

**Sprint 1 (30 nov. → 11 déc.) — sécurité et équipe**
- [x] 2FA TOTP obligatoire pour le personnel (codes de secours)
- [x] Création d'une agence par script d'exploitation, invitations par email (Brevo), gestion des membres et rôles — *l'inscription libre d'une agence est remplacée par la création par l'exploitant + invitations (décision du 27/11)*
- [x] Réinitialisation du mot de passe, limitation du nombre de tentatives de connexion
- [x] CI GitHub Actions (lint, types, tests, migrations, dérive du schéma)
- [ ] Environnement de préproduction sur Scaleway (Postgres managé, stockage objet) (en attente du compte Scaleway)

**Sprint 2 (14 déc. → 8 janv., congés inclus) — import de portefeuille**
- [ ] Import CSV/Excel : assistant de correspondance des colonnes, aperçu, détection des doublons, rapport d'erreurs téléchargeable
- [ ] Modèles d'import enregistrés par mandant
- [ ] Contrôle de complétude automatique → statut `READY` ou `INCOMPLETE` avec motifs
- [ ] Saisie et modification manuelle d'un dossier, d'un débiteur et de ses créances (avec les règles L111-8 et B2B/B2C)
- [ ] Gestion des conventions : versions, dates de validité, PDF signé, contrôle « convention valide à la date »
- [ ] Recherche globale (référence, nom, SIREN, email)

**Fin de phase = M1 :** une agence pilote peut importer son portefeuille réel en préproduction.

## Phase 2 — Relances amiables conformes (11 janv. → 19 févr. 2027)

**Sprint 3 (11 → 22 janv.) — courriers et modèles**
- [ ] Éditeur de modèles (email, SMS, courrier) avec variables
- [ ] **Première lettre R124-4 à blocs verrouillés**, contrôle avant envoi, génération PDF archivée
- [ ] Mise en demeure : modèle, validation par un responsable, file d'approbation
- [ ] Blocage de tout envoi tant que la conformité de l'agence (R124-2) est incomplète

**Sprint 4 (25 janv. → 5 févr.) — moteur de scénarios**
- [ ] Scénarios par mandant et par type de débiteur (étapes J+x, canaux)
- [ ] Moteur planifié (pg-boss) : vérification au moment de l'envoi (paiement, litige, retrait, prescription), fenêtres de contact, plafonds de fréquence
- [ ] Envoi des emails et SMS via Brevo, suivi des retours (distribution, rebonds)
- [ ] Regroupement des dossiers d'un même débiteur pour un même mandant

**Sprint 5 (8 → 19 févr.) — travail du gestionnaire**
- [ ] File de travail priorisée (montant × ancienneté), tâches d'appel avec compte rendu
- [ ] Promesses de paiement (relance automatique si non tenue), litiges (suspension + information du mandant)
- [ ] Alertes de prescription (J-90) et blocage des créances prescrites
- [ ] Remplacement de `instant = false` par du streaming `<Suspense>` sur les pages lourdes

**Fin de phase = M2 :** premières relances réelles chez 1 à 3 pilotes.

## Phase 3 — Paiement et fonds de tiers (22 févr. → 2 avr. 2027)

**Sprint 6 (22 févr. → 5 mars) — portail débiteur**
- [ ] Accès par lien unique + code SMS, sans compte
- [ ] Détail de la dette ventilée, téléchargement des pièces
- [ ] Paiement carte et prélèvement SEPA via **Stripe Connect** (fonds directement sur le compte dédié de l'agence)
- [ ] Proposition d'échéancier (règles d'acceptation automatique par mandant), contestation en ligne

**Sprint 7 (8 → 19 mars) — encaissements**
- [ ] Comptes bancaires de l'agence (compte dédié), IBAN chiffrés au repos
- [ ] Import des relevés CAMT.053 / CSV, déduplication
- [ ] Rapprochement automatique (référence de paiement, montant + nom) et file manuelle
- [ ] Imputation selon la convention, **quittance** automatique au débiteur (R124-5)
- [ ] Mise à jour de l'interruption de prescription sur paiement partiel et échéancier signé

**Sprint 8 (22 mars → 2 avr.) — échéanciers et fiabilisation**
- [ ] Suivi des échéances, relance d'échéance manquée, déchéance du terme
- [ ] Contrôle « fonds de tiers en compte = encaissements non reversés »
- [ ] Tests de bout en bout Playwright : import → relance → paiement → imputation

**Fin de phase = M3.**

## Phase 4 — Reversements et portail mandant (5 avr. → 14 mai 2027)

**Sprint 9 (5 → 16 avr.) — reversements**
- [ ] Calcul périodique par mandant (honoraires, TVA, compensation), bordereaux PDF
- [ ] Factures d'honoraires numérotées, conformes (et compatibles avec la facturation électronique)
- [ ] Génération du fichier de virement SEPA (pain.001), statut payé
- [ ] Alertes sur les délais de reversement

**Sprint 10 (19 → 30 avr.) — portail mandant**
- [ ] Accès mandant séparé : dépôt de dossiers (formulaire, CSV, API simple), suivi, pièces
- [ ] Bordereaux et factures téléchargeables, rapport mensuel automatique
- [ ] Demande de retrait ou de suspension d'un dossier

**Sprint 11 (3 → 14 mai) — pilotage**
- [ ] Tableau de bord : recouvré par mandant et par période, taux de recouvrement, efficacité par étape, promesses de la semaine, délai moyen de reversement
- [ ] Exports comptables pour l'agence (écritures, journaux)

**Fin de phase = M4 : MVP complet.**

## Phase 5 — Mise en production commerciale (17 mai → 25 juin 2027)

- [ ] Abonnements Stripe Billing (plans Étude / Agence / Réseau), limites de dossiers actifs, facturation à l'usage des SMS
- [ ] Onboarding guidé (checklist conformité → mandant → import → scénario → première relance)
- [ ] Back-office interne : organisations, support, usurpation d'identité journalisée
- [ ] RGPD : DPA en chaîne, registre, durées de conservation et purge/anonymisation automatique, export des données d'un débiteur
- [ ] Row Level Security Postgres en défense en profondeur, en-têtes de sécurité, **test d'intrusion externe**
- [ ] Sauvegardes et restauration testées, Sentry (UE), page de statut
- [ ] Site vitrine, page tarifs, documentation utilisateur, CGU/CGV validées
- [ ] Reprise de données depuis les logiciels existants (service facturé)

**Lancement commercial : jeudi 1er juillet 2027.**

## V2 — second semestre 2027

**T3 (juillet → septembre) — canaux et données**
- Courrier postal et lettre recommandée électronique via API d'un prestataire
- Téléphonie (appel depuis le navigateur, enregistrement des comptes rendus)
- Score de risque par règles puis apprentissage (aide à la décision, explicable)
- Enrichissement Sirene / BODACC, alerte procédure collective
- API publique et webhooks, connecteurs comptables des mandants (Pennylane, Odoo…)

**T4 (octobre → mi-décembre) — commissaires de justice**
- Phase judiciaire : titres exécutoires, suivi des actes, interfaçage avec les logiciels d'étude (export/import)
- Workflows : procédure simplifiée des petites créances, injonction de payer, saisie des rémunérations
- Fonds de tiers selon les règles de la profession, exports pour les contrôles
- SSO, multi-entités, consolidation pour les réseaux

## En parallèle, côté entreprise

| Période | Action |
|---|---|
| Déc. 2026 → janv. 2027 | 15 à 20 entretiens avec des sociétés de recouvrement ; recruter 3 pilotes |
| À partir du 7 déc. 2026 | Mandater un avocat : lettre R124-4, ordre d'imputation, délai de reversement, CGU/DPA |
| Avant le 12 févr. 2027 | Validation juridique des modèles **avant** la première relance réelle (M2) |
| Févr. → juin 2027 | Pilotes accompagnés, point hebdomadaire, priorisation des retours |
| Mai → juin 2027 | Tarifs définitifs, site, premiers contenus (modèles de lettres, calculateurs) |

## Dette technique connue

- Pages authentifiées en `instant = false` (rendu bloquant) : passer au streaming `<Suspense>` (phase 2).
- Une page introuvable rendue en streaming renvoie un code HTTP 200 (contenu 404 correct, aucune fuite de données) : à corriger avec le passage au streaming.
- IBAN non chiffrés au repos (phase 3).
- Pas encore de RLS Postgres (phase 5).
