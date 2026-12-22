package main

import (
	"context"
	"sync"
	"time"
)

// Throttle giới hạn tần suất phát theo khoá: tối đa một lần mỗi `every`. Tin đến khi chưa đến lượt được GỘP (merge)
// rồi phát ở nhịp sau; không có hàng đợi nên không phình bộ nhớ. Tin đầu tiên sau một quãng nghỉ được phát ngay (độ trễ thấp).
type Throttle struct {
	every time.Duration
	flush func(key string, v any)
	merge func(old, nw any) any // nil = tin mới thay tin cũ

	mu   sync.Mutex
	pend map[string]any
	last map[string]time.Time
	fmu  sync.Mutex // tuần tự hoá flush để một khoá không bị đảo thứ tự
}

func NewThrottle(every time.Duration, flush func(string, any), merge func(old, nw any) any) *Throttle {
	return &Throttle{every: every, flush: flush, merge: merge, pend: map[string]any{}, last: map[string]time.Time{}}
}

func (t *Throttle) Put(key string, v any) {
	t.mu.Lock()
	if old, has := t.pend[key]; has {
		if t.merge != nil {
			v = t.merge(old, v)
		}
		t.pend[key] = v
		t.mu.Unlock()
		return
	}
	now := time.Now()
	if now.Sub(t.last[key]) < t.every {
		t.pend[key] = v
		t.mu.Unlock()
		return
	}
	t.last[key] = now
	t.mu.Unlock()
	t.fmu.Lock()
	t.flush(key, v)
	t.fmu.Unlock()
}

// Drop quên khoá (hết người xem): bỏ tin đang chờ và trạng thái nhịp.
func (t *Throttle) Drop(key string) {
	t.mu.Lock()
	delete(t.pend, key)
	delete(t.last, key)
	t.mu.Unlock()
}

// Run phát các tin đang chờ khi đến nhịp, đến khi ctx kết thúc.
func (t *Throttle) Run(ctx context.Context) {
	tk := time.NewTicker(max(t.every/4, time.Millisecond))
	defer tk.Stop()
	type kv struct {
		k string
		v any
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-tk.C:
		}
		var out []kv
		t.mu.Lock()
		now := time.Now()
		for k, v := range t.pend {
			if now.Sub(t.last[k]) >= t.every {
				t.last[k] = now
				delete(t.pend, k)
				out = append(out, kv{k, v})
			}
		}
		t.mu.Unlock()
		if len(out) > 0 {
			t.fmu.Lock()
			for _, e := range out {
				t.flush(e.k, e.v)
			}
			t.fmu.Unlock()
		}
	}
}
