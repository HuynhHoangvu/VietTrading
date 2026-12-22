package main

import "strconv"

// Sổ lệnh và khớp lệnh MÔ PHỎNG dựng quanh giá tick mô phỏng (nguồn scenario/fake). Xác định (không ngẫu nhiên) để test
// lặp lại được; luôn gắn simulated=true, source="sim". Số học bằng số nguyên 1e-8 (scaled/unscaled), không qua float.

// simBook: bước giá = chênh lệch ask-bid (0.01 nếu bằng 0); n làm số lượng "nhấp nháy" nhẹ giữa các lần.
func simBook(t Tick, depth int, n int64) (BookMsg, bool) {
	bid, err1 := scaled(t.Bid)
	ask, err2 := scaled(t.Ask)
	if err1 != nil || err2 != nil || depth < 1 {
		return BookMsg{}, false
	}
	step := ask - bid
	if step <= 0 {
		step = 1_000_000
	}
	b := BookMsg{V: 1, Type: "orderbook", Symbol: t.Symbol, Source: "sim", Simulated: true, Seq: n, Ts: t.Ts, Stale: t.Stale}
	for i := int64(0); i < int64(depth); i++ {
		sz := unscaled((10 + (i*7+n*3)%23) * 10_000_000) // 1.0 .. 3.2
		if p := bid - i*step; p > 0 {
			b.Bids = append(b.Bids, Level{Price: unscaled(p), Size: sz})
		}
		b.Asks = append(b.Asks, Level{Price: unscaled(ask + i*step), Size: sz})
	}
	return b, true
}

func simTrade(t Tick, n int64) (Trade, bool) {
	if _, err := scaled(t.Last); err != nil {
		return Trade{}, false
	}
	side := "buy"
	if n%2 == 1 {
		side = "sell"
	}
	return Trade{ID: "sim-" + t.Symbol + "-" + strconv.FormatInt(n, 10), Time: t.Ts, Price: t.Last, Size: unscaled((1 + n%3) * 10_000_000), Side: side}, true
}
