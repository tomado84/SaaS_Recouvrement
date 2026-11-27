---
name: conformite-recouvrement-fr
description: Règles juridiques françaises et RGPD applicables au recouvrement de créances — délais de paiement, pénalités de retard, indemnité forfaitaire de 40 €, prescription, mise en demeure, injonction de payer, recouvrement pour compte de tiers, protection des consommateurs. Utilise ce skill dès qu'une fonctionnalité contacte un débiteur, calcule des pénalités, génère une mise en demeure, stocke des données de débiteurs, ou quand l'utilisateur pose une question juridique sur le recouvrement en France.
---

# Conformité du recouvrement (France)

> Ce skill donne des repères pour concevoir le produit. Il ne remplace pas un avocat : signaler à l'utilisateur de faire valider les modèles de courriers et les CGU par un professionnel du droit, et de vérifier les textes en vigueur (Légifrance) avant mise en production.

## 1. Premier critère : B2B ou B2C ?

Toujours déterminer `debtor.type` avant d'appliquer une règle.

| Sujet | B2B (professionnel) | B2C (consommateur) |
|---|---|---|
| Prescription | 5 ans (art. L110-4 C. com.) | 2 ans pour un professionnel agissant contre un consommateur (art. L218-2 C. conso.) |
| Pénalités de retard | Obligatoires, taux mentionné sur la facture | Intérêts au taux légal après mise en demeure, sauf clause contractuelle |
| Indemnité forfaitaire 40 € | Oui, de plein droit (art. L441-10 et D441-5 C. com.) | **Non** |
| Frais de recouvrement facturés au débiteur | Au-delà de 40 € sur justificatifs | **Interdit** sans titre exécutoire (art. L111-8 CPCE) |
| Pratiques | Loyauté | Interdiction des pratiques commerciales agressives (art. L121-6 s. C. conso.) |

## 2. B2B — délais et pénalités (Code de commerce)

- Délai par défaut : 30 jours après réception des marchandises ou exécution de la prestation.
- Délai convenu maximum : 60 jours à compter de la date d'émission de la facture, ou 45 jours fin de mois si prévu au contrat (art. L441-10).
- Pénalités de retard : par défaut taux de la BCE + 10 points ; le taux convenu ne peut être inférieur à 3 fois le taux d'intérêt légal. Elles courent **sans rappel** dès le lendemain de l'échéance.
- Indemnité forfaitaire pour frais de recouvrement : 40 € **par facture** en retard.
- Mentions obligatoires sur la facture : date d'échéance, taux des pénalités, indemnité forfaitaire de 40 €, conditions d'escompte.

Implémentation : stocker le taux en vigueur **par semestre** dans une table versionnée (`RateTable`) ; ne jamais le coder en dur. Calcul :
`pénalités = amountDue × taux_annuel × joursRetard / 365` (en centimes, arrondi au centime).

## 3. B2C

- Ton neutre et factuel ; pas de menace infondée, pas de fausse apparence d'acte judiciaire, pas de pression excessive (fréquence, horaires).
- Pas de communication de la dette à des tiers (employeur, voisins, famille).
- Pas d'ajout de frais de recouvrement au montant réclamé.
- Respecter les fréquences et des horaires raisonnables (par défaut produit : lun–ven 9h–19h, sam 9h–12h, jamais dimanche/fériés ; max 1 contact/canal/semaine en amiable).

## 4. Recouvrement pour compte d'autrui

Si le SaaS (ou ses clients) recouvre **pour le compte d'un tiers** (agence, cabinet), les articles R124-1 à R124-7 du Code des procédures civiles d'exécution s'appliquent notamment :
- Convention écrite avec le créancier, assurance responsabilité civile professionnelle, compte bancaire dédié aux fonds encaissés, déclaration préalable auprès du procureur de la République.
- Lettre au débiteur avec mentions obligatoires (identité de la société de recouvrement, du créancier, fondement et montant de la créance en distinguant principal, intérêts et autres sommes, indication qu'il doit payer, et rappel que les frais de recouvrement restent à la charge du créancier sauf exceptions légales).

**Choix produit structurant** : un SaaS qui fournit un outil au créancier pour relancer *ses propres* débiteurs (envoi au nom du créancier) n'est en principe pas dans ce régime ; un service qui encaisse ou agit au nom de tiers l'est. Le signaler à l'utilisateur pour validation juridique.

## 5. Mise en demeure

- Écrite, claire : créance, montant, délai pour payer (ex. 8 jours), conséquences en cas d'absence de paiement.
- Envoi recommandé avec AR (ou lettre recommandée électronique qualifiée — art. L100 CPCE) pour la preuve.
- Point de départ des intérêts moratoires (B2C) ; préalable utile à l'injonction de payer.

## 6. Suites judiciaires (à proposer, pas à automatiser sans humain)

- **Procédure simplifiée de recouvrement des petites créances** : via commissaire de justice, créances ≤ 5 000 €, nécessite l'accord du débiteur (art. L125-1 CPCE).
- **Injonction de payer** : requête au tribunal compétent (art. 1405 s. CPC) ; le débiteur peut faire opposition.
- Toujours une validation humaine avant de passer en contentieux.

## 7. RGPD

- Base légale : intérêt légitime / exécution du contrat du créancier. Le client du SaaS est **responsable de traitement**, le SaaS est **sous-traitant** → DPA obligatoire (art. 28 RGPD).
- Minimisation : ne collecter que ce qui sert au recouvrement.
- Durées : pendant le recouvrement puis archivage intermédiaire jusqu'à la prescription ; purge ensuite.
- Pas de « liste noire » partagée entre clients du SaaS (fichier de mauvais payeurs mutualisé = traitement à fort risque, nécessite une analyse d'impact et vigilance CNIL).
- Le scoring automatisé ne doit pas produire seul une décision ayant un effet juridique sur une personne physique (art. 22 RGPD) : garder une intervention humaine.
- Droits des personnes (accès, rectification, opposition limitée) : prévoir un circuit de traitement.

## Checklist avant toute fonctionnalité touchant un débiteur

- [ ] Le type B2B/B2C est connu et la règle est branchée dessus
- [ ] Aucun frais illégal ajouté en B2C
- [ ] Taux et montants issus d'une table versionnée, pas codés en dur
- [ ] Horaires et fréquences de contact respectés
- [ ] Litige ou paiement → arrêt immédiat des relances
- [ ] Message identifiant clairement le créancier
- [ ] Données minimisées, durée de conservation définie
- [ ] Action judiciaire = validation humaine
