package main

import (
	"context"
	"encoding/json"
	"log"
	"math/rand"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// OKXSource nối WebSocket công khai của OKX: tickers ở /public, nến ở /business (OKX tách hai điểm cuối).
type OKXSource struct {
	Symbols, Timeframes    []string
	PublicURL, BusinessURL string // để trống = địa chỉ OKX thật (cổng 443; OKX báo cổng 8443 sắp ngừng); test trỏ vào máy chủ giả
}

var okxChan = map[string]string{"1m": "candle1m", "5m": "candle5m", "15m": "candle15m", "1h": "candle1H", "4h": "candle4H", "1d": "candle1Dutc"}
var okxTF = func() map[string]string {
	m := map[string]string{}
	for k, v := range okxChan {
		m[v] = k
	}
	return m
}()
var decRe = regexp.MustCompile(`^-?[0-9]+(\.[0-9]+)?$`)

func (o *OKXSource) Run(ctx context.Context, emit func(any)) error {
	pub, biz := o.PublicURL, o.BusinessURL
	if pub == "" {
		pub = "wss://ws.okx.com/ws/v5/public"
	}
	if biz == "" {
		biz = "wss://ws.okx.com/ws/v5/business"
	}
	var tickArgs, candleArgs []map[string]string
	for _, s := range o.Symbols {
		tickArgs = append(tickArgs, map[string]string{"channel": "tickers", "instId": s})
		for _, tf := range o.Timeframes {
			if c, ok := okxChan[tf]; ok {
				candleArgs = append(candleArgs, map[string]string{"channel": c, "instId": s})
			}
		}
	}
	var wg sync.WaitGroup
	for _, c := range []struct {
		url  string
		args []map[string]string
	}{{pub, tickArgs}, {biz, candleArgs}} {
		if len(c.args) == 0 {
			continue
		}
		wg.Add(1)
		go func() { defer wg.Done(); okxLoop(ctx, c.url, c.args, emit) }()
	}
	wg.Wait()
	return nil
}

// backoff lũy tiến 1s..60s, jitter ngẫu nhiên trong [d/2, d]; kết nối sống >30s thì đặt lại.
func okxLoop(ctx context.Context, url string, args []map[string]string, emit func(any)) {
	d := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := okxSession(ctx, url, args, emit)
		if time.Since(start) > 30*time.Second {
			d = time.Second
		}
		wait := d/2 + time.Duration(rand.Int63n(int64(d/2)+1))
		log.Printf("okx %s: ngắt (%v), nối lại sau %v", url, err, wait.Round(time.Millisecond))
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		if d *= 2; d > time.Minute {
			d = time.Minute
		}
	}
}

func okxSession(ctx context.Context, url string, args []map[string]string, emit func(any)) error {
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, url, nil)
	if err != nil {
		return err
	}
	defer conn.Close()
	go func() { <-ctx.Done(); conn.Close() }()
	if err := conn.WriteJSON(map[string]any{"op": "subscribe", "args": args}); err != nil {
		return err
	}
	var wmu sync.Mutex
	stop := make(chan struct{})
	defer close(stop)
	go func() { // OKX đóng kết nối nếu 30s không có dữ liệu: gửi "ping" văn bản
		tk := time.NewTicker(20 * time.Second)
		defer tk.Stop()
		for {
			select {
			case <-stop:
				return
			case <-tk.C:
				wmu.Lock()
				conn.WriteMessage(websocket.TextMessage, []byte("ping"))
				wmu.Unlock()
			}
		}
	}()
	for {
		conn.SetReadDeadline(time.Now().Add(45 * time.Second)) // im lặng quá lâu = coi như đứt
		_, b, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		parseOKX(b, emit)
	}
}

type okxMsg struct {
	Arg struct {
		Channel string `json:"channel"`
		InstID  string `json:"instId"`
	} `json:"arg"`
	Data  []json.RawMessage `json:"data"`
	Event string            `json:"event"`
}

// parseOKX chuyển một khung OKX thành Tick/Candle; dữ liệu sai dạng bị bỏ (biên tin cậy).
func parseOKX(b []byte, emit func(any)) {
	var m okxMsg
	if json.Unmarshal(b, &m) != nil || len(m.Data) == 0 {
		return // "pong", phản hồi subscribe, lỗi...
	}
	switch {
	case m.Arg.Channel == "tickers":
		var d struct{ InstID, Last, BidPx, AskPx, Ts string }
		for _, raw := range m.Data {
			if json.Unmarshal(raw, &d) != nil {
				continue
			}
			ts, err := strconv.ParseInt(d.Ts, 10, 64)
			if err != nil || d.InstID == "" || !decRe.MatchString(d.Last) || !decRe.MatchString(d.BidPx) || !decRe.MatchString(d.AskPx) {
				continue
			}
			emit(Tick{V: 1, Type: "tick", Symbol: d.InstID, Ts: ts, Bid: d.BidPx, Ask: d.AskPx, Last: d.Last})
		}
	case okxTF[m.Arg.Channel] != "":
		for _, raw := range m.Data {
			var a []string
			if json.Unmarshal(raw, &a) != nil || len(a) < 9 {
				continue
			}
			ms, err := strconv.ParseInt(a[0], 10, 64)
			if err != nil {
				continue
			}
			ok := true
			for _, x := range a[1:6] {
				ok = ok && decRe.MatchString(x)
			}
			if !ok {
				continue
			}
			emit(Candle{V: 1, Type: "candle", Symbol: m.Arg.InstID, Timeframe: okxTF[m.Arg.Channel], Time: ms / 1000,
				Open: a[1], High: a[2], Low: a[3], Close: a[4], Volume: a[5], Closed: a[8] == "1"})
		}
	}
}
