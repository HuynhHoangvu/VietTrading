package main

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

// GATEWAY_SOURCE nhận một nguồn (none|fake|scenario|okx|fxsim: main.go khởi động) hoặc danh sách cách nhau bằng dấu phẩy
// (chế độ HỖN HỢP, ví dụ "okx,scenario": một tiến trình, một Hub, một đường WS cho trình duyệt; Hub.Run khởi động các nguồn).
//   - okx: tick và nến của GATEWAY_SYMBOLS luôn bật (API giao dịch đọc tick:last:*); mọi mã khác đăng ký OKX THEO NHU CẦU
//     (tick, nến, sổ lệnh, khớp lệnh) khi có client xem, huỷ sau GATEWAY_LIVE_GRACE_MS.
//   - scenario: phát kịch bản cho các mã mô phỏng (XAU-USD...), cùng sổ lệnh/khớp lệnh mô phỏng; không bao giờ gửi tới OKX.
//   - okx_basis: vàng kỳ hạn và XAU-USD = giá OKX của XAU-USDT-SWAP x (1 + basis theo ngày còn lại), xem basis.go; không sinh giá ngẫu nhiên.
//   - fxsim: ngoại hối MÔ PHỎNG neo tỷ giá ECB (EURUSD...), xem fxsim.go; không bao giờ gửi tới OKX.
func parseSources(s string) map[string]bool {
	out := map[string]bool{}
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out[p] = true
		}
	}
	return out
}

// multiWatcher chuyển Acquire/Release cho nhiều làn OKX (public và business); mỗi làn tự bỏ khoá không thuộc nó.
type multiWatcher []liveWatcher

func (m multiWatcher) Acquire(k string) {
	for _, w := range m {
		w.Acquire(k)
	}
}
func (m multiWatcher) Release(k string) {
	for _, w := range m {
		w.Release(k)
	}
}

func scenarioSymbols(sc *Scenario) map[string]bool {
	out := map[string]bool{}
	for _, st := range sc.Steps {
		for _, l := range st.legs {
			out[l.Symbol] = true
		}
	}
	return out
}

func (h *Hub) startSources(ctx context.Context, rdb *redis.Client) {
	cfg := h.cfg
	srcs := parseSources(cfg.Source)
	sim := map[string]bool{}
	if len(srcs) > 1 { // hỗn hợp: main.go không khởi động nguồn nào
		for k := range srcs {
			if k != "okx" && k != "scenario" && k != "fxsim" && k != "okx_basis" && k != "yahoo" {
				log.Printf("hub: nguồn %q không dùng được trong chế độ hỗn hợp (chỉ okx, okx_basis, yahoo, scenario và fxsim)", k)
			}
		}
		if srcs["okx"] {
			go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &OKXSource{Symbols: cfg.Symbols, Timeframes: cfg.Timeframes})
		}
		if srcs["scenario"] {
			sc, err := LoadScenario(env("GATEWAY_SCENARIO_FILE", "/scenarios/gold-term.json"))
			if err != nil {
				log.Fatal(err)
			}
			sim = scenarioSymbols(sc)
			go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &ScenarioSource{S: sc, Timeframes: cfg.Timeframes, Gate: func(c context.Context, n string) bool {
				return rdb.Del(c, "scenario:gate:"+n).Val() == 1 // tiêu thụ khoá: mỗi lần SET mở đúng một gate
			}})
		}
		if srcs["okx_basis"] { // vàng kỳ hạn = giá OKX XAU-USDT-SWAP x (1 + basis); lỗi cấu hình chỉ tắt nguồn này
			if bc, err := LoadBasisConfig(env("GATEWAY_BASIS_FILE", "/basis_contracts.json")); err != nil {
				log.Printf("hub: okx_basis tắt: %v", err)
			} else {
				for _, s := range bc.legSymbols() {
					if sim[s] { // kịch bản và okx_basis cùng phát một mã thì giá nhảy qua lại (2.000 rồi 3.600): từ chối khởi động thay vì chạy sai
						log.Fatalf("hub: mã %s vừa nằm trong kịch bản vừa nằm trong okx_basis; bỏ nguồn scenario hoặc bỏ mã đó khỏi file kịch bản", s)
					}
					sim[s] = true // không có trên OKX: không đăng ký theo nhu cầu
				}
				go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &BasisSource{Cfg: bc, Timeframes: cfg.Timeframes})
			}
		}
		if srcs["yahoo"] { // hàng hoá và ngoại hối thật, trễ ~15 phút (yahoo.go); lỗi cấu hình chỉ tắt nguồn này
			if yc, err := LoadYahooConfig(env("GATEWAY_YAHOO_FILE", "/yahoo_symbols.json")); err != nil {
				log.Printf("hub: yahoo tắt: %v", err)
			} else {
				for _, s := range yc.Symbols {
					if sim[s.Symbol] {
						log.Fatalf("hub: mã %s do hai nguồn cùng phát (yahoo và nguồn khác)", s.Symbol)
					}
					sim[s.Symbol] = true // không có trên OKX: không đăng ký theo nhu cầu
				}
				go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &YahooSource{Cfg: yc, Timeframes: cfg.Timeframes})
			}
		}
		if srcs["fxsim"] { // ngoại hối mô phỏng neo ECB (fxsim.go); lỗi cấu hình chỉ tắt nguồn này, không làm sập cả gateway
			if fx, err := NewFXSim(cfg); err != nil {
				log.Printf("hub: fxsim tắt: %v", err)
			} else {
				for _, p := range fx.Pairs {
					sim[p.Symbol] = true
				}
				go NewProducer(rdb, cfg.StaleAfter).Run(ctx, fx)
			}
		}
	}
	if !srcs["okx"] {
		return
	}
	static, tfs := map[string]bool{}, map[string]bool{}
	for _, s := range cfg.Symbols {
		static[s] = true
	}
	for _, t := range cfg.Timeframes {
		tfs[t] = true
	}
	skip := func(key string) bool { // đã có nguồn cố định hoặc là mã mô phỏng: không đăng ký theo nhu cầu
		kind, rest, _ := strings.Cut(key, ":")
		sym, tf, _ := strings.Cut(rest, ":")
		switch {
		case sim[sym]:
			return true
		case kind == "tick":
			return static[sym]
		case kind == "candle":
			return static[sym] && tfs[tf]
		}
		return false
	}
	grace := time.Duration(envInt("GATEWAY_LIVE_GRACE_MS", 20000)) * time.Millisecond
	pubLane := NewLiveManager(newLivePub(ctx, rdb, 100*time.Millisecond), 25, cfg.StaleAfter)
	bizLane := NewLiveManager(newLivePub(ctx, rdb, 100*time.Millisecond), 25, cfg.StaleAfter)
	pubLane.URL = env("GATEWAY_OKX_WS_URL", "")
	bizLane.URL = env("GATEWAY_OKX_BUSINESS_WS_URL", "wss://ws.okx.com/ws/v5/business") // nến nằm ở /business
	bizLane.Kinds = map[string]bool{"candle": true}
	for _, l := range []*LiveManager{pubLane, bizLane} {
		l.Grace, l.Skip = grace, skip
	}
	pt := NewProducer(rdb, cfg.StaleAfter)
	pubLane.OnDrop = pt.Forget
	h.attachLive(multiWatcher{pubLane, bizLane})
	go pt.Run(ctx, pubLane)
	go NewProducer(rdb, cfg.StaleAfter).Run(ctx, bizLane)
}
