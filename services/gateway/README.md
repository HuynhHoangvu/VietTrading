# Gateway thời gian thực (Go)

Redis pub/sub -> WebSocket và SSE cho client; kèm bộ nhận giá nguồn (OKX công khai hoặc giả) phát vào Redis theo `contracts/events.schema.json`.
Dùng `net/http` chuẩn + `gorilla/websocket` + `go-redis` + `golang-jwt`: ít phụ thuộc, không cần framework.

## Chạy
```
GATEWAY_JWT_SECRET=<>=16 ký tự, trùng khoá API> GATEWAY_REDIS_ADDR=redis:6379 GATEWAY_SOURCE=fake|okx|scenario|none ./gateway
```
| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| GATEWAY_JWT_SECRET | (bắt buộc) | khoá HS256, chỉ qua môi trường |
| GATEWAY_ADDR / GATEWAY_REDIS_ADDR | :8080 / localhost:6379 | |
| GATEWAY_SOURCE | none | `okx,scenario` (hỗn hợp, xem mục dưới), `okx` (WS công khai), `fake` (random walk), `scenario` (kịch bản cố định, xem dưới), `none` (chỉ phân phối, nguồn khác tự PUBLISH) |
| GATEWAY_SCENARIO_FILE | /scenarios/gold-term.json | file kịch bản khi `GATEWAY_SOURCE=scenario` |
| GATEWAY_FX_ANCHOR_FILE, GATEWAY_FX_SEED, GATEWAY_FX_TICK_MS | /fx_anchor.json, 20260101, 1000 | nguồn `fxsim`: ngoại hối MÔ PHỎNG neo tỷ giá ECB (`fx_anchor.json` do `scripts/fx_anchor.py` tải), thứ bảy và chủ nhật UTC đứng giá; dùng một mình (`fxsim`) hoặc trong chế độ hỗn hợp (`okx,scenario,fxsim`); mô hình ở `fxsim.go`, bản Python cùng kết quả ở `services/collector/fx_model.py` |
| GATEWAY_SYMBOLS / GATEWAY_TIMEFRAMES | BTC-USDT,ETH-USDT / 1m | cho producer |
| GATEWAY_MAX_CONN_PER_USER / MAX_SYMBOLS | 5 / 20 | giới hạn kết nối theo `sub`, số symbol mỗi kết nối |
| GATEWAY_QUEUE / MAX_DROPS | 256 / 1000 | hàng đợi mỗi client; số gói bị bỏ liên tiếp trước khi ngắt |
| GATEWAY_IDLE_SECONDS / STALE_SECONDS | 60 / 10 | hạn không phản hồi pong; ngưỡng nguồn im lặng (stale=true) |

## Nguồn kịch bản cố định (`GATEWAY_SOURCE=scenario`)
Phát tick theo file JSON trong `scenarios/` để mọi lần chạy cho cùng một dãy giá (giá là chuỗi thập phân, không qua float). Dùng chung cho biểu đồ web, gateway và P&L của backend.
- `gold-drop.json`: XAU-USD 2000.00/2000.50, gate `rise` -> 2005, 2010; gate `drop` -> 1950, 1900 (margin_call với 0.5 lot, nạp 10000); gate `stop_out` -> 1850 (stop_out).
- `gold-term.json`: cùng đường giá với `gold-drop` (cùng gate `rise`, `drop`, `stop_out`) và phát thêm hai kỳ hạn mô phỏng. Bước giá có `"also":[{"symbol":"XAU-USD-26Z","basis":"6.00"}]`: leg phát cùng nhịp, bid/ask/last = giá của bước + basis CỐ ĐỊNH (số thập phân dương, kỳ hạn xa cao hơn). Ở đây `XAU-USD-26Z` = `XAU-USD` + 6.00 và `XAU-USD-27M` = `XAU-USD` + 12.00, nên 27M luôn cao hơn 26Z đúng 6.00. Trường `note` (tuỳ chọn) ghi chú trong file. Seed (`scripts/seed_demo.py`) dựng nến lịch sử 6 khung của cả ba mã từ chính giá và basis này.
- `feed-stall.json`: 3 tick rồi gate `stall` rồi ngừng phát; Producer phát `stale=true` sau `GATEWAY_STALE_SECONDS`.
- Gate: nguồn đứng chờ khoá Redis `scenario:gate:<tên>`; `redis-cli SET scenario:gate:rise 1` mở đúng một gate (khoá bị xoá khi dùng). Khi chờ, giá cuối được phát lại mỗi `tick_ms` để tick luôn mới.
- Giá THẬT của OKX không đi qua gateway trong đợt này: API đọc ticker OKX công khai (có cache) cho hợp đồng `price_source=okx`; nguồn `GATEWAY_SOURCE=okx` (WebSocket công khai) chưa kiểm với OKX thật.
- Mọi nguồn: Producer ghi tick mới nhất vào khoá Redis `tick:last:<SYMBOL>` (TTL 1 giờ, kể cả tick stale) — API giao dịch đọc giá ở khoá này.

## API
- `GET /stream/ws` và `GET /stream/sse`: `?symbols=BTC-USDT,ETH-USDT&tf=1m,5m&book=1&trades=1&signals=1` (symbol viết hoa, `tf` thuộc hợp đồng; `signals=1` nhận `signal:new` và `signal:update`). SSE gửi `event: tick|candle|signal`, `data: <JSON hợp đồng nguyên văn>`. WS gửi JSON nguyên văn mỗi khung.
- Xác thực: `Authorization: Bearer <jwt>` (ưu tiên). Trình duyệt mở WS không đặt được header nên nhận thêm subprotocol `["gw.v1","bearer.<jwt>"]`; server chọn `gw.v1` nên token không bị echo lại. **Không nhận token qua query string** (lọt vào log/proxy). EventSource gốc không đặt được header: dùng `fetch` streaming hoặc polyfill.
- JWT: chỉ HS256, bắt buộc `exp` và `sub`. Hết hạn giữa chừng: WS đóng 1008 "token expired", SSE gửi `event: error` rồi đóng; client phải xin token mới rồi nối lại.
- Lỗi: 401 token, 400 đăng ký sai, 429 quá giới hạn kết nối mỗi người dùng, 503 đang tắt (`application/problem+json`).
- `GET /healthz` (kèm `redis_subscribed`), `GET /metrics` (dạng Prometheus: kết nối, sự kiện vào/ra, bị bỏ, ngắt vì chậm, token hết hạn, bị từ chối).

## Hành vi
- Backpressure: mỗi client một hàng đợi giới hạn; đầy thì bỏ gói cũ nhất (client luôn thấy giá mới), bỏ liên tiếp quá `MAX_DROPS` thì ngắt 1008. Client chậm không làm chậm client khác.
- Ping mỗi `IDLE/3`, không có pong trong `IDLE` thì ngắt. SIGTERM/SIGINT: đóng mọi client bằng 1001, chờ tối đa 5 giây, rồi tắt HTTP.
- Mất Redis: go-redis tự nối lại và đăng ký lại; kết nối client giữ nguyên, sự kiện phát trong lúc mất Redis không được phát bù (pub/sub không lưu).
- OKX: tickers ở `/ws/v5/public`, nến ở `/ws/v5/business`; nối lại lùi 1s..60s có jitter, im lặng 45s thì nối lại; `stale=true` được phát lại mỗi `STALE_SECONDS` khi một symbol im lặng.

## Sổ lệnh và khớp lệnh trực tiếp (`book=1`, `trades=1`)
`/stream/ws?symbols=BTC-USD-261225,BTC-USDT-SWAP&book=1&trades=1` thêm kênh Redis `orderbook:{SYM}` và `trades:{SYM}` (SSE: `event: orderbook|trades`). Hai cờ áp cho mọi symbol đã liệt kê.
- `{"v":1,"type":"orderbook","symbol","source":"okx|sim","simulated","seq","ts","stale"?,"bids":[{"price","size"}],"asks":[...]}`: mỗi tin là ảnh chụp ĐẦY ĐỦ top-25 (bids giảm dần, asks tăng dần), không phải delta, nên bỏ tin cũ khi client chậm vẫn đúng. `seq` là `seqId` của OKX (hợp đồng mô phỏng: bộ đếm). Client mới vào nhận ngay ảnh gần nhất (Redis `orderbook:last:SYM`, TTL 60s; quá `STALE_SECONDS` thì gắn `stale`).
- `{"v":1,"type":"trades","symbol","source","simulated","snapshot"?,"trades":[{"id","time","price","size","side"}]}`: lô lệnh khớp (cũ trước). `snapshot:true` là 50 lệnh gần nhất gửi lúc đăng ký (Redis `trades:last:SYM`).
- Tần suất: gộp tối đa 10 tin/giây mỗi kênh mỗi symbol (tin đầu phát ngay, các tin trong 100ms sau được gộp: sổ lệnh lấy ảnh mới nhất, lệnh khớp cộng dồn tối đa 100). Hàng đợi client vẫn bỏ tin cũ nhất khi đầy.
- Nguồn thật (`GATEWAY_SOURCE=okx`): một kết nối WS công khai `wss://ws.okx.com/ws/v5/public` (cổng 443), kênh `books` (snapshot rồi cập nhật, ta hợp nhất bằng `seqId/prevSeqId`; lệch số thì huỷ và đăng ký lại) và `trades`. CHỈ đăng ký symbol đang có client xem; người cuối rời thì huỷ đăng ký sau `GATEWAY_LIVE_GRACE_MS` (mặc định 20000; OKX giới hạn 480 lệnh subscribe/giờ/kết nối). Mất kết nối: phát ngay sổ lệnh `stale:true`, nối lại lùi 1s..60s rồi đăng ký lại. Im lặng quá `GATEWAY_STALE_SECONDS`: phát `stale:true`, lặp lại mỗi `GATEWAY_STALE_SECONDS` đến khi có tin mới (tin tươi tự xoá cờ).
- Chọn `books` thay vì `books5`: books5 chỉ 5 mức, ít hơn độ sâu 10 mặc định của REST; `books50-l2-tbt` cần đăng nhập.
- Bảng map symbol của ta sang `instId` OKX nằm ở `okxInstMap` trong `live.go`: BTC-USD-261225, BTC-USD-270326, BTC-USDT-SWAP, ... dùng đúng instId của OKX. Ngoài bảng, mọi dạng `XXX-USDT|USDC[-SWAP]` và `XXX-USD-SWAP|YYMMDD` được chuyển nguyên (alt coin không cần sửa code). XAU-USD và XAU-USD-26Z không khớp nên không bao giờ gửi tới OKX.
- Nguồn mô phỏng (`scenario`, `fake`): sổ lệnh 25 mức và một lệnh khớp mỗi tick dựng quanh giá mô phỏng (`simulated:true`, `source:"sim"`), luôn có, không phụ thuộc người xem; bước giá bằng chênh lệch bid-ask.
- Vừa OKX thật vừa kịch bản trong một tiến trình: dùng `GATEWAY_SOURCE=okx,scenario` (mục "Chế độ hỗn hợp").
- Biến thêm: `GATEWAY_LIVE_GRACE_MS` (20000), `GATEWAY_OKX_WS_URL` (ghi đè địa chỉ OKX, dùng cho test).
- Kiểm với OKX thật (cần mạng, không cần khoá): `OKX_LIVE=1 OKX_LIVE_SECS=40 go test -run TestOKXLive -v` (thêm `TEST_REDIS_ADDR` cho `TestOKXLivePipeline`). Tin thật làm fixture nằm ở `testdata/okx/`.

## Chế độ hỗn hợp và đăng ký OKX theo nhu cầu
`GATEWAY_SOURCE=okx,scenario` (mặc định ở compose): MỘT tiến trình, MỘT Hub, một đường WS cho trình duyệt; vừa nhận OKX thật vừa phát kịch bản cho mã mô phỏng. (Chỉ hai nguồn `okx` và `scenario` ghép được; một nguồn đơn vẫn do `main.go` khởi động như cũ, danh sách nhiều nguồn do `Hub.Run` khởi động, xem `sources.go`.)
- Mã luôn bật = `GATEWAY_SYMBOLS` (mặc định BTC-USDT-SWAP, ETH-USDT-SWAP, BTC-USD-261225, BTC-USD-270326, ETH-USD-261225, ETH-USD-270326): tick và nến (`GATEWAY_TIMEFRAMES`) luôn chạy, API giao dịch đọc `tick:last:*` ở đây. Mã mô phỏng lấy từ file kịch bản (`GATEWAY_SCENARIO_FILE`, mặc định `gold-term.json`): không bao giờ gửi tới OKX.
- Mọi mã OKX khác (bảng map ở `okxInstMap`/`okxInstRe`, alt coin tự chạy) đăng ký THEO NHU CẦU: client xem mã nào (`symbols=`) thì gateway đăng ký `tickers` của mã đó (và `candleXX` theo `tf=`, `books` theo `book=1`, `trades` theo `trades=1`); người xem cuối rời thì huỷ sau `GATEWAY_LIVE_GRACE_MS` (20000). Tick đi cùng đường với tick luôn bật (Producer: `tick:last:*`, stale), nến qua làn `/business`, hai làn mở kết nối khi có người xem đầu tiên.
- Hạn mức OKX: 480 lệnh subscribe/unsubscribe mỗi giờ mỗi kết nối, 3 lệnh/giây. Gateway gom thay đổi trong 15 ms thành một lệnh, cách nhau tối thiểu 350 ms; mỗi lần đổi mã tốn 1 lệnh đăng ký + 1 lệnh huỷ (sau thời gian chờ), tức khoảng 240 lần đổi mã/giờ mỗi kết nối. Từ 400 lệnh trong 1 giờ gateway ngừng gửi lệnh huỷ (giữ đăng ký thừa), từ 470 thì hoãn đăng ký mới và ghi log; hạn mức tính lại khi kết nối mới.
- `GATEWAY_OKX_WS_URL`, `GATEWAY_OKX_BUSINESS_WS_URL`: ghi đè địa chỉ OKX (test).

## Kiểm thử (trong Docker, máy không cần Go)
```
sh services/gateway/run-tests.sh          # gofmt, go vet, go test -race với Redis thật
sh services/gateway/loadtest/run.sh 1000 100 20s   # 1000 kết nối WS, 100 sự kiện/s, 20 giây
```
Ảnh: `docker build -t gateway services/gateway` (nhiều giai đoạn, distroless, chạy user 65532).
