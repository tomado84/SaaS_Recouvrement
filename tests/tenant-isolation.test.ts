/**
 * Garde-fou non négociable : un utilisateur de l'agence A ne lit jamais les données de l'agence B.
 * Nécessite la base de démo (npm run db:seed).
 */
import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/server/db";
import { dashboardStats, getDossier, listDossiers, listMandants } from "@/lib/server/queries";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("isolation multi-tenant", () => {
  afterAll(() => db.$disconnect());

  it("ne renvoie pas le dossier d'une autre agence, même avec son id", async () => {
    const demo = await db.organization.findUniqueOrThrow({ where: { slug: "demo" } });
    const foreign = await db.dossier.findFirstOrThrow({ where: { organization: { slug: "autre-agence" } } });
    expect(await getDossier(demo.id, foreign.id)).toBeNull();
  });

  it("les listes et statistiques ne contiennent que les données de l'agence", async () => {
    const demo = await db.organization.findUniqueOrThrow({ where: { slug: "demo" } });
    const dossiers = await listDossiers(demo.id);
    expect(dossiers.length).toBeGreaterThan(0);
    expect(dossiers.every((d) => d.organizationId === demo.id)).toBe(true);
    const mandants = await listMandants(demo.id);
    expect(mandants.every((m) => m.organizationId === demo.id)).toBe(true);
    const stats = await dashboardStats(demo.id);
    expect(stats.count).toBe(await db.dossier.count({ where: { organizationId: demo.id } }));
  });
});
