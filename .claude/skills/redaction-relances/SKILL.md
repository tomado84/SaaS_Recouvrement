---
name: redaction-relances
description: Rédaction de messages de relance d'impayés en français — emails, SMS, courriers, scripts d'appel et mises en demeure, du ton courtois au ton ferme, avec variables, mentions légales et variantes A/B. Utilise ce skill dès que l'utilisateur veut écrire ou améliorer un modèle de relance, un email de rappel de facture, un SMS de recouvrement, une lettre de mise en demeure ou un script téléphonique.
---

# Rédaction des relances

## Principes
- Court, clair, une seule action demandée : **payer** (ou signaler un problème).
- Le créancier est clairement identifié ; référence et montant de la facture visibles dès l'objet.
- Gradation : courtois → ferme → formel. Jamais d'agressivité, de menace infondée ou d'humiliation.
- Toujours : lien de paiement, coordonnées pour contester, pièce jointe facture.
- B2C : pas de mention de frais de recouvrement, pas d'allusion au judiciaire avant la mise en demeure.

## Variables disponibles
`{debiteur.nom}` `{contact.prenom}` `{facture.numero}` `{facture.montant}` `{facture.reste_du}` `{facture.echeance}` `{jours_retard}` `{lien_paiement}` `{lien_litige}` `{creancier.nom}` `{creancier.signataire}` `{creancier.telephone}` `{penalites}` `{indemnite_forfaitaire}`

## Modèles

### Étape 0 — avant échéance (email)
**Objet :** Facture {facture.numero} — échéance le {facture.echeance}

Bonjour {contact.prenom},

Petit rappel : la facture {facture.numero} d'un montant de {facture.montant} arrive à échéance le {facture.echeance}.
Vous pouvez la régler en ligne en quelques clics : {lien_paiement}

Si le règlement est déjà en cours, merci de ne pas tenir compte de ce message.

Bien cordialement,
{creancier.signataire} — {creancier.nom}

### Étape 1 — relance aimable (email)
**Objet :** Facture {facture.numero} en attente de règlement

Bonjour {contact.prenom},

Sauf erreur de notre part, la facture {facture.numero} ({facture.reste_du}), échue le {facture.echeance}, n'a pas encore été réglée.
Lien de paiement : {lien_paiement}
Un souci avec cette facture ? Dites-le-nous ici : {lien_litige}

Merci d'avance,
{creancier.signataire}

### Étape 2 — relance ferme (email, B2B)
**Objet :** 2e relance — facture {facture.numero} échue depuis {jours_retard} jours

Bonjour,

Malgré notre précédent rappel, la facture {facture.numero} d'un montant de {facture.reste_du} reste impayée depuis le {facture.echeance}.
Nous vous rappelons que, conformément à nos conditions générales et à l'article L441-10 du Code de commerce, tout retard entraîne des pénalités ainsi qu'une indemnité forfaitaire pour frais de recouvrement de 40 €.
Merci de procéder au règlement sous 7 jours : {lien_paiement}

{creancier.signataire}

### SMS (≤ 160 caractères)
`{creancier.nom} : facture {facture.numero} de {facture.reste_du} en attente depuis le {facture.echeance}. Payer : {lien_paiement}`

### Script d'appel
1. Se présenter, vérifier l'interlocuteur.
2. « J'appelle au sujet de la facture {facture.numero} de {facture.reste_du}, échue le {facture.echeance}. Avez-vous bien reçu cette facture ? »
3. Écouter : litige ? problème de trésorerie ? oubli ?
4. Obtenir un engagement **daté et chiffré** → enregistrer une promesse de paiement.
5. Récapituler et confirmer par email.

### Mise en demeure (courrier recommandé — validation humaine obligatoire)
Structure : en-tête créancier / destinataire · « Objet : Mise en demeure de payer » · rappel des factures (numéro, date, échéance, montant) · relances restées sans effet · **« Nous vous mettons en demeure de régler la somme de X € sous 8 jours à compter de la réception de la présente »** · intérêts et (B2B) indemnité forfaitaire · à défaut, engagement d'une procédure judiciaire · signature.
→ Rappeler à l'utilisateur de faire valider ce modèle par un juriste.

## Variantes A/B
Tester une variable à la fois : objet (montant vs numéro), heure d'envoi, présence du SMS, formulation du CTA. Mesurer : taux de paiement sous 7 jours et délai moyen de paiement, pas le taux d'ouverture.
