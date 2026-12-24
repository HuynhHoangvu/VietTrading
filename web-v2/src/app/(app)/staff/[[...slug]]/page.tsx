"use client";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/states";
import { Audit } from "@/features/staff/audit";
import { Commission } from "@/features/staff/commission";
import { CustomerProfile, Customers } from "@/features/staff/customers";
import { IbTree } from "@/features/staff/ib";
import { Org } from "@/features/staff/org";
import { Overview } from "@/features/staff/overview";
import { Partners } from "@/features/staff/partners";
import { Payouts } from "@/features/staff/payouts";
import { Compliance } from "@/features/staff/compliance";
import { Finance } from "@/features/staff/finance";
import { Outbox } from "@/features/staff/outbox";
import { SupportDesk } from "@/features/staff/support";
import { Products } from "@/features/staff/products";
import { Pipeline } from "@/features/staff/pipeline";
import { Policy } from "@/features/staff/policy";
import { Queue } from "@/features/staff/queue";
import { Reports } from "@/features/staff/reports";
import { Risk } from "@/features/staff/risk";
import { Users } from "@/features/staff/users";
import { NotReady } from "@/features/staff/shared";
import { tr } from "@/i18n/runtime";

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
    case "org": return <Org />;
    case "pipeline": return <Pipeline />;
    case "partners": return <Partners />;
    case "commission": return <Commission />;
    case "products": return <Products />;
    case "finance": return <Finance />;
    case "outbox": return <Outbox />;
    case "compliance": return <Compliance />;
    case "support": return <SupportDesk />;
    case "payouts": return <Payouts />;
    case "policy": return <Policy />;
    default: return <NotReady title={tr("ui.staff.slug.page.khongTimThayTrang")} what={tr("ui.staff.slug.page.duongDanNayKhong")} endpoint={tr("ui.staff.slug.page.trangNaoChoDuong")} />;
  }
}
