package main

import (
	"os"
	"testing"
	"time"
)

// Vector tính bằng Python Fraction (tests/test_basis.py dùng đúng các số này): Go và Python phải cho cùng kết quả.
func TestScalePriceMatchesPythonVectors(t *testing.T) {
	c, err := ParseBasisConfig([]byte(`{"base":"X","annual_pct":"4","decimals":2,"legs":[{"symbol":"A","expiry":null}]}`))
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []struct {
		price string
		days  int64
		want  string
	}{
		{"3600.50", 0, "3600.50"}, {"3600.50", 9, "3604.05"}, {"3600.50", 68, "3627.33"}, {"3600.50", 190, "3675.47"},
		{"3599.95", 365, "3743.95"}, {"0.005", 0, "0.01"}, {"1234.567", 100, "1248.10"}, {"3600.50", 1000, "3995.08"},
	} {
		if got, ok := scalePrice(v.price, c.basisFactor(v.days), 2); !ok || got != v.want {
			t.Errorf("%s x basis %d ngày = %q (ok=%v), cần %q", v.price, v.days, got, ok, v.want)
		}
	}
	if _, ok := scalePrice("abc", c.basisFactor(0), 2); ok {
		t.Error("giá sai dạng phải bị từ chối")
	}
}

func TestBasisDays(t *testing.T) {
	now := time.Date(2026, 12, 22, 23, 59, 59, 0, time.UTC)
	s := func(v string) *string { return &v }
	for _, c := range []struct {
		exp  *string
		at   time.Time
		want int64
	}{
		{s("2026-12-31"), now, 9}, {s("2027-02-28"), now, 68}, {s("2027-06-30"), now, 190},
		{s("2026-12-31"), time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC), 0}, // đã đáo hạn: không âm
		{s("2026-12-31"), time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC), 0}, {nil, now, 0},
	} {
		if got := basisDays(c.exp, c.at); got != c.want {
			t.Errorf("basisDays(%v, %v) = %d, cần %d", c.exp, c.at, got, c.want)
		}
	}
}

func TestBasisDeriveTickAndCandle(t *testing.T) {
	cfg, err := LoadBasisConfig("basis_contracts.json")
	if err != nil {
		t.Fatal(err)
	}
	b := &BasisSource{Cfg: cfg}
	ts := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC).UnixMilli()
	var ticks []Tick
	b.derive(Tick{V: 1, Type: "tick", Symbol: "XAU-USDT-SWAP", Ts: ts, Bid: "3600.4", Ask: "3600.5", Last: "3600.50"}, func(e any) { ticks = append(ticks, e.(Tick)) })
	b.derive(Tick{V: 1, Type: "tick", Symbol: "BTC-USDT-SWAP", Ts: ts, Bid: "1", Ask: "2", Last: "1"}, func(e any) { t.Errorf("mã khác không được phát: %v", e) })
	want := map[string][3]string{ // giá OKX 3600.4 / 3600.5 / 3600.50 nhân (1 + 4%/năm x ngày còn lại / 365)
		"XAU-USD": {"3600.40", "3600.50", "3600.50"}, "XAU-USD-26Z": {"3604.05", "3604.05", "3604.05"},
	}
	if len(ticks) != 4 {
		t.Fatalf("cần 4 tick (XAU-USD, 26Z, 27G, 27M), có %d", len(ticks))
	}
	for _, tk := range ticks {
		if tk.Ts != ts {
			t.Errorf("%s: ts phải giữ nguyên thời điểm của OKX để stale đúng", tk.Symbol)
		}
		if w, ok := want[tk.Symbol]; ok && (tk.Ask != w[1] || tk.Last != w[2]) {
			t.Errorf("%s: ask/last %s/%s, cần %s/%s", tk.Symbol, tk.Ask, tk.Last, w[1], w[2])
		}
		if cmpDec(tk.Bid, tk.Ask) > 0 {
			t.Errorf("%s: bid %s > ask %s", tk.Symbol, tk.Bid, tk.Ask)
		}
	}
	if ticks[0].Symbol != "XAU-USD" || ticks[0].Last != "3600.50" {
		t.Errorf("XAU-USD (vĩnh cửu) phải bằng giá OKX, basis 0: %+v", ticks[0])
	}
	// nến: basis tính theo ngày của nến, khối lượng giữ nguyên
	var cs []Candle
	b.derive(Candle{V: 1, Type: "candle", Symbol: "XAU-USDT-SWAP", Timeframe: "1h", Time: ts / 1000, Open: "3600.50", High: "3601", Low: "3599", Close: "3600.50", Volume: "12.5", Closed: true},
		func(e any) { cs = append(cs, e.(Candle)) })
	if len(cs) != 4 || cs[1].Symbol != "XAU-USD-26Z" || cs[1].Open != "3604.05" || cs[1].Volume != "12.5" || !cs[1].Closed {
		t.Errorf("nến dẫn xuất sai: %+v", cs)
	}
}

func TestBasisConfigRejectsBadInput(t *testing.T) {
	for _, bad := range []string{
		`{"base":"","annual_pct":"4","decimals":2,"legs":[{"symbol":"A"}]}`,
		`{"base":"X","annual_pct":"-1","decimals":2,"legs":[{"symbol":"A"}]}`,
		`{"base":"X","annual_pct":"4","decimals":2,"legs":[{"symbol":"A"},{"symbol":"A"}]}`,
		`{"base":"X","annual_pct":"4","decimals":2,"legs":[{"symbol":"X"}]}`,
		`{"base":"X","annual_pct":"4","decimals":2,"legs":[{"symbol":"A","expiry":"31/12/2026"}]}`,
	} {
		if _, err := ParseBasisConfig([]byte(bad)); err == nil {
			t.Errorf("phải từ chối: %s", bad)
		}
	}
	if _, err := os.Stat("basis_contracts.json"); err != nil {
		t.Fatal(err)
	}
}
