import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  use: { baseURL: "http://localhost:4173" },
  webServer: {
    command: "npm run build && npx vite preview --outDir dist --base /games/ --port 4173",
    url: "http://localhost:4173/games/",
    reuseExistingServer: false,
  },
});
