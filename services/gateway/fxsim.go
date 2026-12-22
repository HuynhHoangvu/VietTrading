package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Nguồn giá ngoại hối MÔ PHỎNG (GATEWAY_SOURCE=fxsim). KHÔNG phải giá liên ngân hàng thời gian thực.
// Mốc neo là tỷ giá tham chiếu hằng ngày của ECB (fx_anchor.json, do scripts/fx_anchor.py tải); giá dao động quanh neo bằng hàm TẤT ĐỊNH của
// (hạt giống, symbol, thời điểm ms): tổng các tầng nhiễu giá trị nội suy, nên luôn nằm trong biên ~0,64% quanh neo và khởi động lại không làm giá nhảy.
// Đây là bản Go của services/collector/fx_model.py (lịch sử trong DB): cả hai dùng số NGUYÊN và cùng một bộ giá trị kiểm trong test.
// Giá tính theo "điểm" (1 điểm = 1 tick = 10^-decimals; 1 pip = 10 điểm). Thứ bảy, chủ nhật (UTC) thị trường đóng: không phát tick,
// Producer sẽ phát tick stale khi im lặng.

const fxS = 1 << 20

// chu kỳ (ms) và biên độ (ppm của giá neo) từng tầng: 2 ngày, 1 ngày, 4 giờ, 1 giờ, 15 phút, 5 phút, 1 phút, 20 giây, 5 giây. Tổng 5570 ppm.
var fxOctaves = [...][2]int64{{172_800_000, 1800}, {86_400_000, 1400}, {14_400_000, 900}, {3_600_000, 600}, {900_000, 350}, {300_000, 200}, {60_000, 150}, {20_000, 100}, {5_000, 70}}

const fxDefaultSeed = 20260101

func splitmix64(x uint64) uint64 {
	x += 0x9E3779B97F4A7C15
	z := (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9
	z = (z ^ (z >> 27)) * 0x94D049BB133111EB
	return z ^ (z >> 31)
}

func fnv1a64(s string) uint64 {
	h := uint64(0xCBF29CE484222325)
	for i := 0; i < len(s); i++ {
		h = (h ^ uint64(s[i])) * 0x100000001B3
	}
	return h
}

func fxKey(seed int64, sym string) uint64 { return uint64(seed) ^ fnv1a64(sym) }

func fxNoise(key uint64, k int, n int64) int64 {
	return int64(splitmix64(splitmix64(key^(uint64(k+1)*0x9E3779B97F4A7C15))^uint64(n))>>44) - (1 << 19)
}

// fxOffsetPpm: độ lệch so với neo (ppm) tại t ms; |kết quả| <= 5570. `>>` trên số nguyên có dấu là dịch số học, khớp Python.
func fxOffsetPpm(key uint64, t int64) int64 {
	if t < 0 {
		t = 0
	}
	var total int64
	for k, o := range fxOctaves {
		p, a := o[0], o[1]
		n, rem := t/p, t%p
		u := (rem << 20) / p
		w := (u * u * (3*fxS - 2*u)) / (fxS * fxS) // smoothstep 0..fxS
		v := (fxNoise(key, k, n)*(fxS-w) + fxNoise(key, k, n+1)*w) >> 20
		total += (a * v) >> 19
	}
	return total
}

func floorDiv(a, b int64) int64 {
	q := a / b
	if a%b != 0 && (a < 0) != (b < 0) {
		q--
	}
	return q
}

func fxMid(key uint64, anchorPts, volPermille, t int64) int64 {
	return anchorPts + floorDiv(anchorPts*fxOffsetPpm(key, t)*volPermille, 1_000_000_000)
}

// fxQuote: bid = mid - spread/2, ask = bid + spread nên ask - bid đúng bằng spread.
func fxQuote(mid, spreadPts int64) (bid, ask int64) {
	bid = mid - spreadPts/2
	return bid, bid + spreadPts
}

func fxClosed(t time.Time) bool {
	wd := t.UTC().Weekday()
	return wd == time.Saturday || wd == time.Sunday
}

// fxFmt: số điểm -> chuỗi thập phân đúng `dec` chữ số lẻ (1070700 điểm, dec 5 -> "10.70700").
func fxFmt(pts int64, dec int) string {
	s := strconv.FormatInt(pts, 10)
	if len(s) <= dec {
		s = strings.Repeat("0", dec-len(s)+1) + s
	}
	return s[:len(s)-dec] + "." + s[len(s)-dec:]
}

type FXPair struct {
	Symbol                            string
	AnchorPts, SpreadPts, VolPermille int64
	Decimals                          int
}

type fxAnchorFile struct {
	EcbDate string `json:"ecb_date"`
	Pairs   map[string]struct {
		Rate        string `json:"rate"`
		Decimals    int    `json:"decimals"`
		SpreadPips  string `json:"spread_pips"`
		VolPermille int64  `json:"vol_permille"`
	} `json:"pairs"`
}

// ParseFXAnchor đọc fx_anchor.json; số liệu sai là lỗi (không đoán): rate phải khớp số chữ số lẻ, spread phải ra số điểm nguyên >= 1, hệ số biến động trong [1,1500].
func ParseFXAnchor(b []byte) ([]FXPair, error) {
	var f fxAnchorFile
	if err := json.Unmarshal(b, &f); err != nil {
		return nil, fmt.Errorf("fx_anchor: %w", err)
	}
	var out []FXPair
	for sym, p := range f.Pairs {
		if !symRe.MatchString(sym) {
			return nil, fmt.Errorf("fx_anchor: symbol %q không hợp lệ", sym)
		}
		if p.Decimals < 1 || p.Decimals > 8 {
			return nil, fmt.Errorf("fx_anchor: %s decimals %d ngoài [1,8]", sym, p.Decimals)
		}
		unit := int64(1)
		for i := 0; i < 8-p.Decimals; i++ {
			unit *= 10
		}
		rate, err := scaled(p.Rate)
		if err != nil || rate <= 0 || rate%unit != 0 {
			return nil, fmt.Errorf("fx_anchor: %s rate %q không hợp lệ với %d chữ số lẻ", sym, p.Rate, p.Decimals)
		}
		sp, err := scaled(p.SpreadPips)
		if err != nil || sp%10_000_000 != 0 || sp/10_000_000 < 1 {
			return nil, fmt.Errorf("fx_anchor: %s spread_pips %q không ra số điểm nguyên >= 1 (1 pip = 10 điểm)", sym, p.SpreadPips)
		}
		vol := p.VolPermille
		if vol == 0 {
			vol = 1000
		}
		if vol < 1 || vol > 1500 {
			return nil, fmt.Errorf("fx_anchor: %s vol_permille %d ngoài [1,1500]", sym, vol)
		}
		out = append(out, FXPair{Symbol: sym, AnchorPts: rate / unit, SpreadPts: sp / 10_000_000, VolPermille: vol, Decimals: p.Decimals})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("fx_anchor: không có cặp nào")
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Symbol < out[j].Symbol })
	return out, nil
}

func LoadFXAnchor(path string) ([]FXPair, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseFXAnchor(b)
}

// NewFXSim dựng nguồn từ cấu hình: GATEWAY_FX_ANCHOR_FILE (mặc định /fx_anchor.json), GATEWAY_FX_SEED, GATEWAY_FX_TICK_MS (mặc định 1000).
func NewFXSim(cfg *Config) (*FXSimSource, error) {
	pairs, err := LoadFXAnchor(env("GATEWAY_FX_ANCHOR_FILE", "/fx_anchor.json"))
	if err != nil {
		return nil, err
	}
	return &FXSimSource{Pairs: pairs, Timeframes: cfg.Timeframes, Seed: int64(envInt("GATEWAY_FX_SEED", fxDefaultSeed)),
		Every: time.Duration(envInt("GATEWAY_FX_TICK_MS", 1000)) * time.Millisecond}, nil
}

type FXSimSource struct {
	Pairs      []FXPair
	Timeframes []string
	Seed       int64
	Every      time.Duration
	Now        func() time.Time // test có thể thay
}

func (f *FXSimSource) Run(ctx context.Context, emit func(any)) error {
	now, every := f.Now, f.Every
	if now == nil {
		now = time.Now
	}
	if every <= 0 {
		every = time.Second
	}
	type bar struct{ t, o, h, l, c, vol int64 }
	bars := map[string]*bar{}
	keys := make([]uint64, len(f.Pairs))
	for i, p := range f.Pairs {
		keys[i] = fxKey(f.Seed, p.Symbol)
	}
	mk := func(sym string, dec int, tf string, b *bar, closed bool) Candle {
		return Candle{V: 1, Type: "candle", Symbol: sym, Timeframe: tf, Time: b.t, Open: fxFmt(b.o, dec), High: fxFmt(b.h, dec), Low: fxFmt(b.l, dec),
			Close: fxFmt(b.c, dec), Volume: strconv.FormatInt(b.vol, 10), Closed: closed}
	}
	tk := time.NewTicker(every)
	defer tk.Stop()
	for {
		ts := now()
		for i, p := range f.Pairs {
			for _, tf := range f.Timeframes { // nến đã hết khung (kể cả cuối tuần) thì đóng ngay, không đợi tick sau
				if b := bars[p.Symbol+tf]; b != nil && b.t+tfSeconds[tf] <= ts.Unix() {
					emit(mk(p.Symbol, p.Decimals, tf, b, true))
					delete(bars, p.Symbol+tf)
				}
			}
			if fxClosed(ts) {
				continue
			}
			mid := fxMid(keys[i], p.AnchorPts, p.VolPermille, ts.UnixMilli())
			bid, ask := fxQuote(mid, p.SpreadPts)
			emit(Tick{V: 1, Type: "tick", Symbol: p.Symbol, Ts: ts.UnixMilli(), Bid: fxFmt(bid, p.Decimals), Ask: fxFmt(ask, p.Decimals), Last: fxFmt(mid, p.Decimals)})
			for _, tf := range f.Timeframes {
				sec := tfSeconds[tf]
				start := ts.Unix() / sec * sec
				b := bars[p.Symbol+tf]
				if b == nil {
					b = &bar{t: start, o: mid, h: mid, l: mid}
					bars[p.Symbol+tf] = b
				}
				b.h, b.l, b.c, b.vol = max(b.h, mid), min(b.l, mid), mid, b.vol+1
				emit(mk(p.Symbol, p.Decimals, tf, b, false))
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case <-tk.C:
		}
	}
}
