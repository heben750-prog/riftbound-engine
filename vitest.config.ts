import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@riftbound/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)) },
  },
  test: {
    include: ["packages/core/tests/**/*.test.ts"],
    env: { RIFTBOUND_ALLOW_SYNTHETIC_IDS: "1" },
  },
});
