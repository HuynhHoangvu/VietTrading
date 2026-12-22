package main

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestAuthVerify(t *testing.T) {
	a := &Auth{secret: []byte(testSecret)}
	sign := func(m jwt.SigningMethod, key any, exp time.Time, sub string) string {
		s, err := jwt.NewWithClaims(m, Claims{Role: "client", RegisteredClaims: jwt.RegisteredClaims{Subject: sub, ExpiresAt: jwt.NewNumericDate(exp)}}).SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	future, past := time.Now().Add(time.Hour), time.Now().Add(-time.Minute)
	noExp, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{Subject: "u"}).SignedString([]byte(testSecret))
	cases := map[string]struct {
		tok string
		ok  bool
	}{
		"hợp lệ":    {sign(jwt.SigningMethodHS256, []byte(testSecret), future, "u1"), true},
		"hết hạn":   {sign(jwt.SigningMethodHS256, []byte(testSecret), past, "u1"), false},
		"sai khoá":  {sign(jwt.SigningMethodHS256, []byte("khac-khoa-khac-khoa-123"), future, "u1"), false},
		"alg=none":  {sign(jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, future, "u1"), false},
		"HS512":     {sign(jwt.SigningMethodHS512, []byte(testSecret), future, "u1"), false},
		"thiếu sub": {sign(jwt.SigningMethodHS256, []byte(testSecret), future, ""), false},
		"thiếu exp": {noExp, false},
		"rỗng":      {"", false},
		"rác":       {"a.b.c", false},
	}
	for name, c := range cases {
		if _, err := a.Verify(c.tok); (err == nil) != c.ok {
			t.Errorf("%s: err=%v, muốn ok=%v", name, err, c.ok)
		}
	}
}

func TestParseSub(t *testing.T) {
	ok := func(q string, want ...string) {
		t.Helper()
		v, _ := url.ParseQuery(q)
		got, err := parseSub(v, 3)
		if err != nil || strings.Join(got, " ") != strings.Join(want, " ") {
			t.Errorf("%q: got %v err %v, muốn %v", q, got, err, want)
		}
	}
	bad := func(q string) {
		t.Helper()
		v, _ := url.ParseQuery(q)
		if got, err := parseSub(v, 3); err == nil {
			t.Errorf("%q phải bị từ chối, got %v", q, got)
		}
	}
	ok("symbols=BTC-USDT", "tick:BTC-USDT")
	ok("symbols=BTC-USDT,ETH-USDT-SWAP&tf=1m,1h", "tick:BTC-USDT", "candle:BTC-USDT:1m", "candle:BTC-USDT:1h", "tick:ETH-USDT-SWAP", "candle:ETH-USDT-SWAP:1m", "candle:ETH-USDT-SWAP:1h")
	ok("signals=1", "signal:new", "signal:update")
	ok("news=1", "news:new")
	bad("")
	bad("symbols=btc-usdt")
	bad("symbols=BTC*")
	bad("symbols=A,B,C,D")
	bad("symbols=BTC&tf=2m")
	bad("symbols=" + strings.Repeat("A", 40))
	bad("symbols=BTC-USDT:1m") // không cho chèn dấu ':' để giả kênh khác
}

func newHubOnly(mod func(*Config)) (*Hub, *Metrics) {
	cfg := testCfg()
	if mod != nil {
		mod(cfg)
	}
	m := &Metrics{}
	return NewHub(cfg, m), m
}

func mkClient(user string, q int, keys ...string) *client {
	return &client{user: user, keys: keys, send: make(chan msg, q), done: make(chan struct{})}
}

func TestRouting(t *testing.T) {
	h, _ := newHubOnly(nil)
	a, b := mkClient("a", 8, "tick:BTC"), mkClient("b", 8, "tick:ETH", "signal:new")
	h.add(a)
	h.add(b)
	h.dispatch("tick:BTC", []byte("1"))
	h.dispatch("signal:new", []byte("2"))
	h.dispatch("tick:XRP", []byte("3"))
	if len(a.send) != 1 || len(b.send) != 1 || (<-a.send).kind != "tick" || (<-b.send).kind != "signal" {
		t.Fatal("định tuyến sai")
	}
}

func TestUserLimit(t *testing.T) {
	h, _ := newHubOnly(nil) // giới hạn 2
	c1, c2, c3, o := mkClient("u", 1, "tick:A"), mkClient("u", 1, "tick:A"), mkClient("u", 1, "tick:A"), mkClient("other", 1, "tick:A")
	if h.add(c1) != nil || h.add(c2) != nil || h.add(c3) != errLimit || h.add(o) != nil {
		t.Fatal("giới hạn mỗi người dùng sai")
	}
	h.remove(c1)
	if h.add(c3) != nil {
		t.Fatal("sau khi đóng một kết nối phải nhận lại được")
	}
}

// Client chậm không chặn client nhanh; hàng đợi giữ gói MỚI nhất; quá ngưỡng thì bị ngắt.
func TestBackpressure(t *testing.T) {
	h, m := newHubOnly(func(c *Config) { c.MaxDrops = 50 })
	slow, fast := mkClient("s", 4, "tick:A"), mkClient("f", 4, "tick:A")
	h.add(slow)
	h.add(fast)
	var got []string
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for x := range fast.send {
			got = append(got, string(x.data))
			if string(x.data) == "99" {
				return
			}
		}
	}()
	start := time.Now()
	for i := 0; i < 100; i++ {
		h.dispatch("tick:A", []byte(strings.TrimSpace(strings.Repeat(" ", 0)+itoa(i))))
		time.Sleep(50 * time.Microsecond) // cho client nhanh kịp đọc
	}
	wg.Wait()
	if time.Since(start) > 2*time.Second {
		t.Fatal("phân phối bị chậm vì client chậm")
	}
	if len(got) < 90 {
		t.Fatalf("client nhanh mất quá nhiều: nhận %d/100", len(got))
	}
	select {
	case <-slow.done:
	default:
		t.Fatal("client chậm phải bị ngắt sau quá ngưỡng")
	}
	if slow.reason != "slow consumer" || m.dropped.Load() == 0 || m.slowKicked.Load() != 1 {
		t.Fatalf("số liệu: %v %d %d", slow.reason, m.dropped.Load(), m.slowKicked.Load())
	}
	if last := drain(slow.send); last != "99" {
		t.Fatalf("hàng đợi client chậm phải giữ gói mới nhất, được %q", last)
	}
}

func itoa(i int) string { b, _ := json.Marshal(i); return string(b) }
func drain(c chan msg) (last string) {
	for {
		select {
		case m := <-c:
			last = string(m.data)
		default:
			return
		}
	}
}

func TestFakeSourceSchema(t *testing.T) {
	var clk time.Time = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	f := &FakeSource{Symbols: []string{"BTC-USDT", "ETH-USDT"}, Timeframes: []string{"1m", "1h"}, Every: time.Millisecond,
		Now: func() time.Time { clk = clk.Add(20 * time.Second); return clk }}
	ctx, cancel := context.WithCancel(context.Background())
	var n, closed, ticks int
	f.Run(ctx, func(e any) {
		b, _ := json.Marshal(e)
		mustValid(t, b)
		switch v := e.(type) {
		case Tick:
			ticks++
		case Candle:
			if v.Closed {
				closed++
			}
		}
		if n++; n > 600 {
			cancel()
		}
	})
	if ticks == 0 || closed == 0 {
		t.Fatalf("ticks=%d closed=%d", ticks, closed)
	}
}

func TestParseOKX(t *testing.T) {
	var got []any
	emit := func(e any) { got = append(got, e) }
	parseOKX([]byte(`{"arg":{"channel":"tickers","instId":"BTC-USDT"},"data":[{"instId":"BTC-USDT","last":"43000.1","bidPx":"43000","askPx":"43000.2","ts":"1597026383085"}]}`), emit)
	parseOKX([]byte(`{"arg":{"channel":"candle1H","instId":"BTC-USDT"},"data":[["1597026360000","8533.02","8553.74","8527.17","8548.26","45247","529.58","4525000","1"]]}`), emit)
	parseOKX([]byte(`pong`), emit)
	parseOKX([]byte(`{"event":"subscribe","arg":{"channel":"tickers","instId":"BTC-USDT"}}`), emit)
	parseOKX([]byte(`{"arg":{"channel":"tickers","instId":"X"},"data":[{"instId":"X","last":"abc","bidPx":"1","askPx":"1","ts":"1"}]}`), emit) // giá rác
	parseOKX([]byte(`{"arg":{"channel":"tickers","instId":"X"},"data":[{"instId":"X","last":"1","bidPx":"","askPx":"1","ts":"1"}]}`), emit)    // thiếu bid
	if len(got) != 2 {
		t.Fatalf("muốn 2 sự kiện hợp lệ, có %d: %v", len(got), got)
	}
	for _, e := range got {
		b, _ := json.Marshal(e)
		mustValid(t, b)
	}
	c := got[1].(Candle)
	if c.Timeframe != "1h" || !c.Closed || c.Time != 1597026360 {
		t.Fatalf("nến sai: %+v", c)
	}
}
