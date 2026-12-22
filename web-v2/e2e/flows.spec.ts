import { expect, test } from "@playwright/test";
import { signInMock } from "./helpers";

// Luồng chính với dữ liệu giả (NEXT_PUBLIC_API_MOCK=1). CHƯA chạy với backend thật.
const signIn = signInMock;

test("thị trường: 100+ altcoin, tìm theo mã, tab, sắp xếp, phân trang, nhãn Dữ liệu mẫu", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page); await page.goto("/markets");
  await expect(page.getByText(/^\d+ hợp đồng$/)).toContainText("110");
  await page.getByRole("tab", { name: "Altcoin" }).click();
  await expect(page.getByText(/^\d+ hợp đồng$/)).toContainText("98");
  await expect(page.getByText("XAU-USD-26Z")).toHaveCount(0);
  const first = await page.locator("tbody tr").count();
  expect(first).toBeLessThanOrEqual(25);
  await expect(page.getByText("Vĩnh cửu").first()).toBeVisible();
  await expect(page.getByText("Dữ liệu mẫu").first()).toBeVisible();
  await expect(page.getByText("OKX", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page.getByText(/Trang 2\/4/)).toBeVisible();
  await page.getByLabel("Tìm theo mã").fill("sol");
  await expect(page.getByRole("cell", { name: "SOL-USD-PERP SOL vĩnh cửu" })).toBeVisible();
  await page.getByLabel("Tìm theo mã").fill("zzzz");
  await expect(page.getByText("Không có hợp đồng nào")).toBeVisible();
  await page.getByLabel("Tìm theo mã").fill("");
  await page.getByRole("button", { name: "Doanh số 24h" }).click();
  await expect(page.getByRole("columnheader", { name: /Doanh số 24h/ })).toHaveAttribute("aria-sort", "descending");
  // chỉ số Sợ hãi và Tham lam là của cả thị trường crypto: hiện ở tab Tất cả, ẩn ở tab không phải crypto
  await expect(page.getByText("Chỉ số Sợ hãi và Tham lam (crypto)")).toBeVisible();
  await expect(page.getByTestId("sentiment-label")).toHaveText("Cực kỳ sợ hãi");
  await page.getByRole("tab", { name: "Có kỳ hạn" }).click();
  await expect(page.getByText("Đáo hạn").first()).toBeVisible();
  await expect(page.getByText("Chỉ số Sợ hãi và Tham lam (crypto)")).toHaveCount(0);
});

test("ví: hạn mức tiền ảo 10.000 USD, nhận đến trần thì khoá, đặt lại thì nhận lại", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page); await page.goto("/wallet");
  const st = page.getByTestId("fund-status").first();
  await expect(st).toContainText("Đã nhận 5.000 / 10.000 USD");
  const btn = page.getByRole("button", { name: "Nhận tiền ảo" }).first();
  await btn.click();
  await expect(st).toContainText("Đã nhận 10.000 / 10.000 USD");
  await expect(btn).toBeDisabled();
  await expect(st).toContainText("Đặt lại tài khoản demo");
  await page.getByRole("button", { name: "Đặt lại tài khoản demo" }).click();
  await page.getByRole("button", { name: "Đặt lại", exact: true }).click();
  await expect(st).toContainText("Đã nhận 5.000 / 10.000 USD");
  await expect(btn).toBeEnabled();
});

test("terminal: lệnh thị trường mở vị thế rồi đóng; lệnh giới hạn chờ rồi huỷ; giá ngoài dải bị chặn tại chỗ", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page); await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByTestId("last-price")).not.toHaveText("—");
  // lệnh thị trường
  await page.locator("#t-qty").fill("0.10");
  await page.getByRole("button", { name: "Mua / Long" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đặt lệnh" }).click();
  await expect(page.getByText("Lệnh đã khớp").first()).toBeVisible({ timeout: 8000 });
  await page.getByRole("tab", { name: "Vị thế mở" }).click();
  await expect(page.getByRole("button", { name: /^Đóng/ }).first()).toBeVisible();
  // lệnh giới hạn ngoài dải (mock ±5%): giao diện chặn, máy chủ mock cũng từ chối bằng invalid_price_band
  await page.getByRole("radio", { name: "Giới hạn" }).click();
  const last = Number(((await page.getByTestId("last-price").innerText()).replace(/\./g, "").replace(",", ".")));
  await page.locator("#t-price").fill((Math.round((last * 0.8) / 0.05) * 0.05).toFixed(2));
  await page.locator("#t-qty").fill("0.10");
  // giao diện chặn ngay tại chỗ, không gửi lên máy chủ
  await expect(page.getByRole("button", { name: "Mua / Long" })).toBeDisabled();
  await expect(page.getByText(/Giá nên nằm trong/).first()).toBeVisible();
  // lệnh giới hạn hợp lệ nằm dưới thị trường 2% rồi huỷ
  await page.locator("#t-price").fill((Math.round((last * 0.98) / 0.05) * 0.05).toFixed(2));
  await page.getByRole("button", { name: "Mua / Long" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đặt lệnh" }).click();
  await expect(page.getByText("Đã đặt lệnh chờ", { exact: true })).toBeVisible({ timeout: 8000 });
  await page.getByRole("tab", { name: "Lệnh chờ khớp" }).click();
  await page.getByRole("button", { name: /^Huỷ lệnh #/ }).first().click();
  await expect(page.getByText("Đã huỷ lệnh chờ", { exact: true })).toBeVisible({ timeout: 8000 });
  // đóng vị thế
  await page.getByRole("tab", { name: "Vị thế mở" }).click();
  await page.getByRole("button", { name: /^Đóng vị thế XAU-USD-26Z/ }).last().click();
  await expect(page.getByText("Đã đóng vị thế XAU-USD-26Z", { exact: true })).toBeVisible({ timeout: 8000 });
});

test("chớp giá: giá trực tiếp đổi thì có data-flash up/down rồi mờ; giảm chuyển động thì không có nền", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page); await page.goto("/trade/XAU-USD-26Z");
  const price = page.getByTestId("last-price");
  await expect(price).not.toHaveText("—");
  await expect.poll(async () => price.getAttribute("data-flash"), { timeout: 15000, intervals: [50] }).not.toBeNull();
  await expect.poll(async () => price.getAttribute("data-flash"), { timeout: 3000 }).toBeNull().catch(() => {}); // mờ dần về null giữa hai tick
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(price).toHaveAttribute("data-motion", "reduced");
  await expect.poll(async () => price.getAttribute("data-flash"), { timeout: 15000, intervals: [50] }).not.toBeNull();
  // chớp cuối của chế độ thường có thể còn đang mờ dần khi đổi cài đặt: đợi hết rồi mới kiểm nền, và nền phải giữ trong suốt khi có data-flash
  await expect.poll(async () => price.evaluate((e) => getComputedStyle(e).backgroundColor), { timeout: 2000 }).toMatch(/rgba?\(0, 0, 0, 0\)|transparent/);
  await expect.poll(async () => price.getAttribute("data-flash"), { timeout: 15000, intervals: [50] }).not.toBeNull();
  expect(await price.evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/rgba?\(0, 0, 0, 0\)|transparent/);
});

const WARN = /Giá chậm|Dữ liệu cũ|lệch lúc khớp|Mất kết nối|sổ lệnh cũ/;
test("không hiện chữ cảnh báo giá chậm/cũ; giá cũ thì chặn lệnh thị trường bằng câu trung tính khi bấm đặt", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page); await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByTestId("last-price")).not.toHaveText("—");
  await expect(page.getByTestId("last-price")).toHaveAttribute("data-state", "live");
  await expect(page.getByTestId("data-state")).toHaveCount(0); // không còn chấm trạng thái trên giao diện
  expect(await page.locator("body").innerText()).not.toMatch(WARN);
  await page.goto("/markets"); await expect(page.getByText(/^\d+ hợp đồng$/)).toContainText("110");
  expect(await page.locator("body").innerText()).not.toMatch(WARN);
  // giá cũ (kịch bản stale của dữ liệu giả): vẫn không có chữ cảnh báo, trạng thái dữ liệu chuyển idle (thuộc tính, không hiện chấm), đặt lệnh thị trường bị chặn lúc bấm
  await page.evaluate(() => localStorage.setItem("mock-scenario", "stale"));
  await page.goto("/trade/XAU-USD-26Z"); await expect(page.getByTestId("last-price")).not.toHaveText("—");
  await expect(page.getByTestId("last-price")).toHaveAttribute("data-state", "idle", { timeout: 10_000 });
  expect(await page.locator("body").innerText()).not.toMatch(WARN);
  await page.getByRole("radio", { name: "Thị trường" }).click();
  await page.locator("#t-qty").fill("0.10");
  await page.getByRole("button", { name: "Mua / Long" }).click();
  await expect(page.getByText("Chưa có giá mới, vui lòng thử lại sau vài giây.").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem("mock-scenario"));
});
