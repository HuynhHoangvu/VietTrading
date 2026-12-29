import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const config: NextConfig = {
  poweredByHeader: false,
  // Luôn khai báo để bản không mock thay thành "" lúc build và bỏ hẳn nhánh import dữ liệu giả.
  env: { NEXT_PUBLIC_API_MOCK: process.env.NEXT_PUBLIC_API_MOCK ?? "" },
  // Cho phép build vào thư mục riêng (NEXT_DIST_DIR) để không đè lên server dev đang chạy.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Trình duyệt gọi /v1/*, Next chuyển tiếp sang API thật (API_INTERNAL_URL, mặc định cổng 8000).
  // Header bảo mật cho mọi trang. CHƯA có Content-Security-Policy: Next cần script nội tuyến, cần thêm nonce rồi mới bật được.
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" }, { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
    ] }];
  },
  // Tên đúng của sản phẩm. Đăng nhập Google đang gắn với vietrading.vercel.app nên tạm chuyển về đó; thêm URI mới ở Google rồi thì đảo chiều.
  async redirects() {
    return [{ source: "/:path*", has: [{ type: "host", value: "viettrading.vercel.app" }], destination: "https://vietrading.vercel.app/:path*", permanent: false }];
  },
  async rewrites() {
    const api = process.env.API_INTERNAL_URL ?? "http://localhost:8000";
    return [{ source: "/v1/:path*", destination: `${api}/v1/:path*` }];
  },
};
export default withNextIntl(config);
