"use client";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/states";
import { Audit } from "@/features/staff/audit";
import { CustomerProfile, Customers } from "@/features/staff/customers";
import { IbTree } from "@/features/staff/ib";
import { Overview } from "@/features/staff/overview";
import { Payouts } from "@/features/staff/payouts";
import { Policy } from "@/features/staff/policy";
import { Queue } from "@/features/staff/queue";
import { Reports } from "@/features/staff/reports";
import { Risk } from "@/features/staff/risk";
import { Users } from "@/features/staff/users";
import { NotReady } from "@/features/staff/shared";

/** Khu nhân viên: một route bắt mọi đường dẫn /staff/*. Quyền vào từng trang đã kiểm ở layout (checkRoute theo bản đồ quyền). */
export default function Staff() {
  const { slug } = useParams<{ slug?: string[] }>();
  return <Suspense fallback={<div className="p-4"><LoadingState rows={4} /></div>}><Route parts={slug ?? []} /></Suspense>;
}

function Route({ parts: [section, id] }: { parts: string[] }) {
  switch (section) {
    case undefined: return <Overview />;
    case "queue": return <Queue />;
    case "customers": return id && /^\d+$/.test(id) ? <CustomerProfile id={Number(id)} /> : <Customers />;
    case "ib": return <IbTree />;
    case "reports": return <Reports />;
    case "risk": return <Risk />;
    case "audit": return <Audit />;
    case "users": return <Users />;
    case "payouts": return <Payouts />;
    case "policy": return <Policy />;
    default: return <NotReady title="Không tìm thấy trang" what="Đường dẫn này không có trong khu nhân viên." endpoint="trang nào cho đường dẫn này" />;
  }
}
