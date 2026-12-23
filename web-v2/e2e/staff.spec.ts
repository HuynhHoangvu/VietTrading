import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { signInMock } from "./helpers";

// Khu nhân viên (CRM) chạy trên dữ liệu giả: duyệt/từ chối nạp rút, khách hàng, cây IB, báo cáo có drill-down, phạm vi của IB.
mkdirSync("e2e-screenshots", { recursive: true });
const noHScroll = async (page: Page, name: string) => {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `${name} cuộn ngang`).toBeLessThanOrEqual(cw);
};
const shot = async (page: Page, name: string) => { await page.waitForLoadState("networkidle"); await page.waitForTimeout(400); await noHScroll(page, name); await page.screenshot({ path: `e2e-screenshots/crm-${name}.png` }); };

test.describe("quản lý (manager), máy tính", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("tổng quan, duyệt và từ chối trong hàng đợi", async ({ page }) => {
    await signInMock(page, "manager@demo.vn");
    await page.goto("/staff");
    await expect(page.getByRole("heading", { name: /Chào Trần Quản Lý/ })).toBeVisible();
    await expect(page.getByTestId("sim-footer")).toContainText("tiền ảo");
    await shot(page, "overview-1440");

    await page.goto("/staff/queue");
    const table = page.locator("table").first();
    await expect(table.getByText("Vũ Đức Anh")).toBeVisible();
    // chỉ mục đang mở được đánh dấu (trước đây "Tổng quan" sáng ở mọi trang /staff/*)
    await expect(page.getByRole("navigation", { name: "Menu chính" }).locator('[aria-current="page"]')).toHaveText(/Hàng đợi/);
    await shot(page, "queue-1440");

    // duyệt khoản rút 800 của Vũ Đức Anh
    const row = table.locator("tr", { hasText: "Vũ Đức Anh" });
    await row.getByRole("button", { name: "Duyệt" }).click();
    await expect(page.getByRole("dialog")).toContainText("bút toán kép");
    await page.getByRole("button", { name: "Duyệt và ghi sổ" }).click();
    await expect(page.getByText("Đã duyệt và ghi sổ 800,00 USD", { exact: true })).toBeVisible();
    await expect(table.locator("tr", { hasText: "Vũ Đức Anh" })).toHaveCount(0); // rời khỏi tab Chờ duyệt

    // từ chối: thiếu lý do thì không gửi
    const row2 = table.locator("tr", { hasText: "Phan Quốc Bảo" });
    await row2.getByRole("button", { name: "Từ chối" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Từ chối" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("lý do");
    await page.getByLabel("Lý do từ chối").fill("Tài khoản nhận tiền không chính chủ");
    await page.getByRole("dialog").getByRole("button", { name: "Từ chối" }).click();
    await expect(page.getByText("Đã từ chối yêu cầu", { exact: true })).toBeVisible();

    await page.getByRole("tab", { name: "Từ chối" }).click();
    await expect(page.locator("table").first()).toContainText("không chính chủ");
  });

  test("khách hàng: tìm, xem hồ sơ, tạo mới", async ({ page }) => {
    await signInMock(page, "manager@demo.vn");
    await page.goto("/staff/customers");
    await expect(page.locator("table").first().getByText("Lý Mỹ Linh")).toBeVisible();
    await shot(page, "customers-1440");
    await page.getByPlaceholder("Tìm theo tên hoặc email").fill("linh");
    await expect(page.locator("table").first().locator("tbody tr")).toHaveCount(1);
    await page.getByRole("link", { name: "Lý Mỹ Linh" }).click();
    await expect(page.getByRole("heading", { name: "Lý Mỹ Linh" })).toBeVisible();
    await expect(page.getByText("Bùi Thị Thu")).toBeVisible(); // IB phụ trách
    await shot(page, "customer-profile-1440");

    await page.goto("/staff/customers");
    await page.getByRole("button", { name: "Tạo khách hàng" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Tạo" }).click();
    await expect(page.getByText("Nhập họ tên.")).toBeVisible();
    await page.getByRole("dialog").getByLabel("Họ tên").fill("Lâm Thị Mới");
    await page.getByRole("dialog").getByLabel("Email").fill("moi@demo.vn");
    await page.getByRole("dialog").getByLabel("Mật khẩu tạm").fill("Matkhau12345");
    await page.getByRole("dialog").getByLabel("IB phụ trách").selectOption({ label: "— Hoàng Văn Nhánh" });
    await page.getByRole("dialog").getByRole("button", { name: "Tạo" }).click();
    await expect(page.getByRole("heading", { name: "Lâm Thị Mới" })).toBeVisible();
    await expect(page.getByText("Hoàng Văn Nhánh")).toBeVisible();
  });

  test("cây IB và báo cáo có drill-down", async ({ page }) => {
    await signInMock(page, "manager@demo.vn");
    await page.goto("/staff/ib");
    await expect(page.getByRole("tree")).toContainText("Ngô Quốc Cường");
    await shot(page, "ib-1440");
    await page.goto("/staff/reports");
    await page.getByRole("tab", { name: "Theo IB" }).click();
    await expect(page.locator("tbody")).toContainText("Lê Minh Đại Lý");
    await expect(page.locator("tbody")).toContainText("Không thuộc IB");
    await shot(page, "reports-ib-1440");
    await page.getByRole("tab", { name: "Theo ngày" }).click();
    const first = page.locator("tbody tr").first();
    const count = Number((await first.locator("td").last().innerText()).trim());
    await first.getByRole("link").click();
    await expect(page).toHaveURL(/staff\/queue\?status=completed&from=/);
    await expect(page.locator("table").first().locator("tbody tr")).toHaveCount(count); // drill-down khớp số dòng báo cáo
  });

  test("trang Rủi ro hiện bảng ký quỹ từ API", async ({ page }) => {
    await signInMock(page, "manager@demo.vn");
    await page.goto("/staff/risk");
    await expect(page.getByRole("heading", { name: "Rủi ro" })).toBeVisible();
    await expect(page.getByText("Margin call").first()).toBeVisible();
  });
});

test.describe("IB chỉ thấy nhánh của mình, không duyệt được", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("phạm vi và hoa hồng", async ({ page }) => {
    await signInMock(page, "ib@demo.vn");
    await page.goto("/staff/customers");
    await expect(page.locator("table").first()).toContainText("Trịnh Thanh Hà");
    await expect(page.locator("table").first()).not.toContainText("Đinh Công Sơn"); // khách của IB khác
    await expect(page.locator("table").first()).not.toContainText("Tạ Ngọc Ánh"); // khách trực tiếp
    await page.goto("/staff/queue");
    await expect(page.locator("table").first().getByRole("button", { name: "Duyệt" })).toHaveCount(0);
    await expect(page.locator("table").first()).toContainText("Không có quyền duyệt");
    await page.goto("/staff/ib");
    await expect(page.getByRole("heading", { name: /Hoa hồng của tôi tháng này/ })).toBeVisible();
    await shot(page, "ib-commissions-1440");
  });
});

test.describe("điện thoại", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("hàng đợi và hồ sơ khách không cuộn ngang", async ({ page }) => {
    await signInMock(page, "manager@demo.vn");
    await page.goto("/staff/queue");
    await expect(page.getByRole("list", { name: "Yêu cầu nạp/rút" })).toBeVisible();
    await shot(page, "queue-390");
    await page.goto("/staff/customers/22");
    await expect(page.getByRole("heading", { name: "Lý Mỹ Linh" })).toBeVisible();
    await shot(page, "customer-profile-390");
  });
});

test("thị trường: mã mô phỏng không hiện khối lượng giả", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInMock(page, "client@demo.vn");
  await page.goto("/trade/XAU-USD-26Z");
  await expect(page.getByText("KL 24h (HĐ)")).toBeVisible();
  await expect(page.getByText("KL 24h (HĐ)").locator("..")).toContainText("—");
});
