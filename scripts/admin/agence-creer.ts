/**
 * Création d'une agence et invitation de son propriétaire.
 *
 *   npm run agence:creer -- --nom "Recouvrement Martin SAS" --slug martin --email dirigeant@exemple.fr
 *   npm run agence:creer -- --slug martin --renvoyer [--email autre@exemple.fr]
 *   Option : --env .env.preprod (sinon .env)
 *
 * Sans BREVO_API_KEY, l'email est affiché dans la console ; le lien est toujours affiché.
 */
import { z } from "zod";
import { AdminError, describeTarget, loadEnv, parseArgs, requireString, run } from "./_shared";

const SLUG_RE = /^[a-z0-9-]{3,40}$/;

run(async () => {
  const argv = process.argv.slice(2);
  const envFile = loadEnv(argv);
  const args = parseArgs(argv);
  // Cible affichée avant toute écriture, pour vérifier qu'on vise le bon environnement.
  for (const line of describeTarget(envFile)) console.log(line);

  // Imports après loadEnv : le client Prisma lit DATABASE_URL au chargement.
  const { db } = await import("../../src/lib/server/db");
  const { createInvitation } = await import("../../src/lib/server/auth/invitations");
  const { normalizeEmail } = await import("../../src/lib/domain/auth-rules");
  const { sha256 } = await import("../../src/lib/server/crypto");

  try {
    const slug = requireString(args, "slug", "identifiant de l'agence dans les URL");
    if (!SLUG_RE.test(slug)) {
      throw new AdminError("Slug invalide : 3 à 40 caractères parmi a-z, 0-9 et « - ».");
    }

    let orgId: string;
    let orgName: string;
    let email: string;

    if (args.renvoyer) {
      const org = await db.organization.findFirst({ where: { slug, deletedAt: null } });
      if (!org) throw new AdminError(`Aucune agence active avec le slug « ${slug} ».`);
      const last = await db.invitation.findFirst({
        where: { organizationId: org.id, role: "OWNER" },
        orderBy: { createdAt: "desc" },
        select: { email: true },
      });
      email = typeof args.email === "string" ? normalizeEmail(args.email) : (last?.email ?? "");
      if (!email) throw new AdminError("Aucune invitation de propriétaire à renvoyer : précisez --email.");
      orgId = org.id;
      orgName = org.name;
    } else {
      orgName = requireString(args, "nom", "nom de l'agence");
      email = normalizeEmail(requireString(args, "email", "email du propriétaire"));
      if (!z.email().safeParse(email).success) throw new AdminError("Adresse email invalide.");
      if (await db.organization.findUnique({ where: { slug }, select: { id: true } })) {
        throw new AdminError(`Le slug « ${slug} » est déjà utilisé.`);
      }
      const org = await db.organization.create({ data: { name: orgName, slug } }).catch((err: unknown) => {
        if ((err as { code?: string }).code === "P2002") throw new AdminError(`Le slug « ${slug} » est déjà utilisé.`);
        throw err;
      });
      await db.auditLog.create({ data: { organizationId: org.id, userId: null, action: "organization.created", metadata: { slug, name: orgName } } });
      orgId = org.id;
    }

    const result = await createInvitation({ orgId, email, role: "OWNER", invitedBy: null });
    if (!result.ok) {
      // Création d'agence : on ne laisse pas une agence sans invitation de propriétaire.
      if (!args.renvoyer) {
        await db.auditLog.deleteMany({ where: { organizationId: orgId } });
        await db.organization.delete({ where: { id: orgId } });
      }
      throw new AdminError(result.error);
    }

    if (args.renvoyer) {
      // L'invitation de propriétaire encore active (même pour un autre email) est remplacée par la nouvelle.
      await db.invitation.updateMany({
        where: { organizationId: orgId, role: "OWNER", acceptedAt: null, revokedAt: null, tokenHash: { not: sha256(result.link.split("/invitation/")[1]) } },
        data: { revokedAt: new Date() },
      });
    }
    console.log(args.renvoyer ? `Invitation renvoyée pour l'agence « ${orgName} » (${slug}).` : `Agence « ${orgName} » créée (${slug}).`);
    console.log(`Propriétaire invité : ${email} (lien valable 7 jours)`);
    if (!result.emailSent) console.log("Attention : l'email n'a pas pu être envoyé, transmettez le lien directement.");
    console.log(`Lien d'invitation : ${result.link}`);
  } finally {
    await db.$disconnect();
  }
});
