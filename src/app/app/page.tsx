import { redirect } from "next/navigation";
import { readSession } from "@/lib/server/session";
import { defaultOrgSlug } from "@/lib/server/tenant";

export default async function AppIndex() {
  const session = await readSession();
  if (!session) redirect("/login");
  if (!session.mfaVerified) redirect("/login/2fa");
  const slug = await defaultOrgSlug(session.userId);
  if (!slug) return <main className="p-8">Aucune organisation associée à votre compte.</main>;
  redirect(`/app/${slug}`);
}

// Pages authentifiées rendues à la requête (session). Optimisation Suspense/streaming : voir ROADMAP.md.
export const instant = false;
