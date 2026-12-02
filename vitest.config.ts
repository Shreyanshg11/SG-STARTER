import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose root is src/renderer (so `npm test` found no test files).
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
  },
});
