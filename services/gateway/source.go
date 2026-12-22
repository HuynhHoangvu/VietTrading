package main

import (
	"context"
	"encoding/json"
	"log"
	"math/rand"
	"strconv"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

type Tick struct {
	V      int    `json:"v"`
	Type   string `json:"type"`
	Symbol string `json:"symbol"`
	Ts     int64  `json:"ts"`
	Bid    string `json:"bid"`
	Ask    string `json:"ask"`
	Last   string `json:"last"`
	Stale  bool   `json:"stale,omitempty"`
	// Chỉ nguồn trễ (yahoo) đặt các trường dưới; OKX để trống (LIVE ngầm định). status: DELAYED | MARKET_CLOSED | DISCONNECTED (STALE do Producer đặt qua Stale).
	Status   string `json:"status,omitempty"`
	AsOf     int64  `json:"as_of,omitempty"`      // thời điểm của giá theo sàn (ms), cũ hơn Ts khoảng độ trễ của nguồn
	MaxAgeMs int64  `json:"max_age_ms,omitempty"` // tuổi tối đa của tick để còn khớp lệnh; trống = ngưỡng mặc định của API
}

type Candle struct {
	V         int    `json:"v"`
	Type      string `json:"type"`
	Symbol    string `json:"symbol"`
	Timeframe string `json:"timeframe"`
	Time      int64  `json:"time"` // giây Unix UTC (đầu nến)
	Open      string `json:"open"`
	High      string `json:"high"`
	Low       string `json:"low"`
	Close     string `json:"close"`
	Volume    string `json:"volume"`
	Closed    bool   `json:"closed"`
}

// Source là bộ nhận giá nguồn: Run chặn đến khi ctx kết thúc, gọi emit cho mỗi sự kiện.
type Source interface {
	Run(ctx context.Context, emit func(any)) error
}

// Producer phát sự kiện của Source vào Redis theo hợp đồng và đánh dấu stale khi nguồn im lặng.
type Producer struct {
	rdb        *redis.Client
	staleAfter time.Duration
	mu         sync.Mutex
	last       map[string]*lastTick
	sim        *simState // khác nil khi nguồn là mô phỏng (scenario/fake): dựng sổ lệnh/khớp lệnh quanh tick
}

// simState: sổ lệnh mô phỏng theo symbol; dựng từ tick nên không cần người xem.
type simState struct {
	pub *livePub
	n   map[string]int64
}
type lastTick struct {
	t        Tick
	at, sent time.Time
}

func NewProducer(rdb *redis.Client, staleAfter time.Duration) *Producer {
	return &Producer{rdb: rdb, staleAfter: staleAfter, last: map[string]*lastTick{}}
}

func (p *Producer) publish(ctx context.Context, ch string, v any) {
	b, _ := json.Marshal(v)
	pc, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if t, ok := v.(Tick); ok { // API giao dịch đọc giá mới nhất ở khoá này (services/api/trading/prices.py)
		if err := p.rdb.Set(pc, "tick:last:"+t.Symbol, b, time.Hour).Err(); err != nil && ctx.Err() == nil {
			log.Printf("producer: set tick:last:%s: %v", t.Symbol, err)
		}
	}
	if err := p.rdb.Publish(pc, ch, b).Err(); err != nil && ctx.Err() == nil {
		log.Printf("producer: publish %s: %v", ch, err)
	}
}

func (p *Producer) emit(ctx context.Context, e any) {
	switch v := e.(type) {
	case Tick:
		p.mu.Lock()
		p.last[v.Symbol] = &lastTick{t: v, at: time.Now()}
		p.mu.Unlock()
		p.publish(ctx, "tick:"+v.Symbol, v)
		p.simEmit(v)
	case Candle:
		p.publish(ctx, "candle:"+v.Symbol+":"+v.Timeframe, v)
	}
}

// Forget quên một symbol hết người xem: staleScan không còn phát tick stale cho nó.
func (p *Producer) Forget(sym string) {
	p.mu.Lock()
	delete(p.last, sym)
	p.mu.Unlock()
}

func (p *Producer) staleScan(ctx context.Context, now time.Time) {
	p.mu.Lock()
	var out []Tick
	for _, l := range p.last {
		limit := p.staleAfter
		if l.t.MaxAgeMs > 0 { // nguồn trễ (yahoo) cập nhật thưa: dùng ngưỡng của chính tick
			limit = time.Duration(l.t.MaxAgeMs) * time.Millisecond
		}
		if now.Sub(l.at) > limit && now.Sub(l.sent) > limit {
			l.sent = now
			t := l.t
			t.Stale = true
			out = append(out, t)
		}
	}
	p.mu.Unlock()
	for _, t := range out {
		p.publish(ctx, "tick:"+t.Symbol, t)
		p.simEmit(t)
	}
}

// simEmit dựng sổ lệnh và một lệnh khớp mô phỏng từ tick (tick stale: sổ lệnh stale, không có lệnh khớp mới).
func (p *Producer) simEmit(t Tick) {
	if p.sim == nil {
		return
	}
	p.mu.Lock()
	p.sim.n[t.Symbol]++
	n := p.sim.n[t.Symbol]
	p.mu.Unlock()
	if b, ok := simBook(t, 25, n); ok {
		p.sim.pub.Book(b)
	}
	if tr, ok := simTrade(t, n); ok && !t.Stale {
		p.sim.pub.Trades(TradesMsg{V: 1, Type: "trades", Symbol: t.Symbol, Source: "sim", Simulated: true, Trades: []Trade{tr}})
	}
}

func (p *Producer) Run(ctx context.Context, src Source) {
	switch src.(type) {
	case *FakeSource, *ScenarioSource, *FXSimSource: // giá mô phỏng: sổ lệnh/khớp lệnh mô phỏng đi kèm, tối đa 10 tin/giây mỗi kênh
		pub := newLivePub(ctx, p.rdb, 100*time.Millisecond)
		p.sim = &simState{pub: pub, n: map[string]int64{}}
		go pub.Run()
	}
	go func() {
		tk := time.NewTicker(p.staleAfter / 2)
		defer tk.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-tk.C:
				p.staleScan(ctx, now)
			}
		}
	}()
	if err := src.Run(ctx, func(e any) { p.emit(ctx, e) }); err != nil && ctx.Err() == nil {
		log.Printf("producer: nguồn dừng: %v", err)
	}
}

// FakeSource: bước đi ngẫu nhiên trên số nguyên (đơn vị 0.01) nên không dùng float cho giá.
type FakeSource struct {
	Symbols, Timeframes []string
	Every               time.Duration
	Now                 func() time.Time // test có thể thay
}

var tfSeconds = map[string]int64{"1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400}

func cents(n int64) string { return strconv.FormatInt(n/100, 10) + "." + pad2(n%100) }
func pad2(n int64) string {
	if n < 10 {
		return "0" + strconv.FormatInt(n, 10)
	}
	return strconv.FormatInt(n, 10)
}

func (f *FakeSource) Run(ctx context.Context, emit func(any)) error {
	now := f.Now
	if now == nil {
		now = time.Now
	}
	type bar struct{ t, o, h, l, c, vol int64 }
	px := map[string]int64{}
	bars := map[string]*bar{}
	for i, s := range f.Symbols {
		px[s] = int64(100000+i*5000) * 100
	}
	tk := time.NewTicker(f.Every)
	defer tk.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-tk.C:
		}
		ts := now()
		for _, s := range f.Symbols {
			p := px[s] + rand.Int63n(101) - 50
			if p < 100 {
				p = 100
			}
			px[s] = p
			emit(Tick{V: 1, Type: "tick", Symbol: s, Ts: ts.UnixMilli(), Bid: cents(p - 5), Ask: cents(p + 5), Last: cents(p)})
			for _, tf := range f.Timeframes {
				sec := tfSeconds[tf]
				start := ts.Unix() / sec * sec
				k := s + tf
				b := bars[k]
				if b != nil && b.t != start { // sang nến mới: phát nến cũ đã đóng
					emit(candle(s, tf, b.t, b.o, b.h, b.l, b.c, b.vol, true))
					b = nil
				}
				if b == nil {
					b = &bar{t: start, o: p, h: p, l: p}
					bars[k] = b
				}
				b.h, b.l, b.c, b.vol = max(b.h, p), min(b.l, p), p, b.vol+1
				emit(candle(s, tf, b.t, b.o, b.h, b.l, b.c, b.vol, false))
			}
		}
	}
}

func candle(s, tf string, t, o, h, l, c, vol int64, closed bool) Candle {
	return Candle{V: 1, Type: "candle", Symbol: s, Timeframe: tf, Time: t,
		Open: cents(o), High: cents(h), Low: cents(l), Close: cents(c), Volume: strconv.FormatInt(vol, 10), Closed: closed}
}
