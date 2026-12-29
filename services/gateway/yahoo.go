package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"sync"
	"time"
)

// Nguồn "yahoo": hợp đồng tương lai COMEX/NYMEX, ngoại hối từ Yahoo Finance chart API (công khai, KHÔNG chính thức, trễ khoảng 15 phút).
// Yahoo không có bid/ask nên tick đặt bid = ask = last (KHÔNG tự tạo spread); lệnh mô phỏng khớp tại last. Khối lượng là khối lượng thật của nến 1m;
// ngoại hối không có khối lượng thì Volume = "0" (giao diện chỉ hiện khi instrument có khối lượng thật).
// Trạng thái: DELAYED (giá còn mới theo sàn), MARKET_CLOSED (giá theo sàn cũ hơn closed_after_seconds), DISCONNECTED (lỗi liên tiếp). Hai trạng thái sau phát tick stale=true
// nên API ngừng khớp lệnh. Không bao giờ thay bằng nguồn khác khi Yahoo lỗi. Nến 5m/15m/1h/4h/1d được gộp từ nến 1m trong 24 giờ gần nhất theo mốc UTC.

type YahooSymbol struct {
	Symbol string `json:"symbol"`
	Yahoo  string `json:"yahoo"`
}

type YahooConfig struct {
	IntervalSeconds    int           `json:"interval_seconds"`
	DelayedSeconds     int           `json:"delayed_seconds"`
	ClosedAfterSeconds int           `json:"closed_after_seconds"`
	Symbols            []YahooSymbol `json:"symbols"`
}

func ParseYahooConfig(b []byte) (*YahooConfig, error) {
	var c YahooConfig
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, err
	}
	if c.IntervalSeconds < 5 || c.ClosedAfterSeconds <= 0 || len(c.Symbols) == 0 {
		return nil, errors.New("yahoo: interval_seconds >= 5, closed_after_seconds > 0 và symbols không rỗng")
	}
	seen := map[string]bool{}
	for _, s := range c.Symbols {
		if s.Symbol == "" || s.Yahoo == "" || seen[s.Symbol] {
			return nil, fmt.Errorf("yahoo: symbol %q rỗng hoặc trùng", s.Symbol)
		}
		seen[s.Symbol] = true
	}
	return &c, nil
}

func LoadYahooConfig(path string) (*YahooConfig, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseYahooConfig(b)
}

type YahooSource struct {
	Cfg        *YahooConfig
	Timeframes []string
	BaseURL    string // test thay bằng httptest
	Client     *http.Client
	Now        func() time.Time

	mu    sync.Mutex
	fails map[string]int
	last  map[string]Tick
}

const yahooBase = "https://query1.finance.yahoo.com"

type yahooChart struct {
	Chart struct {
		Result []struct {
			Meta struct {
				RegularMarketPrice   float64 `json:"regularMarketPrice"`
				RegularMarketTime    int64   `json:"regularMarketTime"`
				CurrentTradingPeriod struct {
					Regular struct{ Start, End int64 } `json:"regular"`
				} `json:"currentTradingPeriod"`
			} `json:"meta"`
			Timestamp  []int64 `json:"timestamp"`
			Indicators struct {
				Quote []struct {
					Open, High, Low, Close []*float64
					Volume                 []*float64
				} `json:"quote"`
			} `json:"indicators"`
		} `json:"result"`
		Error *struct{ Code, Description string } `json:"error"`
	} `json:"chart"`
}

// px làm tròn 7 chữ số có nghĩa: Yahoo trả float32 (3604.1000976563).
func px(f float64) string {
	v, _ := strconv.ParseFloat(strconv.FormatFloat(f, 'g', 7, 64), 64)
	return strconv.FormatFloat(v, 'f', -1, 64)
}

type yBar struct {
	t          int64
	o, h, l, c float64
	v          float64
}

func (y *YahooSource) now() time.Time {
	if y.Now != nil {
		return y.Now()
	}
	return time.Now()
}

func (y *YahooSource) fetch(ctx context.Context, sym string) (price float64, asOf int64, bars []yBar, per [2]int64, err error) {
	base := y.BaseURL
	if base == "" {
		base = yahooBase
	}
	q := url.Values{"interval": {"1m"}, "range": {"1d"}}
	req, _ := http.NewRequestWithContext(ctx, "GET", base+"/v8/finance/chart/"+url.PathEscape(sym)+"?"+q.Encode(), nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; VietTradingGateway/1.0)")
	cl := y.Client
	if cl == nil {
		cl = &http.Client{Timeout: 15 * time.Second}
	}
	res, err := cl.Do(req)
	if err != nil {
		return 0, 0, nil, per, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
		return 0, 0, nil, per, fmt.Errorf("yahoo %s: HTTP %d", sym, res.StatusCode)
	}
	var d yahooChart
	if err := json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&d); err != nil {
		return 0, 0, nil, per, err
	}
	if d.Chart.Error != nil || len(d.Chart.Result) == 0 || len(d.Chart.Result[0].Indicators.Quote) == 0 {
		return 0, 0, nil, per, fmt.Errorf("yahoo %s: không có dữ liệu", sym)
	}
	r := d.Chart.Result[0]
	if r.Meta.RegularMarketPrice <= 0 || r.Meta.RegularMarketTime <= 0 {
		return 0, 0, nil, per, fmt.Errorf("yahoo %s: thiếu giá", sym)
	}
	qt := r.Indicators.Quote[0]
	for i, t := range r.Timestamp {
		if t%60 != 0 || i >= len(qt.Close) || qt.Open[i] == nil || qt.High[i] == nil || qt.Low[i] == nil || qt.Close[i] == nil {
			continue // nến rỗng hoặc nến cuối mang giờ của tick gần nhất: bỏ, không điền
		}
		v := 0.0
		if i < len(qt.Volume) && qt.Volume[i] != nil {
			v = *qt.Volume[i]
		}
		bars = append(bars, yBar{t, *qt.Open[i], *qt.High[i], *qt.Low[i], *qt.Close[i], v})
	}
	rp := r.Meta.CurrentTradingPeriod.Regular
	return r.Meta.RegularMarketPrice, r.Meta.RegularMarketTime, bars, [2]int64{rp.Start, rp.End}, nil
}

// aggregate gộp nến 1m thành nến khung sec theo mốc UTC; trả mọi nến (nến cuối chưa đóng nếu now chưa qua mốc).
func aggregate(bars []yBar, sec int64, now int64) []Candle {
	type acc struct {
		start      int64
		o, h, l, c float64
		v          float64
	}
	var out []*acc
	for _, b := range bars {
		st := b.t / sec * sec
		if n := len(out); n == 0 || out[n-1].start != st {
			out = append(out, &acc{st, b.o, b.h, b.l, b.c, b.v})
			continue
		}
		a := out[len(out)-1]
		if b.h > a.h {
			a.h = b.h
		}
		if b.l < a.l {
			a.l = b.l
		}
		a.c, a.v = b.c, a.v+b.v
	}
	cs := make([]Candle, 0, len(out))
	for _, a := range out {
		cs = append(cs, Candle{V: 1, Type: "candle", Time: a.start, Open: px(a.o), High: px(a.h), Low: px(a.l), Close: px(a.c), Volume: strconv.FormatFloat(a.v, 'f', -1, 64), Closed: a.start+sec <= now})
	}
	return cs
}

// status: MARKET_CLOSED khi giờ hiện tại nằm ngoài phiên thường (currentTradingPeriod.regular của Yahoo), hoặc giá theo sàn cũ hơn closed_after_seconds (phòng khi Yahoo không khai phiên).
// Hợp đồng kỳ hạn xa khớp thưa nên KHÔNG dùng tuổi giá làm tiêu chí chính. Giới hạn đã biết: nghỉ giữa phiên 1 giờ của CME không được phát hiện (giá vẫn DELAYED).
func (y *YahooSource) status(asOfSec int64, per [2]int64, now time.Time) (status string, stale bool) {
	n := now.Unix()
	if (per[0] > 0 && per[1] > per[0] && (n < per[0] || n > per[1])) || n-asOfSec > int64(y.Cfg.ClosedAfterSeconds) {
		return "MARKET_CLOSED", true
	}
	return "DELAYED", false
}

func (y *YahooSource) poll(ctx context.Context, ys YahooSymbol, emit func(any)) error {
	price, asOf, bars, per, err := y.fetch(ctx, ys.Yahoo)
	now := y.now()
	if err != nil {
		y.mu.Lock()
		y.fails[ys.Symbol]++
		n, lt, had := y.fails[ys.Symbol], y.last[ys.Symbol], false
		if _, ok := y.last[ys.Symbol]; ok {
			had = true
		}
		y.mu.Unlock()
		if n >= 3 && had { // lỗi liên tiếp: báo DISCONNECTED bằng tick stale mang giá cũ, không bịa giá mới
			lt.Stale, lt.Status, lt.Ts = true, "DISCONNECTED", now.UnixMilli()
			emit(lt)
		}
		return err
	}
	last := px(price)
	st, stale := y.status(asOf, per, now)
	t := Tick{V: 1, Type: "tick", Symbol: ys.Symbol, Ts: now.UnixMilli(), Bid: last, Ask: last, Last: last, Stale: stale, Status: st, AsOf: asOf * 1000,
		MaxAgeMs: int64(3 * y.Cfg.IntervalSeconds * 1000)}
	y.mu.Lock()
	y.fails[ys.Symbol] = 0
	y.last[ys.Symbol] = t
	y.mu.Unlock()
	emit(t)
	want := map[string]bool{}
	for _, tf := range y.Timeframes {
		want[tf] = true
	}
	tfs := make([]string, 0, len(tfSeconds))
	for tf := range tfSeconds {
		if want[tf] {
			tfs = append(tfs, tf)
		}
	}
	sort.Strings(tfs)
	for _, tf := range tfs {
		cs := aggregate(bars, tfSeconds[tf], now.Unix())
		for i := max(0, len(cs)-2); i < len(cs); i++ { // hai nến gần nhất: nến vừa đóng và nến đang chạy
			c := cs[i]
			c.Symbol, c.Timeframe = ys.Symbol, tf
			emit(c)
		}
	}
	return nil
}

func (y *YahooSource) Run(ctx context.Context, emit func(any)) error {
	y.fails, y.last = map[string]int{}, map[string]Tick{}
	gap := time.Duration(y.Cfg.IntervalSeconds) * time.Second / time.Duration(len(y.Cfg.Symbols)) // rải đều: mỗi mã một lần mỗi chu kỳ, không dồn dập
	if gap < 200*time.Millisecond {
		gap = 200 * time.Millisecond
	}
	backoff := time.Duration(0)
	for ctx.Err() == nil {
		for _, ys := range y.Cfg.Symbols {
			if err := y.poll(ctx, ys, emit); err != nil && ctx.Err() == nil {
				log.Printf("yahoo: %v", err)
				if backoff == 0 {
					backoff = 5 * time.Second
				} else if backoff < 5*time.Minute {
					backoff *= 2 // 429/chặn: lùi dần, không dồn thêm yêu cầu
				}
			} else {
				backoff = 0
			}
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(gap + backoff):
			}
		}
	}
	return nil
}
