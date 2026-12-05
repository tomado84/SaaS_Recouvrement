import { describe, expect, it } from "vitest";
import { seedGuardError } from "../prisma/seed-guard";

describe("garde du seed de démonstration", () => {
  it("autorise une base locale hors production", () => {
    expect(seedGuardError({ NODE_ENV: "development", DATABASE_URL: "postgresql://u:p@localhost:5432/recouvrement" })).toBeNull();
    expect(seedGuardError({ DATABASE_URL: "postgresql://u:p@postgres:5432/recouvrement", CI: "true" })).toBeNull();
  });

  it("refuse le service « postgres » hors CI (préproduction en docker compose)", () => {
    expect(seedGuardError({ DATABASE_URL: "postgresql://u:p@postgres:5432/recouvrement" })).toMatch(/base locale/);
    expect(seedGuardError({ NODE_ENV: "development", DATABASE_URL: "postgresql://u:p@postgres:5432/recouvrement", CI: "false" })).toMatch(/base locale/);
  });

  it("refuse en production, même sur une base locale", () => {
    expect(seedGuardError({ NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@localhost:5432/recouvrement" })).toMatch(/production/);
  });

  it("refuse une base distante, absente ou illisible", () => {
    for (const DATABASE_URL of ["postgresql://u:p@db.prod.example:5432/mandato", undefined, "pas une url"]) {
      expect(seedGuardError({ DATABASE_URL }), String(DATABASE_URL)).toMatch(/base locale/);
    }
  });
});
