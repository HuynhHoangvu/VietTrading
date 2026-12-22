import { notFound } from "next/navigation";
import { FakeVnpay } from "./fake-vnpay";

/** Cổng VNPay GIẢ cho chế độ dữ liệu giả. Chặn hẳn ở bản build production. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FakeVnpay />;
}
