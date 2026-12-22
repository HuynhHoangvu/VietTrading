// Kịch bản quay video giới thiệu: tự đi qua các màn hình, gõ chậm, dừng đủ lâu để đọc, có phụ đề.
// Chạy (cần web-v2 ở cổng 3100 với backend demo thật, hoặc NEXT_PUBLIC_API_MOCK=1 và đặt MOCK=1):
//   PowerShell: cd D:\victor\Finalbottrade\web-v2 ; node demo/tour.mjs   (PowerShell 5 không có &&)
// Kết quả: demo/out/<thời điểm>.webm (1920x1080). Chuyển sang mp4: ffmpeg -i file.webm -c:v libx264 -crf 20 file.mp4
// Lồng tiếng tự động: đặt file giọng 00.mp3 ... 12.mp3 (hoặc .wav/.m4a/.ogg) vào demo/voice/. Script đo độ dài từng file,
// giữ mỗi cảnh đủ lâu cho giọng đọc xong, rồi ghép giọng vào đúng mốc thành demo/out/<tên>-co-tieng.mp4.
// Lời dẫn từng cảnh: docs/KICH_BAN_VIDEO.md (số cảnh trùng số file giọng).
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const BASE = process.env.BASE ?? "http://localhost:3100";
const MOCK = process.env.MOCK === "1";
const PASS = process.env.TOUR_PASSWORD ?? (MOCK ? "matkhau123" : "12345678");
const CLIENT = process.env.TOUR_CLIENT ?? (MOCK ? "client@demo.vn" : "client1@demo.test");
const MANAGER = process.env.TOUR_MANAGER ?? (MOCK ? "manager@demo.vn" : "manager@demo.test");
const SLOW = Number(process.env.TOUR_SPEED ?? 1); // 1 = bình thường; 1.5 = chậm hơn 1,5 lần
const CAPTIONS = process.env.TOUR_CAPTIONS !== "0"; // TOUR_CAPTIONS=0: không chèn phụ đề vào hình (để lồng tiếng/tự thêm phụ đề sau)
const OUT = fileURLToPath(new URL("./out", import.meta.url)); // luôn nằm cạnh script, chạy từ thư mục nào cũng được
const VOICE_DIR = process.env.TOUR_VOICE_DIR ?? fileURLToPath(new URL("./voice", import.meta.url));
const VOICE_OFFSET_MS = Number(process.env.TOUR_VOICE_OFFSET_MS ?? 300); // video bắt đầu ghi sớm hơn mốc đo một chút; chỉnh nếu tiếng lệch hình
mkdirSync(OUT, { recursive: true });

// Giọng đọc: {số cảnh -> {file, giây}}. Không có thư mục/file thì chạy như cũ (chỉ có hình).
const voice = {};
try {
  for (const f of readdirSync(VOICE_DIR)) {
    const m = /^(\d\d)\.(mp3|wav|m4a|ogg)$/i.exec(f);
    if (!m) continue;
    const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", join(VOICE_DIR, f)], { encoding: "utf8" });
    const sec = parseFloat(r.stdout);
    if (Number.isFinite(sec)) voice[Number(m[1])] = { file: join(VOICE_DIR, f), sec };
    else console.log(`  (không đo được độ dài ${f}: cần ffprobe trong PATH)`);
  }
} catch { /* chưa có thư mục voice */ }
const hasVoice = Object.keys(voice).length > 0;

const wait = (p, ms) => p.waitForTimeout(ms * SLOW);

// Phụ đề dưới màn hình; không ảnh hưởng giao diện thật (chèn thẻ riêng, gỡ khi đổi cảnh).
async function caption(p, text) {
  if (!CAPTIONS) return;
  await p.evaluate((t) => {
    let el = document.getElementById("tour-cap");
    if (!el) {
      el = document.createElement("div");
      el.id = "tour-cap";
      el.style.cssText = "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;max-width:1100px;padding:10px 20px;border-radius:8px;background:rgba(0,0,0,.78);color:#fff;font:600 22px system-ui,sans-serif;text-align:center;pointer-events:none";
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}

let t0 = Date.now();
const starts = {}; // số cảnh -> mili giây kể từ đầu video, nơi giọng bắt đầu
const rel = () => Date.now() - t0;
const begin = (n) => { if (voice[n]) starts[n] = rel(); };
// Giữ nguyên cảnh cho tới khi giọng đọc xong (cộng 0,5 giây thở).
const finish = async (p, n) => {
  if (!voice[n]) return;
  const left = starts[n] + voice[n].sec * 1000 + 500 - rel();
  if (left > 0) await p.waitForTimeout(left);
};

// Con trỏ chuột hiện trong video (Playwright không vẽ con trỏ) và đi tới phần tử rồi mới bấm, như người thật.
const CURSOR = () => {
  addEventListener("DOMContentLoaded", () => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;z-index:2147483647;width:22px;height:22px;border-radius:50%;background:rgba(255,200,0,.55);border:2px solid #fff;pointer-events:none;transform:translate(-50%,-50%);left:-50px;top:-50px";
    document.documentElement.appendChild(d);
    addEventListener("mousemove", (e) => { d.style.left = e.clientX + "px"; d.style.top = e.clientY + "px"; }, true);
  });
};
async function clickLike(p, loc) {
  await loc.scrollIntoViewIfNeeded();
  const bb = await loc.boundingBox();
  if (bb) { await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 28 }); await wait(p, 450); }
  await loc.click();
}
// Chờ trang tải xong thật sự (không quay màn hình chờ): mạng yên, rồi biểu đồ (nếu có) và một nhịp cho số liệu hiện ra.
async function settle(p) {
  await p.waitForLoadState("networkidle");
  if (/\/trade\//.test(p.url())) await p.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
  await wait(p, 1200);
}
// Bấm mục trên thanh menu (thanh bên ở các trang thường, thanh trên ở màn hình giao dịch).
async function goNav(p, label) {
  const link = p.locator(`nav[aria-label="Menu chính"] a:visible, nav[aria-label="Menu chính (thanh trên)"] a:visible`).filter({ hasText: label }).first();
  await clickLike(p, link);
  await settle(p);
}
// Từ trang Thị trường: chọn tab Tất cả, gõ mã vào ô tìm, bấm "Giao dịch" đúng mã.
async function openSymbol(p, query, symbol) {
  if (!p.url().endsWith("/markets")) await goNav(p, "Thị trường");
  await clickLike(p, p.getByRole("tab", { name: "Tất cả" }));
  await wait(p, 600);
  const box = p.locator("#mk-search");
  await clickLike(p, box);
  await box.fill("");
  await box.pressSequentially(query, { delay: 130 });
  await wait(p, 1200);
  await clickLike(p, p.getByRole("link", { name: `Giao dịch ${symbol}`, exact: true }));
  await settle(p);
}
async function stay(p, text, ms, n) {
  if (n !== undefined) begin(n);
  await caption(p, text);
  await wait(p, ms);
  if (n !== undefined) await finish(p, n);
}

async function login(p, email, n) {
  if (n === 1) begin(0);
  await p.goto(`${BASE}/login`);
  await p.waitForLoadState("networkidle");
  await caption(p, "Đăng nhập: JWT + phiên lưu ở Redis, mật khẩu băm");
  if (n === 1) { await finish(p, 0); begin(1); }
  await wait(p, 1200);
  await clickLike(p, p.locator("#email"));
  await p.locator("#email").pressSequentially(email, { delay: 70 });
  await clickLike(p, p.locator("#password"));
  await p.locator("#password").pressSequentially(PASS, { delay: 70 });
  await wait(p, 600);
  await clickLike(p, p.getByRole("button", { name: "Đăng nhập" }));
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await settle(p);
  if (n === 1) await finish(p, 1);
}

const FLOW = readFileSync(fileURLToPath(new URL("./flow.html", import.meta.url)), "utf8");
// Lớp phủ sơ đồ luồng dữ liệu lên đúng trang đang mở (không tải lại trang), rồi gỡ ra.
async function showFlow(p, ms) {
  await p.evaluate((h) => { const d = document.createElement("div"); d.id = "tour-flow-host"; d.innerHTML = h; document.body.appendChild(d); }, FLOW);
  await wait(p, ms);
  await p.evaluate(() => document.getElementById("tour-flow-host")?.remove());
}
// Một bước phụ hỏng thì ghi lại rồi đi tiếp, không làm hỏng cả đoạn quay.
async function tryDo(label, fn) {
  try { await fn(); } catch (e) { console.log(`  (bỏ qua ${label}: ${String(e).split("\n")[0]})`); }
}
// Thanh công cụ vẽ dọc: bấm nhóm để mở danh sách rồi bấm công cụ (id rỗng = Con trỏ).
async function pickTool(p, id) {
  if (!id) { await clickLike(p, p.getByRole("button", { name: "Con trỏ (thoát công cụ)" })); return; }
  const t = p.locator(`[data-tool="${id}"]`);
  for (const g of await p.locator("[data-tool-group]").all()) {
    if (await t.isVisible()) break;
    await clickLike(p, g); await wait(p, 500);
  }
  await clickLike(p, t);
}
// Chọn công cụ vẽ rồi bấm/kéo trên biểu đồ theo tỉ lệ (x, y) của khung biểu đồ.
async function draw(p, tool, pts) {
  await pickTool(p, tool);
  const b = await p.getByTestId("chart").boundingBox();
  for (const [fx, fy] of pts) {
    const x = b.x + b.width * fx, y = b.y + b.height * fy;
    await p.mouse.move(x, y, { steps: 30 }); await wait(p, 450);
    await p.mouse.click(x, y); await wait(p, 350);
  }
  await wait(p, 900);
}
const timeframe = (p, label) => clickLike(p, p.getByRole("radio", { name: label, exact: true }));

const sweepChart = async (p) => {
  for (const [x, y] of [[600, 400], [900, 420], [1200, 380], [1500, 450], [1000, 500]]) { await p.mouse.move(x, y, { steps: 25 }); await wait(p, 700); }
};

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } });
await ctx.addInitScript(CURSOR);
const p = await ctx.newPage();
t0 = Date.now();
const mark = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);

try {
  // Số cảnh = số file giọng (00.mp3 ... 12.mp3). Lời dẫn: docs/KICH_BAN_VIDEO.md
  // 0 + 1: mở đầu trên trang đăng nhập, rồi gõ đăng nhập
  mark("1 đăng nhập khách");
  await login(p, CLIENT, 1);

  mark("2 tổng quan");
  await stay(p, "Tổng quan tài khoản demo: tiền ảo, số dư lấy từ sổ cái bút toán kép", 5000, 2);

  mark("3 thị trường");
  begin(3);
  await goNav(p, "Thị trường");
  await caption(p, "Hơn 200 hợp đồng: crypto, vàng, dầu, chỉ số, cổ phiếu. Cột Tâm lý là RSI từng mã");
  await wait(p, 4500);
  await finish(p, 3);

  mark("4 biểu đồ và khung thời gian");
  begin(4);
  await openSymbol(p, "XRP", "XRP-USDT-SWAP");
  await caption(p, "Biểu đồ nến: đổi khung thời gian, rê chuột xem giá từng nến");
  await sweepChart(p);
  await tryDo("khung 15m", () => timeframe(p, "15m")); await settle(p);
  await tryDo("khung 1h", () => timeframe(p, "1h")); await settle(p);
  await tryDo("khung 5m", () => timeframe(p, "5m")); await settle(p);
  await finish(p, 4);

  mark("5 chỉ báo");
  begin(5);
  await caption(p, "Chỉ báo: bấm Chỉ báo, chọn RSI, tính ngay trên trình duyệt");
  await tryDo("mở bảng chỉ báo", async () => {
    await clickLike(p, p.getByRole("button", { name: "Chỉ báo" }));
    await wait(p, 1500);
    await clickLike(p, p.getByRole("button", { name: "Thêm RSI" }));
    await wait(p, 1500);
    await p.keyboard.press("Escape");
  });
  await wait(p, 3000);
  await finish(p, 5);

  mark("6 công cụ vẽ");
  begin(6);
  await caption(p, "Công cụ vẽ: đường xu hướng, đường ngang, Fibonacci, vùng giá");
  await tryDo("vẽ xu hướng", () => draw(p, "trend", [[0.35, 0.42], [0.62, 0.30]]));
  await tryDo("vẽ đường ngang", () => draw(p, "horizontal", [[0.5, 0.52]]));
  await tryDo("vẽ Fibonacci", () => draw(p, "fibonacci", [[0.42, 0.28], [0.70, 0.50]]));
  await tryDo("vẽ vùng giá", () => draw(p, "rectangle", [[0.72, 0.30], [0.90, 0.46]]));
  await tryDo("hoàn tác", () => clickLike(p, p.getByRole("button", { name: "Hoàn tác bản vẽ" })));
  await tryDo("thoát công cụ", () => pickTool(p, ""));
  await wait(p, 2000);
  await finish(p, 6);

  // 13: kéo giãn và toàn màn hình biểu đồ (số 13 và 14 là cảnh thêm sau; vẫn đặt đúng chỗ trong mạch quay)
  mark("13 kéo giãn biểu đồ");
  begin(13);
  await caption(p, "Kéo thanh giữa để nới biểu đồ, nhấp đúp để về như cũ, nút góc phải để xem toàn màn hình");
  await tryDo("kéo thanh chia", async () => {
    const sep = p.getByRole("separator", { name: /chiều cao biểu đồ/ });
    const bb = await sep.boundingBox();
    await p.mouse.move(bb.x + 300, bb.y + bb.height / 2, { steps: 25 }); await wait(p, 500);
    await p.mouse.down(); await p.mouse.move(bb.x + 300, bb.y + bb.height / 2 + 200, { steps: 40 }); await p.mouse.up();
    await wait(p, 2500);
    await sep.dblclick(); await wait(p, 1500);
  });
  await tryDo("toàn màn hình", async () => {
    await clickLike(p, p.getByRole("button", { name: "Xem biểu đồ toàn màn hình" }));
    await wait(p, 3000);
    await p.keyboard.press("Escape"); await wait(p, 1200);
  });
  await finish(p, 13);

  mark("7 luồng dữ liệu");
  begin(7);
  await showFlow(p, 15500);
  await finish(p, 7);

  mark("8 phiếu lệnh");
  begin(8);
  await caption(p, "Phiếu lệnh: nhập số lượng, hệ thống tính phí, giá cháy, giá tối thiểu và tối đa. Chưa bấm đặt lệnh");
  await tryDo("nhập số lượng", async () => {
    const q = p.getByLabel("Số lượng (USD)");
    await clickLike(p, q);
    await q.pressSequentially("500", { delay: 140 });
    await wait(p, 1800);
    await clickLike(p, p.getByLabel("TP/SL (chốt lời, cắt lỗ)"));
    await wait(p, 2500);
  });
  await wait(p, 2000);
  await finish(p, 8);

  // 14: đặt một lệnh thử (tiền ảo) rồi đóng nhanh bằng nhãn trên biểu đồ
  mark("14 nhãn vị thế và đóng nhanh");
  begin(14);
  await caption(p, "Lệnh khớp: đường ngang đúng giá vào, nhãn Long/Short, khối lượng, lãi lỗ chạy theo giá. Rê chuột hiện dấu X, bấm thì hỏi chốt lệnh");
  await tryDo("bỏ TP/SL nháp", () => clickLike(p, p.getByLabel("TP/SL (chốt lời, cắt lỗ)")));
  await tryDo("đặt lệnh Long thử", async () => {
    await clickLike(p, p.getByRole("button", { name: "Mua / Long" }));
    await clickLike(p, p.getByRole("dialog").getByRole("button", { name: "Xác nhận đặt lệnh" }));
    await p.locator('[data-testid^="pos-tag-"]').first().waitFor({ state: "visible", timeout: 20_000 });
    await wait(p, 3500);
  });
  await tryDo("đóng nhanh từ nhãn", async () => {
    const tag = p.locator('[data-testid^="pos-tag-"]:not([data-testid^="pos-tag-pnl"])').filter({ hasText: "Long" }).last();
    const bb = await tag.boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 30 }); await wait(p, 900);
    await clickLike(p, tag.getByRole("button", { name: /Chốt lệnh \d+/ })); await wait(p, 2200);
    await clickLike(p, tag.getByRole("button", { name: "Chốt", exact: true })); await wait(p, 2500);
  });
  await finish(p, 14);

  mark("9 vàng");
  begin(9);
  await openSymbol(p, "XAU", "XAU-USDT-SWAP");
  await stay(p, "Vàng: hợp đồng vĩnh cửu XAU-USDT trên OKX, giá và nến thật. Vàng và dầu đặt theo số hợp đồng", 5000);
  await finish(p, 9);

  mark("10 ví");
  begin(10);
  await goNav(p, "Ví");
  await stay(p, "Ví: số dư demo, lịch sử sổ cái. Tài khoản Live chỉ nạp qua VNPay sandbox", 5000);
  await finish(p, 10);

  // 11: khu nhân viên: đăng xuất bằng nút trên cùng rồi đăng nhập quản lý; một giọng đọc phủ cả 3 trang
  mark("11 khu nhân viên");
  await clickLike(p, p.getByRole("button", { name: "Đăng xuất" }));
  await p.waitForURL(/\/login/, { timeout: 30_000 });
  await login(p, MANAGER);
  begin(11);
  await stay(p, "Khu nhân viên: quản lý thấy toàn bộ khách và hàng đợi", 3500);
  await goNav(p, "Hàng đợi");
  await stay(p, "Duyệt nạp rút: không tự duyệt, từ chối phải có lý do, duyệt ghi bút toán kép", 5500);
  await goNav(p, "Cây IB");
  await stay(p, "Cây IB: hoa hồng chia theo từng cấp, tổng không vượt rebate của IB gốc", 5500);
  await finish(p, 11);

  // 12: kết (đứng yên ở trang cuối cho giọng kết đọc xong)
  if (voice[12]) { begin(12); await finish(p, 12); }
  mark("xong");
} finally {
  const v = p.video();
  await ctx.close();
  await browser.close();
  try {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const file = join(OUT, `tour-${stamp}.webm`);
    renameSync(await v.path(), file);
    console.log("Video:", file);
    if (hasVoice) mixVoice(file, join(OUT, `tour-${stamp}-co-tieng.mp4`));
  } catch (e) { console.log("Không đổi tên được video:", String(e).split("\n")[0]); }
}

// Ghép giọng vào video: mỗi file lùi (adelay) tới mốc bắt đầu của cảnh nó.
function mixVoice(video, outFile) {
  const ns = Object.keys(starts).map(Number).sort((a, b) => a - b);
  if (ns.length === 0) return;
  const args = ["-y", "-loglevel", "error", "-i", video];
  for (const n of ns) args.push("-i", voice[n].file);
  const parts = ns.map((n, k) => `[${k + 1}:a]adelay=${Math.max(0, Math.round(starts[n] + VOICE_OFFSET_MS))}:all=1[a${k}]`);
  const filter = `${parts.join(";")};${ns.map((_, k) => `[a${k}]`).join("")}amix=inputs=${ns.length}:normalize=0[a]`;
  args.push("-filter_complex", filter, "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", outFile);
  const r = spawnSync("ffmpeg", args, { encoding: "utf8" });
  if (r.status === 0) console.log("Video có tiếng:", outFile, "| cảnh có giọng:", ns.join(", "));
  else console.log("Ghép tiếng lỗi (cần ffmpeg trong PATH):", (r.stderr || String(r.error)).slice(0, 300));
}
