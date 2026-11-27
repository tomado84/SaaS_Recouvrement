# Checklist de lancement

## Produit
- [ ] Parcours inscription → valeur en moins de 5 minutes
- [ ] États vides, erreurs et chargements soignés
- [ ] Emails transactionnels testés (SPF, DKIM, DMARC configurés)

## Technique
- [ ] Domaine + HTTPS, redirections www
- [ ] Variables d'env de prod vérifiées, clés Stripe live
- [ ] Webhooks Stripe live configurés
- [ ] Sauvegardes BDD + restauration testée
- [ ] Sentry + alertes, page de statut
- [ ] En-têtes de sécurité (CSP, HSTS), rate limiting

## Légal
- [ ] Mentions légales, CGU/CGV, confidentialité, DPA
- [ ] Registre des traitements, liste des sous-traitants

## Commercial
- [ ] Landing page : promesse, preuve, tarifs, CTA
- [ ] Page tarifs claire, FAQ
- [ ] Analytics (Plausible/PostHog), suivi des conversions
- [ ] SEO de base : titres, meta, sitemap, Open Graph
- [ ] Support : email ou chat, base de connaissance minimale
