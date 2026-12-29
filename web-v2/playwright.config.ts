import { defineConfig } from "@playwright/test";

// PW_PORT: cổng riêng cho Playwright (mặc định 3101) để không đụng server dev 3100 đang mở cho người dùng.
const PORT = process.env.PW_PORT ?? "3101";

// CI chạy trên bản đã build (pnpm build với NEXT_PUBLIC_API_MOCK=1): next dev biên dịch từng trang lúc mở nên chậm gấp nhiều lần.
// Dùng lại server dev đang chạy ở cổng PW_PORT nếu có; không thì tự bật với dữ liệu giả.
export default defineConfig({
  testDir: "e2e",
  testIgnore: /real/,
  timeout: 90_000,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, channel: "chrome" },
  // Chuẩn responsive: desktop chạy mọi spec; 3 cỡ thiết bị chỉ chạy responsive.spec.ts (và các spec *.responsive.spec.ts của từng workspace).
  projects: [
    { name: "desktop", testIgnore: [/responsive/, /real/], use: { viewport: { width: 1440, height: 900 } } },
    { name: "desktop-responsive", testMatch: /responsive/, use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", testMatch: /responsive/, use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "tablet-portrait", testMatch: /responsive/, use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: "tablet-landscape", testMatch: /responsive/, use: { viewport: { width: 1180, height: 820 }, hasTouch: true } },
  ],
  webServer: { command: `pnpm exec next ${process.env.CI ? "start" : "dev"} -p ${PORT}`, url: `http://localhost:${PORT}/login`, reuseExistingServer: true, timeout: 120_000, env: { NEXT_PUBLIC_API_MOCK: "1", NEXT_DIST_DIR: process.env.CI ? ".next" : ".next-pw" } },
});
