---
name: scoring-risque-debiteur
description: Scoring du risque de non-paiement et priorisation des débiteurs — variables comportementales et financières, données entreprises (SIREN, Pappers, INSEE, BODACC), score par règles puis par machine learning, file de travail priorisée, explicabilité et contraintes RGPD. Utilise ce skill dès que l'utilisateur veut évaluer un débiteur, prédire un retard, prioriser les relances ou les appels, ou enrichir une fiche client avec des données d'entreprise.
---

# Scoring du risque débiteur

## Étape 1 — score par règles (MVP, explicable)

Score de 0 (risque faible) à 100 (risque élevé), somme pondérée plafonnée :

| Signal | Points |
|---|---|
| Retard moyen historique > 30 j | +25 |
| ≥ 2 promesses non tenues (12 mois) | +20 |
| Encours > 3× panier moyen | +10 |
| Facture la plus ancienne > 90 j | +20 |
| Procédure collective au BODACC | +40 |
| Entreprise créée il y a < 1 an | +10 |
| Aucun retard sur 12 mois | −20 |
| Paie toujours sous 7 jours après relance 1 | −10 |

Stocker les points **par raison** pour afficher « Pourquoi ce score ? ».

## Étape 2 — enrichissement entreprise (B2B)
- API Recherche d'entreprises (data.gouv) / INSEE Sirene : statut actif, date de création, effectif, code NAF.
- BODACC : procédures collectives (redressement, liquidation) → alerte immédiate + arrêt des relances classiques (déclaration de créance auprès du mandataire dans les délais légaux).
- Pappers ou autre : comptes annuels si publiés.
- Mettre en cache, rafraîchir mensuellement, surveiller les événements BODACC des débiteurs actifs.

## Étape 3 — modèle ML (quand ≥ quelques milliers de factures soldées)
- Cible : `payé avec > 30 j de retard` (ou probabilité de paiement sous N jours).
- Features : historique du débiteur, montant, secteur, ancienneté, jour d'émission, canal ayant déclenché les paiements passés.
- Modèle : gradient boosting (LightGBM) + SHAP pour l'explication ; calibration des probabilités.
- Validation temporelle (entraîner sur le passé, tester sur le futur), suivi de la dérive.
- Modèle par organisation si volume suffisant, sinon modèle global sur données agrégées **avec accord contractuel** des clients.

## Utilisation dans le produit
- File de travail : trier par `montant_du × probabilité_de_retard` (valeur à risque), pas seulement par ancienneté.
- Adapter le scénario : risque élevé → scénario plus rapide, appel humain plus tôt.
- Recommandations à l'octroi : acompte, plafond d'encours, paiement à la commande.

## Garde-fous
- Débiteurs personnes physiques : pas de décision automatisée produisant seule un effet juridique (art. 22 RGPD) ; le score est une aide, une personne décide.
- Pas de variable sensible ou discriminante (origine, santé, etc.), pas de mutualisation des comportements de paiement entre clients sans base légale et analyse d'impact.
- Toujours afficher les raisons du score.
