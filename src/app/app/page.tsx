import { redirect } from "next/navigation";
import { db } from "@/lib/server/db";
import { readSession } from "@/lib/server/session";

export default async function AppIndex() {
  const session = await readSession();
  if (!session) redirect("/login");
  if (!session.mfaVerified) redirect("/login/2fa");
  const membership = await db.membership.findFirst({ where: { userId: session.userId }, include: { organization: true } });
  if (!membership) return <main className="p-8">Aucune organisation associée à votre compte.</main>;
  redirect(`/app/${membership.organization.slug}`);
}

// Pages authentifiées rendues à la requête (session). Optimisation Suspense/streaming : voir ROADMAP.md.
export const instant = false;
