// Công cụ tải: mở N kết nối WebSocket, phát tick vào Redis ở tốc độ cố định,
// đo độ trễ (lúc PUBLISH -> lúc client đọc xong) và số sự kiện mất.
// Giờ phát được mã hoá vào trường bid (micro giây Unix), số thứ tự vào ask: vẫn là chuỗi thập phân hợp lệ.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"runtime"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

func main() {
	base := flag.String("url", "ws://gateway:8080", "địa chỉ gateway")
	httpBase := flag.String("http", "http://gateway:8080", "để đọc /metrics")
	raddr := flag.String("redis", "redis:6379", "Redis")
	conns := flag.Int("conns", 1000, "số kết nối WebSocket")
	users := flag.Int("users", 200, "số người dùng giả (mỗi người ≤ giới hạn của gateway)")
	rate := flag.Int("rate", 100, "sự kiện mỗi giây phát vào Redis")
	dur := flag.Duration("dur", 20*time.Second, "thời gian phát")
	flag.Parse()
	secret := os.Getenv("GATEWAY_JWT_SECRET")
	if secret == "" {
		log.Fatal("cần GATEWAY_JWT_SECRET")
	}
	const sym = "LOAD-USDT"

	tokens := make([]string, *users)
	for i := range tokens {
		tokens[i], _ = jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
			"sub": fmt.Sprintf("load-%d", i), "role": "client", "jti": "x", "exp": time.Now().Add(time.Hour).Unix()}).SignedString([]byte(secret))
	}

	type result struct {
		lat    []int64 // micro giây
		got    int
		closed bool
	}
	res := make([]*result, *conns)
	cs := make([]*websocket.Conn, *conns)
	var wg, ready sync.WaitGroup
	var connected, failed atomic.Int64
	sem := make(chan struct{}, 100)
	perClient := *rate * int(dur.Seconds())
	for i := 0; i < *conns; i++ {
		res[i] = &result{lat: make([]int64, 0, perClient+16)}
		wg.Add(1)
		ready.Add(1)
		go func(i int) {
			defer wg.Done()
			sem <- struct{}{}
			c, _, err := websocket.DefaultDialer.Dial(*base+"/stream/ws?symbols="+sym, http.Header{"Authorization": {"Bearer " + tokens[i%*users]}})
			<-sem
			ready.Done()
			if err != nil {
				failed.Add(1)
				if failed.Load() <= 3 {
					log.Printf("dial lỗi: %v", err)
				}
				return
			}
			connected.Add(1)
			defer c.Close()
			cs[i] = c
			r := res[i]
			var ev struct{ Bid string }
			for {
				_, b, err := c.ReadMessage()
				now := time.Now().UnixMicro()
				if err != nil {
					if ce, ok := err.(*websocket.CloseError); ok && ce.Code != 1000 {
						r.closed = true
					}
					return
				}
				if json.Unmarshal(b, &ev) != nil {
					continue
				}
				if t0, err := strconv.ParseInt(ev.Bid, 10, 64); err == nil {
					r.lat = append(r.lat, now-t0)
					r.got++
				}
			}
		}(i)
	}
	ready.Wait()
	log.Printf("kết nối xong: %d thành công, %d lỗi", connected.Load(), failed.Load())
	time.Sleep(time.Second)

	rdb := redis.NewClient(&redis.Options{Addr: *raddr, PoolSize: 4})
	ctx := context.Background()
	total := *rate * int(dur.Seconds())
	tk := time.NewTicker(time.Second / time.Duration(*rate))
	start := time.Now()
	for seq := 1; seq <= total; seq++ {
		<-tk.C
		p := fmt.Sprintf(`{"v":1,"type":"tick","symbol":"%s","ts":%d,"bid":"%d","ask":"%d","last":"1.00"}`, sym, time.Now().UnixMilli(), time.Now().UnixMicro(), seq)
		if err := rdb.Publish(ctx, "tick:"+sym, p).Err(); err != nil {
			log.Fatal(err)
		}
	}
	tk.Stop()
	pubDur := time.Since(start)
	time.Sleep(3 * time.Second) // chờ sự kiện cuối

	var all []int64
	var got, lostConns int
	for _, r := range res {
		got += r.got
		all = append(all, r.lat...)
		if r.closed {
			lostConns++
		}
	}
	expected := total * int(connected.Load())
	sort.Slice(all, func(i, j int) bool { return all[i] < all[j] })
	pct := func(p float64) float64 {
		if len(all) == 0 {
			return -1
		}
		return float64(all[int(float64(len(all)-1)*p)]) / 1000
	}
	fmt.Printf("\n=== KẾT QUẢ TẢI ===\n")
	fmt.Printf("máy: %d nhân logic (GOMAXPROCS), go %s\n", runtime.NumCPU(), runtime.Version())
	fmt.Printf("kết nối: %d/%d (lỗi %d, bị ngắt bất thường %d)\n", connected.Load(), *conns, failed.Load(), lostConns)
	fmt.Printf("phát: %d sự kiện trong %.1fs (%.0f/s) -> mong đợi %d gói giao, nhận %d, mất %d (%.4f%%)\n",
		total, pubDur.Seconds(), float64(total)/pubDur.Seconds(), expected, got, expected-got, 100*float64(expected-got)/float64(max(expected, 1)))
	fmt.Printf("độ trễ Redis->client (ms): p50=%.2f p95=%.2f p99=%.2f max=%.2f (n=%d)\n", pct(.5), pct(.95), pct(.99), pct(1), len(all))
	if resp, err := http.Get(*httpBase + "/metrics"); err == nil {
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		fmt.Printf("\n/metrics gateway:\n%s", b)
	}
	for _, c := range cs { // chỉ đọc sau khi đo xong; đóng để các goroutine đọc thoát
		if c != nil {
			c.Close()
		}
	}
	wg.Wait()
}
