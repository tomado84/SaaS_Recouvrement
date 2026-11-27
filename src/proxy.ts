import { NextResponse, type NextRequest } from "next/server";

/**
 * Contrôle optimiste : redirige vers /login sans cookie de session.
 * La vérification réelle (session en base, 2FA validée, appartenance à l'organisation) est faite côté serveur dans requireOrg().
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has("session")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*", "/compte/:path*", "/login/2fa"] };
