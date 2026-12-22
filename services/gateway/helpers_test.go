package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
	"github.com/santhosh-tekuri/jsonschema/v5"
)

const testSecret = "test-secret-not-real-0123456789"

var schema = func() *jsonschema.Schema {
	s, err := jsonschema.Compile("../../contracts/events.schema.json")
	if err != nil {
		panic(err)
	}
	return s
}()

func mustValid(t *testing.T, b []byte) {
	t.Helper()
	var v any
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatalf("không phải JSON: %s", b)
	}
	if err := schema.Validate(v); err != nil {
		t.Fatalf("vi phạm events.schema.json: %v\n%s", err, b)
	}
}

func token(t *testing.T, sub string, ttl time.Duration) string {
	t.Helper()
	s, err := jwt.NewWithClaims(jwt.SigningMethodHS256, Claims{Role: "client", RegisteredClaims: jwt.RegisteredClaims{
		Subject: sub, ID: "j1", ExpiresAt: jwt.NewNumericDate(time.Now().Add(ttl))}}).SignedString([]byte(testSecret))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func testCfg() *Config {
	return &Config{Secret: testSecret, MaxConnPerUser: 2, MaxSymbols: 3, Queue: 16, MaxDrops: 1000,
		IdleTimeout: 30 * time.Second, WriteTimeout: 5 * time.Second, StaleAfter: time.Second}
}

func waitFor(t *testing.T, what string, d time.Duration, cond func() bool) {
	t.Helper()
	for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if cond() {
			return
		}
	}
	t.Fatalf("hết giờ chờ: %s", what)
}

type tenv struct {
	g   *Gateway
	srv *httptest.Server
	rdb *redis.Client // client dùng để phát (trực tiếp tới Redis)
}

// newEnv cần Redis thật (TEST_REDIS_ADDR); gatewayAddr là địa chỉ Redis gateway dùng (có thể qua proxy).
func newEnv(t *testing.T, gatewayAddr string, mod func(*Config)) *tenv {
	t.Helper()
	addr := os.Getenv("TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("không có TEST_REDIS_ADDR")
	}
	if gatewayAddr == "" {
		gatewayAddr = addr
	}
	cfg := testCfg()
	if mod != nil {
		mod(cfg)
	}
	m := &Metrics{}
	hub := NewHub(cfg, m)
	grdb := redis.NewClient(&redis.Options{Addr: gatewayAddr})
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx, grdb)
	g := &Gateway{cfg: cfg, auth: &Auth{secret: []byte(testSecret)}, hub: hub, m: m, rdb: grdb}
	srv := httptest.NewServer(g.Handler())
	rdb := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { hub.Shutdown(time.Second); srv.Close(); cancel(); grdb.Close(); rdb.Close() })
	waitFor(t, "hub sẵn sàng", 10*time.Second, hub.ready.Load)
	return &tenv{g, srv, rdb}
}

func (e *tenv) wsURL(q string) string {
	return "ws" + strings.TrimPrefix(e.srv.URL, "http") + "/stream/ws?" + q
}

func (e *tenv) dialWS(t *testing.T, tok, q string) *websocket.Conn {
	t.Helper()
	c, resp, err := websocket.DefaultDialer.Dial(e.wsURL(q), http.Header{"Authorization": {"Bearer " + tok}})
	if err != nil {
		t.Fatalf("dial ws: %v (%v)", err, resp)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

type sseEvent struct{ kind, data string }

func (e *tenv) openSSE(t *testing.T, tok, q string) <-chan sseEvent {
	t.Helper()
	req, _ := http.NewRequest("GET", e.srv.URL+"/stream/sse?"+q, nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("sse: %v %v", err, resp)
	}
	out := make(chan sseEvent, 100)
	go func() {
		defer resp.Body.Close()
		defer close(out)
		sc := bufio.NewScanner(resp.Body)
		var ev sseEvent
		for sc.Scan() {
			l := sc.Text()
			switch {
			case strings.HasPrefix(l, "event: "):
				ev.kind = l[7:]
			case strings.HasPrefix(l, "data: "):
				ev.data = l[6:]
			case l == "" && ev.kind != "":
				out <- ev
				ev = sseEvent{}
			}
		}
	}()
	t.Cleanup(func() { resp.Body.Close() })
	return out
}

func readWS(t *testing.T, c *websocket.Conn, d time.Duration) []byte {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(d))
	_, b, err := c.ReadMessage()
	if err != nil {
		t.Fatalf("đọc ws: %v", err)
	}
	return b
}

// tcpProxy cho phép cắt/nối lại đường tới Redis để kiểm tự nối lại.
type tcpProxy struct {
	target, addr string
	mu           sync.Mutex
	ln           net.Listener
	conns        []net.Conn
}

func newProxy(t *testing.T, target string) *tcpProxy {
	p := &tcpProxy{target: target, addr: "127.0.0.1:0"}
	p.start(t)
	t.Cleanup(p.stop)
	return p
}
func (p *tcpProxy) start(t *testing.T) {
	ln, err := net.Listen("tcp", p.addr)
	if err != nil {
		t.Fatal(err)
	}
	p.mu.Lock()
	p.ln, p.addr = ln, ln.Addr().String()
	p.mu.Unlock()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			up, err := net.Dial("tcp", p.target)
			if err != nil {
				c.Close()
				continue
			}
			p.mu.Lock()
			p.conns = append(p.conns, c, up)
			p.mu.Unlock()
			go func() { io.Copy(up, c); up.Close(); c.Close() }()
			go func() { io.Copy(c, up); up.Close(); c.Close() }()
		}
	}()
}
func (p *tcpProxy) stop() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ln != nil {
		p.ln.Close()
	}
	for _, c := range p.conns {
		c.Close()
	}
	p.conns = nil
}
