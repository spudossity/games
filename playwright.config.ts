import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  use: { baseURL: "http://localhost:4173" },
  webServer: [
    {
      command: "npm run build && npx vite preview --outDir dist --base /games/ --port 4173",
      url: "http://localhost:4173/games/",
      reuseExistingServer: false,
    },
    {
      // Fixture releases v1..v3 for the PWA/update tests (e2e/pwa.spec.ts).
      command: "npx tsx e2e/serve.ts",
      url: "http://localhost:4174/__log",
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});
