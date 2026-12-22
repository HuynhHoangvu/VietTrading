import { defineConfig } from "@playwright/test";

// PW_PORT: cổng riêng cho Playwright (mặc định 3101) để không đụng server dev 3100 đang mở cho người dùng.
const PORT = process.env.PW_PORT ?? "3101";

// Dùng lại server dev đang chạy ở cổng PW_PORT nếu có; không thì tự bật với dữ liệu giả.
export default defineConfig({
  testDir: "e2e",
  testIgnore: /real/,
  timeout: 90_000,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, channel: "chrome" },
  webServer: { command: `pnpm exec next dev -p ${PORT}`, url: `http://localhost:${PORT}/login`, reuseExistingServer: true, timeout: 120_000, env: { NEXT_PUBLIC_API_MOCK: "1", NEXT_DIST_DIR: ".next-pw" } },
});
