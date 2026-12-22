package main

import (
	"context"
	"errors"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
)

type msg struct {
	kind string // tick | candle | orderbook | trades | signal (tên sự kiện SSE)
	data []byte
}

type client struct {
	user   string
	exp    time.Time
	keys   []string
	send   chan msg
	done   chan struct{}
	once   sync.Once
	code   int // mã đóng WebSocket, đọc sau khi done đã đóng
	reason string
	drops  atomic.Int64
}

func (c *client) kill(code int, reason string) (first bool) {
	c.once.Do(func() { first = true; c.code, c.reason = code, reason; close(c.done) })
	return
}

// push chỉ được gọi từ goroutine phân phối duy nhất. Hàng đợi đầy: bỏ gói cũ nhất, quá ngưỡng thì ngắt.
func (c *client) push(m msg, maxDrops int64, mt *Metrics) {
	select {
	case c.send <- m:
		return
	default:
	}
	select {
	case <-c.send:
	default:
	}
	select {
	case c.send <- m:
	default:
	}
	mt.dropped.Add(1)
	if c.drops.Add(1) > maxDrops {
		if c.kill(1008, "slow consumer") {
			mt.slowKicked.Add(1)
		}
	}
}

type Hub struct {
	cfg     *Config
	m       *Metrics
	mu      sync.RWMutex
	idx     map[string]map[*client]struct{}
	users   map[string]int
	closing bool
	wg      sync.WaitGroup
	ready   atomic.Bool
	live    liveWatcher // khác nil khi nguồn là OKX: nhận Acquire/Release khi người xem đầu tiên vào / cuối cùng rời một kênh sổ lệnh, khớp lệnh
}

// liveWatcher được gọi dưới khoá của Hub: phải trả về ngay, không được gọi ngược Hub.
type liveWatcher interface {
	Acquire(key string)
	Release(key string)
}

func isLiveKey(k string) bool {
	return strings.HasPrefix(k, "orderbook:") || strings.HasPrefix(k, "trades:") || strings.HasPrefix(k, "tick:") || strings.HasPrefix(k, "candle:")
}

// attachLive gắn bộ quản lý đăng ký OKX và báo ngay các kênh đã có người xem.
func (h *Hub) attachLive(w liveWatcher) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.live = w
	for k := range h.idx {
		if isLiveKey(k) {
			w.Acquire(k)
		}
	}
}

var errLimit = errors.New("quá số kết nối cho phép")
var errClosing = errors.New("đang tắt")

func NewHub(cfg *Config, m *Metrics) *Hub {
	return &Hub{cfg: cfg, m: m, idx: map[string]map[*client]struct{}{}, users: map[string]int{}}
}

func (h *Hub) add(c *client) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closing {
		return errClosing
	}
	if h.users[c.user] >= h.cfg.MaxConnPerUser {
		return errLimit
	}
	h.users[c.user]++
	for _, k := range c.keys {
		if h.idx[k] == nil {
			h.idx[k] = map[*client]struct{}{}
			if h.live != nil && isLiveKey(k) {
				h.live.Acquire(k)
			}
		}
		h.idx[k][c] = struct{}{}
	}
	h.wg.Add(1)
	h.m.conns.Add(1)
	return nil
}

func (h *Hub) remove(c *client) {
	h.mu.Lock()
	for _, k := range c.keys {
		delete(h.idx[k], c)
		if len(h.idx[k]) == 0 {
			delete(h.idx, k)
			if h.live != nil && isLiveKey(k) {
				h.live.Release(k)
			}
		}
	}
	if h.users[c.user]--; h.users[c.user] <= 0 {
		delete(h.users, c.user)
	}
	h.mu.Unlock()
	h.m.conns.Add(-1)
	h.wg.Done()
}

func (h *Hub) dispatch(ch string, payload []byte) {
	h.m.eventsIn.Add(1)
	kind, _, _ := strings.Cut(ch, ":")
	m := msg{kind: kind, data: payload}
	h.mu.RLock()
	for c := range h.idx[ch] {
		c.push(m, h.cfg.MaxDrops, h.m)
	}
	h.mu.RUnlock()
}

// Shutdown báo mọi client đóng (1001) rồi chờ handler thoát tối đa d.
func (h *Hub) Shutdown(d time.Duration) {
	h.mu.Lock()
	h.closing = true
	for _, set := range h.idx {
		for c := range set {
			c.kill(1001, "server shutting down")
		}
	}
	h.mu.Unlock()
	done := make(chan struct{})
	go func() { h.wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(d):
	}
}

// Run đăng ký Redis và phân phối đến khi ctx kết thúc. Mất Redis: go-redis tự nối lại và đăng ký lại;
// nếu kênh đóng hẳn hoặc không nối được lúc đầu thì vòng ngoài thử lại.
func (h *Hub) Run(ctx context.Context, rdb *redis.Client) {
	h.startSources(ctx, rdb)
	for ctx.Err() == nil {
		if err := h.runOnce(ctx, rdb); err != nil {
			log.Printf("hub: %v, thử lại sau 1s", err)
		}
		h.ready.Store(false)
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
		}
	}
}

func (h *Hub) runOnce(ctx context.Context, rdb *redis.Client) error {
	ps := rdb.PSubscribe(ctx, "tick:*", "candle:*", "orderbook:*", "trades:*")
	defer ps.Close()
	if err := ps.Subscribe(ctx, "signal:new", "signal:update", "news:new"); err != nil {
		return err
	}
	for i := 0; i < 7; i++ { // chờ xác nhận đăng ký để không mất sự kiện ngay sau khi sẵn sàng
		rc, cancel := context.WithTimeout(ctx, 5*time.Second)
		_, err := ps.Receive(rc)
		cancel()
		if err != nil {
			return err
		}
	}
	h.ready.Store(true)
	ch := ps.Channel(redis.WithChannelSize(8192))
	for {
		select {
		case <-ctx.Done():
			return nil
		case m, ok := <-ch:
			if !ok {
				return errors.New("kênh pubsub đóng")
			}
			h.dispatch(m.Channel, []byte(m.Payload))
		}
	}
}
