package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

// Tin OKX THẬT lưu ở testdata/okx (chụp bằng okx_live_test.go).
func fixtureLines(t *testing.T, name string) [][]byte {
	t.Helper()
	f, err := os.Open("testdata/okx/" + name)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out [][]byte
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		out = append(out, append([]byte(nil), sc.Bytes()...))
	}
	return out
}

func applyFrame(t *testing.T, st *bookState, line []byte) (bool, error) {
	t.Helper()
	var f okxBookFrame
	if err := json.Unmarshal(line, &f); err != nil || len(f.Data) != 1 {
		t.Fatalf("khung books sai: %v %s", err, line)
	}
	d := f.Data[0]
	return st.apply(f.Action, d.Asks, d.Bids, d.SeqID, d.PrevSeqID)
}

func TestBookMergeRealFixture(t *testing.T) {
	lines := fixtureLines(t, "books_BTC-USD-261225.jsonl")
	if len(lines) != 3 {
		t.Fatalf("muốn 3 khung (snapshot + 2 update), có %d", len(lines))
	}
	var st bookState
	if _, err := applyFrame(t, &st, lines[0]); err != nil {
		t.Fatal(err)
	}
	bids, asks := st.top(1000)
	if len(bids) < 50 || len(asks) < 50 {
		t.Fatalf("snapshot thật phải có nhiều mức: %d/%d", len(bids), len(asks))
	}
	checkSorted := func() {
		t.Helper()
		bids, asks := st.top(1000)
		for i := 1; i < len(bids); i++ {
			if cmpDec(bids[i-1].Price, bids[i].Price) <= 0 {
				t.Fatalf("bids không giảm dần: %v %v", bids[i-1], bids[i])
			}
		}
		for i := 1; i < len(asks); i++ {
			if cmpDec(asks[i-1].Price, asks[i].Price) >= 0 {
				t.Fatalf("asks không tăng dần: %v %v", asks[i-1], asks[i])
			}
		}
		if cmpDec(bids[0].Price, asks[0].Price) >= 0 {
			t.Fatalf("sổ bị chéo: bid %s >= ask %s", bids[0].Price, asks[0].Price)
		}
	}
	checkSorted()
	if asks[0].Price != "45152.3" || asks[0].Size != "1" {
		t.Fatalf("ask tốt nhất của snapshot: %v", asks[0])
	}
	// update 1: xoá 45152.3 và 45168.5, đặt 45226.7=3796, bid 45138.9=20
	if ch, err := applyFrame(t, &st, lines[1]); err != nil || !ch {
		t.Fatalf("update 1: %v %v", ch, err)
	}
	checkSorted()
	_, asks = st.top(1000)
	if asks[0].Price == "45152.3" {
		t.Fatal("mức 45152.3 phải bị xoá (size 0)")
	}
	if st.asks["45226.7"] != "3796" || st.bids["45138.9"] != "20" {
		t.Fatalf("update không áp đúng: %q %q", st.asks["45226.7"], st.bids["45138.9"])
	}
	if _, ok := st.asks["45168.5"]; ok {
		t.Fatal("45168.5 phải bị xoá")
	}
	if ch, err := applyFrame(t, &st, lines[2]); err != nil || !ch {
		t.Fatalf("update 2: %v %v", ch, err)
	}
	checkSorted()
	if st.asks["45157.4"] != "11.2" || st.asks["45157.5"] != "17.2" || st.seq != 1137429548 {
		t.Fatalf("update 2 sai: %v %v seq=%d", st.asks["45157.4"], st.asks["45157.5"], st.seq)
	}
	// top(n) cắt đúng n mức
	if b, a := st.top(5); len(b) != 5 || len(a) != 5 {
		t.Fatalf("top(5): %d/%d", len(b), len(a))
	}
}

func TestBookGapAndGarbage(t *testing.T) {
	lines := fixtureLines(t, "books_BTC-USD-261225.jsonl")
	var st bookState
	if _, err := applyFrame(t, &st, lines[1]); err != errGap { // update trước snapshot
		t.Fatalf("update trước snapshot phải lỗi lệch: %v", err)
	}
	applyFrame(t, &st, lines[0])
	if _, err := applyFrame(t, &st, lines[2]); err != errGap { // bỏ qua update 1: prevSeqId không khớp
		t.Fatalf("thiếu update phải lỗi lệch: %v", err)
	}
	var st2 bookState
	applyFrame(t, &st2, lines[0])
	if ch, err := st2.apply("update", nil, nil, st2.seq, st2.seq); ch || err != nil { // nhịp tim
		t.Fatalf("nhịp tim: %v %v", ch, err)
	}
	if _, err := st2.apply("update", [][]string{{"abc", "1"}}, nil, st2.seq+1, st2.seq); err == nil {
		t.Fatal("giá sai dạng phải bị từ chối")
	}
}

func TestTradesRealFixture(t *testing.T) {
	lines := fixtureLines(t, "trades_BTC-USDT-SWAP.jsonl")
	if len(lines) != 3 {
		t.Fatalf("%d khung", len(lines))
	}
	inst, tr := parseOKXTrades(lines[0])
	if inst != "BTC-USDT-SWAP" || len(tr) != 1 {
		t.Fatalf("%q %v", inst, tr)
	}
	want := Trade{ID: "3331398893", Time: 1797871019562, Price: "45128.1", Size: "1.14", Side: "sell"}
	if tr[0] != want {
		t.Fatalf("muốn %+v, được %+v", want, tr[0])
	}
	// mục hỏng bị bỏ, mục tốt giữ
	_, tr = parseOKXTrades([]byte(`{"arg":{"channel":"trades","instId":"X-USDT"},"data":[{"tradeId":"1","px":"1","sz":"1","side":"hold","ts":"5"},{"tradeId":"2","px":"1e5","sz":"1","side":"buy","ts":"5"},{"tradeId":"3","px":"2","sz":"3","side":"buy","ts":"7"}]}`))
	if len(tr) != 1 || tr[0].ID != "3" {
		t.Fatalf("lọc mục hỏng: %+v", tr)
	}
}

func TestDecAndSymbolMap(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want int
	}{{"1", "2", -1}, {"10", "9", 1}, {"0.5", "0.25", 1}, {"45152.3", "45152.30", 0}, {"0.00000012", "0.0000001", 1}, {"100", "99.99", 1}} {
		if got := cmpDec(normDec(c.a), normDec(c.b)); got != c.want {
			t.Errorf("cmpDec(%s,%s)=%d muốn %d", c.a, c.b, got, c.want)
		}
	}
	if normDec("45179.10") != "45179.1" || normDec("0.00") != "0" || normDec("100") != "100" {
		t.Fatal("normDec")
	}
	for sym, want := range map[string]string{"BTC-USD-261225": "BTC-USD-261225", "BTC-USD-270326": "BTC-USD-270326", "BTC-USDT-SWAP": "BTC-USDT-SWAP",
		"SOL-USDT": "SOL-USDT", "DOGE-USDT-SWAP": "DOGE-USDT-SWAP", "ETH-USD-261225": "ETH-USD-261225", "PEPE-USDC": "PEPE-USDC"} {
		if got, ok := okxInstID(sym); !ok || got != want {
			t.Errorf("okxInstID(%s)=%q,%v", sym, got, ok)
		}
	}
	for _, sym := range []string{"XAU-USD", "XAU-USD-26Z", "XAU-USD-27M", "btc-usdt", "BTC", ""} {
		if _, ok := okxInstID(sym); ok {
			t.Errorf("%q không phải hợp đồng OKX", sym)
		}
	}
}

func TestThrottleCapsRateKeepsLatest(t *testing.T) {
	var mu sync.Mutex
	got := map[string][]int{}
	th := NewThrottle(50*time.Millisecond, func(k string, v any) { mu.Lock(); got[k] = append(got[k], v.(int)); mu.Unlock() }, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go th.Run(ctx)
	start := time.Now()
	n := 0
	for time.Since(start) < 500*time.Millisecond { // ~1000 tin/giây vào
		n++
		th.Put("a", n)
		th.Put("b", n)
		time.Sleep(time.Millisecond)
	}
	time.Sleep(120 * time.Millisecond) // nhịp cuối phát nốt tin chờ
	mu.Lock()
	defer mu.Unlock()
	for _, k := range []string{"a", "b"} {
		g := got[k]
		// 500ms / 50ms = 10 nhịp (+1 tin đầu phát ngay, +1 nhịp cuối): không quá ~12; đủ nhiều để không bị bỏ đói
		if len(g) > 13 || len(g) < 6 {
			t.Fatalf("%s: %d lần phát cho %d tin", k, len(g), n)
		}
		if g[len(g)-1] != n || !sort.IntsAreSorted(g) {
			t.Fatalf("%s: tin cuối phải là tin mới nhất %d, được %v", k, n, g)
		}
	}
}

func TestThrottleMergeAndDrop(t *testing.T) {
	var mu sync.Mutex
	var got [][]int
	th := NewThrottle(40*time.Millisecond, func(k string, v any) { mu.Lock(); got = append(got, v.([]int)); mu.Unlock() },
		func(o, n any) any { return append(o.([]int), n.([]int)...) })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go th.Run(ctx)
	th.Put("k", []int{1}) // phát ngay
	th.Put("k", []int{2})
	th.Put("k", []int{3}) // 2 và 3 gộp
	time.Sleep(120 * time.Millisecond)
	th.Put("d", []int{9})
	th.Put("d", []int{10}) // đang chờ
	th.Drop("d")           // hết người xem: không được phát
	time.Sleep(100 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 3 || len(got[0]) != 1 || len(got[1]) != 2 || got[1][0] != 2 || got[1][1] != 3 || got[2][0] != 9 {
		t.Fatalf("gộp/huỷ sai: %v", got)
	}
}

func TestSimBook(t *testing.T) {
	tk := Tick{V: 1, Type: "tick", Symbol: "XAU-USD", Ts: 1700000000000, Bid: "2000.00", Ask: "2000.50", Last: "2000.00"}
	b, ok := simBook(tk, 10, 1)
	if !ok || !b.Simulated || b.Source != "sim" || b.Type != "orderbook" || len(b.Bids) != 10 || len(b.Asks) != 10 {
		t.Fatalf("%+v", b)
	}
	if b.Bids[0].Price != "2000" || b.Asks[0].Price != "2000.5" || b.Bids[1].Price != "1999.5" || b.Asks[9].Price != "2005" {
		t.Fatalf("giá quanh tick sai: %v %v", b.Bids[:2], b.Asks)
	}
	b2, _ := simBook(tk, 10, 1)
	x, _ := json.Marshal(b)
	y, _ := json.Marshal(b2)
	if string(x) != string(y) {
		t.Fatal("sổ mô phỏng phải xác định")
	}
	if _, ok := simBook(Tick{Bid: "x", Ask: "1"}, 5, 1); ok {
		t.Fatal("tick hỏng phải bị bỏ")
	}
	tr, _ := simTrade(tk, 2)
	if tr.Price != "2000.00" || tr.Side != "buy" || tr.Size != "0.3" {
		t.Fatalf("%+v", tr)
	}
}

// ---- tích hợp: máy chủ OKX giả phát lại tin thật ----

type fakeOKX struct {
	srv      *httptest.Server
	mu       sync.Mutex
	ops      []string // "subscribe books/BTC-USD-261225", ...
	sessions atomic.Int32
	// onSub trả các khung phát lại cho một (channel, instId); closeAfter: đóng kết nối ngay sau khi phát (kiểm nối lại)
	onSub      func(session int32, channel, inst string) [][]byte
	closeAfter func(session int32) bool
}

func newFakeOKX(t *testing.T) *fakeOKX {
	f := &fakeOKX{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		sess := f.sessions.Add(1)
		for {
			_, b, err := c.ReadMessage()
			if err != nil {
				return
			}
			var m struct {
				Op   string
				Args []struct{ Channel, InstID string }
			}
			if json.Unmarshal(b, &m) != nil {
				continue // "ping"
			}
			for _, a := range m.Args {
				f.mu.Lock()
				f.ops = append(f.ops, m.Op+" "+a.Channel+"/"+a.InstID)
				f.mu.Unlock()
				if m.Op == "subscribe" && f.onSub != nil {
					for _, fr := range f.onSub(sess, a.Channel, a.InstID) {
						c.WriteMessage(websocket.TextMessage, fr)
						time.Sleep(15 * time.Millisecond)
					}
				}
			}
			if f.closeAfter != nil && f.closeAfter(sess) {
				return
			}
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}
func (f *fakeOKX) url() string { return "ws" + strings.TrimPrefix(f.srv.URL, "http") }
func (f *fakeOKX) opList() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.ops...)
}
func (f *fakeOKX) count(op string) int {
	n := 0
	for _, o := range f.opList() {
		if o == op {
			n++
		}
	}
	return n
}

func replayReal(t *testing.T) func(int32, string, string) [][]byte {
	books := fixtureLines(t, "books_BTC-USD-261225.jsonl")
	trades := fixtureLines(t, "trades_BTC-USDT-SWAP.jsonl")
	return func(_ int32, ch, inst string) [][]byte {
		switch ch + "/" + inst {
		case "books/BTC-USD-261225":
			return books
		case "trades/BTC-USDT-SWAP":
			return trades
		}
		return nil
	}
}

func liveEnv(t *testing.T, f *fakeOKX, stale time.Duration) *tenv {
	t.Setenv("GATEWAY_OKX_WS_URL", f.url())
	t.Setenv("GATEWAY_LIVE_GRACE_MS", "50")
	e := newEnv(t, "", func(c *Config) { c.Source = "okx"; c.StaleAfter = stale })
	for _, pat := range []string{"orderbook:last:*", "trades:last:*"} { // ảnh của test trước không được lọt vào
		ks, _ := e.rdb.Keys(context.Background(), pat).Result()
		if len(ks) > 0 {
			e.rdb.Del(context.Background(), ks...)
		}
	}
	return e
}

func readUntil(t *testing.T, ws *websocket.Conn, d time.Duration, done func(typ string, raw []byte) bool) {
	t.Helper()
	end := time.Now().Add(d)
	for time.Now().Before(end) {
		ws.SetReadDeadline(end)
		_, b, err := ws.ReadMessage()
		if err != nil {
			t.Fatalf("đọc ws: %v", err)
		}
		var h struct{ Type string }
		json.Unmarshal(b, &h)
		if os.Getenv("GW_DEBUG") != "" {
			t.Logf("ws: %.200s", b)
		}
		if done(h.Type, b) {
			return
		}
	}
	t.Fatal("hết giờ chờ tin mong đợi")
}

func TestLiveEndToEndFakeOKX(t *testing.T) {
	f := newFakeOKX(t)
	f.onSub = replayReal(t)
	e := liveEnv(t, f, 30*time.Second)
	tok := token(t, "u1", time.Minute)
	ws := e.dialWS(t, tok, "symbols=BTC-USD-261225,BTC-USDT-SWAP&book=1&trades=1")

	var lastBook BookMsg
	gotTrades := 0
	readUntil(t, ws, 5*time.Second, func(typ string, raw []byte) bool {
		switch typ {
		case "orderbook":
			var b BookMsg
			json.Unmarshal(raw, &b)
			if b.Symbol == "BTC-USD-261225" {
				lastBook = b
			}
		case "trades":
			var m TradesMsg
			json.Unmarshal(raw, &m)
			gotTrades += len(m.Trades)
		}
		return lastBook.Seq == 1137429548 && gotTrades >= 3
	})
	if lastBook.Source != "okx" || lastBook.Simulated || lastBook.Stale || len(lastBook.Bids) != 25 || len(lastBook.Asks) != 25 {
		t.Fatalf("sổ lệnh thật: %+v", lastBook)
	}
	for i := 1; i < 25; i++ {
		if cmpDec(lastBook.Bids[i-1].Price, lastBook.Bids[i].Price) <= 0 || cmpDec(lastBook.Asks[i-1].Price, lastBook.Asks[i].Price) >= 0 {
			t.Fatal("top-25 không đúng thứ tự")
		}
	}
	// chỉ đăng ký đúng symbol đang xem: 2 symbol x (sổ lệnh, khớp lệnh, giá gần nhất)
	ops := f.opList()
	sort.Strings(ops)
	want := []string{"subscribe books/BTC-USD-261225", "subscribe books/BTC-USDT-SWAP", "subscribe tickers/BTC-USD-261225", "subscribe tickers/BTC-USDT-SWAP",
		"subscribe trades/BTC-USD-261225", "subscribe trades/BTC-USDT-SWAP"}
	if strings.Join(ops, "|") != strings.Join(want, "|") {
		t.Fatalf("đăng ký OKX: %v", ops)
	}

	// người vào sau nhận ngay ảnh chụp mới nhất (từ Redis), kèm lịch sử khớp lệnh
	ws2 := e.dialWS(t, token(t, "u2", time.Minute), "symbols=BTC-USD-261225,BTC-USDT-SWAP&book=1&trades=1")
	sawBook, sawSnap := false, false
	readUntil(t, ws2, 3*time.Second, func(typ string, raw []byte) bool {
		var m TradesMsg
		json.Unmarshal(raw, &m)
		sawBook = sawBook || typ == "orderbook"
		sawSnap = sawSnap || (typ == "trades" && m.Snapshot && len(m.Trades) == 3)
		return sawBook && sawSnap
	})

	// hết người xem: huỷ đăng ký trên OKX (sau thời gian chờ 50ms)
	ws.Close()
	ws2.Close()
	waitFor(t, "huỷ đăng ký OKX", 3*time.Second, func() bool {
		return f.count("unsubscribe books/BTC-USD-261225") == 1 && f.count("unsubscribe trades/BTC-USDT-SWAP") == 1 &&
			f.count("unsubscribe books/BTC-USDT-SWAP") == 1 && f.count("unsubscribe trades/BTC-USD-261225") == 1 &&
			f.count("unsubscribe tickers/BTC-USD-261225") == 1 && f.count("unsubscribe tickers/BTC-USDT-SWAP") == 1
	})
}

func TestLiveReconnectResubscribesAndMarksStale(t *testing.T) {
	f := newFakeOKX(t)
	real := replayReal(t)
	f.onSub = real
	// phiên 1: phát snapshot rồi tự đóng (mô phỏng OKX ngắt); phiên 2: giữ kết nối
	f.closeAfter = func(s int32) bool { return s == 1 }
	e := liveEnv(t, f, 30*time.Second)
	ws := e.dialWS(t, token(t, "u1", time.Minute), "symbols=BTC-USD-261225&book=1")
	sawStale, fresh := false, 0
	readUntil(t, ws, 8*time.Second, func(typ string, raw []byte) bool {
		var b BookMsg
		json.Unmarshal(raw, &b)
		if typ != "orderbook" {
			return false
		}
		if b.Stale {
			sawStale = true
		} else if sawStale {
			fresh++ // sau khi báo stale phải có sổ mới từ phiên 2
		}
		return fresh >= 1
	})
	if f.sessions.Load() < 2 || f.count("subscribe books/BTC-USD-261225") < 2 {
		t.Fatalf("không đăng ký lại sau khi nối lại: sessions=%d ops=%v", f.sessions.Load(), f.opList())
	}
}

func TestLiveSilenceMarksStale(t *testing.T) {
	f := newFakeOKX(t)
	books := fixtureLines(t, "books_BTC-USD-261225.jsonl")
	f.onSub = func(_ int32, ch, inst string) [][]byte { // chỉ snapshot rồi im lặng
		if ch == "books" {
			return books[:1]
		}
		return nil
	}
	e := liveEnv(t, f, 600*time.Millisecond)
	ws := e.dialWS(t, token(t, "u1", time.Minute), "symbols=BTC-USD-261225&book=1")
	start := time.Now()
	var seen int
	readUntil(t, ws, 6*time.Second, func(typ string, raw []byte) bool {
		var b BookMsg
		json.Unmarshal(raw, &b)
		seen++
		return typ == "orderbook" && b.Stale
	})
	if time.Since(start) < 500*time.Millisecond || seen < 2 {
		t.Fatalf("stale đến quá sớm (%v) hoặc thiếu sổ tươi trước đó (%d)", time.Since(start), seen)
	}
}

func TestSimulatedBookRateAndFlag(t *testing.T) {
	e := newEnv(t, "", nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ps := e.rdb.PSubscribe(ctx, "orderbook:*", "trades:*")
	defer ps.Close()
	if _, err := ps.Receive(ctx); err != nil {
		t.Fatal(err)
	}
	prod := NewProducer(redis.NewClient(&redis.Options{Addr: os.Getenv("TEST_REDIS_ADDR")}), time.Second)
	go prod.Run(ctx, &FakeSource{Symbols: []string{"XAU-USD"}, Every: 10 * time.Millisecond}) // 100 tick/giây vào
	var books, trades int
	var first BookMsg
	end := time.Now().Add(1500 * time.Millisecond)
	for ch := ps.Channel(); time.Now().Before(end); {
		select {
		case m := <-ch:
			if m.Channel == "orderbook:XAU-USD" {
				if books == 0 {
					json.Unmarshal([]byte(m.Payload), &first)
				}
				books++
			} else if m.Channel == "trades:XAU-USD" {
				trades++
			}
		case <-time.After(time.Until(end)):
		}
	}
	if !first.Simulated || first.Source != "sim" || len(first.Bids) != 25 || first.Symbol != "XAU-USD" {
		t.Fatalf("sổ mô phỏng: %+v", first)
	}
	// 1.5 giây, tối đa 10 tin/giây mỗi kênh: ~15 (+ nhịp đầu), không phải ~150
	if books < 8 || books > 18 || trades < 8 || trades > 18 {
		t.Fatalf("tần suất: books=%d trades=%d trong 1.5s (muốn <=~16)", books, trades)
	}
}

func TestParseSubBookTrades(t *testing.T) {
	q, _ := url.ParseQuery("symbols=BTC-USD-261225,XAU-USD&book=1&trades=true")
	keys, err := parseSub(q, 5)
	if err != nil {
		t.Fatal(err)
	}
	want := "tick:BTC-USD-261225 orderbook:BTC-USD-261225 trades:BTC-USD-261225 tick:XAU-USD orderbook:XAU-USD trades:XAU-USD"
	if strings.Join(keys, " ") != want {
		t.Fatalf("%v", keys)
	}
	q, _ = url.ParseQuery("symbols=BTC-USDT")
	if keys, _ = parseSub(q, 5); strings.Join(keys, " ") != "tick:BTC-USDT" {
		t.Fatalf("mặc định không có sổ lệnh: %v", keys)
	}
}

// ---- tick và nến theo nhu cầu, chế độ hỗn hợp, hạn mức lệnh ----

func tickFixture(t *testing.T) func(int32, string, string) [][]byte {
	ticks := fixtureLines(t, "tickers_BTC-USDT-SWAP.jsonl")
	return func(_ int32, ch, inst string) [][]byte {
		if ch == "tickers" && inst == "BTC-USDT-SWAP" {
			return ticks
		}
		return nil
	}
}

func TestTickOnDemandAndStaticSkip(t *testing.T) {
	f := newFakeOKX(t)
	f.onSub = tickFixture(t)
	t.Setenv("GATEWAY_OKX_WS_URL", f.url())
	t.Setenv("GATEWAY_LIVE_GRACE_MS", "50")
	e := newEnv(t, "", func(c *Config) {
		c.Source = "okx"
		c.StaleAfter = 400 * time.Millisecond
		c.Symbols = []string{"ETH-USDT-SWAP"}
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ps := e.rdb.PSubscribe(ctx, "tick:*")
	defer ps.Close()
	if _, err := ps.Receive(ctx); err != nil {
		t.Fatal(err)
	}
	// ETH-USDT-SWAP là mã luôn bật (nguồn cố định lo): không đăng ký theo nhu cầu. BTC-USDT-SWAP thì có.
	ws := e.dialWS(t, token(t, "u1", time.Minute), "symbols=BTC-USDT-SWAP,ETH-USDT-SWAP")
	var got Tick
	readUntil(t, ws, 3*time.Second, func(typ string, raw []byte) bool {
		mustValid(t, raw) // tick phải đúng events.schema.json
		json.Unmarshal(raw, &got)
		return typ == "tick" && got.Symbol == "BTC-USDT-SWAP" && got.Last == "45130.5"
	})
	if ops := f.opList(); len(ops) != 1 || ops[0] != "subscribe tickers/BTC-USDT-SWAP" {
		t.Fatalf("đăng ký OKX: %v", ops)
	}
	// hết người xem: huỷ đăng ký, rồi KHÔNG còn tick stale cho mã đó (Producer đã quên)
	ws.Close()
	waitFor(t, "huỷ đăng ký tick", 3*time.Second, func() bool { return f.count("unsubscribe tickers/BTC-USDT-SWAP") == 1 })
	for quiet := false; !quiet; { // xả tick còn đọng từ lúc đang xem
		select {
		case <-ps.Channel():
		case <-time.After(300 * time.Millisecond):
			quiet = true
		}
	}
	time.Sleep(1500 * time.Millisecond) // > 3 lần StaleAfter
	select {
	case m := <-ps.Channel():
		t.Fatalf("còn phát tick sau khi hết người xem: %s", m.Payload)
	default:
	}
}

func TestCandleOnDemandOnBusinessLane(t *testing.T) {
	pub := newFakeOKX(t) // làn public: không được dính tới nến
	biz := newFakeOKX(t)
	biz.onSub = func(_ int32, ch, inst string) [][]byte {
		if ch == "candle5m" && inst == "BTC-USDT-SWAP" {
			return [][]byte{[]byte(`{"arg":{"channel":"candle5m","instId":"BTC-USDT-SWAP"},"data":[["1797871200000","45100.1","45150","45090","45130.5","123.4","1","5566","0"]]}`)}
		}
		return nil
	}
	t.Setenv("GATEWAY_OKX_WS_URL", pub.url())
	t.Setenv("GATEWAY_OKX_BUSINESS_WS_URL", biz.url())
	t.Setenv("GATEWAY_LIVE_GRACE_MS", "50")
	e := newEnv(t, "", func(c *Config) { c.Source = "okx"; c.Timeframes = []string{"1m"} })
	ws := e.dialWS(t, token(t, "u1", time.Minute), "symbols=BTC-USDT-SWAP&tf=5m")
	readUntil(t, ws, 3*time.Second, func(typ string, raw []byte) bool {
		if typ != "candle" {
			return false
		}
		mustValid(t, raw)
		var c Candle
		json.Unmarshal(raw, &c)
		return c.Timeframe == "5m" && c.Close == "45130.5" && !c.Closed && c.Time == 1797871200
	})
	for _, o := range pub.opList() {
		if strings.Contains(o, "candle") {
			t.Fatalf("nến không được đi qua /public: %v", pub.opList())
		}
	}
	if biz.count("subscribe candle5m/BTC-USDT-SWAP") != 1 {
		t.Fatalf("business: %v", biz.opList())
	}
}

func TestMixedSourceScenarioPlusOKX(t *testing.T) {
	f := newFakeOKX(t)
	f.onSub = replayReal(t)
	dir := t.TempDir()
	file := dir + "/sc.json"
	os.WriteFile(file, []byte(`{"name":"t","tick_ms":50,"steps":[{"symbol":"XAU-USD","bid":"2000.00","ask":"2000.50","hold":100000,"also":[{"symbol":"XAU-USD-26Z","basis":"6.00"}]}]}`), 0o644)
	t.Setenv("GATEWAY_OKX_WS_URL", f.url())
	t.Setenv("GATEWAY_LIVE_GRACE_MS", "50")
	t.Setenv("GATEWAY_SCENARIO_FILE", file)
	e := newEnv(t, "", func(c *Config) { c.Source = "okx,scenario"; c.Timeframes = []string{"1m"} })
	ws := e.dialWS(t, token(t, "u1", time.Minute), "symbols=XAU-USD-26Z,BTC-USD-261225&book=1&trades=1")
	var simTick Tick
	var simBook, realBook BookMsg
	readUntil(t, ws, 5*time.Second, func(typ string, raw []byte) bool {
		switch typ {
		case "tick":
			json.Unmarshal(raw, &simTick)
		case "orderbook":
			var b BookMsg
			json.Unmarshal(raw, &b)
			if b.Symbol == "XAU-USD-26Z" {
				simBook = b
			} else {
				realBook = b
			}
		}
		return simTick.Symbol == "XAU-USD-26Z" && simBook.Simulated && realBook.Seq == 1137429548
	})
	if simTick.Bid != "2006" || simBook.Source != "sim" || realBook.Simulated || realBook.Source != "okx" {
		t.Fatalf("tick=%+v simBook=%s/%v realBook=%s/%v", simTick, simBook.Source, simBook.Simulated, realBook.Source, realBook.Simulated)
	}
	for _, o := range f.opList() {
		if strings.Contains(o, "XAU") {
			t.Fatalf("mã mô phỏng không được gửi tới OKX: %v", f.opList())
		}
	}
	if f.count("subscribe tickers/BTC-USD-261225") != 1 || f.count("subscribe books/BTC-USD-261225") != 1 {
		t.Fatalf("mã thật phải đăng ký theo nhu cầu: %v", f.opList())
	}
}

func TestOpsBudgetGuardsSubscribeLimit(t *testing.T) {
	f := newFakeOKX(t)
	lm := NewLiveManager(newLivePub(context.Background(), nil, 100*time.Millisecond), 25, time.Minute)
	lm.URL, lm.Grace, lm.MinGap, lm.OpsSoft, lm.OpsHard = f.url(), 20*time.Millisecond, 5*time.Millisecond, 3, 4
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go lm.Run(ctx, func(any) {})
	step := func(fn func(), wantReqs int) {
		t.Helper()
		fn()
		waitFor(t, "lệnh gửi tới OKX", 2*time.Second, func() bool { return len(f.opList()) >= wantReqs })
		time.Sleep(100 * time.Millisecond)
	}
	step(func() { lm.Acquire("tick:SOL-USDT") }, 1)  // lệnh 1
	step(func() { lm.Acquire("tick:ADA-USDT") }, 2)  // lệnh 2
	step(func() { lm.Acquire("tick:XRP-USDT") }, 3)  // lệnh 3
	step(func() { lm.Release("tick:SOL-USDT") }, 3)  // đã đủ ngưỡng mềm (3): KHÔNG gửi lệnh huỷ
	step(func() { lm.Acquire("tick:DOGE-USDT") }, 4) // lệnh 4 (còn dưới ngưỡng cứng 4? đã 3 < 4: cho phép)
	lm.Acquire("tick:LTC-USDT")                      // đã 4 = ngưỡng cứng: hoãn, không gửi
	time.Sleep(300 * time.Millisecond)
	ops := f.opList()
	if len(ops) != 4 {
		t.Fatalf("muốn đúng 4 lệnh, được %d: %v", len(ops), ops)
	}
	for _, o := range ops {
		if strings.HasPrefix(o, "unsubscribe") || strings.Contains(o, "LTC") {
			t.Fatalf("lệnh không được gửi khi gần hết hạn mức: %v", ops)
		}
	}
	if n := lm.opsLastHour(); n != 4 {
		t.Fatalf("đếm lệnh: %d", n)
	}
}
