import { defineConfig } from "vitest/config";
import path from "node:path";

// End-to-end pipeline test. Requires a dev server started with the mock Sarvam env:
//   SARVAM_API_KEY=test-key SARVAM_BASE_URL=http://localhost:4010/v2 npx next dev -p 3100
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
  test: { include: ["e2e/**/*.e2e.test.ts"], environment: "node", testTimeout: 180_000 },
});
