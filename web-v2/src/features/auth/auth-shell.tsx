import { CandlestickChart, LineChart, ShieldCheck, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { APP_NAME, APP_TAGLINE } from "@/lib/config";

const POINTS = [
  { icon: CandlestickChart, title: "Hơn 200 hợp đồng", text: "Crypto, cổ phiếu, chỉ số, vàng dầu và ngoại hối trên một terminal." },
  { icon: LineChart, title: "Biểu đồ và phân tích", text: "Chỉ báo đã đối chiếu, công cụ vẽ, kịch bản giá theo từng khung thời gian." },
  { icon: Wallet, title: "Tiền ảo 10.000 USD", text: "Luyện tập không rủi ro. Tài khoản Live chỉ nạp qua cổng thanh toán thử nghiệm." },
  { icon: ShieldCheck, title: "Sổ cái bút toán kép", text: "Mọi biến động số dư đều có bút toán đối ứng và có thể truy vết." },
];

/** Khung dùng chung cho đăng nhập và đăng ký: bên trái giới thiệu (ẩn trên điện thoại), bên phải là biểu mẫu. */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <main className="relative grid flex-1 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="fixed right-2 top-2 z-20"><ThemeToggle /></div>
      <aside className="hidden flex-col justify-between border-r border-line bg-bg-alt p-10 md:flex" aria-label="Giới thiệu">
        <div>
          <p className="text-2xl font-bold text-brand-text">{APP_NAME}</p>
          <p className="mt-1 text-sm text-muted">{APP_TAGLINE}</p>
          <ul className="mt-12 space-y-6">
            {POINTS.map(({ icon: Icon, title: t, text }) => (
              <li key={t} className="flex gap-3">
                <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand-text"><Icon className="size-5" aria-hidden /></span>
                <span><span className="block text-sm font-semibold">{t}</span><span className="block text-sm text-muted">{text}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-muted">Nền tảng mô phỏng. Tiền ảo, lệnh chỉ khớp trong hệ thống của chúng tôi. Giá tham chiếu từ thị trường công khai, không phải dịch vụ môi giới thật.</p>
      </aside>
      <section className="flex flex-col justify-center px-4 py-10 md:px-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="mb-6 text-center text-xl font-bold text-brand-text md:hidden">{APP_NAME}</p>
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-6 space-y-4">{children}</div>
          <div className="mt-6 text-center text-sm text-muted">{footer}</div>
          <p className="mt-8 text-center text-xs text-muted md:hidden">Nền tảng mô phỏng: chỉ có tiền ảo, không nạp rút tiền thật.</p>
        </div>
      </section>
    </main>
  );
}
