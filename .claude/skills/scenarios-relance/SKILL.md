---
name: scenarios-relance
description: Conception et implémentation de scénarios (workflows) de relance automatisés multicanal — étapes J-x/J+x, canaux email/SMS/courrier/appel, conditions, pauses, escalade, moteur d'exécution et planification. Utilise ce skill dès que l'utilisateur veut créer, modifier ou coder des relances automatiques, une séquence de dunning, un moteur de workflow de recouvrement, ou des règles d'escalade.
---

# Scénarios de relance

S'appuie sur `recouvrement-domain` (statuts) et `conformite-recouvrement-fr` (règles B2B/B2C).

## Scénarios par défaut

### B2B standard
| Étape | Quand | Canal | Ton |
|---|---|---|---|
| 0 | J-5 | Email | Rappel courtois d'échéance |
| 1 | J+3 | Email | Relance aimable + lien de paiement |
| 2 | J+10 | Email + SMS | Relance ferme, rappel pénalités et 40 € |
| 3 | J+20 | Tâche appel | Appel par un humain |
| 4 | J+30 | Courrier recommandé | Mise en demeure (validation humaine) |
| 5 | J+45 | Tâche | Décision : précontentieux / injonction / échéancier |

### B2C
Même structure, ton plus doux, pas de mention de frais, espacement ≥ 7 jours, respect des horaires.

### Grand compte / client stratégique
Moins d'automatisation : J+5 email, J+15 tâche account manager, escalade manuelle.

## Modèle

```ts
type Scenario = {
  id: string; organizationId: string; name: string;
  appliesTo: { debtorType?: "COMPANY" | "CONSUMER"; minAmount?: number; tags?: string[] };
  steps: Step[];
};
type Step = {
  order: number;
  offsetDays: number;            // relatif à dueDate (négatif = avant)
  channel: "email" | "sms" | "letter" | "registered_letter" | "call_task" | "manual_task";
  templateId?: string;
  requiresApproval?: boolean;    // obligatoire pour mise en demeure / contentieux
  conditions?: { minAmountDue?: number; skipIfPartiallyPaid?: boolean };
};
```

## Moteur d'exécution

1. **Planification** : à l'émission de la facture (ou à l'assignation du scénario), créer les `Reminder` prévus avec `scheduledAt`.
2. **Job périodique** (toutes les 15 min) : prendre les `Reminder` dus ; pour chacun, **revérifier juste avant l'envoi** :
   - facture non payée (`amountDue > 0`), non annulée
   - pas de litige ouvert, pas de promesse en cours, pas d'échéancier respecté
   - fenêtre horaire autorisée (fuseau du débiteur) sinon décaler
   - plafond de fréquence non dépassé
   - si `requiresApproval` → créer une tâche d'approbation au lieu d'envoyer
3. **Envoi** idempotent (clé `reminderId`), statut `SENT | FAILED | SKIPPED(reason)`.
4. **Événements entrants** (paiement, litige, promesse, réponse email, bounce) → recalcul : annuler/décaler les relances futures.
5. **Regroupement** : si un débiteur a plusieurs factures à la même étape le même jour, envoyer **un seul** message récapitulatif.

## Bonnes pratiques

- Toujours inclure un lien de paiement en ligne et un moyen simple de signaler un litige.
- Journaliser chaque décision du moteur (envoyé / ignoré + raison) — indispensable pour le support et la preuve.
- Permettre la simulation : « que se passerait-il pour cette facture ? » (aperçu de la timeline).
- Tests : facture payée entre planification et envoi, litige ouvert, promesse non tenue, week-end/férié, fuseaux horaires, regroupement multi-factures.
