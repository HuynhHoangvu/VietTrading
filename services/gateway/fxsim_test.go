package main

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
)

// Giá trị kiểm tính bằng Python (services/collector/fx_model.py, tests/test_fx_model.py dùng đúng các số này): Go và Python phải cho cùng kết quả.
func TestFXModelMatchesPythonVectors(t *testing.T) {
	cases := []struct {
		sym             string
		seed, anchor    int64
		vol, at, off, m int64
	}{
		{"EURUSD", fxDefaultSeed, 107070, 1000, 0, 2204, 107305},
		{"EURUSD", fxDefaultSeed, 107070, 1000, 1_700_000_000_000, -493, 107017}, // độ lệch âm: dịch số học và floorDiv khớp Python
		{"EURUSD", fxDefaultSeed, 107070, 1000, 1_766_400_000_123, 451, 107118},
		{"GBPJPY", fxDefaultSeed, 206644, 1150, 0, -429, 206542},
		{"GBPJPY", fxDefaultSeed, 206644, 1150, 1_766_577_600_999, -1144, 206372},
		{"USDJPY", fxDefaultSeed, 161623, 1000, 1_999_999_999_999, 2828, 162080},
		{"EURUSD", 7, 107070, 1000, 0, 1671, 107070 + floorDiv(107070*1671*1000, 1_000_000_000)},
	}
	for _, c := range cases {
		k := fxKey(c.seed, c.sym)
		if got := fxOffsetPpm(k, c.at); got != c.off {
			t.Errorf("%s seed %d t=%d: offset %d, cần %d", c.sym, c.seed, c.at, got, c.off)
		}
		if got := fxMid(k, c.anchor, c.vol, c.at); got != c.m {
			t.Errorf("%s seed %d t=%d: mid %d, cần %d", c.sym, c.seed, c.at, got, c.m)
		}
	}
}

func loadTestPairs(t *testing.T) []FXPair {
	t.Helper()
	p, err := LoadFXAnchor("fx_anchor.json")
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestFXAnchorFileHasTenPairs(t *testing.T) {
	want := "AUDUSD EURGBP EURJPY EURUSD GBPJPY GBPUSD NZDUSD USDCAD USDCHF USDJPY"
	var got []string
	for _, p := range loadTestPairs(t) {
		got = append(got, p.Symbol)
	}
	if strings.Join(got, " ") != want {
		t.Fatalf("cặp = %v", got)
	}
}

// Tính tay: EURUSD spread 1,0 pip = 10 điểm (tick 0,00001). mid 1.07118 -> bid 1.07113, ask 1.07123 (cách nhau 0,00010).
// USDJPY 1,0 pip = 10 điểm (tick 0,001): mid 161.623 -> bid 161.618, ask 161.628 (cách nhau 0,010).
// Spread lẻ điểm (số điểm lẻ): 9 điểm quanh mid 161.623 -> bid 161.619, ask 161.628 (ask - bid vẫn đúng 9).
func TestFXSpreadByHand(t *testing.T) {
	bid, ask := fxQuote(107118, 10)
	if fxFmt(bid, 5) != "1.07113" || fxFmt(ask, 5) != "1.07123" {
		t.Fatalf("EURUSD %s/%s", fxFmt(bid, 5), fxFmt(ask, 5))
	}
	bid, ask = fxQuote(161623, 10)
	if fxFmt(bid, 3) != "161.618" || fxFmt(ask, 3) != "161.628" {
		t.Fatalf("USDJPY %s/%s", fxFmt(bid, 3), fxFmt(ask, 3))
	}
	bid, ask = fxQuote(161623, 9)
	if fxFmt(bid, 3) != "161.619" || fxFmt(ask, 3) != "161.628" {
		t.Fatalf("spread lẻ %s/%s", fxFmt(bid, 3), fxFmt(ask, 3))
	}
	want := map[string]int64{"EURUSD": 10, "GBPUSD": 12, "USDJPY": 10, "AUDUSD": 12, "USDCAD": 15, "USDCHF": 15, "NZDUSD": 16, "EURJPY": 18, "GBPJPY": 25, "EURGBP": 15}
	for _, p := range loadTestPairs(t) {
		if p.SpreadPts != want[p.Symbol] {
			t.Errorf("%s spread %d điểm, cần %d", p.Symbol, p.SpreadPts, want[p.Symbol])
		}
	}
}

func TestFXFmt(t *testing.T) {
	for _, c := range []struct {
		p   int64
		d   int
		out string
	}{{107118, 5, "1.07118"}, {5, 5, "0.00005"}, {161623, 3, "161.623"}, {1000, 3, "1.000"}, {99, 2, "0.99"}} {
		if got := fxFmt(c.p, c.d); got != c.out {
			t.Errorf("fxFmt(%d,%d) = %s, cần %s", c.p, c.d, got, c.out)
		}
	}
}

// Giá luôn trong biên quanh neo: tối đa 5570 ppm x hệ số (<= 1,15) ~ 0,64%, và bid <= last <= ask, spread cố định.
func TestFXBoundedAndSpreadConstant(t *testing.T) {
	for _, p := range loadTestPairs(t) {
		k := fxKey(fxDefaultSeed, p.Symbol)
		limit := p.AnchorPts * 5570 * p.VolPermille / 1_000_000_000
		var lo, hi int64 = 1 << 62, 0
		for ts := int64(1_766_000_000_000); ts < 1_766_000_000_000+90*86_400_000; ts += 61_000 {
			m := fxMid(k, p.AnchorPts, p.VolPermille, ts)
			lo, hi = min(lo, m), max(hi, m)
			bid, ask := fxQuote(m, p.SpreadPts)
			if ask-bid != p.SpreadPts || bid > m || m > ask {
				t.Fatalf("%s: bid %d mid %d ask %d", p.Symbol, bid, m, ask)
			}
		}
		if hi > p.AnchorPts+limit+1 || lo < p.AnchorPts-limit-1 {
			t.Errorf("%s: dải giá [%d,%d] vượt biên %d quanh neo %d", p.Symbol, lo, hi, limit, p.AnchorPts)
		}
		if float64(limit)/float64(p.AnchorPts) > 0.0065 {
			t.Errorf("%s: biên %.4f%% quá lớn", p.Symbol, float64(limit)/float64(p.AnchorPts)*100)
		}
	}
}

func TestFXDeterministicBySeed(t *testing.T) {
	a, b, c := fxKey(1, "EURUSD"), fxKey(1, "EURUSD"), fxKey(2, "EURUSD")
	same, diff := true, false
	for ts := int64(1_766_000_000_000); ts < 1_766_000_000_000+3_600_000; ts += 997 {
		if fxOffsetPpm(a, ts) != fxOffsetPpm(b, ts) {
			same = false
		}
		if fxOffsetPpm(a, ts) != fxOffsetPpm(c, ts) {
			diff = true
		}
	}
	if !same || !diff {
		t.Fatalf("cùng hạt giống phải cùng dãy (same=%v), khác hạt giống phải khác (diff=%v)", same, diff)
	}
}

func TestParseFXAnchorRejectsBadData(t *testing.T) {
	good := `{"pairs":{"EURUSD":{"rate":"1.07070","decimals":5,"spread_pips":"0.8","vol_permille":1000}}}`
	if _, err := ParseFXAnchor([]byte(good)); err != nil {
		t.Fatal(err)
	}
	for name, bad := range map[string]string{
		"rate nhiều số lẻ hơn decimals": `{"pairs":{"EURUSD":{"rate":"1.070701","decimals":5,"spread_pips":"0.8"}}}`,
		"spread không ra điểm nguyên":   `{"pairs":{"EURUSD":{"rate":"1.07070","decimals":5,"spread_pips":"0.85"}}}`,
		"spread bằng 0":                 `{"pairs":{"EURUSD":{"rate":"1.07070","decimals":5,"spread_pips":"0"}}}`,
		"hệ số biến động quá lớn":       `{"pairs":{"EURUSD":{"rate":"1.07070","decimals":5,"spread_pips":"0.8","vol_permille":9000}}}`,
		"symbol sai":                    `{"pairs":{"eur usd":{"rate":"1.07070","decimals":5,"spread_pips":"0.8"}}}`,
		"không có cặp":                  `{"pairs":{}}`,
		"không phải JSON":               `xx`,
	} {
		if _, err := ParseFXAnchor([]byte(bad)); err == nil {
			t.Errorf("%s: phải bị từ chối", name)
		}
	}
}

// Cuối tuần đứng giá: thứ sáu 23:59:58 và 23:59:59 có tick; thứ bảy 00:00:00 trở đi không có tick mới và nến 1m cuối thứ sáu được đóng.
func TestFXSourceStopsOnWeekend(t *testing.T) {
	times := []time.Time{
		time.Date(2026, 12, 18, 23, 59, 58, 0, time.UTC), // thứ sáu
		time.Date(2026, 12, 18, 23, 59, 59, 0, time.UTC),
		time.Date(2026, 12, 19, 0, 0, 0, 0, time.UTC),  // thứ bảy
		time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC), // chủ nhật
		time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC),  // thứ hai
	}
	if time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC).Weekday() != time.Friday {
		t.Fatal("lịch sai")
	}
	var mu sync.Mutex
	i := 0
	now := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		i++
		if i <= len(times) {
			return times[i-1]
		}
		return times[len(times)-1].Add(time.Duration(i-len(times)) * time.Hour) // hết lịch: tiến tiếp ở thứ hai
	}
	pairs, err := ParseFXAnchor([]byte(`{"pairs":{"EURUSD":{"rate":"1.07070","decimals":5,"spread_pips":"0.8"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	type ev struct {
		ts     int64
		closed bool
		candle bool
	}
	var got []ev
	src := &FXSimSource{Pairs: pairs, Timeframes: []string{"1m"}, Seed: 1, Every: 2 * time.Millisecond, Now: now}
	done := make(chan struct{})
	go func() {
		defer close(done)
		src.Run(ctx, func(e any) {
			mu.Lock()
			defer mu.Unlock()
			switch v := e.(type) {
			case Tick:
				got = append(got, ev{ts: v.Ts})
			case Candle:
				got = append(got, ev{ts: v.Time, closed: v.Closed, candle: true})
			}
			if i >= len(times)+2 {
				cancel()
			}
		})
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("nguồn không dừng")
	}
	sat := times[2].UnixMilli()
	ticks, closedCandles := 0, 0
	for _, e := range got {
		if !e.candle {
			ticks++
			if e.ts >= sat && e.ts < times[4].UnixMilli() {
				t.Fatalf("có tick vào cuối tuần: %d", e.ts)
			}
		} else if e.closed {
			closedCandles++
		}
	}
	// tick: hai lần thứ sáu + các lần sau thứ hai (>= 1); nến đóng: nến 23:59 khi sang thứ bảy
	if ticks < 3 || closedCandles < 1 {
		t.Fatalf("ticks=%d nến đóng=%d, sự kiện: %+v", ticks, closedCandles, got)
	}
}
