import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // « server-only » lève une erreur hors du runtime React Server : neutralisé pour les tests.
      "server-only": path.resolve(import.meta.dirname, "tests/server-only-stub.ts"),
    },
  },
  test: { environment: "node", fileParallelism: false, include: ["src/**/*.test.ts", "tests/**/*.test.ts"] },
});
