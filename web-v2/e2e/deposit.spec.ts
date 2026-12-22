import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInMock } from "./helpers";

// Nạp tiền tài khoản Live qua cổng VNPay GIẢ (dữ liệu giả NEXT_PUBLIC_API_MOCK=1, tài khoản client2@demo.test). CHƯA chạy với backend thật.
mkdirSync("e2e-screenshots", { recursive: true });
const SIZES = [{ n: "1920", w: 1920, h: 1080 }, { n: "390", w: 390, h: 844 }] as const;
const THEMES = ["dark", "light"] as const;

async function openLiveWallet(page: Page) {
  await signInMock(page, "client2@demo.test");
  await page.goto("/wallet");
  await page.getByRole("tab", { name: "Live" }).click();
  await expect(page.getByTestId("live-bar")).toContainText("LIVE (thanh toán thử nghiệm)");
}
async function fillAndContinue(page: Page, amount: string) {
  await page.getByRole("button", { name: "Nạp tiền" }).click();
  await page.locator("#deposit-vnd").fill(amount);
  await page.getByRole("button", { name: "Tiếp tục" }).click();
  await page.waitForURL(/\/dev\/fake-vnpay/);
}
async function shot(page: Page, name: string, size: string, theme: string) {
  await page.waitForLoadState("networkidle");
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `${name} cuộn ngang`).toBeLessThanOrEqual(cw);
  await page.screenshot({ path: `e2e-screenshots/${name}-${size}-${theme}.png`, fullPage: false });
}

test("nạp thành công: thanh LIVE, nhãn trung thực, định dạng nghìn, ước tính USD, kết quả lấy từ máy chủ, số dư và lịch sử cập nhật", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInMock(page, "client2@demo.test");
  await page.goto("/wallet");
  // tài khoản đầu tiên là demo: không có thanh nhãn nào, chưa có nút nạp
  await expect(page.getByRole("note", { name: "Chế độ mô phỏng" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nạp tiền" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Live" }).click();
  const bar = page.getByTestId("live-bar");
  await expect(bar).toContainText("LIVE (thanh toán thử nghiệm)");
  await expect(bar).toContainText("Thanh toán chạy sandbox, tiền không thật; khớp lệnh mô phỏng");
  await expect(page.getByRole("note", { name: "Chế độ mô phỏng" })).toHaveCount(0);
  await expect(page.getByText("Tài khoản Live (thanh toán thử nghiệm) #2001")).toBeVisible();
  await expect(page.getByTestId("live-notice")).toHaveText("Thanh toán chạy sandbox, tiền không thật; khớp lệnh mô phỏng");
  await expect(page.getByTestId("live-balance")).toHaveText("0,00 USD");
  await expect(page.getByText("Chưa có đơn nạp nào")).toBeVisible();
  await expect(page.getByText(/giá chậm|dữ liệu cũ/i)).toHaveCount(0);

  await page.getByRole("button", { name: "Nạp tiền" }).click();
  const amount = page.locator("#deposit-vnd");
  await expect(amount).toHaveAttribute("inputmode", "numeric");
  await amount.fill("1500000");
  await expect(amount).toHaveValue("1.500.000");
  await expect(page.getByTestId("usd-estimate")).toContainText("60,00 USD");
  await expect(page.getByTestId("usd-estimate")).toContainText("1 USD = 25.000 VND");
  await page.getByRole("button", { name: "Tiếp tục" }).dblclick(); // bấm đúp chỉ tạo MỘT đơn
  await page.waitForURL(/\/dev\/fake-vnpay/);
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem("mock-payments") ?? "{}") as { intents: unknown[] }).intents.length)).toBe(1);

  await page.getByRole("button", { name: "Thanh toán thành công" }).click();
  await page.waitForURL(/\/wallet\/payment-result\?vnp_TxnRef=/);
  await expect(page.getByTestId("result-waiting")).toBeVisible(); // cổng báo trễ vài giây: trang phải chờ, không tự kết luận
  await expect(page.getByTestId("result-paid")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("result-paid")).toContainText("Đã ghi sổ 60,00 USD");
  await expect(page.getByTestId("result-paid")).toContainText("1.500.000 VND");
  await page.getByRole("link", { name: "Về Ví" }).click();
  await page.waitForURL("**/wallet");
  await expect(page.getByTestId("live-balance")).toHaveText("60,00 USD");
  const row = page.getByTestId("payment-history").locator("li").first();
  await expect(row).toContainText("1.500.000 VND");
  await expect(row).toContainText("Đã nạp");
  await expect(page.getByText("Nạp tiền qua cổng thanh toán (thử nghiệm)")).toBeVisible();
});

test("nạp thất bại: kết quả Thất bại, số dư không đổi", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openLiveWallet(page);
  await fillAndContinue(page, "200000");
  await page.getByRole("button", { name: "Thanh toán thất bại" }).click();
  await expect(page.getByTestId("result-failed")).toContainText("Thanh toán không thành công");
  await page.getByRole("link", { name: "Về Ví" }).click();
  await expect(page.getByTestId("live-balance")).toHaveText("0,00 USD");
  await expect(page.getByTestId("payment-history").locator("li").first()).toContainText("Thất bại");
});

test("đơn hết hạn: kết quả Hết hạn, số dư không đổi", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openLiveWallet(page);
  await fillAndContinue(page, "300000");
  await page.getByRole("button", { name: "Để đơn hết hạn" }).click();
  await expect(page.getByTestId("result-expired")).toContainText("Đơn nạp đã hết hạn");
  await page.getByRole("link", { name: "Về Ví" }).click();
  await expect(page.getByTestId("live-balance")).toHaveText("0,00 USD");
  await expect(page.getByTestId("payment-history").locator("li").first()).toContainText("Hết hạn");
});

test("số tiền sai: báo tại chỗ, không gửi yêu cầu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openLiveWallet(page);
  await page.getByRole("button", { name: "Nạp tiền" }).click();
  const go = page.getByRole("button", { name: "Tiếp tục" });
  await expect(go).toBeDisabled();
  await page.locator("#deposit-vnd").fill("99999");
  await expect(page.getByRole("alert").filter({ hasText: "tối thiểu" })).toContainText("100.000 VND");
  await expect(go).toBeDisabled();
  await page.locator("#deposit-vnd").fill("100000001");
  await expect(page.getByRole("alert").filter({ hasText: "tối đa" })).toContainText("100.000.000 VND");
  await expect(go).toBeDisabled();
  await page.locator("#deposit-vnd").fill("abc");
  await expect(page.locator("#deposit-vnd")).toHaveValue("");
  await expect(page).toHaveURL(/\/wallet$/);
  expect(await page.evaluate(() => localStorage.getItem("mock-payments"))).toBeNull();
});

test("trang kết quả không tin tham số URL", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openLiveWallet(page);
  // 1) tham số báo thành công nhưng chữ ký sai và đơn không có thật
  await page.goto("/wallet/payment-result?vnp_TxnRef=KHONGCO&vnp_ResponseCode=00&vnp_SecureHash=sai");
  await expect(page.getByText("Không xác minh được phản hồi")).toBeVisible();
  await expect(page.getByTestId("result-paid")).toHaveCount(0);
  // 2) đơn thật, chữ ký đúng, ResponseCode=00 nhưng máy chủ chưa xác nhận (chưa có IPN): vẫn chờ, quá 30 giây thì nói chưa xác nhận
  await page.goto("/wallet");
  await page.getByRole("tab", { name: "Live" }).click();
  await fillAndContinue(page, "400000");
  const ref = new URL(page.url()).searchParams.get("txn_ref")!;
  await page.clock.install(); // đồng hồ giả từ lúc mở trang để tua 31 giây
  await page.goto(`/wallet/payment-result?vnp_TxnRef=${ref}&vnp_ResponseCode=00&vnp_SecureHash=mock-valid-signature`);
  await expect(page.getByTestId("result-waiting")).toBeVisible();
  await expect(page.getByTestId("result-paid")).toHaveCount(0);
  await page.clock.fastForward(31_000);
  await expect(page.getByTestId("result-pending")).toBeVisible();
  await expect(page.getByTestId("result-paid")).toHaveCount(0);
  // 3) thiếu mọi mã đơn
  await page.goto("/wallet/payment-result");
  await expect(page.getByText("Không tìm thấy đơn nạp")).toBeVisible();
});

test("tài khoản demo: không có nút nạp, thanh DEMO giữ nguyên; khách chỉ có demo không thấy tab Live", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInMock(page, "client@demo.vn");
  await page.goto("/wallet");
  await expect(page.getByRole("tab", { name: "Live" })).toHaveCount(0);
  await expect(page.getByRole("note", { name: "Chế độ mô phỏng" })).toHaveCount(0);
  await expect(page.getByTestId("live-bar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nạp tiền" })).toHaveCount(0);
});

test("terminal đọc tài khoản Live đang chọn: thanh LIVE, số dư của tài khoản Live", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await openLiveWallet(page);
  await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByTestId("last-price")).not.toHaveText("—", { timeout: 20_000 });
  await expect(page.getByTestId("live-bar")).toBeVisible();
  await expect(page.getByLabel("Tài khoản giao dịch")).toHaveValue("2001");
  await page.screenshot({ path: "e2e-screenshots/payments-terminal-live-1920-dark.png" });
  expect(errors).toEqual([]);
});

for (const s of SIZES) for (const theme of THEMES) {
  test(`ảnh chụp luồng nạp ${s.n} ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => { if (!localStorage.getItem("theme")) localStorage.setItem("theme", t); }, theme);
    await page.setViewportSize({ width: s.w, height: s.h });
    await openLiveWallet(page);
    await shot(page, "payments-wallet-live", s.n, theme);
    await page.getByRole("button", { name: "Nạp tiền" }).click();
    await page.locator("#deposit-vnd").fill("1500000");
    await expect(page.getByTestId("usd-estimate")).toContainText("60,00 USD");
    await shot(page, "payments-dialog", s.n, theme);
    await page.getByRole("button", { name: "Tiếp tục" }).click();
    await page.waitForURL(/\/dev\/fake-vnpay/);
    await page.getByRole("button", { name: "Thanh toán thành công" }).click();
    await expect(page.getByTestId("result-paid")).toBeVisible({ timeout: 15_000 });
    await shot(page, "payments-result-paid", s.n, theme);
    await page.getByRole("link", { name: "Về Ví" }).click();
    await expect(page.getByTestId("live-balance")).toHaveText("60,00 USD");
    await shot(page, "payments-wallet-after", s.n, theme);
  });
}
