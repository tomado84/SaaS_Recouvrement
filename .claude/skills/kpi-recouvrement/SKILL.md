---
name: kpi-recouvrement
description: Indicateurs et tableaux de bord du recouvrement et du credit management — DSO (méthodes simple et par épuisement), balance âgée, CEI, taux de recouvrement, délai moyen de paiement, efficacité par canal et par étape, prévision d'encaissements — avec formules, requêtes SQL et maquettes de dashboard. Utilise ce skill dès que l'utilisateur veut calculer, afficher ou expliquer un KPI de recouvrement, construire un dashboard poste client ou un reporting de trésorerie.
---

# KPI du recouvrement

Montants en centimes, périodes en jours calendaires, fuseau de l'organisation.

## Formules

| KPI | Formule | Lecture |
|---|---|---|
| DSO simple | `encours clients / CA TTC de la période × nb jours` | Délai moyen d'encaissement ; plus bas = mieux |
| DSO par épuisement | On retranche le CA TTC mois par mois (du plus récent au plus ancien) jusqu'à épuiser l'encours ; somme des jours des mois épuisés + fraction du dernier | Plus précis si le CA est saisonnier |
| Balance âgée | Encours ventilé : non échu, 1–30, 31–60, 61–90, 91–180, > 180 j | Concentration du risque |
| % encours échu | `encours échu / encours total` | Santé du portefeuille |
| CEI (efficacité) | `(encours début + facturé période − encours fin) / (encours début + facturé période − encours non échu fin) × 100` | Proche de 100 % = excellent |
| Délai moyen de paiement (DMP) | moyenne pondérée par montant de `paidAt − issueDate` | Comportement réel |
| Retard moyen | moyenne pondérée de `max(0, paidAt − dueDate)` | — |
| Taux de recouvrement par étape | factures payées sous 7 j après l'étape N / factures ayant reçu l'étape N | Efficacité du scénario |
| Taux de promesses tenues | promesses tenues / promesses | Fiabilité débiteurs |
| Montant recouvré grâce à l'outil | paiements reçus après au moins une relance | Argument ROI pour le client |

## SQL — balance âgée (Postgres)
```sql
SELECT d.name,
  SUM(CASE WHEN i.due_date >= CURRENT_DATE THEN i.amount_total - i.amount_paid ELSE 0 END) AS non_echu,
  SUM(CASE WHEN CURRENT_DATE - i.due_date BETWEEN 1  AND 30  THEN i.amount_total - i.amount_paid ELSE 0 END) AS j1_30,
  SUM(CASE WHEN CURRENT_DATE - i.due_date BETWEEN 31 AND 60  THEN i.amount_total - i.amount_paid ELSE 0 END) AS j31_60,
  SUM(CASE WHEN CURRENT_DATE - i.due_date BETWEEN 61 AND 90  THEN i.amount_total - i.amount_paid ELSE 0 END) AS j61_90,
  SUM(CASE WHEN CURRENT_DATE - i.due_date BETWEEN 91 AND 180 THEN i.amount_total - i.amount_paid ELSE 0 END) AS j91_180,
  SUM(CASE WHEN CURRENT_DATE - i.due_date > 180 THEN i.amount_total - i.amount_paid ELSE 0 END) AS plus_180
FROM invoice i JOIN debtor d ON d.id = i.debtor_id
WHERE i.organization_id = $1 AND i.amount_total > i.amount_paid AND i.status NOT IN ('CANCELLED','WRITTEN_OFF')
GROUP BY d.name ORDER BY SUM(i.amount_total - i.amount_paid) DESC;
```

## Prévision d'encaissements
Pour chaque facture ouverte : date prévue = `dueDate + retard moyen du débiteur` (ou date de promesse si existante), pondérée par la probabilité de paiement (skill `scoring-risque-debiteur`). Agréger par semaine sur 13 semaines.

## Dashboard type
1. Ligne de chiffres clés : encours total, % échu, DSO, recouvré ce mois, promesses à échéance cette semaine.
2. Balance âgée en barres empilées.
3. Évolution du DSO sur 12 mois.
4. Top 10 débiteurs par encours échu (avec score de risque).
5. Efficacité par étape de scénario.
6. Prévision d'encaissements sur 13 semaines.

Pour la réalisation visuelle des graphiques, utiliser le skill `dataviz` s'il est disponible.

## Pièges
- Exclure avoirs, factures annulées et litiges des taux d'efficacité (ou les afficher à part).
- DSO à calculer TTC contre TTC.
- Toujours afficher la période et la date de dernière synchronisation comptable.
