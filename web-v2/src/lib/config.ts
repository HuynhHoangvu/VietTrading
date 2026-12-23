/** Tên hiển thị của sản phẩm: một hằng số duy nhất. */
export const APP_NAME = "VieTrading";
export const APP_TAGLINE = "Sàn giao dịch phái sinh hàng hoá mô phỏng";
/** Dòng chân trang trên mọi trang (trừ terminal toàn màn hình): tên không có chữ "Demo" nên cần nói rõ đây là mô phỏng. */
export const SIM_NOTICE = "Môi trường demo, tiền ảo.";
/** Mọi số liệu trong sản phẩm là mô phỏng. */
export const MOCK_ENABLED = process.env.NEXT_PUBLIC_API_MOCK === "1";
/** Địa chỉ WebSocket của gateway (trình duyệt nối thẳng; token đi qua subprotocol, không qua query). */
export const GATEWAY_WS_URL = process.env.NEXT_PUBLIC_GATEWAY_WS_URL ?? "ws://localhost:8080/stream/ws";
/** Hiện khối "Vào thử nhanh" ở trang đăng nhập (cần DEMO_* ở máy chủ web khi chạy thật). */
export const DEMO_ENTRY = MOCK_ENABLED || process.env.NEXT_PUBLIC_DEMO_ENTRY === "1";
