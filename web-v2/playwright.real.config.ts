import { defineConfig } from "@playwright/test";

// Chạy với API thật. Cần: REAL_WEB_URL (mặc định http://localhost:3102), REAL_EMAIL, REAL_PASSWORD.
// Server web (không mock) bật riêng: API_INTERNAL_URL=http://localhost:8100 NEXT_PUBLIC_GATEWAY_WS_URL=ws://localhost:8180/stream/ws pnpm exec next dev -p 3102
export default defineConfig({
  testDir: "e2e",
  testMatch: /(real|analysis-terminal)\.spec\.ts/,
  timeout: 240_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.REAL_WEB_URL ?? "http://localhost:3102", channel: "chrome" },
});
