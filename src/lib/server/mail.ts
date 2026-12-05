/**
 * Envoi d'emails : console en développement, API transactionnelle Brevo si BREVO_API_KEY est définie.
 * Pas de « server-only » : utilisé aussi par les scripts admin (tsx).
 */
import { ROLE_LABELS } from "@/lib/domain/roles";
import { getMailConfig } from "./env";

export type MailMessage = { to: string; subject: string; text: string; html: string };
export type MailTemplate = { subject: string; text: string; html: string };

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

/** Analyse « Nom <adresse@domaine> » ou une adresse seule. */
function parseSender(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  if (!m) return { email: from.trim() };
  const name = m[1].replace(/^"(.*)"$/, "$1").trim();
  return name ? { name, email: m[2].trim() } : { email: m[2].trim() };
}

/**
 * Sujet sur une seule ligne : retours à la ligne et autres caractères de contrôle remplacés par une
 * espace (un nom d'agence ne doit pas pouvoir ajouter d'en-tête ni de ligne au message).
 */
export function cleanSubject(subject: string): string {
  return subject.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/ {2,}/g, " ").trim();
}

/** Lien d'email : uniquement http(s) (jamais javascript:, data:, etc.), sinon erreur. */
function safeLink(link: string): string {
  let protocol: string;
  try {
    protocol = new URL(link).protocol;
  } catch {
    throw new Error("Lien d'email invalide");
  }
  if (protocol !== "https:" && protocol !== "http:") throw new Error("Lien d'email refusé : seuls http et https sont acceptés");
  return link;
}

export async function sendMail(msg: MailMessage): Promise<void> {
  const { from, brevoApiKey } = getMailConfig();
  msg = { ...msg, subject: cleanSubject(msg.subject) };
  if (!brevoApiKey) {
    console.info(`[mail] À : ${msg.to}\n[mail] Sujet : ${msg.subject}\n[mail] Texte :\n${msg.text}`);
    return;
  }
  const res = await fetch(BREVO_URL, {
    method: "POST",
    headers: { "api-key": brevoApiKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: parseSender(from),
      to: [{ email: msg.to }],
      subject: msg.subject,
      textContent: msg.text,
      htmlContent: msg.html,
    }),
  });
  if (!res.ok) throw new Error(`Échec de l'envoi de l'email (Brevo, statut ${res.status})`);
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Construit text + html à partir de paragraphes (texte brut) et d'un lien optionnel. */
function build(subject: string, paragraphs: string[], rawLink?: string): MailTemplate {
  const link = rawLink === undefined ? undefined : safeLink(rawLink);
  const text = [...paragraphs, ...(link ? [link] : [])].join("\n\n");
  const htmlParts = paragraphs.map((p) => `<p>${esc(p)}</p>`);
  if (link) htmlParts.push(`<p><a href="${esc(link)}">${esc(link)}</a></p>`);
  const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.5;color:#1f2937">${htmlParts.join("")}</div>`;
  return { subject: cleanSubject(subject), text, html };
}

export function invitationEmail(p: { orgName: string; inviterName?: string; role: string; link: string }): MailTemplate {
  const role = ROLE_LABELS[p.role as keyof typeof ROLE_LABELS] ?? p.role;
  const who = p.inviterName ? `${p.inviterName} vous invite` : "Vous êtes invité";
  return build(
    `Invitation à rejoindre ${p.orgName} sur Mandato`,
    [
      `${who} à rejoindre l'agence « ${p.orgName} » sur Mandato, avec le rôle : ${role}.`,
      "Pour accepter l'invitation, ouvrez le lien suivant. Il est valable 7 jours.",
    ],
    p.link,
  );
}

export function passwordResetEmail(p: { link: string }): MailTemplate {
  return build(
    "Réinitialisation de votre mot de passe Mandato",
    [
      "Une réinitialisation de votre mot de passe a été demandée. Le lien suivant est valable 1 heure et ne peut être utilisé qu'une fois.",
      "Par prudence, si vous n'êtes pas à l'origine de cette demande, ignorez ce message.",
    ],
    p.link,
  );
}

export function passwordChangedEmail(): MailTemplate {
  return build("Votre mot de passe Mandato a été modifié", [
    "Le mot de passe de votre compte Mandato vient d'être modifié. Toutes vos sessions ont été fermées.",
    "Si vous n'êtes pas à l'origine de cette modification, réinitialisez votre mot de passe sans attendre et contactez votre administrateur.",
  ]);
}

export function mfaResetByAdminEmail(p: { orgName: string }): MailTemplate {
  return build("Votre double authentification a été réinitialisée", [
    `Un administrateur de l'agence « ${p.orgName} » a réinitialisé la double authentification de votre compte Mandato.`,
    "À votre prochaine connexion, vous devrez la configurer de nouveau. Si vous n'attendiez pas ce changement, contactez votre administrateur.",
  ]);
}

export function mfaLockedEmail(): MailTemplate {
  return build("Double authentification bloquée temporairement", [
    "Trop de codes de double authentification erronés ont été saisis sur votre compte Mandato. La double authentification est bloquée pendant 1 heure.",
    "Si vous n'êtes pas à l'origine de ces tentatives, changez votre mot de passe.",
  ]);
}
