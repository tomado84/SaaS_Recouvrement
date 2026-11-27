# Authentification & rôles

## Parcours
- Inscription (email + mot de passe ou magic link, + Google en option) → création de l'organisation → onboarding.
- Invitation : email avec jeton à usage unique expirant (7 jours), acceptation crée la `Membership`.
- Reset mot de passe, vérification email, 2FA optionnelle (obligatoire pour l'admin interne).

## Rôles
| Rôle | Droits |
|---|---|
| owner | tout + facturation + suppression org + transfert propriété |
| admin | gestion membres et paramètres, pas la suppression de l'org |
| member | usage du produit |
| viewer (optionnel) | lecture seule |

Implémenter une fonction `can(role, action)` centralisée ; ne jamais disperser des `if role === 'admin'`.

## Sécurité
- Rate limiting sur login, inscription, reset.
- Sessions révocables ; déconnexion de tous les appareils.
- Toujours au moins un owner par org (bloquer le retrait du dernier).
