import { defineConfig } from "vitest/config";
import { config } from "dotenv";

config({ path: new URL("./.env", import.meta.url).pathname });

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: [
      "packages/**/*.test.ts",
      "apps/**/*.test.ts",
      "packages/**/*.e2e.test.ts"
    ],
    testTimeout: 20000,
    hookTimeout: 20000
  },
  resolve: {
    alias: {
      "@pt/db": new URL("./packages/db/src/index.ts", import.meta.url).pathname,
      "@pt/core": new URL("./packages/core/src/index.ts", import.meta.url).pathname,
      "@pt/integrations": new URL("./packages/integrations/src/index.ts", import.meta.url).pathname,
      "@pt/app": new URL("./packages/app/src/index.ts", import.meta.url).pathname
    }
  }
});
