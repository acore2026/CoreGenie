import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: {
    alias: [
      {
        find: "@coregenie/collector",
        replacement: fileURLToPath(
          new URL("../collector/service.ts", import.meta.url)
        ),
      },
      {
        find: /^@coregenie\/contracts$/,
        replacement: fileURLToPath(
          new URL("../packages/contracts/src/index.mts", import.meta.url)
        ),
      },
      {
        find: /^@coregenie\/contracts\/(.+)$/,
        replacement: fileURLToPath(
          new URL("../packages/contracts/src/$1.mts", import.meta.url)
        ),
      },
    ],
  },
  test: {
    environment: "node",
    include: [
      "server/__tests__/**/*.test.ts",
      "evals/agent/__tests__/**/*.test.ts",
      "scripts/tests/*.test.ts",
    ],
    pool: "forks",
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
