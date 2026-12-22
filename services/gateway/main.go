// Gateway thời gian thực: Redis pub/sub -> WebSocket/SSE, kèm bộ nhận giá nguồn (OKX hoặc giả).
// Dùng net/http chuẩn (Go 1.22 có định tuyến theo method) + gorilla/websocket: ít phụ thuộc, đủ cho nhu cầu.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"
)

type Config struct {
	Addr, RedisAddr, Secret, Source string
	Symbols, Timeframes             []string
	MaxConnPerUser, MaxSymbols      int
	Queue                           int
	MaxDrops                        int64
	IdleTimeout, WriteTimeout       time.Duration
	StaleAfter                      time.Duration
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
func envInt(k string, d int) int {
	if n, err := strconv.Atoi(os.Getenv(k)); err == nil {
		return n
	}
	return d
}
func envList(k, d string) []string {
	var out []string
	for _, s := range strings.Split(env(k, d), ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func LoadConfig() (*Config, error) {
	c := &Config{
		Addr: env("GATEWAY_ADDR", ":8080"), RedisAddr: env("GATEWAY_REDIS_ADDR", "localhost:6379"),
		Secret: os.Getenv("GATEWAY_JWT_SECRET"), Source: env("GATEWAY_SOURCE", "none"),
		Symbols: envList("GATEWAY_SYMBOLS", "BTC-USDT,ETH-USDT"), Timeframes: envList("GATEWAY_TIMEFRAMES", "1m"),
		MaxConnPerUser: envInt("GATEWAY_MAX_CONN_PER_USER", 5), MaxSymbols: envInt("GATEWAY_MAX_SYMBOLS", 20),
		Queue: envInt("GATEWAY_QUEUE", 256), MaxDrops: int64(envInt("GATEWAY_MAX_DROPS", 1000)),
		IdleTimeout:  time.Duration(envInt("GATEWAY_IDLE_SECONDS", 60)) * time.Second,
		WriteTimeout: 10 * time.Second,
		StaleAfter:   time.Duration(envInt("GATEWAY_STALE_SECONDS", 10)) * time.Second,
	}
	if len(c.Secret) < 16 {
		return nil, errors.New("GATEWAY_JWT_SECRET bắt buộc, tối thiểu 16 ký tự")
	}
	return c, nil
}

func main() {
	cfg, err := LoadConfig()
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	rdb := redis.NewClient(&redis.Options{Addr: cfg.RedisAddr})
	defer rdb.Close()
	m := &Metrics{}
	hub := NewHub(cfg, m)
	g := &Gateway{cfg: cfg, auth: &Auth{secret: []byte(cfg.Secret)}, hub: hub, m: m, rdb: rdb}

	go hub.Run(ctx, rdb)
	switch cfg.Source {
	case "fake":
		go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &FakeSource{Symbols: cfg.Symbols, Timeframes: cfg.Timeframes, Every: 200 * time.Millisecond})
	case "scenario":
		sc, err := LoadScenario(env("GATEWAY_SCENARIO_FILE", "/scenarios/gold-term.json"))
		if err != nil {
			log.Fatal(err)
		}
		go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &ScenarioSource{S: sc, Timeframes: cfg.Timeframes, Gate: func(c context.Context, n string) bool {
			return rdb.Del(c, "scenario:gate:"+n).Val() == 1 // tiêu thụ khoá: mỗi lần SET mở đúng một gate
		}})
	case "okx":
		go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &OKXSource{Symbols: cfg.Symbols, Timeframes: cfg.Timeframes})
	case "okx_basis":
		bc, err := LoadBasisConfig(env("GATEWAY_BASIS_FILE", "/basis_contracts.json"))
		if err != nil {
			log.Fatal(err)
		}
		go NewProducer(rdb, cfg.StaleAfter).Run(ctx, &BasisSource{Cfg: bc, Timeframes: cfg.Timeframes})
	case "fxsim":
		fx, err := NewFXSim(cfg)
		if err != nil {
			log.Fatal(err)
		}
		go NewProducer(rdb, cfg.StaleAfter).Run(ctx, fx)
	}

	srv := &http.Server{Addr: cfg.Addr, Handler: g.Handler(), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	log.Printf("gateway nghe %s, nguồn=%s", cfg.Addr, cfg.Source)
	<-ctx.Done()
	log.Print("nhận tín hiệu tắt, đóng gọn")
	hub.Shutdown(5 * time.Second)
	sc, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	srv.Shutdown(sc)
}
