package main

import (
	"fmt"
	"net/http"
	"sync/atomic"
)

type Metrics struct {
	conns, eventsIn, eventsOut, dropped, slowKicked, expired, rejected atomic.Int64
}

func (m *Metrics) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	p := func(name, typ string, v int64) { fmt.Fprintf(w, "# TYPE %s %s\n%s %d\n", name, typ, name, v) }
	p("gateway_connections", "gauge", m.conns.Load())
	p("gateway_events_in_total", "counter", m.eventsIn.Load())
	p("gateway_events_out_total", "counter", m.eventsOut.Load())
	p("gateway_events_dropped_total", "counter", m.dropped.Load())
	p("gateway_slow_disconnects_total", "counter", m.slowKicked.Load())
	p("gateway_token_expired_total", "counter", m.expired.Load())
	p("gateway_rejected_total", "counter", m.rejected.Load())
}
