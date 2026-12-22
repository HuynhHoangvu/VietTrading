# Giá trực tiếp (T5): `useLiveMarket`

Hook React nối gateway (WebSocket) và trả tick, sổ lệnh, khớp lệnh của MỘT hợp đồng. Trình duyệt chỉ nói chuyện với gateway của ta, không nối OKX.

```tsx
import { useLiveMarket } from "@/lib/live";

function Panel({ symbol }: { symbol: string }) {
  const { tick, book, trades, connected, stale, simulated, ageMs } = useLiveMarket(symbol, { tick: true, book: true, trades: true });
  // book.bids / book.asks: [{price, size}] chuỗi thập phân, bids giảm dần, asks tăng dần, tối đa 25 mức mỗi phía
  // trades: mới nhất trước, tối đa 100; mỗi phần tử {id, time(ms), price, size, side: "buy"|"sell"}
}
```

| Trả về | Ý nghĩa |
|---|---|
| `tick`, `book`, `trades` | dữ liệu mới nhất; chỉ có khi xin ở options (`tick` mặc định bật, `book`/`trades` mặc định tắt) |
| `connected` | WebSocket đang mở |
| `stale` | không còn đáng tin: gateway báo `stale`, hoặc mở mà im lặng quá `staleMs` (mặc định 15 giây), hoặc đã mất kết nối khi từng có dữ liệu. Chưa nhận tin nào thì `false` (hiển thị "đang tải" khi `book` còn undefined) |
| `simulated` | `true` nếu sổ lệnh là mô phỏng (hợp đồng kịch bản như XAU-USD-26Z); nên hiện nhãn "Mô phỏng" |
| `status` | `idle | connecting | open | retrying | paused` |
| `ageMs` | tuổi tin cuối, `null` nếu chưa có |

Hành vi:
- Một kết nối cho mỗi lần gọi hook (symbol + cờ). Đổi symbol hoặc cờ thì đóng kết nối cũ, xoá dữ liệu cũ, mở kết nối mới. Gỡ component thì đóng.
- Mất kết nối: nối lại với backoff 0.5s tăng gấp đôi tới 30s, có jitter; nối được thì đặt lại. Gateway đóng 1008 (token hết hạn) thì gọi `refresh()` của phiên rồi mới nối lại.
- Tab ẩn (`document.hidden`) thì đóng kết nối và không nối lại; tab hiện hoặc `online` thì nối lại ngay.
- Gateway gửi ảnh chụp sổ lệnh và lịch sử khớp lệnh ngay khi vào, nên sau mỗi lần nối lại dữ liệu tự đúng, không cần xử lý lệch.
- Mỗi tin `orderbook` là ẢNH CHỤP ĐẦY ĐỦ (không phải delta), gateway gộp tối đa khoảng 10 tin mỗi giây mỗi kênh. Cứ thay `book` bằng tin mới nhất; bỏ tin cũ là an toàn.
- Token lấy từ `getToken()` của `@/lib/auth/session`, gửi qua subprotocol `bearer.<jwt>`. Địa chỉ từ `GATEWAY_WS_URL` (`NEXT_PUBLIC_GATEWAY_WS_URL`).

Gợi ý nối vào UI (T3):
- Sổ lệnh: dùng `groupLevels`/`withTotals` ở `@/lib/trading/book` (cùng dạng `{price,size}`).
- Chấm trạng thái: `connected && !stale` = xanh "trực tiếp"; `stale` = vàng "dữ liệu cũ"; `!connected` = xám "mất kết nối".
- Không tự nối thêm WebSocket khác cho cùng symbol trong cùng trang: dùng một hook rồi truyền xuống bằng props hoặc context.

Chạy test: `pnpm vitest run src/lib/live` (dùng WebSocket giả, không cần mạng).
