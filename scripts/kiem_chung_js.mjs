// Giá trị chỉ báo của hai thư viện npm (technicalindicators, trading-signals) trên 30 nến của docs/KIEM_CHUNG_CHI_BAO.md, in ra JSON.
// Gọi bởi scripts/gen_kiem_chung_doc.py. Chạy: node scripts/kiem_chung_js.mjs tests/fixtures/ohlcv/kiem_chung_30_nen.csv
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..', 'web-v2');
const ti = createRequire(resolve(web, 'package.json'))('technicalindicators');
const ts = await import(pathToFileURL(resolve(web, 'node_modules/trading-signals/dist/index.js')).href);
const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').map(Number));
const [t, , h, l, c, v] = [0, 1, 2, 3, 4, 5].map((i) => rows.map((r) => r[i])), N = c.length;
const tail = (a) => { const o = new Array(N).fill(null); a.forEach((x, i) => { o[N - a.length + i] = x; }); return o; };
const run = (ind, xs, pick = (r) => r) => xs.map((x) => { const r = ind.add(x); return r == null ? null : pick(r); });
const cs = rows.map((_, i) => ({ high: h[i], low: l[i], close: c[i], volume: v[i] }));
const sk = ti.Stochastic.calculate({ high: h, low: l, close: c, period: 7, signalPeriod: 3 });
const mm = ti.MACD.calculate({ values: c, fastPeriod: 6, slowPeriod: 13, signalPeriod: 4, SimpleMAOscillator: false, SimpleMASignal: false });
const bb = ti.BollingerBands.calculate({ period: 10, values: c, stdDev: 2 });
// VWAP neo ngày UTC: chạy lại thư viện cho từng ngày
const day = (i) => Math.floor(t[i] / 86400);
const perDay = (f) => { const o = new Array(N).fill(null); for (let s = 0, i = 1; i <= N; i++) if (i === N || day(i) !== day(s)) { f(s, i).forEach((x, k) => { o[s + k] = x; }); s = i; } return o; };
const sm = (k) => (r) => r[k];
const out = {
  technicalindicators: {
    sma10: tail(ti.SMA.calculate({ period: 10, values: c })), ema10: tail(ti.EMA.calculate({ period: 10, values: c })), wma10: tail(ti.WMA.calculate({ period: 10, values: c })),
    bb_up: tail(bb.map((x) => x.upper)), bb_lo: tail(bb.map((x) => x.lower)), rsi7: tail(ti.RSI.calculate({ period: 7, values: c })),
    macd: tail(mm.map((x) => x.MACD)), macd_signal: tail(mm.map((x) => x.signal)), atr7: tail(ti.ATR.calculate({ period: 7, high: h, low: l, close: c })),
    cci10: tail(ti.CCI.calculate({ period: 10, high: h, low: l, close: c })), // technicalindicators: k là %K thô (14 -> 7), d = SMA(3) của k, tức đúng %K đã làm mượt của dự án; thư viện không có %D thứ hai
    stoch_k: tail(sk.map((x) => x.d)), stoch_d: null,
    sar: tail(ti.PSAR.calculate({ high: h, low: l, step: 0.02, max: 0.2 })), obv: tail(ti.OBV.calculate({ close: c, volume: v })),
    vwap: perDay((s, e) => ti.VWAP.calculate({ high: h.slice(s, e), low: l.slice(s, e), close: c.slice(s, e), volume: v.slice(s, e) })),
  },
  'trading-signals': {
    sma10: run(new ts.SMA(10), c), wma10: run(new ts.WMA(10), c), rsi7: run(new ts.RSI(7), c), atr7: run(new ts.ATR(7), cs), cci10: run(new ts.CCI(10), cs),
    vwma10: run(new ts.VWMA(10), cs), supertrend: run(new ts.SuperTrend({ interval: 5, multiplier: 2 }), cs, (r) => r.supertrend),
    bb_up: run(new ts.BollingerBands(10, 2), c, sm('upper')), bb_lo: run(new ts.BollingerBands(10, 2), c, sm('lower')),
    stoch_k: run(new ts.StochasticOscillator({ kPeriod: 7, kSlowingPeriod: 3, dPeriod: 3 }), cs, sm('stochK')), stoch_d: run(new ts.StochasticOscillator({ kPeriod: 7, kSlowingPeriod: 3, dPeriod: 3 }), cs, sm('stochD')),
    sar: run(new ts.PSAR({ accelerationStep: 0.02, accelerationMax: 0.2 }), cs), obv: run(new ts.OBV(2), cs),
    vwap: perDay((s, e) => { const w = new ts.VWAP(); return cs.slice(s, e).map((x) => w.add(x)); }),
  },
};
console.log(JSON.stringify(out));
