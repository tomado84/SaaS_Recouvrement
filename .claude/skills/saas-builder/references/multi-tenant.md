# Multi-tenant

## Modèle recommandé : base partagée, colonne `organizationId`

Simple, économique, suffisant jusqu'à des milliers de clients. Passer à un schéma/base par client seulement si un grand compte l'exige contractuellement.

## Règles

- Chaque table métier a `organizationId` non nul + index (souvent composé : `@@index([organizationId, createdAt])`).
- Contraintes d'unicité scoppées : `@@unique([organizationId, reference])`.
- L'org active est résolue côté serveur depuis la session (cookie/URL `/app/[orgSlug]`), puis l'appartenance est vérifiée via `Membership`.

## Helper unique

```ts
// lib/tenant.ts
export async function requireOrg(slug: string) {
  const session = await auth();
  if (!session?.user) throw new Unauthorized();
  const membership = await db.membership.findFirst({
    where: { userId: session.user.id, organization: { slug } },
    include: { organization: true },
  });
  if (!membership) throw new Forbidden();
  return { org: membership.organization, role: membership.role, userId: session.user.id };
}
```

Toutes les requêtes métier passent par `where: { organizationId: org.id, ... }`. Option défense en profondeur : Row Level Security Postgres, ou extension Prisma qui injecte le filtre.

## Test obligatoire

Créer deux orgs A et B avec des données ; un utilisateur de A appelle chaque endpoint de lecture/écriture avec des ids de B → doit obtenir 404/403.
