import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanSubject,
  invitationEmail,
  mfaLockedEmail,
  mfaResetByAdminEmail,
  passwordChangedEmail,
  passwordResetEmail,
  sendMail,
} from "./mail";

const msg = { to: "a@b.fr", subject: "Sujet", text: "Texte lien", html: "<p>Texte</p>" };
const saved = { key: process.env.BREVO_API_KEY, from: process.env.MAIL_FROM };

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  delete process.env.MAIL_FROM;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (saved.key === undefined) delete process.env.BREVO_API_KEY;
  else process.env.BREVO_API_KEY = saved.key;
  if (saved.from === undefined) delete process.env.MAIL_FROM;
  else process.env.MAIL_FROM = saved.from;
});

describe("sendMail", () => {
  it("sans clé : console.info avec destinataire, sujet, texte ; pas de fetch", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await sendMail(msg);
    expect(fetchMock).not.toHaveBeenCalled();
    const out = info.mock.calls.flat().join(" ");
    expect(out).toContain("a@b.fr");
    expect(out).toContain("Sujet");
    expect(out).toContain("Texte lien");
  });

  it("avec clé : POST Brevo avec api-key, expéditeur et destinataire", async () => {
    process.env.BREVO_API_KEY = "secret-key";
    process.env.MAIL_FROM = "Mandato <no-reply@mandato.fr>";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendMail(msg);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(init.method).toBe("POST");
    expect(init.headers["api-key"]).toBe("secret-key");
    expect(init.headers["content-type"]).toBe("application/json");
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      sender: { name: "Mandato", email: "no-reply@mandato.fr" },
      to: [{ email: "a@b.fr" }],
      subject: "Sujet",
      textContent: "Texte lien",
      htmlContent: "<p>Texte</p>",
    });
    expect(info).not.toHaveBeenCalled();
  });

  it("accepte un MAIL_FROM sans nom", async () => {
    process.env.BREVO_API_KEY = "k";
    process.env.MAIL_FROM = "no-reply@mandato.fr";
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendMail(msg);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).sender.email).toBe("no-reply@mandato.fr");
  });

  it("lève une erreur sur un statut non 2xx, sans exposer la clé", async () => {
    process.env.BREVO_API_KEY = "secret-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("bad", { status: 400 })));
    const err = await sendMail(msg).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("400");
    expect((err as Error).message).not.toContain("secret-key");
  });
});

describe("modèles", () => {
  it("invitationEmail : agence, lien, rôle en français, 7 jours", () => {
    const m = invitationEmail({ orgName: "Agence Lyon", inviterName: "Marie", role: "AGENT", link: "https://x.fr/i?t=1&a=2" });
    expect(m.subject).toContain("Agence Lyon");
    expect(m.text).toContain("Agence Lyon");
    expect(m.text).toContain("https://x.fr/i?t=1&a=2");
    expect(m.text).toContain("Gestionnaire");
    expect(m.text).toContain("7 jours");
    expect(m.text).toContain("Marie");
    expect(m.html).toContain("https://x.fr/i?t=1&amp;a=2");
  });

  it("échappe les valeurs interpolées en HTML", () => {
    const m = invitationEmail({ orgName: `<script>"x"&'y'</script>`, role: "VIEWER", link: "https://x.fr" });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;");
    expect(m.html).toContain("Lecture seule");
  });

  it("passwordResetEmail : lien, 1 heure, mention de prudence", () => {
    const m = passwordResetEmail({ link: "https://x.fr/r" });
    expect(m.text).toContain("https://x.fr/r");
    expect(m.text).toContain("1 heure");
    expect(m.text).toContain("si vous n'êtes pas à l'origine de cette demande, ignorez ce message");
  });

  it("notifications", () => {
    expect(passwordChangedEmail().text).toContain("mot de passe");
    expect(mfaResetByAdminEmail({ orgName: "Agence <A>" }).html).toContain("Agence &lt;A&gt;");
    const l = mfaLockedEmail();
    expect(l.text).toContain("1 heure");
    expect(l.text).toContain("mot de passe");
  });

  it("liens : http et https seulement", () => {
    expect(passwordResetEmail({ link: "http://localhost:3000/r" }).text).toContain("http://localhost:3000/r");
    for (const link of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "mailto:a@b.fr", "//x.fr/r", "pas une url", ""]) {
      expect(() => passwordResetEmail({ link }), link).toThrow(/Lien d'email/);
      expect(() => invitationEmail({ orgName: "A", role: "AGENT", link }), link).toThrow(/Lien d'email/);
    }
  });

  it("sujet : retours à la ligne et caractères de contrôle retirés", () => {
    const m = invitationEmail({ orgName: "Agence\r\nBcc: x@evil.fr\u0000\tLyon", role: "AGENT", link: "https://x.fr" });
    expect(m.subject).toBe("Invitation à rejoindre Agence Bcc: x@evil.fr Lyon sur Mandato");
    expect(m.subject).not.toMatch(/[\r\n\u0000\t]/);
    expect(cleanSubject("a\u2028b\u0085c")).toBe("a b c");
  });
});

describe("sendMail : sujet nettoyé", () => {
  it("le sujet transmis ne contient ni CR ni LF", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await sendMail({ ...msg, subject: "Sujet\r\nX-Autre: 1" });
    expect(info.mock.calls[0][0]).toContain("Sujet : Sujet X-Autre: 1\n");
  });
});
