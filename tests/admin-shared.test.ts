import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AdminError, describeDatabase, describeTarget, loadEnv, parseArgs, requireString } from "../scripts/admin/_shared";

describe("scripts d'administration : outils communs", () => {
  it("parseArgs lit les paires --clé valeur et les drapeaux", () => {
    expect(parseArgs(["--nom", "Agence Test", "--renvoyer", "--slug", "agence-test"])).toEqual({
      nom: "Agence Test",
      renvoyer: true,
      slug: "agence-test",
    });
  });

  it("parseArgs refuse un argument sans --", () => {
    expect(() => parseArgs(["agence"])).toThrow(AdminError);
  });

  it("requireString exige une valeur non vide", () => {
    expect(requireString({ nom: " A " }, "nom", "nom")).toBe("A");
    expect(() => requireString({ renvoyer: true }, "renvoyer", "x")).toThrow(AdminError);
    expect(() => requireString({}, "email", "email")).toThrow(/--email/);
  });

  it("loadEnv refuse un fichier --env absent ou non précisé", () => {
    expect(() => loadEnv(["--env", "fichier-absent.env"])).toThrow(/introuvable/);
    expect(() => loadEnv(["--env"])).toThrow(AdminError);
  });
});

describe("loadEnv : le fichier l'emporte sur le shell", () => {
  const saved = { ...process.env };
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "mandato-env-"));
  });
  afterEach(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    rmSync(dir, { recursive: true, force: true });
  });

  it("remplace un DATABASE_URL déjà exporté et affiche la cible sans identifiants", () => {
    process.env.DATABASE_URL = "postgresql://shell:shellpw@localhost:5432/locale";
    process.env.APP_URL = "http://localhost:3000";
    const file = path.join(dir, ".env.preprod");
    writeFileSync(
      file,
      'DATABASE_URL="postgresql://preprod_user:S3cret-pw@db.preprod.example:6543/mandato?schema=public"\nAPP_URL="https://preprod.example"\n',
    );

    expect(loadEnv(["--env", file, "--slug", "x"])).toBe(file);
    expect(process.env.DATABASE_URL).toBe("postgresql://preprod_user:S3cret-pw@db.preprod.example:6543/mandato?schema=public");
    expect(process.env.APP_URL).toBe("https://preprod.example");

    const lines = describeTarget(file).join("\n");
    expect(lines).toContain(`Environnement : ${file}`);
    expect(lines).toContain("Base de données : db.preprod.example:6543/mandato");
    expect(lines).toContain("APP_URL : https://preprod.example");
    expect(lines).not.toContain("preprod_user");
    expect(lines).not.toContain("S3cret-pw");
  });

  it("describeDatabase gère le port par défaut et les valeurs absentes ou illisibles", () => {
    expect(describeDatabase("postgresql://u:p@localhost/recouvrement")).toBe("localhost:5432/recouvrement");
    expect(describeDatabase(undefined)).toBe("(DATABASE_URL absente)");
    expect(describeDatabase("pas une url")).toBe("(DATABASE_URL illisible)");
  });
});
