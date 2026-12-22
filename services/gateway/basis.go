package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"strings"
	"sync"
	"time"
)

// Nguồn "okx_basis": giá các hợp đồng vàng kỳ hạn và XAU-USD = giá OKX của XAU-USDT-SWAP x (1 + basis). Không sinh giá ngẫu nhiên.
// basis = annual_pct/100 x số ngày lịch UTC còn lại tới đáo hạn / 365 (vĩnh cửu: 0). Phép tính dùng big.Rat, làm tròn nửa lên, khớp
// services/api/trading/basis.py (cùng vector kiểm ở basis_test.go và tests/test_basis.py).
// Tick đi qua Producer như mọi nguồn khác: OKX im lặng quá GATEWAY_STALE_SECONDS thì các mã này cũng bị đánh dấu stale.

type BasisLeg struct {
	Symbol string  `json:"symbol"`
	Expiry *string `json:"expiry"` // YYYY-MM-DD, null = vĩnh cửu
}

type BasisConfig struct {
	Base       string     `json:"base"`
	AnnualPct  string     `json:"annual_pct"`
	Decimals   int        `json:"decimals"`
	Legs       []BasisLeg `json:"legs"`
	annualRate *big.Rat
}

func ParseBasisConfig(b []byte) (*BasisConfig, error) {
	var c BasisConfig
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, err
	}
	r, ok := new(big.Rat).SetString(c.AnnualPct)
	if !ok || r.Sign() < 0 {
		return nil, fmt.Errorf("basis: annual_pct %q không hợp lệ", c.AnnualPct)
	}
	c.annualRate = r
	if c.Base == "" || len(c.Legs) == 0 || c.Decimals < 0 || c.Decimals > 8 {
		return nil, errors.New("basis: thiếu base, legs hoặc decimals sai")
	}
	seen := map[string]bool{}
	for _, l := range c.Legs {
		if l.Symbol == "" || seen[l.Symbol] || l.Symbol == c.Base {
			return nil, fmt.Errorf("basis: symbol %q rỗng, trùng hoặc trùng base", l.Symbol)
		}
		seen[l.Symbol] = true
		if l.Expiry != nil {
			if _, err := time.Parse("2006-01-02", *l.Expiry); err != nil {
				return nil, fmt.Errorf("basis: expiry %q của %s sai dạng", *l.Expiry, l.Symbol)
			}
		}
	}
	return &c, nil
}

func LoadBasisConfig(path string) (*BasisConfig, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseBasisConfig(b)
}

func (c *BasisConfig) legSymbols() []string {
	out := make([]string, 0, len(c.Legs))
	for _, l := range c.Legs {
		out = append(out, l.Symbol)
	}
	return out
}

// basisDays: số ngày lịch UTC từ ngày của at tới ngày đáo hạn, không âm. Vĩnh cửu (expiry nil) trả 0.
func basisDays(expiry *string, at time.Time) int64 {
	if expiry == nil {
		return 0
	}
	e, err := time.Parse("2006-01-02", *expiry)
	if err != nil {
		return 0
	}
	u := at.UTC()
	today := time.Date(u.Year(), u.Month(), u.Day(), 0, 0, 0, 0, time.UTC)
	d := int64(e.Sub(today) / (24 * time.Hour))
	if d < 0 {
		return 0
	}
	return d
}

// basisFactor = 1 + annual x days / 365.
func (c *BasisConfig) basisFactor(days int64) *big.Rat {
	f := new(big.Rat).Mul(c.annualRate, big.NewRat(days, 100*365))
	return f.Add(f, big.NewRat(1, 1))
}

// scalePrice nhân giá thập phân (chuỗi) với f, làm tròn nửa lên về dec chữ số thập phân.
func scalePrice(price string, f *big.Rat, dec int) (string, bool) {
	p, ok := new(big.Rat).SetString(price)
	if !ok || p.Sign() < 0 {
		return "", false
	}
	pow := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(dec)), nil)
	x := new(big.Rat).Mul(p, f)
	x.Mul(x, new(big.Rat).SetInt(pow))
	x.Add(x, big.NewRat(1, 2))
	n := new(big.Int).Div(x.Num(), x.Denom()) // sàn của (x + 1/2)
	s := n.String()
	if dec == 0 {
		return s, true
	}
	for len(s) <= dec {
		s = "0" + s
	}
	return s[:len(s)-dec] + "." + s[len(s)-dec:], true
}

type BasisSource struct {
	Cfg                    *BasisConfig
	Timeframes             []string
	PublicURL, BusinessURL string
	Now                    func() time.Time
}

func (b *BasisSource) now() time.Time {
	if b.Now != nil {
		return b.Now()
	}
	return time.Now()
}

// derive biến một Tick/Candle của mã gốc thành các sự kiện của từng hợp đồng dẫn xuất; sự kiện của mã khác bị bỏ.
func (b *BasisSource) derive(e any, emit func(any)) {
	switch v := e.(type) {
	case Tick:
		if v.Symbol != b.Cfg.Base {
			return
		}
		at := time.UnixMilli(v.Ts)
		for _, l := range b.Cfg.Legs {
			f := b.Cfg.basisFactor(basisDays(l.Expiry, at))
			bid, ok1 := scalePrice(v.Bid, f, b.Cfg.Decimals)
			ask, ok2 := scalePrice(v.Ask, f, b.Cfg.Decimals)
			last, ok3 := scalePrice(v.Last, f, b.Cfg.Decimals)
			if ok1 && ok2 && ok3 {
				emit(Tick{V: v.V, Type: "tick", Symbol: l.Symbol, Ts: v.Ts, Bid: bid, Ask: ask, Last: last})
			}
		}
	case Candle:
		if v.Symbol != b.Cfg.Base {
			return
		}
		at := time.Unix(v.Time, 0)
		for _, l := range b.Cfg.Legs {
			f := b.Cfg.basisFactor(basisDays(l.Expiry, at))
			o, ok1 := scalePrice(v.Open, f, b.Cfg.Decimals)
			h, ok2 := scalePrice(v.High, f, b.Cfg.Decimals)
			lo, ok3 := scalePrice(v.Low, f, b.Cfg.Decimals)
			c, ok4 := scalePrice(v.Close, f, b.Cfg.Decimals)
			if ok1 && ok2 && ok3 && ok4 {
				emit(Candle{V: v.V, Type: "candle", Symbol: l.Symbol, Timeframe: v.Timeframe, Time: v.Time, Open: o, High: h, Low: lo, Close: c, Volume: v.Volume, Closed: v.Closed})
			}
		}
	}
}

// Run nối OKX cho đúng một mã gốc (tickers ở /public, nến ở /business) và phát các hợp đồng dẫn xuất.
func (b *BasisSource) Run(ctx context.Context, emit func(any)) error {
	pub, biz := b.PublicURL, b.BusinessURL
	if pub == "" {
		pub = "wss://ws.okx.com/ws/v5/public"
	}
	if biz == "" {
		biz = "wss://ws.okx.com/ws/v5/business"
	}
	tick := []map[string]string{{"channel": "tickers", "instId": b.Cfg.Base}}
	var candle []map[string]string
	for _, tf := range b.Timeframes {
		if c, ok := okxChan[tf]; ok {
			candle = append(candle, map[string]string{"channel": c, "instId": b.Cfg.Base})
		}
	}
	out := func(e any) { b.derive(e, emit) }
	var wg sync.WaitGroup
	for _, c := range []struct {
		url  string
		args []map[string]string
	}{{pub, tick}, {biz, candle}} {
		if len(c.args) == 0 || strings.TrimSpace(c.url) == "" {
			continue
		}
		wg.Add(1)
		go func() { defer wg.Done(); okxLoop(ctx, c.url, c.args, out) }()
	}
	wg.Wait()
	return nil
}
