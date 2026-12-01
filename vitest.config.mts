import { defineConfig } from "vitest/config";

const live = process.env.LIVE === "1";

export default defineConfig({
  resolve: {
    alias: { "@": new URL("./", import.meta.url).pathname.replace(/\/$/, "") },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules/**", ...(live ? [] : ["tests/live/**"])],
    testTimeout: live ? 600_000 : 10_000,
  },
});
