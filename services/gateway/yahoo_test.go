package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

const t0 = int64(1797897600) // 00:00 UTC

func chartJSON(price float64, asOf int64, n int) string {
	ts, o, v := "", "", ""
	for i := 0; i < n; i++ {
		sep := map[bool]string{true: "", false: ","}[i == 0]
		ts += fmt.Sprintf("%s%d", sep, t0+int64(i)*60)
		o += fmt.Sprintf("%s%d.5", sep, 100+i)
		v += fmt.Sprintf("%s%d", sep, 10)
	}
	return fmt.Sprintf(`{"chart":{"result":[{"meta":{"regularMarketPrice":%v,"regularMarketTime":%d},"timestamp":[%s],"indicators":{"quote":[{"open":[%s],"high":[%s],"low":[%s],"close":[%s],"volume":[%s]}]}}],"error":null}}`, price, asOf, ts, o, o, o, o, v)
}

func newSrc(srv *httptest.Server, now time.Time) *YahooSource {
	cfg, _ := ParseYahooConfig([]byte(`{"interval_seconds":30,"delayed_seconds":900,"closed_after_seconds":21600,"symbols":[{"symbol":"XAU-USD","yahoo":"GC=F"}]}`))
	y := &YahooSource{Cfg: cfg, Timeframes: []string{"1m", "5m"}, BaseURL: srv.URL, Now: func() time.Time { return now }}
	y.fails, y.last = map[string]int{}, map[string]Tick{}
	return y
}

func collect(y *YahooSource) (ticks []Tick, candles []Candle, err error) {
	err = y.poll(context.Background(), y.Cfg.Symbols[0], func(e any) {
		switch v := e.(type) {
		case Tick:
			ticks = append(ticks, v)
		case Candle:
			candles = append(candles, v)
		}
	})
	return
}

func TestYahooTickIsDelayedWithoutInventedSpread(t *testing.T) {
	now := time.Unix(t0+600, 0)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, chartJSON(3604.1000976563, t0+500, 10)) }))
	defer srv.Close()
	ticks, candles, err := collect(newSrc(srv, now))
	if err != nil || len(ticks) != 1 {
		t.Fatalf("err=%v ticks=%d", err, len(ticks))
	}
	tk := ticks[0]
	if tk.Last != "3604.1" || tk.Bid != tk.Ask || tk.Bid != tk.Last || tk.Status != "DELAYED" || tk.Stale || tk.AsOf != (t0+500)*1000 {
		t.Fatalf("tick sai: %+v", tk)
	}
	if len(candles) != 4 { // 1m: 2 nến cuối; 5m: 2 nến
		t.Fatalf("candles=%d", len(candles))
	}
	for _, c := range candles {
		if c.Timeframe == "5m" && c.Time == t0 && (c.Volume != "50" || c.Open != "100.5" || c.Closed != true) {
			t.Fatalf("nến 5m gộp sai: %+v", c)
		}
	}
}

func TestYahooMarketClosedWhenPriceOld(t *testing.T) {
	now := time.Unix(t0+7*3600, 0)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, chartJSON(3604, t0+100, 5)) }))
	defer srv.Close()
	ticks, _, _ := collect(newSrc(srv, now))
	if ticks[0].Status != "MARKET_CLOSED" || !ticks[0].Stale {
		t.Fatalf("phải MARKET_CLOSED và stale: %+v", ticks[0])
	}
}

func TestYahooOutsideRegularSessionIsMarketClosedEvenIfPriceIsRecent(t *testing.T) {
	body := chartJSON(3604, t0+500, 5)
	body = body[:len(body)-len(`,"error":null}}`)] + `,"error":null}}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, fmt.Sprintf(`{"chart":{"result":[{"meta":{"regularMarketPrice":3604,"regularMarketTime":%d,"currentTradingPeriod":{"regular":{"start":%d,"end":%d}}},"timestamp":[%d],"indicators":{"quote":[{"open":[1],"high":[1],"low":[1],"close":[1],"volume":[1]}]}}],"error":null}}`, t0+500, t0+3600, t0+7200, t0))
	}))
	defer srv.Close()
	ticks, _, _ := collect(newSrc(srv, time.Unix(t0+600, 0))) // 10 phút sau giá, nhưng trước giờ mở phiên
	if ticks[0].Status != "MARKET_CLOSED" || !ticks[0].Stale {
		t.Fatalf("ngoài phiên phải MARKET_CLOSED: %+v", ticks[0])
	}
}

func TestYahooDisconnectedAfterThreeFailuresKeepsOldPriceNoFallback(t *testing.T) {
	ok := true
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ok {
			fmt.Fprint(w, chartJSON(3604, t0+500, 5))
			return
		}
		w.WriteHeader(429)
	}))
	defer srv.Close()
	y := newSrc(srv, time.Unix(t0+600, 0))
	collect(y)
	ok = false
	var got []Tick
	for i := 0; i < 3; i++ {
		got, _, _ = collect(y)
	}
	if len(got) != 1 || got[0].Status != "DISCONNECTED" || !got[0].Stale || got[0].Last != "3604" {
		t.Fatalf("sau 3 lỗi phải báo DISCONNECTED với giá cũ: %+v", got)
	}
}

func TestYahooConfigRejectsDuplicates(t *testing.T) {
	if _, err := ParseYahooConfig([]byte(`{"interval_seconds":30,"closed_after_seconds":60,"symbols":[{"symbol":"A","yahoo":"x"},{"symbol":"A","yahoo":"y"}]}`)); err == nil {
		t.Fatal("phải từ chối symbol trùng")
	}
}

func TestShippedYahooSymbolsFileParses(t *testing.T) {
	if _, err := LoadYahooConfig("yahoo_symbols.json"); err != nil {
		t.Fatal(err)
	}
}
