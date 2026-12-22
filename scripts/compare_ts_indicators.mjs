// Đối chiếu file chỉ báo TypeScript của web-v2 với tests/fixtures/ohlcv/expected.json (tính độc lập bằng Fraction).
// Chạy: node scripts/compare_ts_indicators.mjs   (Node >= 22.18 hoặc 24: chạy .ts trực tiếp, chỉ bỏ kiểu). Không sửa web-v2/.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const v2 = await import(pathToFileURL(resolve(root, 'web-v2/src/lib/charts/indicators.ts')).href);
const exp = JSON.parse(readFileSync(resolve(root, 'tests/fixtures/ohlcv/expected.json'), 'utf8'));
const TOL = 1e-9;
const rows = [];

// độ lệch lớn nhất |got-want| chia thang đo (giá đóng cửa của nến đó; RSI chia 100) để MACD gần 0 không làm số tương đối phình; đếm cả chỗ null lệch nhau
function dev(got, want, scale) {
  let max = 0, at = -1, nullMismatch = 0, compared = 0;
  for (let i = 0; i < want.length; i++) {
    const w = want[i] === null ? null : Number(want[i]);
    const g = got[i] === undefined ? null : got[i];
    if ((w === null) !== (g === null)) { nullMismatch++; continue; }
    if (w === null) continue;
    compared++;
    const d = Math.abs(g - w) / scale(i);
    if (d > max) { max = d; at = i; }
  }
  return { max, at, nullMismatch, compared };
}
let CL = [];
const report = (fx, lib, name, got, want) => {
  const r = dev(got, want, name.startsWith('rsi') ? () => 100 : (i) => CL[i]);
  rows.push({ fx, lib, name, ...r, ok: r.max <= TOL && r.nullMismatch === 0 });
};
// web/ trả Pt[] bắt đầu ở nến n-1: đặt lại về mảng cùng độ dài
const fromPts = (pts, times) => { const m = new Map(pts.map((p) => [p.time, p.value])); return times.map((t) => (m.has(t) ? m.get(t) : null)); };

for (const [fx, d] of Object.entries(exp.fixtures)) {
  const close = d.close.map(Number); CL = close; const I = d.indicators, T = d.times;
  report(fx, 'web-v2', 'sma20', v2.sma(close, 20), I.sma20);
  report(fx, 'web-v2', 'sma50', v2.sma(close, 50), I.sma50);
  for (const n of [12, 20, 26, 50]) report(fx, 'web-v2', `ema${n}`, v2.ema(close, n), I[`ema${n}`]);
  const b = v2.bollinger(close, 20, 2);
  report(fx, 'web-v2', 'bb_mid', b.mid, I.bb_mid); report(fx, 'web-v2', 'bb_up', b.upper, I.bb_up); report(fx, 'web-v2', 'bb_lo', b.lower, I.bb_lo);
  report(fx, 'web-v2', 'rsi14', v2.rsi(close, 14), I.rsi14);
  const m = v2.macd(close, 12, 26, 9);
  report(fx, 'web-v2', 'macd', m.macd, I.macd); report(fx, 'web-v2', 'macd_signal', m.signal, I.macd_signal); report(fx, 'web-v2', 'macd_hist', m.hist, I.macd_hist);
}
console.log('fixture | thư viện | chỉ báo | số điểm so | lệch lớn nhất (chia giá đóng; RSI chia 100) | null lệch | đạt (<= 1e-9)');
for (const r of rows) console.log(`${r.fx} | ${r.lib} | ${r.name} | ${r.compared} | ${r.max.toExponential(2)} | ${r.nullMismatch} | ${r.ok ? 'ĐẠT' : 'KHÔNG ĐẠT'}`);
console.log(`Tổng: ${rows.filter((r) => r.ok).length}/${rows.length} đạt`);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
