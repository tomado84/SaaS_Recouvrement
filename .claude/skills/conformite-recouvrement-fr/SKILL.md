---
name: conformite-recouvrement-fr
description: Règles juridiques françaises et RGPD applicables au recouvrement pour compte de tiers par des sociétés de recouvrement (R124-1 à R124-7 CPCE) et des commissaires de justice — convention avec le mandant, compte dédié, lettre au débiteur, interdiction des frais à la charge du débiteur, protection des consommateurs, prescription et interruption, mise en demeure, reversement des fonds, RGPD en chaîne de sous-traitance. Utilise ce skill dès qu'une fonctionnalité contacte un débiteur, crée une créance ou des frais, génère un courrier, encaisse ou reverse des fonds, stocke des données de débiteurs, ou quand l'utilisateur pose une question juridique sur le recouvrement en France.
---

# Conformité du recouvrement pour compte de tiers (France)

> Repères de conception, pas un avis juridique. Les références citées sont à **revérifier sur Légifrance** et les gabarits de courriers, CGU et DPA à **faire valider par un avocat** avant production. Le signaler à l'utilisateur quand une fonctionnalité en dépend.

Contexte produit : nos clients sont des **mandataires** (sociétés de recouvrement au lancement, études de commissaires de justice en V2). Voir `recouvrement-domain`.

## 1. Sociétés de recouvrement amiable — R124-1 à R124-7 CPCE

Les obligations pèsent sur **notre client** ; le produit doit les rendre faciles à respecter et difficiles à oublier.

### Conditions d'exercice (paramétrage de l'organisation)
| Obligation | Implémentation |
|---|---|
| Assurance responsabilité civile professionnelle | Champs assureur, n° de police, échéance ; alerte avant expiration |
| Compte bancaire **exclusivement affecté** à la réception des fonds encaissés pour les créanciers | `BankAccount.isDedicated = true` obligatoire ; les liens de paiement n'encaissent que sur ce compte |
| Déclaration écrite préalable au procureur de la République du lieu du siège | Champ date + pièce justificative |

Tant que ces trois éléments ne sont pas renseignés, **aucun envoi au débiteur** n'est possible (blocage avec message explicatif).

### Convention écrite avec le mandant
Doit notamment préciser : le fondement et le montant des sommes dues (avec indication distincte des composantes), les conditions et modalités de la garantie donnée au créancier contre la non-représentation des fonds, la rémunération de l'agence et les conditions de reversement des fonds encaissés.
→ `Convention` : champs obligatoires + PDF signé ; pas de dossier `READY` sans convention valide à la date.

### Lettre au débiteur (art. R124-4)
La première lettre doit comporter :
1. Nom ou dénomination de l'agence, adresse, et indication qu'elle exerce une activité de **recouvrement amiable** ;
2. Nom ou dénomination du **créancier** et son adresse ;
3. Le **fondement et le montant** de la somme due en principal, intérêts et autres accessoires, **en distinguant** les différents éléments, à l'exclusion des frais restant à la charge du créancier (art. L111-8) ;
4. L'indication d'avoir à **payer** la somme due et les **modalités de paiement** ;
5. La **reproduction des alinéas 3 et 4 de l'article L111-8** CPCE (frais de recouvrement à la charge du créancier).

→ Gabarit **verrouillé** : ces blocs ne sont pas modifiables par l'utilisateur ; le reste (ton, mise en page, logo) l'est. Contrôle automatique avant envoi : chaque variable requise est non vide. Le texte exact de L111-8 est stocké dans une table versionnée et mis à jour si la loi change.

### Paiement et reversement
- **Quittance** au débiteur pour tout paiement (art. R124-5) → générée automatiquement, envoyée par email ou disponible sur le portail.
- Information du créancier et **reversement** des fonds dans le délai convenu ; à défaut de stipulation, un délai légal s'applique (art. R124-6/R124-7 — **[À vérifier : délai exact]**). → alerte sur tout encaissement non reversé à l'approche du délai.
- Séparation stricte fonds de tiers / fonds propres : les honoraires ne quittent le compte dédié que via un reversement calculé et tracé.

## 2. Frais de recouvrement : jamais à la charge du débiteur sans titre

Art. L111-8 CPCE : sauf s'ils concernent un acte dont l'accomplissement est prescrit par la loi, les frais de recouvrement entrepris **sans titre exécutoire** restent à la charge du créancier. Toute stipulation contraire est réputée non écrite.

Exception B2B : l'**indemnité forfaitaire de 40 €** par facture (art. L441-10 et D441-5 C. com.) et les pénalités de retard B2B sont dues de plein droit **au créancier** et peuvent figurer dans la créance — **pas des « frais de dossier » de l'agence**.

→ Règle moteur : `ClaimComponent` autorisés selon `debtor.type` et `claim.hasEnforceableTitle` ; tout composant « frais de recouvrement / frais de dossier » est **refusé** à la création si pas de titre. Les honoraires de l'agence sont facturés **au mandant**, jamais ajoutés au solde du débiteur.

## 3. Débiteurs consommateurs (B2C)

- Pratiques commerciales agressives interdites (art. L121-6 s. C. conso.) : pas de sollicitations répétées et insistantes, pas de menace, pas d'apparence trompeuse d'acte judiciaire ou officiel (ex. mise en page imitant un acte de commissaire de justice, termes « huissier », « saisie imminente » sans fondement).
- Pas de communication de la dette à des tiers (employeur, famille, voisins) ; message vocal et SMS sans détail de la dette si le destinataire n'est pas certain.
- Paramètres par défaut du produit (modifiables seulement vers plus restrictif) : contacts lun–ven 9h–19h et sam 9h–12h, jamais dimanche ni jours fériés ; au plus 1 contact par canal et par semaine, 3 tous canaux confondus.
- Intérêts : au taux légal à compter de la mise en demeure, sauf clause du contrat initial.
- Surendettement : si le débiteur signale un dossier de surendettement recevable, suspendre les actions et alerter le mandant.

## 4. Prescription et interruption

| Débiteur | Délai | Texte |
|---|---|---|
| Consommateur (action d'un professionnel) | 2 ans | art. L218-2 C. conso. |
| Professionnel (B2B commercial) | 5 ans | art. L110-4 C. com. |
| Titre exécutoire | 10 ans en principe | art. L111-4 CPCE |

- **Interrompent** la prescription : la **reconnaissance** du débiteur (paiement partiel, échéancier accepté et signé, reconnaissance écrite — art. 2240 C. civ.), une demande en justice, un acte d'exécution forcée.
- **N'interrompt pas** : une simple **mise en demeure** ou une lettre de relance.
- → `Claim.lastInterruptionAt` mis à jour automatiquement sur paiement partiel ou échéancier signé ; alerte à J-90 de la prescription ; **blocage des relances** sur créance prescrite (relancer une dette prescrite en laissant croire qu'elle est exigible est risqué, surtout en B2C).

## 5. Mise en demeure et suites

- Écrite, claire : créance, montant ventilé, délai (ex. 8 jours), conséquences. Envoi recommandé avec AR ou lettre recommandée électronique (art. L100 CPCE) pour la preuve.
- Validation humaine obligatoire avant envoi.
- Une société de recouvrement **ne peut pas** délivrer d'actes judiciaires ni engager d'exécution forcée : passage au judiciaire = transmission au mandant ou à un commissaire de justice / avocat.

## 6. Commissaires de justice (V2)

Points à intégrer lors de l'ouverture aux études **[À valider avec la profession]** :
- Distinguer **recouvrement amiable** et **actes tarifés** (tarifs réglementés du Code de commerce) ; la rémunération de l'amiable obéit à ses propres règles.
- **Fonds de tiers** : maniement et dépôt selon les règles de la profession (comptabilité spéciale, compte de dépôt dédié), contrôles de la chambre → comptabilité des fonds par mandant irréprochable, exports pour l'inspection.
- Procédure simplifiée de recouvrement des petites créances (≤ 5 000 €, accord du débiteur, art. L125-1 CPCE) et saisie des rémunérations (confiée aux commissaires de justice depuis le 1er juillet 2025) → workflows de suivi.
- Ne pas générer d'actes : ils restent dans le logiciel d'étude ; interfaçage par export.

## 7. RGPD — chaîne de sous-traitance

| Acteur | Qualité |
|---|---|
| Mandant | Responsable de traitement |
| Agence / étude | Sous-traitant du mandant (DPA dans la convention) |
| Notre SaaS | Sous-traitant ultérieur de l'agence (DPA dans nos CGV) |
| Brevo, Stripe, Scaleway, Sentry… | Sous-traitants ultérieurs listés publiquement |

- Minimisation : seulement les données utiles au recouvrement (pas de date de naissance sauf homonymie, pas de données sensibles dans les notes → avertissement à la saisie).
- Conservation : durée du recouvrement, puis archivage intermédiaire jusqu'à prescription des actions (y compris responsabilité vis-à-vis du mandant), puis **anonymisation/purge automatique** paramétrée par convention.
- **Aucun fichier de débiteurs partagé entre organisations**, aucun enrichissement d'un tenant par les données d'un autre.
- Scoring : aide à la décision, jamais décision automatisée produisant seule un effet juridique (art. 22 RGPD).
- Journal d'accès aux dossiers ; export des données d'un débiteur sur demande du mandant ; information des personnes (mention dans la première lettre ou le portail).
- Hébergement en France/UE, chiffrement au repos des IBAN et pièces.

## Checklist avant toute fonctionnalité touchant un débiteur ou des fonds

- [ ] Organisation conforme (RC pro, compte dédié, déclaration) sinon blocage
- [ ] Convention valide et complète pour le mandant
- [ ] Type B2B/B2C connu, règles branchées dessus
- [ ] Aucun frais de recouvrement à la charge du débiteur sans titre
- [ ] Mentions R124-4 présentes et non modifiables dans la première lettre
- [ ] Créance non prescrite ; actes interruptifs enregistrés
- [ ] Horaires et fréquences respectés ; arrêt immédiat sur paiement, litige, retrait, procédure collective, surendettement
- [ ] Créancier clairement identifié, aucune apparence d'acte judiciaire
- [ ] Encaissement sur compte dédié, quittance émise, reversement tracé
- [ ] Mise en demeure et passage au judiciaire : validation humaine
- [ ] Données minimisées, durée de conservation définie, accès journalisé
