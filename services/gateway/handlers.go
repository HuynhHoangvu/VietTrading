package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

var (
	symRe   = regexp.MustCompile(`^[A-Z0-9]{1,15}(-[A-Z0-9]{1,15}){0,2}$`)
	validTF = map[string]bool{"1m": true, "5m": true, "15m": true, "1h": true, "4h": true, "1d": true}
)

// parseSub: ?symbols=BTC-USDT,ETH-USDT&tf=1m,5m&book=1&trades=1&signals=1&news=1 -> danh sách kênh Redis.
// book=1 / trades=1 thêm sổ lệnh / khớp lệnh cho MỌI symbol đã liệt kê.
func parseSub(q url.Values, maxSymbols int) ([]string, error) {
	var syms, tfs, keys []string
	for _, s := range strings.Split(q.Get("symbols"), ",") {
		if s == "" {
			continue
		}
		if !symRe.MatchString(s) {
			return nil, fmt.Errorf("symbol không hợp lệ: %.20q", s)
		}
		syms = append(syms, s)
	}
	if len(syms) > maxSymbols {
		return nil, fmt.Errorf("tối đa %d symbol", maxSymbols)
	}
	for _, t := range strings.Split(q.Get("tf"), ",") {
		if t == "" {
			continue
		}
		if !validTF[t] {
			return nil, fmt.Errorf("timeframe không hợp lệ: %.10q", t)
		}
		tfs = append(tfs, t)
	}
	for _, s := range syms {
		keys = append(keys, "tick:"+s)
		for _, t := range tfs {
			keys = append(keys, "candle:"+s+":"+t)
		}
		if flag(q, "book") {
			keys = append(keys, "orderbook:"+s)
		}
		if flag(q, "trades") {
			keys = append(keys, "trades:"+s)
		}
	}
	if flag(q, "signals") {
		keys = append(keys, "signal:new", "signal:update")
	}
	if flag(q, "news") {
		keys = append(keys, "news:new")
	}
	if len(keys) == 0 {
		return nil, errors.New("cần ít nhất một symbol, signals=1 hoặc news=1")
	}
	return keys, nil
}

func flag(q url.Values, k string) bool { v := q.Get(k); return v == "1" || v == "true" }

type Gateway struct {
	cfg  *Config
	auth *Auth
	hub  *Hub
	m    *Metrics
	rdb  *redis.Client // có thể nil trong test đơn vị
}

func (g *Gateway) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /stream/ws", g.ws)
	mux.HandleFunc("GET /stream/sse", g.sse)
	mux.HandleFunc("GET /healthz", g.healthz)
	mux.Handle("GET /metrics", g.m)
	return mux
}

func (g *Gateway) healthz(w http.ResponseWriter, r *http.Request) {
	ok := g.hub.ready.Load()
	w.Header().Set("Content-Type", "application/json")
	fmt.Fprintf(w, `{"status":"ok","redis_subscribed":%t,"connections":%d}`, ok, g.m.conns.Load())
}

func problem(w http.ResponseWriter, status int, detail string) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]any{"title": http.StatusText(status), "status": status, "detail": detail})
}

// prepare xác thực, kiểm đăng ký, kiểm giới hạn; trả client đã vào hub (nhớ gọi hub.remove).
func (g *Gateway) prepare(w http.ResponseWriter, r *http.Request) *client {
	cl, err := g.auth.Verify(tokenFrom(r))
	if err != nil {
		g.m.rejected.Add(1)
		w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
		problem(w, 401, "token không hợp lệ hoặc hết hạn")
		return nil
	}
	keys, err := parseSub(r.URL.Query(), g.cfg.MaxSymbols)
	if err != nil {
		g.m.rejected.Add(1)
		problem(w, 400, err.Error())
		return nil
	}
	c := &client{user: cl.Subject, exp: cl.ExpiresAt.Time, keys: keys,
		send: make(chan msg, g.cfg.Queue), done: make(chan struct{})}
	g.initial(r.Context(), c) // ảnh chụp mới nhất TRƯỚC khi vào hub: tin trực tiếp (mới hơn) đến sau
	if err := g.hub.add(c); err != nil {
		g.m.rejected.Add(1)
		st := 429
		if errors.Is(err, errClosing) {
			st = 503
		}
		problem(w, st, err.Error())
		return nil
	}
	return c
}

// initial đặt vào hàng đợi client sổ lệnh và lịch sử khớp lệnh gần nhất (Redis orderbook:last:SYM, trades:last:SYM).
func (g *Gateway) initial(ctx context.Context, c *client) {
	if g.rdb == nil {
		return
	}
	rc, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()
	for _, k := range c.keys {
		kind, sym, _ := strings.Cut(k, ":")
		if kind != "orderbook" && kind != "trades" {
			continue
		}
		b, err := g.rdb.Get(rc, kind+":last:"+sym).Bytes()
		if err != nil {
			continue
		}
		if kind == "orderbook" { // ảnh quá cũ (không còn ai cập nhật) phải báo stale
			var bm BookMsg
			if json.Unmarshal(b, &bm) == nil && time.Since(time.UnixMilli(bm.Ts)) > g.cfg.StaleAfter {
				bm.Stale = true
				b, _ = json.Marshal(bm)
			}
		}
		select {
		case c.send <- msg{kind: kind, data: b}:
		default:
		}
	}
}

var upgrader = websocket.Upgrader{
	Subprotocols:    []string{"gw.v1"},
	ReadBufferSize:  1024,
	WriteBufferSize: 4096,
	// Token nằm ở header/subprotocol chứ không phải cookie nên không có rủi ro CSRF; cho mọi Origin.
	CheckOrigin: func(*http.Request) bool { return true },
}

func (g *Gateway) ws(w http.ResponseWriter, r *http.Request) {
	c := g.prepare(w, r)
	if c == nil {
		return
	}
	defer g.hub.remove(c)
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	pongWait := g.cfg.IdleTimeout
	conn.SetReadLimit(1024)
	conn.SetReadDeadline(time.Now().Add(pongWait))
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(pongWait)) })
	go func() { // chỉ để xử lý pong/close; client không được gửi dữ liệu có nghĩa
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				c.kill(1001, "client gone")
				return
			}
		}
	}()
	ping := time.NewTicker(pongWait / 3)
	defer ping.Stop()
	exp := time.NewTimer(time.Until(c.exp))
	defer exp.Stop()
	for {
		select {
		case m := <-c.send:
			conn.SetWriteDeadline(time.Now().Add(g.cfg.WriteTimeout))
			if conn.WriteMessage(websocket.TextMessage, m.data) != nil {
				return
			}
			g.m.eventsOut.Add(1)
			if len(c.send) == 0 {
				c.drops.Store(0)
			}
		case <-ping.C:
			if conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(g.cfg.WriteTimeout)) != nil {
				return
			}
		case <-exp.C:
			g.m.expired.Add(1)
			closeWS(conn, 1008, "token expired", g.cfg.WriteTimeout)
			return
		case <-c.done:
			closeWS(conn, c.code, c.reason, g.cfg.WriteTimeout)
			return
		}
	}
}

func closeWS(conn *websocket.Conn, code int, reason string, d time.Duration) {
	conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason), time.Now().Add(d))
}

func (g *Gateway) sse(w http.ResponseWriter, r *http.Request) {
	c := g.prepare(w, r)
	if c == nil {
		return
	}
	defer g.hub.remove(c)
	rc := http.NewResponseController(w)
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no") // nginx không được gom đệm
	w.WriteHeader(200)
	write := func(b []byte) bool {
		rc.SetWriteDeadline(time.Now().Add(g.cfg.WriteTimeout))
		if _, err := w.Write(b); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	if !write([]byte(": ok\n\n")) {
		return
	}
	hb := time.NewTicker(g.cfg.IdleTimeout / 3)
	defer hb.Stop()
	exp := time.NewTimer(time.Until(c.exp))
	defer exp.Stop()
	var buf bytes.Buffer
	for {
		select {
		case m := <-c.send:
			buf.Reset()
			buf.WriteString("event: " + m.kind + "\ndata: ")
			buf.Write(m.data)
			buf.WriteString("\n\n")
			if !write(buf.Bytes()) {
				return
			}
			g.m.eventsOut.Add(1)
			if len(c.send) == 0 {
				c.drops.Store(0)
			}
		case <-hb.C:
			if !write([]byte(": ping\n\n")) {
				return
			}
		case <-exp.C:
			g.m.expired.Add(1)
			write([]byte("event: error\ndata: {\"detail\":\"token expired\"}\n\n"))
			return
		case <-c.done:
			write([]byte("event: error\ndata: {\"detail\":\"" + c.reason + "\"}\n\n"))
			return
		case <-r.Context().Done():
			return
		}
	}
}
