import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mandato — recouvrement pour compte de tiers",
  description: "Gestion des dossiers de recouvrement amiable pour les sociétés de recouvrement.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
