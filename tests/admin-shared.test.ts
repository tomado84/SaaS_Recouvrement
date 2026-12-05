import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AdminError,
  describeDatabase,
  describeTarget,
  isLocalDatabaseUrl,
  loadEnv,
  parseArgs,
  requireAppUrlIfRemote,
  requireString,
} from "../scripts/admin/_shared";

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

describe("cible locale ou distante", () => {
  it("isLocalDatabaseUrl : localhost, 127.0.0.1 et ::1 sont locaux, le reste non", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST"]) {
      expect(isLocalDatabaseUrl(`postgresql://u:p@${host}:5432/db`, {}), host).toBe(true);
    }
    for (const url of ["postgresql://u:p@db.preprod.example:5432/db", "postgresql://u:p@10.0.0.5/db", undefined, "", "pas une url"]) {
      expect(isLocalDatabaseUrl(url, { CI: "true" }), String(url)).toBe(false);
    }
  });

  it("isLocalDatabaseUrl : l'hôte « postgres » n'est local qu'avec CI=true", () => {
    const url = "postgresql://u:p@postgres:5432/db";
    expect(isLocalDatabaseUrl(url, { CI: "true" })).toBe(true);
    for (const CI of [undefined, "", "false", "1", "TRUE"]) expect(isLocalDatabaseUrl(url, { CI }), String(CI)).toBe(false);
  });

  it("requireAppUrlIfRemote : APP_URL exigée avec --env ou une base distante", () => {
    const local = "postgresql://u:p@localhost:5432/db";
    const remote = "postgresql://u:p@db.preprod.example:5432/db";
    expect(() => requireAppUrlIfRemote(["--email", "a@b.fr"], { DATABASE_URL: local })).not.toThrow();
    expect(() => requireAppUrlIfRemote(["--env", ".env.preprod"], { DATABASE_URL: local })).toThrow(AdminError);
    expect(() => requireAppUrlIfRemote([], { DATABASE_URL: remote, APP_URL: "  " })).toThrow(/APP_URL/);
    expect(() => requireAppUrlIfRemote(["--env", ".env.preprod"], { DATABASE_URL: remote, APP_URL: "https://preprod.example" })).not.toThrow();
    const compose = "postgresql://u:p@postgres:5432/db";
    expect(() => requireAppUrlIfRemote([], { DATABASE_URL: compose })).toThrow(/APP_URL/);
    expect(() => requireAppUrlIfRemote([], { DATABASE_URL: compose, CI: "true" })).not.toThrow();
  });
});
