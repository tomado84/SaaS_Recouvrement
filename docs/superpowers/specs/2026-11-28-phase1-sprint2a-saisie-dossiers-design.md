# Phase 1, sprint 2 (morceau A) — saisie manuelle des dossiers et contrôle de complétude

> Design validé par étapes avec Tomas le 28 novembre 2026. Les choix marqués **[choix Claude]** n'ont pas été discutés : ils sont à relire.
> Suite du sprint 1 (sécurité et équipe). Référence produit : `PRODUCT.md`, `ROADMAP.md` (sprint 2), règles juridiques : `.claude/skills/conformite-recouvrement-fr/SKILL.md`.

## 1. Pourquoi

La phase 1 se termine (jalon M1) quand une agence pilote peut charger son portefeuille réel. Aujourd'hui, aucun écran ne crée de dossier : ils viennent tous du seed. Le sprint 2 est découpé en quatre morceaux, dans cet ordre :

1. **A — saisie manuelle et complétude** (ce document) ;
2. B — conventions versionnées avec PDF signé ;
3. C — import CSV / Excel / texte ;
4. D — recherche globale.

Le morceau A vient en premier parce que l'import (C) appliquera exactement les mêmes règles : identification du débiteur, regroupement des créances, contrôles de composantes, complétude. Tout ce qui est décidé ici doit donc vivre dans des fonctions réutilisables, pas dans les écrans.

## 2. Principe de regroupement (validé, s'applique à tout le sprint 2)

Les mandants transmettent **une ligne par facture**, mais certains envoient créance par créance au fil de l'eau, d'autres débiteur par débiteur. Exemple : un débiteur a un impayé du 01/01/25, relancé par l'agence, puis un second impayé du 08/02/25.

**Règle : un dossier par débiteur et par mandant ; chaque créance garde sa propre horloge.**

- Une nouvelle créance rejoint le dossier **ouvert** du même débiteur chez le même mandant. Le débiteur a un seul interlocuteur et un seul total.
- Le scénario de relance ne repart pas de zéro. Chaque créance garde sa date de prise en charge et la date de la lettre qui l'a présentée au débiteur ; le moteur de relances (sprint 4) enverra un message commun par étape et décidera l'escalade créance par créance (une créance n'entre dans une mise en demeure qu'après son propre délai).
- Une créance ajoutée à un dossier déjà en relance déclenchera une **lettre d'information complémentaire** avec les mentions R124-4 pour cette créance (envoi : phase 2 ; ce morceau pose seulement la donnée « pas encore présentée au débiteur »).
- On ne regroupe **jamais entre deux mandants** (créanciers distincts, chaque lettre identifie le sien).

| Dossier existant du même débiteur chez ce mandant | Décision |
|---|---|
| Aucun dossier ouvert | Nouveau dossier |
| Clôturé (tout statut `CLOSED_*`) | Nouveau dossier |
| Ouvert, mais la convention applicable à la date de prise en charge de la nouvelle créance est différente | Nouveau dossier |
| `TO_JUDICIAL` ou `INSOLVENCY` | Nouveau dossier **+ alerte** (en procédure collective, la créance doit aussi être déclarée) |
| `PROMISED`, `PAYMENT_PLAN` | Rattachement **+ alerte** « renégocier » ; la promesse ou l'échéancier n'est pas modifié |
| `DISPUTED` | Rattachement **+ alerte** |
| `IMPORTED`, `INCOMPLETE`, `READY`, `AMICABLE`, `FORMAL_NOTICE`, `ON_HOLD` | Rattachement |
| La convention du mandant impose « un dossier par facture » | Nouveau dossier (le rythme de contact sera partagé entre ses dossiers au sprint 4) |

**Convention d'une créance** : elle est **déduite**, pas choisie : c'est la convention du mandant valide à la date de prise en charge de la créance et compatible avec le type de débiteur. Si plusieurs conviennent, le gestionnaire choisit (l'import, lui, signalera la ligne comme ambiguë) ; si aucune ne convient, la créance est refusée avec le motif. Le rattachement à un dossier ouvert se fait quand **la convention de ce dossier fait partie des conventions applicables** à la nouvelle créance ; le dossier garde alors sa convention. **[choix Claude]**

**Une saisie peut produire plusieurs dossiers** : la décision se prend facture par facture. Plusieurs factures d'une même saisie qui aboutissent au même endroit forment un seul dossier ; si deux factures relèvent de conventions différentes (ou si la convention impose un dossier par facture), la saisie crée ou complète plusieurs dossiers. Le service renvoie le résultat facture par facture (dossier créé ou complété, alertes), ce que l'import réutilisera tel quel. **[choix Claude]**

Si plusieurs dossiers ouverts sont candidats (cas possible avec l'option « un dossier par facture » ou des données anciennes), le gestionnaire choisit ; par défaut, le plus récent est proposé. **[choix Claude]**

**Identifier le même débiteur**, uniquement parmi les dossiers du même mandant :

1. le **code client du mandant** (identique, après suppression des espaces et mise en majuscules) ;
2. sinon le **SIREN**, pour une entreprise ;
3. pour un particulier, **jamais sur le nom seul** : nom normalisé identique **et** au moins un email, téléphone ou adresse identique → **proposition** que le gestionnaire confirme ou refuse.

Les règles 1 et 2 sont aussi des propositions dans la saisie manuelle (le gestionnaire voit le dossier trouvé et confirme) ; l'import (morceau C) pourra les appliquer automatiquement.

**Doublons** : une même facture (même numéro de facture, même mandant) n'existe qu'une fois, **quel que soit le statut du dossier qui la contient, même clôturé ou retiré** (décision de Tomas : une facture ne peut jamais être confiée à nouveau). En saisie manuelle, elle est refusée avec un lien vers le dossier qui la contient. (La mise à jour d'une facture existante par fichier relève du morceau C.)

## 3. Objectifs

- Un gestionnaire crée un dossier complet (mandant, débiteur, créances ventilées) sans aide, en **mode formulaire** (une page) ou en **mode assistant** (étapes guidées), au choix.
- La règle de regroupement ci-dessus s'applique dès la saisie, avec un écran de confirmation clair.
- Chaque dossier est automatiquement classé **Prêt** ou **Incomplet**, avec la liste des motifs, recalculée à chaque modification.
- Depuis la fiche dossier : ajouter une créance, modifier une créance, modifier le débiteur.
- Le mandant peut recevoir une adresse (exigée par la lettre R124-4) via une modification minimale de ses coordonnées.
- Toute création et modification est inscrite au journal du dossier (auteur, avant, après).

## 4. Non-objectifs (autres morceaux ou phases)

- Import de fichiers (C), versions de convention et PDF signé (B), recherche (D).
- Envoi de lettres, moteur de scénarios, portail débiteur (phases 2 et 3).
- Retrait d'une créance par le mandant, avoirs et paiements directs au mandant : un sprint ultérieur. **[choix Claude]**
- Fusion de deux débiteurs existants.

## 5. Anti-objectifs (échec même si « ça marche »)

- Regrouper automatiquement deux particuliers sur le seul nom.
- Montrer à un gestionnaire, dans les propositions de regroupement, un débiteur ou un dossier d'un **autre mandant** ou d'une autre agence.
- Laisser enregistrer des frais de recouvrement sans titre exécutoire, ou des pénalités / l'indemnité de 40 € pour un consommateur (règles existantes de `src/lib/domain/claims.ts`).
- Deux dossiers ouverts créés en même temps pour le même débiteur et le même mandant parce que deux gestionnaires ont saisi au même moment.
- Deux versions des règles (une pour le formulaire, une pour l'assistant, une future pour l'import).

## 6. Approches considérées pour la saisie

| Approche | Avantages | Limites |
|---|---|---|
| 1. Formulaire unique | Rapide pour qui saisit beaucoup | Dense pour un nouveau gestionnaire |
| 2. Assistant en étapes | Guide pas à pas, idéal pour prendre en main | Plus lent au quotidien |
| 3. Annuaire des débiteurs puis dossiers | Souple à long terme | Double le travail, prépare mal l'import ligne à ligne |

**Choix de Tomas : 1 et 2 ensemble**, pour que les gestionnaires puissent prendre la main avec l'assistant puis passer au formulaire. L'approche 3 est écartée. Conséquence de conception : les deux modes ne sont que deux présentations d'**une même saisie** ; ils envoient les mêmes données à la même action serveur et affichent les mêmes messages d'erreur.

## 7. Ce que voit le gestionnaire

### 7.1 Point d'entrée

Bouton « Nouveau dossier » sur la liste des dossiers → `/app/[org]/dossiers/nouveau`. En haut, un sélecteur **Assistant / Formulaire**. Le dernier choix est mémorisé pour l'utilisateur sur ce navigateur (cookie) ; à la première visite, l'assistant est affiché. **[choix Claude]** Passer d'un mode à l'autre conserve ce qui a déjà été saisi.

### 7.2 Mode assistant (4 étapes)

```
① Mandant        ② Débiteur              ③ Créances               ④ Vérification
─────────        ──────────              ──────────               ──────────────
Mandant ▾        Type : (•) Entreprise    Facture n° [F-2025-014]   Dossier : nouveau
Convention ▾       ( ) Particulier        Libellé   [Abonnement…]    — ou —
(filtrée par     Nom / raison sociale     Exigible le [01/01/2025]   « Rattacher au dossier
 date et type)   SIREN · Code client      Prise en charge [auj.]       DOS-2026-00042 (Amiable) »
                 Emails · Téléphones      Titre exécutoire [ ]
                 Adresse postale          Principal      [1 200,00]  Motifs d'incomplétude
                                          Intérêts       [   35,20]  éventuels
                 ┌ Débiteur déjà connu ┐  Indemnité 40 € [x] (B2B)
                 │ chez ce mandant ?   │  + Ajouter une facture     [Créer le dossier]
                 └ Oui, c'est lui / Non┘
```

- Étape ① : choix du mandant, avec la liste de ses conventions et leurs périodes de validité, pour information. La convention de chaque facture est déduite (§2) et affichée à l'étape ④ ; le gestionnaire ne choisit que si plusieurs conviennent. Si aucune ne convient pour une facture, elle est refusée avec le motif et un lien vers le mandant (une convention est obligatoire en base).
- Étape ② : dès que le code client, le SIREN ou (nom + un contact) est saisi, l'appli cherche le débiteur chez ce mandant et propose la correspondance. « Oui, c'est lui » reprend ses coordonnées (modifiables) ; « Non » crée un nouveau débiteur.
- Étape ③ : une ou plusieurs factures, chacune avec ses lignes ventilées. Les composantes interdites ne sont pas proposées (pénalités et indemnité pour un particulier ; frais de recouvrement sans titre). Pour une entreprise, une case « Indemnité forfaitaire 40 € » ajoute la ligne. **[choix Claude]** Montants saisis en euros au format français (`1 234,56`), stockés en centimes.
- Étape ④ : récapitulatif facture par facture (convention retenue, dossier créé ou rattaché, alertes), motifs d'incomplétude, bouton de création. Chaque étape a « Retour » et « Continuer » ; « Continuer » n'avance que si l'étape est valide.

### 7.3 Mode formulaire

Les mêmes blocs sur une seule page, dans le même ordre (mandant et convention, débiteur, factures), avec la proposition de débiteur connu en ligne et le récapitulatif de regroupement juste au-dessus du bouton « Créer le dossier ». Erreurs affichées sous chaque champ.

### 7.4 Après création

Redirection vers la fiche du dossier créé ou complété, avec un bandeau « Dossier créé » ou « Facture ajoutée au dossier DOS-… ». Si la saisie a touché plusieurs dossiers, le bandeau les liste tous, avec un lien vers chacun. Les alertes de regroupement apparaissent dans le journal et en bandeau sur la fiche.

### 7.5 Fiche dossier

- Bloc **Complétude** : statut Prêt / Incomplet et liste des motifs, chacun avec un lien vers ce qu'il faut corriger.
- **Ajouter une créance** : même saisie que l'étape ③, rattachée à ce dossier (pas de calcul de regroupement, mais contrôle des doublons et de la convention). Impossible sur un dossier clôturé. Si la convention du dossier ne s'applique pas à la date de prise en charge de la nouvelle créance, l'ajout est **refusé** avec un lien « Créer un nouveau dossier » prérempli. **[choix Claude]**
- **Modifier une créance** et **Modifier le débiteur** (voir §9 pour les limites selon le statut).

### 7.6 Mandant

Sur la liste des mandants, « Modifier les coordonnées » : nom, SIREN, email, adresse. Les conventions ne sont pas modifiables ici (morceau B). La création de mandant existante reçoit aussi le champ adresse.

## 8. Contrôle de complétude

Un dossier est **Prêt** quand tout est réuni ; sinon **Incomplet** avec la liste des motifs (codes stables + message en français, comme `orgComplianceIssues`) :

| Domaine | Condition |
|---|---|
| Mandant | Nom et adresse postale complète |
| Convention | Valide à la date de prise en charge de **chaque** créance, et compatible avec le type de débiteur |
| Débiteur | Type, nom, et au moins un moyen de contact : adresse postale complète **ou** email |
| Chaque créance | Numéro de facture, date d'exigibilité, principal > 0, aucune composante interdite, non prescrite (`prescriptionStatus` ≠ `PRESCRIBED`) |
| Dossier | Au moins une créance |

Une créance « bientôt prescrite » (`SOON`, J-90) n'empêche pas Prêt mais apparaît en avertissement. La conformité de l'agence (R124-2) n'entre pas dans ce contrôle : elle bloque déjà les envois et reste affichée en bandeau.

**Quand le statut change automatiquement** : après toute écriture qui touche le dossier (création, ajout ou modification de créance, modification du débiteur, modification de l'adresse du mandant pour ses dossiers), le contrôle est recalculé. Seuls les statuts `IMPORTED`, `INCOMPLETE` et `READY` basculent automatiquement entre eux (événement `STATUS_CHANGED` avec `actorType: SYSTEM`). La transition `READY → INCOMPLETE` est ajoutée à `dossier-status.ts`. Un dossier déjà plus avancé (Amiable, etc.) ne change pas de statut, mais ses motifs s'affichent en avertissement (le moteur de la phase 2 refusera d'envoyer). **[choix Claude]**

Les motifs sont calculés à la lecture ; seul le statut est stocké. **[choix Claude]**

## 9. Modifications et journal

- Avant le statut `AMICABLE` (`IMPORTED`, `INCOMPLETE`, `READY`) : tout est modifiable, et une créance peut être supprimée.
- À partir de `AMICABLE` : coordonnées du débiteur modifiables ; montants d'une créance **diminuables mais pas augmentables** (une hausse est une nouvelle créance) ; pas de suppression de créance. **[choix Claude]**
- Dossier clôturé : lecture seule.
- Le débiteur est partagé entre les dossiers de ce mandant : modifier ses coordonnées vaut pour tous ces dossiers (et l'écran le dit). C'est aussi le cas quand le gestionnaire corrige les coordonnées d'un débiteur reconnu pendant une saisie (« Oui, c'est lui ») : la fiche débiteur est mise à jour, et `DEBTOR_UPDATED` est inscrit au journal de chacun de ses dossiers ouverts. **[choix Claude]**
- **Type et SIREN du débiteur** : modifiables avant `AMICABLE`. Changer le type ne supprime aucune ligne : les composantes devenues interdites (pénalités, indemnité de 40 €) apparaissent comme motifs d'incomplétude à corriger, et la prescription est recalculée. À partir de `AMICABLE`, type et SIREN sont verrouillés (ils changeraient le régime juridique en cours de relance). **[choix Claude]**
- Journal (`DossierEvent`) : `DOSSIER_CREATED`, `CLAIM_ADDED` (avec la raison du rattachement), `CLAIM_UPDATED` et `CLAIM_DELETED` (avant / après), `DEBTOR_UPDATED` (champs avant / après), `ALERT` (alertes de regroupement), `STATUS_CHANGED`. Plus une ligne `audit()` par action, comme les écrans existants.

## 10. Données

Changements de schéma (une migration) :

- **Mandant** : adresse postale structurée.
- **Debtor** : adresse postale structurée (remplace le champ texte `address`, données de démo reprises). **[choix Claude]** Structurée parce que les courriers de la phase 2 passeront par un service postal qui l'exigera : ligne 1, ligne 2 facultative, code postal, ville, pays (FR par défaut).
- **Debtor** rattaché à **un mandant** (`mandantId`) et porteur du **code client du mandant** (`clientRef`, facultatif, unique par mandant une fois normalisé). Le code client est modifiable avec les coordonnées du débiteur. `Dossier.mandantRef` est repris dans `Debtor.clientRef` par la migration puis supprimé. **[choix Claude]** Comme un débiteur n'est rapproché que chez un mandant (ci-dessous), le code client lui appartient naturellement, et il n'y a plus de codes divergents entre ses dossiers.
- **Claim** : `invoiceRef` (numéro de facture, obligatoire), `entrustedAt` (date de prise en charge, par défaut le jour de la saisie), `notifiedAt` (date de la lettre qui l'a présentée au débiteur, vide jusqu'à la phase 2). Unicité garantie **en base** pour (agence, mandant, numéro de facture normalisé), sans condition de statut ; le moyen (colonne dénormalisée, index) est laissé au builder.
- **Convention** : option « un dossier par facture » (booléen, faux par défaut). Pas d'écran pour la régler dans ce morceau (morceau B) ; la règle de regroupement la lit déjà.
- **Référence de dossier** : générée automatiquement, format `DOS-AAAA-NNNNN` par agence (le seed utilise déjà `DOS-2026-0001`), sans doublon même sous saisies simultanées. Le mécanisme (compteur en base ou autre) est laissé au builder.
- Seed de démo mis à jour (adresses structurées, numéros de facture, dates de prise en charge), dans le respect de la garde existante.

Un débiteur n'est rapproché que parmi les dossiers du **même mandant** ; si la même personne est débitrice de deux mandants de l'agence, elle a deux fiches débiteur. **[choix Claude]** Ça évite qu'une correction faite pour un mandant modifie les données d'un autre créancier.

## 11. Où vit la logique

- **Fonctions pures** dans `src/lib/domain/` (testées sans base), réutilisées par l'import :
  - normalisation (code client, SIREN, nom, email, téléphone, numéro de facture) et lecture des montants en euros ;
  - correspondance de débiteur à partir de candidats (règles du §2) ;
  - décision de regroupement à partir des dossiers existants (tableau du §2) ;
  - choix des conventions applicables (date, type de débiteur) ;
  - motifs de complétude (§8).
- **Service serveur** (`src/lib/server/dossiers/`) : recherche des candidats, création ou rattachement dans **une transaction**, verrou empêchant deux créations concurrentes pour le même couple débiteur × mandant, recalcul de complétude, journal.
- **Concurrence** : l'écriture se fait sous un verrou par mandant (les volumes de saisie manuelle le permettent ; l'import le prendra pour un lot). Sous ce verrou, le service recalcule la correspondance et le regroupement. Si le résultat diffère de ce que le gestionnaire a confirmé (par exemple, un collègue vient de créer le dossier de ce débiteur), rien n'est écrit : la saisie revient à l'étape de vérification avec la nouvelle décision, sans rattachement silencieux. Les contraintes d'unicité (code client et SIREN par mandant, facture par mandant) servent de dernier filet. **[choix Claude]** Une seule entrée « enregistrer une saisie de dossier » utilisée par les deux modes, et plus tard par l'import.
- **Actions serveur** minces : `requireOrg` + droit `dossier.write` (création, ajout, modification de créance et de débiteur) ou `mandant.write` (coordonnées du mandant), validation Zod, appel du service. Toujours filtrer par `organizationId` (isolation multi-agence, déjà testée au sprint 0).
- **Écrans** : composants partagés (bloc débiteur, bloc facture, récapitulatif) assemblés en assistant ou en formulaire.

## 12. Tests et vérification

- Tests unitaires des fonctions pures : chaque ligne du tableau de regroupement, chaque règle de correspondance (dont « nom seul ⇒ aucune proposition »), chaque motif de complétude, la lecture des montants (`1 234,56`, `1234.56`, valeurs invalides).
- Tests en base du service : création, rattachement, doublon refusé, isolation entre agences **et entre mandants**, saisies concurrentes (un seul dossier ouvert), bascules Prêt / Incomplet, journal.
- Vérification au navigateur par la session principale : un dossier créé dans chaque mode, un rattachement avec alerte, une correction qui fait passer Incomplet → Prêt.

## 13. Points à faire valider par un avocat (signalés, hors code)

- Lettre d'information complémentaire pour une créance ajoutée à un dossier en cours (contenu R124-4 par créance).
- Imputation d'un paiement entre plusieurs créances d'un même dossier (choix du débiteur, art. 1342-10 C. civ.) — phase 3.

## 14. Laissé au builder

Découpage en composants, mécanisme de numérotation et d'unicité, forme exacte du verrou de concurrence, format du cookie de mode, détails de mise en page dans le style des écrans existants (Tailwind, formulaires serveur, `useActionState`).
