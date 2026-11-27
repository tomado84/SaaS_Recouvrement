# Mandato *(nom de code provisoire)*

> Fiche produit du MVP. Les éléments marqués **[À valider]** sont des hypothèses à confirmer avec des clients ou un juriste.

## Une phrase

Pour les **sociétés de recouvrement** et les **études de commissaires de justice** qui recouvrent des créances B2B et B2C **pour le compte de leurs mandants**, Mandato gère le dossier de bout en bout : import du portefeuille du mandant, relances amiables conformes, encaissement sur le compte dédié, reversement net d'honoraires et reporting au mandant. Les alternatives actuelles sont des logiciels métier installés en local, vieillissants, ou un assemblage d'Excel, de traitement de texte et de relevés bancaires.

> Depuis le 1er juillet 2022, « huissier de justice » et « commissaire-priseur judiciaire » sont réunis dans la profession de **commissaire de justice**. Le produit et le marketing emploient ce terme.

---

## Cible

### Acheteurs
| Segment | Taille | Acheteur | Particularités |
|---|---|---|---|
| Sociétés de recouvrement amiable | 2 à 50 gestionnaires | Dirigeant, directeur des opérations | Régime R124-1 à R124-7 CPCE, volumes B2C souvent élevés (télécoms, énergie, bailleurs) |
| Études de commissaires de justice | 1 à 10 associés, 5 à 60 collaborateurs | Associé, responsable du service recouvrement | Amiable et judiciaire, titres exécutoires, fonds de tiers, déontologie de la profession |
| Cabinets mixtes et réseaux | Multi-sites | Direction, DSI | Multi-entités, consolidation, accès API |

### Utilisateurs
- **Gestionnaire de recouvrement** (utilisateur principal) : traite les dossiers, appelle, négocie les échéanciers.
- **Responsable ou associé** : pilote le portefeuille, valide les mises en demeure et le passage au judiciaire.
- **Comptable de l'agence ou de l'étude** : rapprochements, reversements, factures d'honoraires.
- **Mandant** (via un portail) : confie des dossiers, suit l'avancement, reçoit les reversements et les rapports.
- **Débiteur** (via un portail public) : consulte sa dette, paie, propose un échéancier, conteste.

---

## Problème et alternatives actuelles

| Douleur | Aujourd'hui |
|---|---|
| Import des portefeuilles des mandants, dans des formats tous différents | Ressaisie, macros Excel |
| Relances manuelles, sans traçabilité exploitable | Publipostage Word, envois postaux |
| Conformité B2C et lettres R124-4 (risque de sanction, mise en cause de la responsabilité) | Modèles figés, aucun contrôle automatique |
| Rapprochement des encaissements sur le compte dédié | Pointage manuel des relevés |
| Calcul des reversements et des honoraires par mandant | Tableurs, erreurs, retards de reversement |
| Reporting aux mandants | Exports envoyés par email, chaque mois |
| Paiement en ligne par les débiteurs | Rare : chèque, virement, appel |

**Alternatives :** les logiciels métier historiques de recouvrement et les logiciels d'étude des commissaires de justice, souvent installés en local et peu ergonomiques ; Excel ; les outils de relance conçus pour les créanciers, qui ne savent pas gérer plusieurs mandants ni les fonds de tiers. **[À valider : cartographie précise des concurrents par recherche à jour]**

---

## Fonctionnalité cœur du MVP

**La boucle amiable complète d'un dossier mandaté :**

> Import du portefeuille d'un mandant → relances conformes et automatisées → paiement par le débiteur → rapprochement → reversement net d'honoraires au mandant.

Tout le reste (judiciaire, scoring, téléphonie, API) se construit autour de cette boucle.

---

## User stories du MVP

### Mandants et dossiers
- En tant que gestionnaire, je veux **créer un mandant** avec sa convention (taux d'honoraires, frais refacturables, plafond, mode B2B, B2C ou mixte) afin d'appliquer automatiquement les bonnes règles.
- En tant que gestionnaire, je veux **importer un portefeuille en CSV ou Excel** avec un assistant de correspondance des colonnes, la détection des doublons et un rapport d'erreurs, afin d'ouvrir des centaines de dossiers en quelques minutes.
- En tant que gestionnaire, je veux qu'un **dossier** regroupe un débiteur, ses créances (principal, intérêts, frais), ses pièces (factures, contrat, titre) et l'historique complet de ses actions.

### Relances amiables
- En tant que responsable, je veux définir des **scénarios de relance** (email, SMS, courrier, tâche d'appel) par mandant et par type de débiteur, afin d'automatiser le traitement de masse.
- En tant que responsable, je veux que la **première lettre au débiteur contienne automatiquement les mentions de l'article R124-4 CPCE** et que le système **bloque tout frais de recouvrement réclamé à un consommateur** sans titre exécutoire.
- En tant que responsable, je veux **valider avant envoi** les mises en demeure et toute escalade, afin de garder la maîtrise des actes engageants.
- En tant que gestionnaire, je veux que les relances **s'arrêtent automatiquement** en cas de paiement, de litige, d'échéancier respecté ou de procédure collective.

### Débiteur
- En tant que débiteur, je veux un **portail sécurisé**, accessible par un lien unique et un code de vérification, pour voir ma dette détaillée, **payer par carte ou par prélèvement SEPA**, **proposer un échéancier** ou **contester**.

### Encaissements et reversements
- En tant que comptable, je veux **importer les relevés du compte dédié** (CAMT.053 ou CSV) et les rapprocher automatiquement des dossiers.
- En tant que comptable, je veux que le système **répartisse chaque encaissement** (principal, intérêts, frais, honoraires) selon la convention, puis génère les **bordereaux de reversement** et les **factures d'honoraires** par mandant.

### Mandant
- En tant que mandant, je veux un **portail** pour déposer de nouveaux dossiers, suivre leurs statuts, télécharger les bordereaux et voir le taux de recouvrement.

### Pilotage
- En tant que responsable, je veux un **tableau de bord** qui affiche le portefeuille par mandant, le montant recouvré, le taux de recouvrement, les promesses de la semaine et les tâches en retard.

---

## Hors périmètre du MVP

- Rédaction et signification des **actes judiciaires** (commandements, saisies, PV) : ils restent dans le logiciel d'étude. Le MVP gère seulement le **statut « transmis au judiciaire »** et exporte le dossier.
- Saisie des rémunérations, procédure simplifiée de recouvrement des petites créances, injonctions de payer : **V2**, sous forme de workflow de suivi.
- Téléphonie intégrée (appels sortants, enregistrement) : V2. Le MVP propose des tâches d'appel et la saisie du compte rendu.
- Scoring par apprentissage automatique : V2. Le MVP utilise un score par règles.
- Connecteurs directs vers les logiciels comptables des mandants : V2. Le MVP fonctionne par import CSV ou Excel et par API REST simple.
- Comptabilité générale complète de l'agence : on exporte vers son logiciel comptable.
- Application mobile, international (hors France).

---

## Spécificités réglementaires structurantes **[À valider avec un juriste]**

| Sujet | Impact produit |
|---|---|
| Sociétés de recouvrement : R124-1 à R124-7 CPCE (convention écrite, assurance RC professionnelle, compte dédié, déclaration au procureur de la République, mentions de la lettre au débiteur) | Champs obligatoires sur le mandant et la convention, gabarit verrouillé pour la première lettre, contrôle de complétude avant le premier envoi |
| Pas de frais de recouvrement à la charge du débiteur sans titre exécutoire (L111-8 CPCE), et en particulier du consommateur | Moteur de calcul qui interdit ces frais selon le type de débiteur et la présence d'un titre |
| Prescription : 2 ans entre un professionnel et un consommateur (L218-2 Code de la consommation), 5 ans en B2B | Alerte de prescription sur chaque créance, et blocage des relances sur une créance prescrite non interrompue |
| Pratiques commerciales agressives (B2C) | Plafonds de fréquence, plages horaires, ton des modèles |
| Commissaires de justice : fonds de tiers, déontologie, tarifs réglementés des actes | Comptabilité des fonds de tiers séparée et traçable, honoraires paramétrables, distinction entre amiable et acte tarifé |
| Délais de reversement aux mandants | Alertes et indicateur de délai de reversement |
| RGPD : **le mandant est responsable de traitement**, l'agence ou l'étude est sous-traitante, Mandato est sous-traitant ultérieur | Contrat de sous-traitance (DPA) en chaîne, durées de conservation par dossier, purge et anonymisation des dossiers clos, journal d'accès |

---

## Modèle de données (extension du socle)

```
Organization (agence / étude)
 ├── Mandant ── Convention (honoraires, frais, régime, délais de reversement)
 │     └── Dossier ── Debtor (COMPANY | CONSUMER)
 │            ├── Claim (créance : principal, intérêts, frais, titre exécutoire ?)
 │            ├── Document (facture, contrat, titre, courrier envoyé)
 │            ├── Action (relance, appel, courrier, LRE, note) + Reminder planifié
 │            ├── PaymentPlan / Promise / Dispute
 │            └── DossierEvent (journal immuable)
 ├── BankAccount (compte dédié) ── BankTransaction ── Allocation → Claim
 └── Remittance (reversement) ── RemittanceLine ── FeeInvoice (facture d'honoraires)
```

Les montants sont stockés en centimes. L'imputation d'un paiement suit un ordre paramétrable : par défaut, le principal d'abord **[À valider : ordre légal et conventionnel]**.

---

## Stack et socle retenus

Je reprends la stack par défaut du skill `saas-builder`, avec trois écarts justifiés par la sensibilité des données (financières et personnelles, dont celles de consommateurs) et par les attentes d'une profession réglementée :

| Besoin | Choix | Pourquoi |
|---|---|---|
| Application | **Next.js (App Router) + TypeScript**, Tailwind + shadcn/ui | Standard, rapide à développer |
| Base de données | **PostgreSQL + Prisma**, avec **Row Level Security** en défense en profondeur | Isolation forte entre agences |
| Hébergement | **Scaleway (France)**, base Postgres managée et stockage objet chiffré | *Écart :* souveraineté européenne, argument commercial décisif auprès des études |
| Authentification | **Auth.js**, **double authentification (2FA) obligatoire** pour le personnel, SSO plus tard | *Écart :* profession réglementée, données sensibles |
| Portails mandant et débiteur | Même application, espaces séparés. Lien magique et code par SMS pour le débiteur | Pas de compte à créer pour le débiteur |
| Jobs et planification | **pg-boss** (sur Postgres) | Pas de dépendance supplémentaire, hébergement UE |
| Emails | **Brevo** (SMTP et SMS, société française) | *Écart :* un seul fournisseur français pour l'email et le SMS |
| Courrier et recommandé | API d'envoi postal et de lettre recommandée électronique **[À valider : choix du prestataire]** | Mises en demeure probantes |
| Paiement des débiteurs | **Stripe Connect** : chaque agence ou étude a son compte connecté, les fonds arrivent chez elle et **jamais chez Mandato** | Mandato ne détient pas de fonds de tiers |
| Abonnement SaaS | **Stripe Billing** | Socle standard |
| Documents | Génération de PDF (React-PDF), modèles versionnés | Traçabilité des courriers |
| Monitoring | **Sentry (région UE)** et logs structurés | — |

**Socle, dans l'ordre :** multi-tenant (Organization) → authentification, rôles et 2FA → Mandant, Convention, Dossier, Claim → import CSV → scénarios et moteur de relance → portail débiteur et Stripe Connect → rapprochement bancaire → reversements → portail mandant → facturation SaaS.

**Rôles :** `OWNER`, `ADMIN` (associé ou direction), `MANAGER` (responsable qui valide), `AGENT` (gestionnaire), `ACCOUNTANT` (comptable), `VIEWER`. Les accès externes `MANDANT_USER` et `DEBTOR` sont des **types d'accès séparés**, et non des rôles internes.

---

## Modèle de prix **[À valider par des entretiens clients]**

L'agence se rémunère déjà en pourcentage du montant recouvré. Une commission prélevée par Mandato sur ce même montant serait mal perçue. Je recommande donc un **abonnement fondé sur le nombre de dossiers actifs**, plus une **facturation à l'usage** des envois.

| Plan | Cible | Prix indicatif HT/mois | Inclus |
|---|---|---|---|
| Étude | Petite étude ou agence | 149 € | 3 utilisateurs, 500 dossiers actifs, portails |
| Agence | Agence établie | 449 € | 10 utilisateurs, 3 000 dossiers actifs, API |
| Réseau | Multi-sites | Sur devis | Utilisateurs illimités, SSO, multi-entités, accompagnement dédié |

Facturés à l'usage, au coût majoré d'une marge : SMS, courriers, lettres recommandées électroniques et frais de paiement.
Mise en service : reprise des données depuis l'ancien logiciel, facturée au forfait.

---

## Indicateurs de succès

- **Activation** : un premier portefeuille importé et une première relance envoyée dans les 7 jours suivant l'inscription.
- **Valeur** : le montant recouvré via Mandato par client et par mois (indicateur principal), et le taux de paiement en ligne des débiteurs.
- **Efficacité** : le nombre de dossiers traités par gestionnaire et le délai moyen de reversement aux mandants.
- **Rétention** : le churn logo inférieur à 1 % par mois et le revenu net retenu (NRR) supérieur à 110 %.
- **Conformité** : zéro envoi bloquant manqué, c'est-à-dire aucun frais interdit réclamé et aucune lettre R124-4 incomplète.

---

## Questions ouvertes

1. Cible prioritaire pour le lancement : les sociétés de recouvrement (MVP plus simple, amiable seulement) ou les études de commissaires de justice (marché plus fermé, judiciaire attendu) ? **Recommandation : commencer par les sociétés de recouvrement, puis ouvrir le module judiciaire aux études en V2.**
2. Interfaçage avec les logiciels d'étude existants : export simple ou intégration ?
3. Prestataires pour le courrier et la lettre recommandée électronique, et agrégateur bancaire pour la récupération automatique des relevés.
4. Validation juridique : gabarit de la lettre R124-4, ordre d'imputation des paiements, traitement des fonds de tiers des études.
