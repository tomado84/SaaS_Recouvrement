"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/server/db";
import { createSession, deleteSession } from "@/lib/server/session";

const LoginSchema = z.object({ email: z.email(), password: z.string().min(1) });

export type LoginState = { error?: string } | undefined;

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = LoginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Email ou mot de passe invalide." };
  const user = await db.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
    include: { memberships: { include: { organization: true }, take: 1 } },
  });
  // Message identique dans tous les cas pour ne pas révéler l'existence d'un compte.
  if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    return { error: "Email ou mot de passe invalide." };
  }
  await createSession(user.id);
  const org = user.memberships[0]?.organization;
  redirect(org ? `/app/${org.slug}` : "/app");
}

export async function logout() {
  await deleteSession();
  redirect("/login");
}
