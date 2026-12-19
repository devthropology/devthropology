import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["{backend,shared,deployments/vercel}/**/*.test.ts", "tools/devAll.test.ts"],
    exclude: [...configDefaults.exclude, "frontend/**"],
    // Keep process-global state isolated and tests within each file sequential.
    pool: "forks",
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
