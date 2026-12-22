package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// Máy chủ OKX giả: nhận subscribe, phát một tick rồi đóng kết nối; nguồn phải tự nối lại và nhận tiếp.
func TestOKXReconnects(t *testing.T) {
	var sessions atomic.Int32
	var subMsg atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		_, b, _ := c.ReadMessage()
		subMsg.Store(string(b))
		sessions.Add(1)
		c.WriteMessage(websocket.TextMessage, []byte(`{"arg":{"channel":"tickers","instId":"BTC-USDT"},"data":[{"instId":"BTC-USDT","last":"1.5","bidPx":"1.4","askPx":"1.6","ts":"1700000000000"}]}`))
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	var ticks atomic.Int32
	(&OKXSource{Symbols: []string{"BTC-USDT"}, PublicURL: "ws" + strings.TrimPrefix(srv.URL, "http")}).Run(ctx, func(e any) {
		b, _ := json.Marshal(e)
		mustValid(t, b)
		if ticks.Add(1) >= 2 {
			cancel()
		}
	})
	if sessions.Load() < 2 || ticks.Load() < 2 {
		t.Fatalf("không tự nối lại: sessions=%d ticks=%d", sessions.Load(), ticks.Load())
	}
	if s, _ := subMsg.Load().(string); !strings.Contains(s, `"op":"subscribe"`) || !strings.Contains(s, `"channel":"tickers"`) {
		t.Fatalf("subscribe sai: %s", s)
	}
}
