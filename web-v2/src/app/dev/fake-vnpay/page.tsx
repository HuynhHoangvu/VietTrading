import { notFound } from "next/navigation";
import { FakeVnpay } from "./fake-vnpay";

/** Cổng VNPay GIẢ cho chế độ dữ liệu giả. Bản build không bật NEXT_PUBLIC_API_MOCK=1 (web thật) thì trả 404. */
export default function Page() {
  if (process.env.NEXT_PUBLIC_API_MOCK !== "1") notFound();
  return <FakeVnpay />;
}
