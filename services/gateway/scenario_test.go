package main

import (
	"context"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func runScenario(t *testing.T, sc *Scenario, gate func(context.Context, string) bool, ticks int) []Tick {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var mu sync.Mutex
	var out []Tick
	src := &ScenarioSource{S: sc, Timeframes: []string{"1m"}, Gate: gate, Every: 5 * time.Millisecond}
	done := make(chan struct{})
	go func() {
		defer close(done)
		src.Run(ctx, func(e any) {
			if tk, ok := e.(Tick); ok {
				mu.Lock()
				out = append(out, tk)
				if len(out) >= ticks {
					cancel()
				}
				mu.Unlock()
			}
		})
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("scenario không dừng")
	}
	mu.Lock()
	defer mu.Unlock()
	return append([]Tick(nil), out...)
}

func TestScenarioFilesParse(t *testing.T) {
	for _, f := range []string{"scenarios/gold-drop.json", "scenarios/gold-term.json", "scenarios/feed-stall.json"} {
		if _, err := LoadScenario(f); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
}

func TestScenarioDeterministicSequenceAndGates(t *testing.T) {
	sc, err := LoadScenario("scenarios/gold-drop.json")
	if err != nil {
		t.Fatal(err)
	}
	open := map[string]bool{}
	var mu sync.Mutex
	gate := func(_ context.Context, n string) bool {
		mu.Lock()
		defer mu.Unlock()
		ok := open[n]
		delete(open, n)
		return ok
	}
	// gate đóng: chỉ 3 giá đầu rồi lặp lại 2000.00 (nhịp tim), tuyệt đối không tiến tới 2005
	got := runScenario(t, sc, gate, 8)
	for i, tk := range got {
		if tk.Bid != "2000.00" || tk.Ask != "2000.50" || tk.Last != "2000.00" || tk.Symbol != "XAU-USD" {
			t.Fatalf("tick %d = %+v", i, tk)
		}
	}
	// mở mọi gate: dãy giá phải đúng và theo thứ tự cố định, mỗi lần chạy như nhau
	all := func(context.Context, string) bool { return true }
	want := []string{"2000.00", "2000.00", "2000.00", "2005.00", "2010.00", "1950.00", "1900.00", "1850.00", "1850.00"}
	for run := 0; run < 2; run++ {
		got = runScenario(t, sc, all, len(want))
		for i, w := range want {
			if got[i].Bid != w {
				t.Fatalf("lần %d, tick %d: bid %s, cần %s", run, i, got[i].Bid, w)
			}
		}
	}
}

func TestScenarioStallStopsEmitting(t *testing.T) {
	sc, _ := LoadScenario("scenarios/feed-stall.json")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	n := 0
	src := &ScenarioSource{S: sc, Gate: func(context.Context, string) bool { return true }, Every: 5 * time.Millisecond}
	if err := src.Run(ctx, func(e any) {
		if _, ok := e.(Tick); ok {
			n++
		}
	}); err != nil {
		t.Fatal(err)
	}
	if n != 3 || ctx.Err() != nil { // đúng 3 tick, rồi Run trả về (không treo tới hết giờ)
		t.Fatalf("n=%d ctxErr=%v", n, ctx.Err())
	}
}

func TestParseScenarioRejectsBad(t *testing.T) {
	for name, js := range map[string]string{
		"bid>ask":    `{"steps":[{"symbol":"XAU-USD","bid":"2","ask":"1"}]}`,
		"float":      `{"steps":[{"symbol":"XAU-USD","bid":"1e3","ask":"1001"}]}`,
		"empty":      `{"steps":[]}`,
		"unknownkey": `{"steps":[{"symbol":"XAU-USD","bid":"1","ask":"1"}],"x":1}`,
		"mixed":      `{"steps":[{"gate":"a","bid":"1"}]}`,
		"badsymbol":  `{"steps":[{"symbol":"xau","bid":"1","ask":"1"}]}`,
	} {
		if _, err := ParseScenario([]byte(js)); err == nil {
			t.Errorf("%s: phải lỗi", name)
		}
	}
	if _, err := ParseScenario([]byte(`{"steps":[{"symbol":"XAU-USD","bid":"1","ask":"1.5"}]}`)); err != nil {
		t.Error(err)
	}
}

func TestScaledRoundTrip(t *testing.T) {
	for _, s := range []string{"2000.5", "0.00000001", "1850", "1900.12345678"} {
		v, err := scaled(s)
		if err != nil || unscaled(v) != s {
			t.Errorf("%s -> %d %q %v", s, v, unscaled(v), err)
		}
	}
}

// Producer phải ghi tick mới nhất vào khoá mà services/api/trading/prices.py đọc, kể cả tick stale.
func TestProducerSetsTickLastKey(t *testing.T) {
	if os.Getenv("TEST_REDIS_ADDR") == "" {
		t.Skip("không có TEST_REDIS_ADDR")
	}
	env := newEnv(t, os.Getenv("TEST_REDIS_ADDR"), nil)
	ctx := context.Background()
	p := NewProducer(env.rdb, time.Hour)
	p.emit(ctx, Tick{V: 1, Type: "tick", Symbol: "ZZZ-TEST", Ts: 1, Bid: "1", Ask: "2", Last: "1"})
	raw, err := env.rdb.Get(ctx, "tick:last:ZZZ-TEST").Result()
	if err != nil {
		t.Fatal(err)
	}
	mustValid(t, []byte(raw))
	p.staleScan(ctx, time.Now().Add(2*time.Hour))
	raw, _ = env.rdb.Get(ctx, "tick:last:ZZZ-TEST").Result()
	if !strings.Contains(raw, `"stale":true`) {
		t.Fatalf("khoá phải mang stale=true: %s", raw)
	}
}

// Kỳ hạn lệch cố định so với giá cơ sở ở mọi tick, mọi lần chạy như nhau; leg phát cùng nhịp với symbol chính.
func TestScenarioTermLegsFixedBasis(t *testing.T) {
	sc, err := LoadScenario("scenarios/gold-term.json")
	if err != nil {
		t.Fatal(err)
	}
	all := func(context.Context, string) bool { return true }
	basis := map[string]int64{"XAU-USD": 0, "XAU-USD-26Z": 600_000_000, "XAU-USD-27M": 1_200_000_000}
	want := []string{"2000.00", "2000.00", "2000.00", "2005.00", "2010.00", "1950.00", "1900.00", "1850.00"}
	for run := 0; run < 2; run++ {
		got := runScenario(t, sc, all, len(want)*3)
		if len(got) < len(want)*3 {
			t.Fatalf("chỉ có %d tick", len(got))
		}
		for i := 0; i < len(want); i++ { // mỗi nhịp phát 3 tick theo thứ tự cố định: cơ sở, 26Z, 27M
			g := got[i*3 : i*3+3]
			if g[0].Symbol != "XAU-USD" || g[1].Symbol != "XAU-USD-26Z" || g[2].Symbol != "XAU-USD-27M" {
				t.Fatalf("nhịp %d: thứ tự %s %s %s", i, g[0].Symbol, g[1].Symbol, g[2].Symbol)
			}
			b0, _ := scaled(g[0].Bid)
			if g[0].Bid != want[i] {
				t.Fatalf("nhịp %d: bid cơ sở %s, cần %s", i, g[0].Bid, want[i])
			}
			a0, _ := scaled(g[0].Ask)
			for _, tk := range g {
				b, _ := scaled(tk.Bid)
				a, _ := scaled(tk.Ask)
				l, _ := scaled(tk.Last)
				if b != b0+basis[tk.Symbol] || a != a0+basis[tk.Symbol] || l != b0+basis[tk.Symbol] {
					t.Fatalf("nhịp %d %s: bid/ask/last %s/%s/%s lệch basis", i, tk.Symbol, tk.Bid, tk.Ask, tk.Last)
				}
			}
		}
	}
}

func TestParseScenarioRejectsBadLeg(t *testing.T) {
	for name, js := range map[string]string{
		"basisneg":  `{"steps":[{"symbol":"XAU-USD","bid":"1","ask":"1","also":[{"symbol":"A-B","basis":"-1"}]}]}`,
		"badsymbol": `{"steps":[{"symbol":"XAU-USD","bid":"1","ask":"1","also":[{"symbol":"a","basis":"1"}]}]}`,
		"nobasis":   `{"steps":[{"symbol":"XAU-USD","bid":"1","ask":"1","also":[{"symbol":"A-B"}]}]}`,
	} {
		if _, err := ParseScenario([]byte(js)); err == nil {
			t.Errorf("%s: phải lỗi", name)
		}
	}
}
