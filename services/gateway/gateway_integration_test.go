package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func (e *tenv) pubTick(sym string, last string) {
	b, _ := json.Marshal(Tick{V: 1, Type: "tick", Symbol: sym, Ts: time.Now().UnixMilli(), Bid: last, Ask: last, Last: last})
	e.rdb.Publish(context.Background(), "tick:"+sym, b)
}

func TestWSAndSSEReceiveValidEvents(t *testing.T) {
	e := newEnv(t, "", nil)
	tok := token(t, "u1", time.Minute)
	q := "symbols=BTC-USDT&tf=1m&signals=1"
	ws := e.dialWS(t, tok, q)
	sse := e.openSSE(t, tok, q)
	waitFor(t, "2 kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 2 })

	candle, _ := json.Marshal(Candle{V: 1, Type: "candle", Symbol: "BTC-USDT", Timeframe: "1m", Time: 1700000000, Open: "1", High: "2", Low: "0.5", Close: "1.5", Volume: "10", Closed: false})
	sig := `{"v":1,"type":"signal.new","signal_id":7,"symbol":"BTC-USDT","strategy":"kane","side":"buy","entry":"100.5","sl":"99","tp":"103","status":"open","flags":{}}`
	e.pubTick("ETH-USDT", "5") // không đăng ký: không được nhận
	e.pubTick("BTC-USDT", "43000.10")
	e.rdb.Publish(context.Background(), "candle:BTC-USDT:1m", candle)
	e.rdb.Publish(context.Background(), "candle:BTC-USDT:5m", candle) // timeframe không đăng ký
	e.rdb.Publish(context.Background(), "signal:new", sig)

	for i, kind := range []string{"tick", "candle", "signal"} {
		b := readWS(t, ws, 3*time.Second)
		mustValid(t, b)
		if !strings.Contains(string(b), `"type":"`+kind) {
			t.Fatalf("ws #%d: muốn %s, được %s", i, kind, b)
		}
		ev := <-sse
		mustValid(t, []byte(ev.data))
		if ev.kind != kind || ev.data != string(b) {
			t.Fatalf("sse #%d: %s %s khác ws %s", i, ev.kind, ev.data, b)
		}
	}
	if !strings.Contains(string(readWSAfterTick(t, e, ws)), "43001") {
		t.Fatal("sau sự kiện cuối không được có thêm sự kiện lạ")
	}
}

// nếu ETH hay candle 5m lọt qua thì tick kế tiếp sẽ không phải là tick này
func readWSAfterTick(t *testing.T, e *tenv, ws *websocket.Conn) []byte {
	e.pubTick("BTC-USDT", "43001")
	return readWS(t, ws, 3*time.Second)
}

func TestRejects(t *testing.T) {
	e := newEnv(t, "", nil)
	get := func(path string, hdr http.Header) int {
		req, _ := http.NewRequest("GET", e.srv.URL+path, nil)
		for k, v := range hdr {
			req.Header[k] = v
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		resp, err := http.DefaultClient.Do(req.WithContext(ctx))
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	bearer := func(tok string) http.Header { return http.Header{"Authorization": {"Bearer " + tok}} }
	good := token(t, "u2", time.Minute)
	if c := get("/stream/sse?symbols=BTC-USDT", nil); c != 401 {
		t.Errorf("không token: %d", c)
	}
	if c := get("/stream/sse?symbols=BTC-USDT&access_token="+good, nil); c != 401 {
		t.Errorf("token qua query phải bị từ chối: %d", c)
	}
	if c := get("/stream/ws?symbols=BTC-USDT", bearer(token(t, "u2", -time.Minute))); c != 401 {
		t.Errorf("token hết hạn: %d", c)
	}
	if c := get("/stream/sse?symbols=btc", bearer(good)); c != 400 {
		t.Errorf("symbol xấu: %d", c)
	}
	e.dialWS(t, good, "symbols=BTC-USDT")
	e.openSSE(t, good, "symbols=BTC-USDT")
	waitFor(t, "2 kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 2 })
	if c := get("/stream/sse?symbols=BTC-USDT", bearer(good)); c != 429 {
		t.Errorf("vượt giới hạn mỗi người dùng: %d", c)
	}
	if c := get("/healthz", nil); c != 200 {
		t.Errorf("healthz: %d", c)
	}
}

func TestWebSocketSubprotocolToken(t *testing.T) {
	e := newEnv(t, "", nil)
	d := websocket.Dialer{Subprotocols: []string{"gw.v1", "bearer." + token(t, "u3", time.Minute)}}
	c, _, err := d.Dial(e.wsURL("symbols=BTC-USDT"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Subprotocol() != "gw.v1" {
		t.Fatalf("subprotocol server chọn: %q (không được lộ token)", c.Subprotocol())
	}
	waitFor(t, "kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 1 })
	e.pubTick("BTC-USDT", "1")
	mustValid(t, readWS(t, c, 3*time.Second))
}

func TestTokenExpiryDisconnects(t *testing.T) {
	e := newEnv(t, "", nil)
	tok := token(t, "u4", 1500*time.Millisecond)
	ws := e.dialWS(t, tok, "symbols=BTC-USDT")
	sse := e.openSSE(t, token(t, "u5", 1500*time.Millisecond), "symbols=BTC-USDT")
	ws.SetReadDeadline(time.Now().Add(4 * time.Second))
	_, _, err := ws.ReadMessage()
	if ce, ok := err.(*websocket.CloseError); !ok || ce.Code != 1008 {
		t.Fatalf("muốn đóng 1008, được %v", err)
	}
	select {
	case ev := <-sse:
		if ev.kind != "error" || !strings.Contains(ev.data, "expired") {
			t.Fatalf("sse: %+v", ev)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("SSE không bị ngắt khi token hết hạn")
	}
	waitFor(t, "dọn kết nối", 2*time.Second, func() bool { return e.g.m.conns.Load() == 0 })
	if e.g.m.expired.Load() != 2 {
		t.Fatalf("expired=%d", e.g.m.expired.Load())
	}
}

func TestStaleFlag(t *testing.T) {
	e := newEnv(t, "", nil)
	ws := e.dialWS(t, token(t, "u6", time.Minute), "symbols=BTC-USDT")
	waitFor(t, "kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 1 })
	p := NewProducer(e.rdb, time.Second)
	ctx := context.Background()
	p.emit(ctx, Tick{V: 1, Type: "tick", Symbol: "BTC-USDT", Ts: 1, Bid: "1", Ask: "1", Last: "1"})
	if b := readWS(t, ws, 3*time.Second); strings.Contains(string(b), "stale") {
		t.Fatalf("tick mới không được stale: %s", b)
	}
	p.staleScan(ctx, time.Now()) // chưa quá ngưỡng
	p.staleScan(ctx, time.Now().Add(5*time.Second))
	b := readWS(t, ws, 3*time.Second)
	mustValid(t, b)
	if !strings.Contains(string(b), `"stale":true`) {
		t.Fatalf("muốn stale=true: %s", b)
	}
}

func TestRedisReconnect(t *testing.T) {
	e0 := newEnv(t, "", nil) // chỉ để lấy địa chỉ Redis thật qua e0.rdb
	addr := e0.rdb.Options().Addr
	px := newProxy(t, addr)
	e := newEnv(t, px.addr, nil)
	ws := e.dialWS(t, token(t, "u7", time.Minute), "symbols=BTC-USDT")
	waitFor(t, "kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 1 })
	e.pubTick("BTC-USDT", "1")
	readWS(t, ws, 3*time.Second)

	px.stop() // ngắt mạng tới Redis
	time.Sleep(1500 * time.Millisecond)
	px.start(t) // nối lại cùng cổng
	got := make(chan []byte, 1)
	go func() {
		_, b, err := ws.ReadMessage() // deadline hết hạn làm hỏng conn nên đọc một lần trong goroutine
		if err == nil {
			got <- b
		}
	}()
	for end := time.Now().Add(40 * time.Second); time.Now().Before(end); {
		e.pubTick("BTC-USDT", "2")
		select {
		case b := <-got:
			mustValid(t, b)
			return // client WS vẫn sống và nhận lại được sau khi Redis nối lại
		case <-time.After(300 * time.Millisecond):
		}
	}
	t.Fatal("không nhận lại sự kiện sau khi Redis nối lại")
}

func TestGracefulShutdownClosesClients(t *testing.T) {
	e := newEnv(t, "", nil)
	ws := e.dialWS(t, token(t, "u8", time.Minute), "symbols=BTC-USDT")
	waitFor(t, "kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 1 })
	go e.g.hub.Shutdown(3 * time.Second)
	ws.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, _, err := ws.ReadMessage()
	if ce, ok := err.(*websocket.CloseError); !ok || ce.Code != 1001 {
		t.Fatalf("muốn đóng 1001, được %v", err)
	}
	waitFor(t, "dọn", 2*time.Second, func() bool { return e.g.m.conns.Load() == 0 })
}

func TestProducerPublishesFakeToRedisSchemaValid(t *testing.T) {
	e := newEnv(t, "", nil)
	ws := e.dialWS(t, token(t, "u9", time.Minute), "symbols=BTC-USDT&tf=1m")
	waitFor(t, "kết nối", 3*time.Second, func() bool { return e.g.m.conns.Load() == 1 })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go NewProducer(e.rdb, time.Hour).Run(ctx, &FakeSource{Symbols: []string{"BTC-USDT"}, Timeframes: []string{"1m"}, Every: 10 * time.Millisecond})
	seen := map[string]bool{}
	for i := 0; i < 20; i++ {
		b := readWS(t, ws, 3*time.Second)
		mustValid(t, b)
		var x struct{ Type string }
		json.Unmarshal(b, &x)
		seen[x.Type] = true
	}
	if !seen["tick"] || !seen["candle"] {
		t.Fatalf("thiếu loại sự kiện: %v", seen)
	}
}
