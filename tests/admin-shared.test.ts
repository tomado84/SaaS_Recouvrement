import { describe, expect, it } from "vitest";
import { AdminError, loadEnv, parseArgs, requireString } from "../scripts/admin/_shared";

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
