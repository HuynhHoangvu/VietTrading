package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

// Kiểm kênh công khai THẬT của OKX (chỉ chạy khi OKX_LIVE=1; không cần khoá API).
//
//	OKX_LIVE=1 OKX_LIVE_SECS=40 go test -run TestOKXLiveRaw -v
//	OKX_CAPTURE_DIR=testdata/capture lưu vài tin thật làm fixture.
//
// Báo: số tin theo kênh, độ trễ (giờ máy - ts của OKX; gồm cả lệch đồng hồ), vòng ping/pong.
func TestOKXLiveRaw(t *testing.T) {
	if os.Getenv("OKX_LIVE") != "1" {
		t.Skip("OKX_LIVE!=1")
	}
	secs, _ := strconv.Atoi(os.Getenv("OKX_LIVE_SECS"))
	if secs == 0 {
		secs = 30
	}
	insts := []string{"BTC-USDT-SWAP", "BTC-USD-261225", "BTC-USD-270326"}
	logClockSkew(t)
	url := env("OKX_LIVE_URL", "wss://ws.okx.com:8443/ws/v5/public")
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatalf("chưa kiểm, không nối được OKX: %v", err)
	}
	defer conn.Close()
	var args []map[string]string
	for _, i := range insts {
		for _, ch := range []string{"tickers", "books", "books5", "trades"} {
			args = append(args, map[string]string{"channel": ch, "instId": i})
		}
	}
	conn.WriteJSON(map[string]any{"op": "subscribe", "args": args})
	capDir := os.Getenv("OKX_CAPTURE_DIR")
	if capDir != "" {
		os.MkdirAll(capDir, 0o755)
	}
	count := map[string]int{}
	lat := map[string][]int64{}
	captured := map[string]int{}
	var pingAt time.Time
	var rtts []time.Duration
	end := time.Now().Add(time.Duration(secs) * time.Second)
	nextPing := time.Now().Add(5 * time.Second)
	for time.Now().Before(end) {
		conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		if time.Now().After(nextPing) && pingAt.IsZero() {
			pingAt = time.Now()
			conn.WriteMessage(websocket.TextMessage, []byte("ping"))
			nextPing = time.Now().Add(10 * time.Second)
		}
		_, b, err := conn.ReadMessage()
		recv := time.Now()
		if err != nil {
			if ne, ok := err.(interface{ Timeout() bool }); ok && ne.Timeout() {
				continue
			}
			t.Fatalf("đọc lỗi: %v", err)
		}
		if string(b) == "pong" {
			rtts = append(rtts, recv.Sub(pingAt))
			pingAt = time.Time{}
			continue
		}
		var m struct {
			Arg   struct{ Channel, InstId string }
			Event string
			Code  string
			Msg   string
			Data  []json.RawMessage
		}
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		if m.Event != "" {
			t.Logf("event=%s %s %s %s", m.Event, m.Arg.Channel, m.Code, m.Msg)
			if m.Event == "error" {
				t.Logf("RAW: %s", b)
			}
			continue
		}
		k := m.Arg.Channel + "/" + m.Arg.InstId
		count[k]++
		var d struct{ Ts string }
		if len(m.Data) > 0 && json.Unmarshal(m.Data[0], &d) == nil {
			if ts, err := strconv.ParseInt(d.Ts, 10, 64); err == nil {
				lat[m.Arg.Channel] = append(lat[m.Arg.Channel], recv.UnixMilli()-ts)
			}
		}
		if capDir != "" && captured[k] < 3 && (k == "books/BTC-USD-261225" || k == "trades/BTC-USDT-SWAP" || k == "tickers/BTC-USDT-SWAP" || k == "books5/BTC-USDT-SWAP") {
			captured[k]++
			f, _ := os.OpenFile(filepath.Join(capDir, strings.ReplaceAll(k, "/", "_")+".jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
			f.Write(append(b, '\n'))
			f.Close()
		}
	}
	var keys []string
	total := 0
	for k, n := range count {
		keys = append(keys, k)
		total += n
	}
	sort.Strings(keys)
	for _, k := range keys {
		t.Logf("%-28s %5d tin", k, count[k])
	}
	t.Logf("TONG %d tin trong %ds", total, secs)
	for ch, l := range lat {
		sort.Slice(l, func(i, j int) bool { return l[i] < l[j] })
		t.Logf("do tre %-8s n=%d min=%dms p50=%dms p95=%dms max=%dms (gio may - ts OKX, gom lech dong ho)", ch, len(l), l[0], l[len(l)/2], l[len(l)*95/100], l[len(l)-1])
	}
	t.Logf("ping/pong: %d vong, rtt=%v", len(rtts), rtts)
	if total == 0 {
		t.Fatal(fmt.Sprint("không nhận được tin nào"))
	}
}

// Đường ống ĐẦY ĐỦ với OKX thật: LiveManager -> livePub (giới hạn tần suất) -> Redis pub/sub, rồi cắt kết nối giữa chừng
// để kiểm tự nối lại + stale + đăng ký lại. Cần OKX_LIVE=1 và TEST_REDIS_ADDR.
func TestOKXLivePipeline(t *testing.T) {
	addr := os.Getenv("TEST_REDIS_ADDR")
	if os.Getenv("OKX_LIVE") != "1" || addr == "" {
		t.Skip("cần OKX_LIVE=1 và TEST_REDIS_ADDR")
	}
	secs, _ := strconv.Atoi(os.Getenv("OKX_LIVE_SECS"))
	if secs == 0 {
		secs = 30
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	rdb := redis.NewClient(&redis.Options{Addr: addr})
	defer rdb.Close()
	ps := rdb.PSubscribe(ctx, "orderbook:*", "trades:*")
	defer ps.Close()
	if _, err := ps.Receive(ctx); err != nil {
		t.Fatal(err)
	}
	lm := NewLiveManager(newLivePub(ctx, rdb, 100*time.Millisecond), 25, 10*time.Second)
	lm.Grace = 100 * time.Millisecond
	go NewProducer(rdb, 10*time.Second).Run(ctx, lm)
	syms := []string{"BTC-USD-261225", "BTC-USDT-SWAP"}
	for _, s := range syms {
		lm.Acquire("orderbook:" + s)
		lm.Acquire("trades:" + s)
	}
	type stat struct {
		n          int
		first, end time.Time
		lat        []int64
	}
	st := map[string]*stat{}
	var droppedAt time.Time
	var staleAt, freshAfterAt time.Time
	start := time.Now()
	ch := ps.Channel()
	for time.Since(start) < time.Duration(secs)*time.Second {
		if droppedAt.IsZero() && time.Since(start) > time.Duration(secs/2)*time.Second {
			droppedAt = time.Now()
			lm.dropConn() // cắt kết nối WS thật tới OKX
		}
		select {
		case m := <-ch:
			now := time.Now()
			s := st[m.Channel]
			if s == nil {
				s = &stat{first: now}
				st[m.Channel] = s
			}
			s.n++
			s.end = now
			if strings.HasPrefix(m.Channel, "orderbook:") {
				var b BookMsg
				json.Unmarshal([]byte(m.Payload), &b)
				if b.Stale && staleAt.IsZero() && !droppedAt.IsZero() {
					staleAt = now
				}
				if !b.Stale && !staleAt.IsZero() && freshAfterAt.IsZero() && m.Channel == "orderbook:BTC-USDT-SWAP" {
					freshAfterAt = now
				}
				if !b.Stale {
					s.lat = append(s.lat, now.UnixMilli()-b.Ts)
				}
			}
		case <-time.After(time.Second):
		}
	}
	var keys []string
	for k := range st {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		s := st[k]
		rate := float64(s.n) / s.end.Sub(s.first).Seconds()
		t.Logf("%-28s %5d tin, %.1f tin/giây (tối đa cho phép ~10)", k, s.n, rate)
		if rate > 11 {
			t.Errorf("%s vượt 10 tin/giây: %.1f", k, rate)
		}
		if len(s.lat) > 0 {
			sort.Slice(s.lat, func(i, j int) bool { return s.lat[i] < s.lat[j] })
			t.Logf("   trễ ts OKX -> Redis: min=%dms p50=%dms p95=%dms (gồm lệch đồng hồ máy, xem ghi chú)", s.lat[0], s.lat[len(s.lat)/2], s.lat[len(s.lat)*95/100])
		}
	}
	if staleAt.IsZero() || freshAfterAt.IsZero() {
		t.Fatalf("sau khi cắt kết nối phải có stale rồi sổ tươi: stale=%v fresh=%v", staleAt, freshAfterAt)
	}
	t.Logf("cắt kết nối -> stale sau %v; nối lại và sổ tươi sau %v", staleAt.Sub(droppedAt).Round(time.Millisecond), freshAfterAt.Sub(droppedAt).Round(time.Millisecond))
	if len(st) < 3 { // trades của BTC-USD-261225 có thể không có lệnh nào trong vài chục giây (kỳ hạn ít thanh khoản)
		t.Errorf("thiếu kênh: %v", keys)
	}
}

// logClockSkew đo lệch đồng hồ máy so với máy chủ OKX bằng /api/v5/public/time (giữa vòng đi-về), để đọc đúng độ trễ ts.
func logClockSkew(t *testing.T) int64 {
	var best time.Duration = -1
	var skew int64
	for i := 0; i < 5; i++ {
		t0 := time.Now()
		resp, err := http.Get("https://www.okx.com/api/v5/public/time")
		t1 := time.Now()
		if err != nil {
			t.Logf("không đo được lệch đồng hồ: %v", err)
			return 0
		}
		var r struct{ Data []struct{ Ts string } }
		json.NewDecoder(resp.Body).Decode(&r)
		resp.Body.Close()
		if len(r.Data) == 0 {
			return 0
		}
		ms, _ := strconv.ParseInt(r.Data[0].Ts, 10, 64)
		if rtt := t1.Sub(t0); best < 0 || rtt < best {
			best, skew = rtt, t0.Add(rtt/2).UnixMilli()-ms
		}
	}
	t.Logf("lệch đồng hồ máy so với OKX: %+dms (RTT HTTPS nhỏ nhất %v); độ trễ thật ~ độ trễ đo được - %dms", skew, best.Round(time.Millisecond), skew)
	return skew
}

// Đường đầy đủ như trình duyệt thấy: WS client -> Hub -> LiveManager (đăng ký theo nhu cầu) -> OKX thật.
// Đo: tick đầu sau bao lâu khi nối lần đầu (lạnh) và khi đổi mã (nóng), tần suất tick BTC, độ trễ ts OKX -> client.
func TestOKXLiveGatewayOnDemand(t *testing.T) {
	if os.Getenv("OKX_LIVE") != "1" || os.Getenv("TEST_REDIS_ADDR") == "" {
		t.Skip("cần OKX_LIVE=1 và TEST_REDIS_ADDR")
	}
	secs, _ := strconv.Atoi(os.Getenv("OKX_LIVE_SECS"))
	if secs == 0 {
		secs = 30
	}
	skew := logClockSkew(t)
	t.Setenv("GATEWAY_LIVE_GRACE_MS", "200")
	e := newEnv(t, "", func(c *Config) { c.Source = "okx"; c.StaleAfter = 10 * time.Second; c.Timeframes = []string{"1m"} })
	tok := token(t, "u1", time.Minute)
	type first struct{ tick, book, trades, candle time.Duration }
	open := func(sym string, window time.Duration) (first, int, []int64) {
		start := time.Now()
		ws := e.dialWS(t, tok, "symbols="+sym+"&tf=1m&book=1&trades=1")
		var f first
		ticks := 0
		var lat []int64
		for time.Since(start) < window {
			ws.SetReadDeadline(start.Add(window))
			_, b, err := ws.ReadMessage()
			if err != nil {
				break
			}
			now := time.Now()
			var h struct {
				Type string
				Ts   int64
			}
			json.Unmarshal(b, &h)
			el := now.Sub(start)
			switch h.Type {
			case "tick":
				if f.tick == 0 {
					f.tick = el
				}
				ticks++
				lat = append(lat, now.UnixMilli()-h.Ts-skew)
			case "orderbook":
				if f.book == 0 {
					f.book = el
				}
			case "trades":
				if f.trades == 0 {
					f.trades = el
				}
			case "candle":
				if f.candle == 0 {
					f.candle = el
				}
			}
		}
		ws.Close()
		return f, ticks, lat
	}
	// lạnh: kết nối OKX chưa mở, BTC
	f, ticks, lat := open("BTC-USDT-SWAP", time.Duration(secs)*time.Second)
	sort.Slice(lat, func(i, j int) bool { return lat[i] < lat[j] })
	t.Logf("BTC-USDT-SWAP (nối lạnh): tick đầu sau %v, sổ lệnh đầu %v, nến đầu %v, lệnh khớp đầu %v", f.tick.Round(time.Millisecond), f.book.Round(time.Millisecond), f.candle.Round(time.Millisecond), f.trades.Round(time.Millisecond))
	if len(lat) > 0 {
		t.Logf("BTC tick: %d tin / %ds = %.1f tin/giây; trễ ts OKX -> client (đã trừ lệch đồng hồ %dms): min=%dms p50=%dms p95=%dms max=%dms",
			ticks, secs, float64(ticks)/float64(secs), skew, lat[0], lat[len(lat)/2], lat[len(lat)*95/100], lat[len(lat)-1])
	}
	if f.tick == 0 || f.book == 0 || f.candle == 0 {
		t.Fatalf("thiếu tin đầu: %+v", f)
	}
	// nóng: đổi mã khi kết nối OKX đang mở (mỗi lần: đóng WS cũ, mở WS mới cho mã khác)
	for _, sym := range []string{"ETH-USDT-SWAP", "SOL-USDT-SWAP", "DOGE-USDT-SWAP", "ETH-USD-261225", "BTC-USDT"} {
		f, ticks, _ := open(sym, 6*time.Second)
		t.Logf("đổi sang %-16s tick đầu sau %v, sổ lệnh đầu %v, nến đầu %v (6s: %d tick)", sym, f.tick.Round(time.Millisecond), f.book.Round(time.Millisecond), f.candle.Round(time.Millisecond), ticks)
		if f.tick == 0 || f.book == 0 {
			t.Errorf("%s: không có tick/sổ lệnh trong 6 giây: %+v", sym, f)
		}
	}
}
