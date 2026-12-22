package main

import (
	"context"
	"encoding/json"
	"log"
	"math/rand"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// LiveManager giữ MỘT kết nối WebSocket công khai tới OKX và chỉ đăng ký kênh đang có client xem (Hub gọi Acquire khi người xem
// đầu tiên vào, Release khi người cuối rời). Hai làn: /public (sổ lệnh `books`, khớp lệnh `trades`, giá `tickers`) và
// /business (nến). Mỗi làn một LiveManager, Kinds cho biết làn nhận loại khoá nào.
//
// Chọn `books` (không phải `books5`): books5 chỉ có 5 mức, ít hơn độ sâu 10 mặc định của /market/orderbook; `books` có
// snapshot ~100..400 mức rồi cập nhật tăng dần, ta tự hợp nhất và phát top-N. Kênh sâu hơn (books50-l2-tbt) cần đăng nhập, không dùng.
type LiveManager struct {
	pub        *livePub
	URL        string                // trống = OKX thật
	Depth      int                   // số mức mỗi phía gửi xuống client
	StaleAfter time.Duration         // quá thời gian này không có tin sổ lệnh: phát stale=true
	Grace      time.Duration         // giữ đăng ký sau khi người xem cuối rời (OKX giới hạn 480 lệnh subscribe/giờ/kết nối)
	Kinds      map[string]bool       // loại khoá làn này xử lý: orderbook, trades, tick, candle
	Skip       func(key string) bool // khoá không đăng ký (đã có nguồn cố định, hoặc là mã mô phỏng)
	OnDrop     func(sym string)      // hết người xem một mã tick: bỏ trạng thái (Producer.Forget)
	Batch      time.Duration         // chờ ngắn sau khi có thay đổi để gom thành một lệnh
	MinGap     time.Duration         // khoảng cách tối thiểu giữa hai lần gửi lệnh (OKX: 3 lệnh/giây/kết nối)
	OpsSoft    int                   // từ ngưỡng này trong 1 giờ: không gửi lệnh huỷ đăng ký nữa
	OpsHard    int                   // từ ngưỡng này trong 1 giờ: hoãn cả đăng ký mới (OKX cắt ở 480 lệnh/giờ/kết nối)
	emit       func(any)
	opsAt      []time.Time // thời điểm các lệnh subscribe/unsubscribe của kết nối hiện tại

	kick chan struct{}
	mu   sync.Mutex
	want map[string]bool      // khoá orderbook:SYM / trades:SYM đang có người xem
	gone map[string]time.Time // khoá vừa hết người xem, huỷ đăng ký sau Grace
	book map[string]*symBook  // theo symbol của ta
	conn *websocket.Conn
	bad  map[string]bool // symbol OKX từ chối: không thử lại
}

type symBook struct {
	st             bookState
	last, staleOut time.Time
	msg            BookMsg
}

func NewLiveManager(pub *livePub, depth int, stale time.Duration) *LiveManager {
	return &LiveManager{pub: pub, Depth: depth, StaleAfter: stale, Grace: 20 * time.Second, Batch: 15 * time.Millisecond, MinGap: 350 * time.Millisecond, OpsSoft: 400, OpsHard: 470,
		Kinds: map[string]bool{"orderbook": true, "trades": true, "tick": true},
		kick:  make(chan struct{}, 1), want: map[string]bool{}, gone: map[string]time.Time{}, book: map[string]*symBook{}, bad: map[string]bool{}}
}

func (m *LiveManager) wake() {
	select {
	case m.kick <- struct{}{}:
	default:
	}
}

func (m *LiveManager) handles(key string) bool {
	kind, _, _ := strings.Cut(key, ":")
	return m.Kinds[kind] && (m.Skip == nil || !m.Skip(key))
}

func (m *LiveManager) Acquire(key string) {
	if !m.handles(key) {
		return
	}
	m.mu.Lock()
	m.want[key] = true
	delete(m.gone, key)
	m.mu.Unlock()
	m.wake()
}

func (m *LiveManager) Release(key string) {
	if !m.handles(key) {
		return
	}
	m.mu.Lock()
	delete(m.want, key)
	m.gone[key] = time.Now()
	m.mu.Unlock()
	m.wake()
	time.AfterFunc(m.Grace+10*time.Millisecond, m.wake)
}

func liveArg(key string) (map[string]string, bool) {
	kind, rest, ok := strings.Cut(key, ":")
	sym, tf, _ := strings.Cut(rest, ":") // candle:SYM:TF
	inst, ok2 := okxInstID(sym)
	if !ok || !ok2 {
		return nil, false
	}
	ch := ""
	switch kind {
	case "orderbook":
		ch = "books"
	case "trades":
		ch = "trades"
	case "tick":
		ch = "tickers"
	case "candle":
		ch = okxChan[tf]
	}
	if ch == "" {
		return nil, false
	}
	return map[string]string{"channel": ch, "instId": inst}, true
}

// desired: khoá cần đăng ký ngay lúc này = đang có người xem + đang trong thời gian chờ huỷ.
func (m *LiveManager) desired() map[string]bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]bool{}
	for k := range m.want {
		out[k] = true
	}
	for k, at := range m.gone {
		if time.Since(at) < m.Grace {
			out[k] = true
		} else {
			delete(m.gone, k)
			kind, rest, _ := strings.Cut(k, ":")
			sym, _, _ := strings.Cut(rest, ":")
			switch {
			case kind == "tick" && m.OnDrop != nil:
				defer m.OnDrop(sym)
			case (kind == "orderbook" || kind == "trades") && !m.want["orderbook:"+sym] && !m.want["trades:"+sym]:
				delete(m.book, sym)
				m.pub.Drop(sym)
			}
		}
	}
	return out
}

// Run (Source) chạy đến khi ctx kết thúc, tự nối lại (lùi 1s..60s có jitter; sống >30s thì đặt lại).
// emit nhận Tick và Candle của các kênh tickers/nến (đi qua Producer để có tick:last và stale).
func (m *LiveManager) Run(ctx context.Context, emit func(any)) error {
	m.emit = emit
	go m.pub.Run()
	d := time.Second
	for ctx.Err() == nil {
		if len(m.desired()) == 0 { // không ai xem: không mở kết nối
			select {
			case <-ctx.Done():
				return nil
			case <-m.kick:
			}
			continue
		}
		start := time.Now()
		err := m.session(ctx)
		m.markAllStale()
		if time.Since(start) > 30*time.Second {
			d = time.Second
		}
		wait := d/2 + time.Duration(rand.Int63n(int64(d/2)+1))
		log.Printf("okx live: ngắt (%v), nối lại sau %v", err, wait.Round(time.Millisecond))
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(wait):
		}
		if d *= 2; d > time.Minute {
			d = time.Minute
		}
	}
	return nil
}

// dropConn đóng kết nối hiện tại (để test nối lại).
func (m *LiveManager) dropConn() {
	m.mu.Lock()
	c := m.conn
	m.mu.Unlock()
	if c != nil {
		c.Close()
	}
}

func (m *LiveManager) markAllStale() {
	m.mu.Lock()
	var out []BookMsg
	for _, sb := range m.book {
		if sb.msg.Symbol != "" {
			b := sb.msg
			b.Stale, b.Ts = true, time.Now().UnixMilli()
			out = append(out, b)
		}
	}
	m.mu.Unlock()
	for _, b := range out {
		m.pub.Book(b)
	}
}

func (m *LiveManager) session(ctx context.Context) error {
	url := m.URL
	if url == "" {
		url = "wss://ws.okx.com/ws/v5/public" // cổng 443: OKX báo cổng 8443 sắp ngừng
	}
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, url, nil)
	if err != nil {
		return err
	}
	defer conn.Close()
	m.mu.Lock()
	m.conn = conn
	m.opsAt = nil               // hạn mức lệnh tính theo từng kết nối
	for _, sb := range m.book { // sổ cũ không còn đáng tin: snapshot mới sẽ đến sau khi đăng ký lại
		sb.st = bookState{}
	}
	m.mu.Unlock()
	go func() { <-ctx.Done(); conn.Close() }()

	var wmu sync.Mutex
	send := func(op string, args []map[string]string) error {
		wmu.Lock()
		defer wmu.Unlock()
		m.noteOp()
		return conn.WriteJSON(map[string]any{"op": op, "args": args})
	}
	stop := make(chan struct{})
	defer close(stop)
	go func() { // đồng bộ tập đăng ký với tập người xem; ping văn bản để OKX không đóng sau 30s im lặng
		active := map[string]bool{}
		tk := time.NewTicker(20 * time.Second)
		defer tk.Stop()
		reconcile := func() (sent bool) {
			want := m.desired()
			n := m.opsLastHour()
			var add, del []map[string]string
			var addK, delK []string
			for k := range want {
				if a, ok := liveArg(k); ok && !active[k] && !m.isBad(a["channel"]+"/"+a["instId"]) {
					add, addK = append(add, a), append(addK, k)
				}
			}
			for k := range active {
				if !want[k] {
					if a, ok := liveArg(k); ok {
						del, delK = append(del, a), append(delK, k)
					}
				}
			}
			if n >= m.OpsSoft && len(del) > 0 { // gần hết hạn mức 480 lệnh/giờ: giữ đăng ký thừa còn hơn mất hạn mức
				log.Printf("okx live: đã dùng %d lệnh đăng ký trong 1 giờ, tạm không huỷ %d kênh", n, len(del))
				del, delK = nil, nil
				time.AfterFunc(time.Minute, m.wake)
			}
			if n >= m.OpsHard && len(add) > 0 {
				log.Printf("okx live: đã dùng %d lệnh đăng ký trong 1 giờ, hoãn đăng ký %d kênh mới", n, len(add))
				add, addK = nil, nil
				time.AfterFunc(10*time.Second, m.wake)
			}
			for _, c := range []struct {
				op   string
				args []map[string]string
				keys []string
				on   bool
			}{{"unsubscribe", del, delK, false}, {"subscribe", add, addK, true}} {
				if len(c.args) == 0 {
					continue
				}
				if send(c.op, c.args) != nil {
					conn.Close()
					return false
				}
				sent = true
				for _, k := range c.keys {
					if c.on {
						active[k] = true
					} else {
						delete(active, k)
					}
				}
			}
			return sent
		}
		for {
			if reconcile() && m.MinGap > 0 { // OKX: 3 lệnh/giây/kết nối
				select {
				case <-stop:
					return
				case <-time.After(m.MinGap):
				}
			}
			select {
			case <-stop:
				return
			case <-m.kick:
				select { // gom các Acquire liên tiếp của cùng một client vào một lệnh
				case <-stop:
					return
				case <-time.After(m.Batch):
				}
			case <-tk.C:
				wmu.Lock()
				conn.WriteMessage(websocket.TextMessage, []byte("ping"))
				wmu.Unlock()
			}
		}
	}()
	go func() { // quét dữ liệu cũ
		tk := time.NewTicker(max(m.StaleAfter/2, 10*time.Millisecond))
		defer tk.Stop()
		for {
			select {
			case <-stop:
				return
			case now := <-tk.C:
				m.staleScan(now)
			}
		}
	}()
	for {
		conn.SetReadDeadline(time.Now().Add(45 * time.Second))
		_, b, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		m.handle(b, send)
	}
}

// wanted: khoá còn người xem hoặc đang trong thời gian chờ huỷ (gọi khi đã giữ m.mu).
func (m *LiveManager) wanted(key string) bool {
	if m.want[key] {
		return true
	}
	at, ok := m.gone[key]
	return ok && time.Since(at) < m.Grace
}

func (m *LiveManager) noteOp() {
	m.mu.Lock()
	m.opsAt = append(m.opsAt, time.Now())
	m.mu.Unlock()
}

// opsLastHour: số lệnh subscribe/unsubscribe đã gửi trên kết nối hiện tại trong 1 giờ qua.
func (m *LiveManager) opsLastHour() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	i := 0
	for i < len(m.opsAt) && time.Since(m.opsAt[i]) > time.Hour {
		i++
	}
	m.opsAt = m.opsAt[i:]
	return len(m.opsAt)
}

func (m *LiveManager) isBad(inst string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.bad[inst]
}

func (m *LiveManager) staleScan(now time.Time) {
	m.mu.Lock()
	var out []BookMsg
	for _, sb := range m.book {
		if sb.msg.Symbol != "" && now.Sub(sb.last) > m.StaleAfter && now.Sub(sb.staleOut) > m.StaleAfter {
			sb.staleOut = now
			b := sb.msg
			b.Stale, b.Ts = true, now.UnixMilli()
			out = append(out, b)
		}
	}
	m.mu.Unlock()
	for _, b := range out {
		m.pub.Book(b)
	}
}

// handle xử lý một khung OKX. Sổ lệnh lệch số thứ tự thì huỷ rồi đăng ký lại kênh để lấy snapshot mới.
func (m *LiveManager) handle(b []byte, send func(string, []map[string]string) error) {
	var head struct {
		Event string `json:"event"`
		Code  string `json:"code"`
		Msg   string `json:"msg"`
		Arg   struct{ Channel, InstID string }
	}
	if json.Unmarshal(b, &head) != nil {
		return // "pong"
	}
	if head.Event == "error" {
		log.Printf("okx live: lỗi %s %s (%s %s)", head.Code, head.Msg, head.Arg.Channel, head.Arg.InstID)
		if head.Arg.InstID != "" {
			m.mu.Lock()
			m.bad[head.Arg.Channel+"/"+head.Arg.InstID] = true
			m.mu.Unlock()
		}
		return
	}
	switch ch := head.Arg.Channel; {
	case ch == "tickers" || okxTF[ch] != "": // giá gần nhất và nến theo nhu cầu: đi qua Producer
		if m.emit != nil {
			parseOKX(b, m.emit)
		}
	case ch == "trades":
		inst, tr := parseOKXTrades(b)
		if len(tr) > 0 {
			sym := okxSymbol(inst)
			m.pub.Trades(TradesMsg{V: 1, Type: "trades", Symbol: sym, Source: "okx", Trades: tr})
		}
	case ch == "books":
		var f okxBookFrame
		if json.Unmarshal(b, &f) != nil || len(f.Data) == 0 {
			return
		}
		sym := okxSymbol(f.Arg.InstID)
		m.mu.Lock()
		sb := m.book[sym]
		if sb == nil && f.Action != "snapshot" || !m.wanted("orderbook:"+sym) { // tin còn trên đường sau khi huỷ đăng ký
			m.mu.Unlock()
			return
		}
		if sb == nil {
			sb = &symBook{}
			m.book[sym] = sb
		}
		var out *BookMsg
		var resync bool
		for _, d := range f.Data {
			ch, err := sb.st.apply(f.Action, d.Asks, d.Bids, d.SeqID, d.PrevSeqID)
			if err != nil {
				log.Printf("okx live: %s: %v, đăng ký lại", sym, err)
				sb.st, resync = bookState{}, true
				break
			}
			sb.last = time.Now()
			ts, _ := parseMs(d.Ts)
			if ch || f.Action == "snapshot" {
				bids, asks := sb.st.top(m.Depth)
				sb.msg = BookMsg{V: 1, Type: "orderbook", Symbol: sym, Source: "okx", Seq: d.SeqID, Ts: ts, Bids: bids, Asks: asks}
				bm := sb.msg
				out = &bm
			}
		}
		m.mu.Unlock()
		if resync {
			a := map[string]string{"channel": "books", "instId": f.Arg.InstID}
			send("unsubscribe", []map[string]string{a})
			send("subscribe", []map[string]string{a})
		}
		if out != nil {
			m.pub.Book(*out)
		}
	}
}
