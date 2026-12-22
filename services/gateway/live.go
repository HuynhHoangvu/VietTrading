package main

import (
	"context"
	"encoding/json"
	"log"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

// Kênh sổ lệnh và khớp lệnh gần nhất tới trình duyệt (kênh Redis: orderbook:{SYMBOL}, trades:{SYMBOL}).
// Mỗi tin sổ lệnh là ẢNH CHỤP ĐẦY ĐỦ top-N (không phải delta): client chậm bỏ tin cũ vẫn đúng, không cần đồng bộ lại.

type Level struct {
	Price string `json:"price"`
	Size  string `json:"size"`
}

type BookMsg struct {
	V         int     `json:"v"`
	Type      string  `json:"type"` // "orderbook"
	Symbol    string  `json:"symbol"`
	Source    string  `json:"source"` // okx | sim
	Simulated bool    `json:"simulated"`
	Seq       int64   `json:"seq"` // okx: seqId của OKX; sim: bộ đếm tăng dần theo symbol
	Ts        int64   `json:"ts"`  // mili giây Unix
	Stale     bool    `json:"stale,omitempty"`
	Bids      []Level `json:"bids"` // giá giảm dần
	Asks      []Level `json:"asks"` // giá tăng dần
}

type Trade struct {
	ID    string `json:"id"`
	Time  int64  `json:"time"` // mili giây Unix
	Price string `json:"price"`
	Size  string `json:"size"`
	Side  string `json:"side"` // buy | sell (phía chủ động)
}

type TradesMsg struct {
	V         int     `json:"v"`
	Type      string  `json:"type"` // "trades"
	Symbol    string  `json:"symbol"`
	Source    string  `json:"source"`
	Simulated bool    `json:"simulated"`
	Snapshot  bool    `json:"snapshot,omitempty"` // true = lịch sử gần nhất gửi lúc đăng ký
	Trades    []Trade `json:"trades"`             // cũ trước, mới sau
}

const (
	tradesBatchMax = 100 // gộp tối đa mỗi nhịp; hơn thì bỏ cái cũ nhất
	tradesRingMax  = 50  // lịch sử gửi cho người mới vào
	bookLastTTL    = time.Minute
)

// livePub: điểm phát chung cho sổ lệnh/khớp lệnh của cả nguồn thật (OKX) lẫn mô phỏng. Giới hạn tần suất rồi ghi
// ảnh mới nhất vào Redis (orderbook:last:SYM, trades:last:SYM: gửi cho client mới vào) và PUBLISH.
type livePub struct {
	rdb  *redis.Client
	th   *Throttle
	ctx  context.Context
	mu   sync.Mutex
	ring map[string][]Trade
}

func newLivePub(ctx context.Context, rdb *redis.Client, every time.Duration) *livePub {
	p := &livePub{rdb: rdb, ring: map[string][]Trade{}, ctx: ctx}
	p.th = NewThrottle(every, p.flush, func(old, nw any) any {
		o, ok1 := old.(TradesMsg)
		n, ok2 := nw.(TradesMsg)
		if !ok1 || !ok2 {
			return nw // sổ lệnh: ảnh mới thay ảnh cũ
		}
		n.Trades = append(append([]Trade(nil), o.Trades...), n.Trades...)
		if len(n.Trades) > tradesBatchMax {
			n.Trades = n.Trades[len(n.Trades)-tradesBatchMax:]
		}
		return n
	})
	return p
}

func (p *livePub) Run()               { p.th.Run(p.ctx) }
func (p *livePub) Book(b BookMsg)     { p.th.Put("orderbook:"+b.Symbol, b) }
func (p *livePub) Trades(t TradesMsg) { p.th.Put("trades:"+t.Symbol, t) }
func (p *livePub) Drop(sym string)    { p.th.Drop("orderbook:" + sym); p.th.Drop("trades:" + sym) }

func (p *livePub) flush(ch string, v any) {
	var last string
	var ttl time.Duration
	var b, lastB []byte
	switch m := v.(type) {
	case BookMsg:
		b, _ = json.Marshal(m)
		lastB, last, ttl = b, "orderbook:last:"+m.Symbol, bookLastTTL
	case TradesMsg:
		b, _ = json.Marshal(m)
		p.mu.Lock()
		r := append(p.ring[m.Symbol], m.Trades...)
		if len(r) > tradesRingMax {
			r = r[len(r)-tradesRingMax:]
		}
		p.ring[m.Symbol] = r
		snap := m
		snap.Snapshot, snap.Trades = true, append([]Trade(nil), r...)
		p.mu.Unlock()
		lastB, _ = json.Marshal(snap)
		last, ttl = "trades:last:"+m.Symbol, time.Hour
	default:
		return
	}
	if p.rdb == nil {
		return
	}
	pc, cancel := context.WithTimeout(p.ctx, 2*time.Second)
	defer cancel()
	if err := p.rdb.Set(pc, last, lastB, ttl).Err(); err != nil && p.ctx.Err() == nil {
		log.Printf("live: set %s: %v", last, err)
	}
	if err := p.rdb.Publish(pc, ch, b).Err(); err != nil && p.ctx.Err() == nil {
		log.Printf("live: publish %s: %v", ch, err)
	}
}

// ---- số thập phân dạng chuỗi (không qua float) ----

var okxDecRe = regexp.MustCompile(`^[0-9]+(\.[0-9]+)?$`)

// normDec bỏ số 0 thừa: "45179.10" -> "45179.1", "0.00" -> "0".
func normDec(s string) string {
	if strings.Contains(s, ".") {
		s = strings.TrimSuffix(strings.TrimRight(s, "0"), ".")
	}
	if s == "" {
		return "0"
	}
	return s
}

// cmpDec so sánh hai số thập phân không âm đã qua normDec.
func cmpDec(a, b string) int {
	ai, af, _ := strings.Cut(a, ".")
	bi, bf, _ := strings.Cut(b, ".")
	ai, bi = strings.TrimLeft(ai, "0"), strings.TrimLeft(bi, "0")
	if len(ai) != len(bi) {
		if len(ai) < len(bi) {
			return -1
		}
		return 1
	}
	if c := strings.Compare(ai, bi); c != 0 {
		return c
	}
	n := max(len(af), len(bf))
	return strings.Compare(af+strings.Repeat("0", n-len(af)), bf+strings.Repeat("0", n-len(bf)))
}

// ---- sổ lệnh cục bộ dựng từ kênh `books` của OKX (snapshot rồi cập nhật) ----

type bookState struct {
	bids, asks map[string]string // giá chuẩn hoá -> số lượng
	seq        int64
	ready      bool
}

type errBook string

func (e errBook) Error() string { return string(e) }

const errGap = errBook("sổ lệnh lệch số thứ tự, cần đăng ký lại")

func applyLevels(m map[string]string, lv [][]string) error {
	for _, l := range lv {
		if len(l) < 2 || !okxDecRe.MatchString(l[0]) || !okxDecRe.MatchString(l[1]) {
			return errBook("mức giá sai dạng")
		}
		if px, sz := normDec(l[0]), normDec(l[1]); sz == "0" {
			delete(m, px)
		} else {
			m[px] = sz
		}
	}
	return nil
}

// apply áp một tin books: action snapshot|update. changed=false với nhịp tim (seqId == prevSeqId).
// Lỗi nghĩa là sổ không còn tin cậy: người gọi phải huỷ và đăng ký lại kênh để lấy snapshot mới.
func (b *bookState) apply(action string, asks, bids [][]string, seq, prev int64) (changed bool, err error) {
	switch action {
	case "snapshot":
		b.bids, b.asks, b.ready = map[string]string{}, map[string]string{}, true
	case "update":
		if !b.ready || (seq != prev && prev != b.seq) {
			return false, errGap
		}
		if seq == prev {
			return false, nil
		}
	default:
		return false, errGap
	}
	if err := applyLevels(b.asks, asks); err != nil {
		return false, err
	}
	if err := applyLevels(b.bids, bids); err != nil {
		return false, err
	}
	b.seq = seq
	return true, nil
}

func (b *bookState) top(n int) (bids, asks []Level) {
	side := func(m map[string]string, desc bool) []Level {
		ks := make([]string, 0, len(m))
		for k := range m {
			ks = append(ks, k)
		}
		sort.Slice(ks, func(i, j int) bool { return (cmpDec(ks[i], ks[j]) < 0) != desc })
		if len(ks) > n {
			ks = ks[:n]
		}
		out := make([]Level, len(ks))
		for i, k := range ks {
			out[i] = Level{Price: k, Size: m[k]}
		}
		return out
	}
	return side(b.bids, true), side(b.asks, false)
}

// ---- khung OKX: books, trades ----

type okxBookFrame struct {
	Arg    struct{ Channel, InstID string } `json:"arg"`
	Action string                           `json:"action"`
	Data   []struct {
		Asks, Bids       [][]string
		Ts               string
		SeqID, PrevSeqID int64
	} `json:"data"`
}

func parseMs(s string) (int64, bool) {
	v, err := strconv.ParseInt(s, 10, 64)
	return v, err == nil && v > 0
}

// parseOKXTrades đổi khung kênh trades thành Trade; mục sai dạng bị bỏ (biên tin cậy).
func parseOKXTrades(b []byte) (inst string, out []Trade) {
	var m struct {
		Arg  struct{ Channel, InstID string } `json:"arg"`
		Data []struct{ TradeID, Px, Sz, Side, Ts string }
	}
	if json.Unmarshal(b, &m) != nil || m.Arg.Channel != "trades" {
		return "", nil
	}
	for _, d := range m.Data {
		ts, ok := parseMs(d.Ts)
		if !ok || !okxDecRe.MatchString(d.Px) || !okxDecRe.MatchString(d.Sz) || (d.Side != "buy" && d.Side != "sell") {
			continue
		}
		out = append(out, Trade{ID: d.TradeID, Time: ts, Price: d.Px, Size: d.Sz, Side: d.Side})
	}
	return m.Arg.InstID, out
}

// ---- ánh xạ symbol của ta -> instId của OKX ----

// Bảng tường minh (ưu tiên). Symbol của ta lấy đúng định dạng instId của OKX viết hoa, nên phần lớn là đồng nhất.
//   - BTC-USD-261225, BTC-USD-270326: hợp đồng kỳ hạn quý ngược (coin-margined), hết hạn thứ sáu cuối quý (25/12/2026, 26/03/2027).
//   - BTC-USDT-SWAP: vĩnh cửu tuyến tính.
//
// Cột phải là instId gửi cho OKX; thêm alias (khác tên) ở đây.
var okxInstMap = map[string]string{
	"BTC-USD-261225": "BTC-USD-261225",
	"BTC-USD-270326": "BTC-USD-270326",
	"BTC-USDT-SWAP":  "BTC-USDT-SWAP",
	"ETH-USDT-SWAP":  "ETH-USDT-SWAP",
	"BTC-USDT":       "BTC-USDT",
	"ETH-USDT":       "ETH-USDT",
}

// Ngoài bảng: chấp nhận dạng instId thật của OKX (spot USDT/USDC, vĩnh cửu -SWAP, kỳ hạn USD có đuôi ngày 6 số) để alt coin
// không cần sửa code. Cố ý KHÔNG khớp XAU-USD, XAU-USD-26Z... (hợp đồng mô phỏng, không có trên OKX).
var okxInstRe = regexp.MustCompile(`^[A-Z0-9]{2,15}-((USDT|USDC)(-SWAP)?|USD-(SWAP|[0-9]{6}))$`)

func okxInstID(sym string) (string, bool) {
	if v, ok := okxInstMap[sym]; ok {
		return v, true
	}
	if okxInstRe.MatchString(sym) {
		return sym, true
	}
	return "", false
}

// okxSymbol: chiều ngược lại (instId OKX -> symbol của ta).
func okxSymbol(inst string) string {
	for k, v := range okxInstMap {
		if v == inst {
			return k
		}
	}
	return inst
}
