package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Scenario: kịch bản giá cố định đọc từ file JSON (GATEWAY_SOURCE=scenario). Giá là chuỗi thập phân, không dùng float,
// nên mọi lần chạy phát đúng cùng một dãy giá. Chỉ thời điểm phát (ts) lấy theo đồng hồ thật để tick luôn "mới".
//
//	{"name":"gold-drop","tick_ms":1000,"steps":[
//	  {"symbol":"XAU-USD","bid":"2000.00","ask":"2000.50","hold":3},   // giữ giá này 3 nhịp
//	  {"gate":"rise"},                                                   // đứng chờ khoá Redis scenario:gate:rise, nhận được thì xoá khoá và đi tiếp
//	  {"stall":true}                                                     // ngừng phát hẳn; Producer sẽ phát tick stale=true
//	]}
//
// Kỳ hạn: bước giá có thể kèm "also":[{"symbol":"XAU-USD-26Z","basis":"6.00"}]: mỗi leg phát cùng nhịp với giá của bước cộng basis CỐ ĐỊNH
// (bid, ask, last đều cộng basis; basis là số thập phân dương, kỳ hạn xa cao hơn: contango), nên các kỳ hạn luôn lệch nhau đúng một khoản đã ghi trong file.
//
// Mỗi nhịp (tick_ms) nguồn dùng đúng một bước tick rồi phát lại giá hiện tại của mọi symbol; gate đóng hoặc hết bước thì phát lại giá cuối (nhịp tim).
type Scenario struct {
	Name   string `json:"name"`
	Note   string `json:"note"` // ghi chú tự do (ví dụ basis giữa các kỳ hạn)
	TickMs int    `json:"tick_ms"`
	Steps  []Step `json:"steps"`
}

type Step struct {
	Symbol string `json:"symbol"`
	Bid    string `json:"bid"`
	Ask    string `json:"ask"`
	Last   string `json:"last"` // bỏ trống thì lấy bid
	Hold   int    `json:"hold"` // số nhịp giữ giá, mặc định 1
	Gate   string `json:"gate"`
	Stall  bool   `json:"stall"`
	Also   []Leg  `json:"also"`

	legs []Step // symbol chính rồi các leg đã cộng basis (dựng lúc ParseScenario)
}

// Leg: kỳ hạn phát kèm bước giá, lệch cố định `Basis` so với giá của bước.
type Leg struct {
	Symbol string `json:"symbol"`
	Basis  string `json:"basis"`
}

var scnDecRe = regexp.MustCompile(`^[0-9]+(\.[0-9]{1,8})?$`)

// scaled: "2000.50" -> 200050000000 (đơn vị 1e-8); chỉ để so sánh và dựng nến, không bao giờ qua float.
func scaled(s string) (int64, error) {
	if !scnDecRe.MatchString(s) {
		return 0, fmt.Errorf("giá %q không phải số thập phân dương (tối đa 8 chữ số lẻ)", s)
	}
	whole, frac, _ := strings.Cut(s, ".")
	frac += strings.Repeat("0", 8-len(frac))
	w, err := strconv.ParseInt(whole, 10, 64)
	if err != nil || w > 90_000_000_000 {
		return 0, fmt.Errorf("giá %q quá lớn", s)
	}
	f, _ := strconv.ParseInt(frac, 10, 64)
	return w*100_000_000 + f, nil
}

func unscaled(v int64) string {
	s := fmt.Sprintf("%d.%08d", v/100_000_000, v%100_000_000)
	return strings.TrimRight(strings.TrimRight(s, "0"), ".")
}

func ParseScenario(b []byte) (*Scenario, error) {
	var sc Scenario
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&sc); err != nil {
		return nil, fmt.Errorf("scenario: %w", err)
	}
	if sc.TickMs == 0 {
		sc.TickMs = 1000
	}
	if sc.TickMs < 10 {
		return nil, errors.New("scenario: tick_ms tối thiểu 10")
	}
	if len(sc.Steps) == 0 {
		return nil, errors.New("scenario: không có bước nào")
	}
	for i := range sc.Steps {
		st := &sc.Steps[i]
		switch {
		case st.Stall || st.Gate != "":
			if st.Symbol != "" || st.Bid != "" || st.Ask != "" {
				return nil, fmt.Errorf("scenario: bước %d vừa là gate/stall vừa có giá", i)
			}
		default:
			if !symRe.MatchString(st.Symbol) {
				return nil, fmt.Errorf("scenario: bước %d symbol %q không hợp lệ", i, st.Symbol)
			}
			bid, err := scaled(st.Bid)
			if err != nil {
				return nil, fmt.Errorf("scenario: bước %d bid: %w", i, err)
			}
			ask, err := scaled(st.Ask)
			if err != nil {
				return nil, fmt.Errorf("scenario: bước %d ask: %w", i, err)
			}
			if bid <= 0 || bid > ask {
				return nil, fmt.Errorf("scenario: bước %d cần 0 < bid <= ask", i)
			}
			if st.Last == "" {
				st.Last = st.Bid
			} else if _, err := scaled(st.Last); err != nil {
				return nil, fmt.Errorf("scenario: bước %d last: %w", i, err)
			}
			if st.Hold < 0 || st.Hold > 100000 {
				return nil, fmt.Errorf("scenario: bước %d hold ngoài [0,100000]", i)
			}
			if st.Hold == 0 {
				st.Hold = 1
			}
			st.legs = []Step{*st}
			for _, lg := range st.Also {
				if !symRe.MatchString(lg.Symbol) {
					return nil, fmt.Errorf("scenario: bước %d leg symbol %q không hợp lệ", i, lg.Symbol)
				}
				basis, err := scaled(lg.Basis)
				if err != nil {
					return nil, fmt.Errorf("scenario: bước %d leg %s basis: %w", i, lg.Symbol, err)
				}
				leg := Step{Symbol: lg.Symbol, Hold: st.Hold}
				for _, f := range []struct {
					dst *string
					src string
				}{{&leg.Bid, st.Bid}, {&leg.Ask, st.Ask}, {&leg.Last, st.Last}} {
					v, _ := scaled(f.src)
					*f.dst = unscaled(v + basis)
				}
				st.legs = append(st.legs, leg)
			}
		}
	}
	return &sc, nil
}

func LoadScenario(path string) (*Scenario, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseScenario(b)
}

// ScenarioSource phát kịch bản. Gate trả true (và tiêu thụ khoá) khi gate đã mở; nil nghĩa là mọi gate mở sẵn.
type ScenarioSource struct {
	S          *Scenario
	Timeframes []string
	Gate       func(ctx context.Context, name string) bool
	Every      time.Duration // test có thể ép nhịp ngắn; 0 = theo tick_ms
	Now        func() time.Time
}

func (s *ScenarioSource) Run(ctx context.Context, emit func(any)) error {
	now, every := s.Now, s.Every
	if now == nil {
		now = time.Now
	}
	if every == 0 {
		every = time.Duration(s.S.TickMs) * time.Millisecond
	}
	type bar struct{ t, o, h, l, c, vol int64 }
	bars := map[string]*bar{}
	cur := map[string]Step{}
	var order []string // thứ tự symbol xuất hiện, để phát ổn định
	idx, held := 0, 0
	tk := time.NewTicker(every)
	defer tk.Stop()
	for {
		// dùng bước tiếp theo (qua gate đã mở) cho nhịp này
		for idx < len(s.S.Steps) {
			st := s.S.Steps[idx]
			if st.Stall {
				return nil // im lặng; Producer.staleScan phát stale=true
			}
			if st.Gate != "" {
				if s.Gate != nil && !s.Gate(ctx, st.Gate) {
					break
				}
				idx++
				continue
			}
			for _, lg := range st.legs {
				if _, ok := cur[lg.Symbol]; !ok {
					order = append(order, lg.Symbol)
				}
				cur[lg.Symbol] = lg
			}
			if held++; held >= st.Hold {
				idx, held = idx+1, 0
			}
			break
		}
		ts := now()
		for _, sym := range order {
			st := cur[sym]
			emit(Tick{V: 1, Type: "tick", Symbol: sym, Ts: ts.UnixMilli(), Bid: st.Bid, Ask: st.Ask, Last: st.Last})
			p, _ := scaled(st.Last)
			for _, tf := range s.Timeframes {
				sec := tfSeconds[tf]
				start := ts.Unix() / sec * sec
				k := sym + tf
				b := bars[k]
				if b != nil && b.t != start {
					emit(Candle{V: 1, Type: "candle", Symbol: sym, Timeframe: tf, Time: b.t, Open: unscaled(b.o), High: unscaled(b.h),
						Low: unscaled(b.l), Close: unscaled(b.c), Volume: strconv.FormatInt(b.vol, 10), Closed: true})
					b = nil
				}
				if b == nil {
					b = &bar{t: start, o: p, h: p, l: p}
					bars[k] = b
				}
				b.h, b.l, b.c, b.vol = max(b.h, p), min(b.l, p), p, b.vol+1
				emit(Candle{V: 1, Type: "candle", Symbol: sym, Timeframe: tf, Time: b.t, Open: unscaled(b.o), High: unscaled(b.h),
					Low: unscaled(b.l), Close: unscaled(b.c), Volume: strconv.FormatInt(b.vol, 10), Closed: false})
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case <-tk.C:
		}
	}
}
