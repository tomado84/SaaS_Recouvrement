import { redirect } from "next/navigation";
import { readSession } from "@/lib/server/session";

export default async function Home() {
  redirect((await readSession()) ? "/app" : "/login");
}

// Pages authentifiées rendues à la requête (session). Optimisation Suspense/streaming : voir ROADMAP.md.
export const instant = false;
