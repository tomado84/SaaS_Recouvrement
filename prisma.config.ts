import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
    // Base jetable pour `prisma migrate diff --from-migrations` (CI : contrôle de dérive du schéma).
    shadowDatabaseUrl: process.env["SHADOW_DATABASE_URL"],
  },
});
