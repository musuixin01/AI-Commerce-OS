import { defineConfig } from "@playwright/test";

// UI fixture tests deliberately run without Docker, a business API or credentials.
// This suite does NOT substitute for npm run test:e2e (real PostgreSQL).
export default defineConfig({
  testDir: "tests/ui",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5181",
    browserName: "chromium",
    headless: true,
    screenshot: "only-on-failure",
  },
  reporter: "list",
  webServer: {
    command:
      "node node_modules/vite/bin/vite.js --config apps/web/vite.config.ts apps/web --host 127.0.0.1 --port 5181 --strictPort",
    url: "http://127.0.0.1:5181/test/catalog-studio-harness.html",
    reuseExistingServer: false,
    timeout: 60000,
  },
});
