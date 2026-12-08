import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["scripts/test-*.mjs"],
    environment: "node",
    pool: "forks",
    isolate: true,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    sequence: { concurrent: false },
  },
});
