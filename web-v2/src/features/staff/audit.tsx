"use client";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { QueryView } from "@/components/ui/states";
import { ACTION_LABEL, useAuditLog } from "@/lib/api/staff";
import { fmtDateTime } from "@/lib/format";
import { Pager, StaffPage } from "./shared";
import { tr } from "@/i18n/runtime";

const GROUPS: [string, string][] = [["", "all"], ["funding.", "funding"], ["customer.", "customer"], ["staff.", "staff"], ["risk.", "risk"], ["trading.", "trading"], ["auth.", "auth"]];

export function Audit() {
  const [action, setAction] = useState(""), [page, setPage] = useState(1);
  const q = useAuditLog(action, page);
  return (
    <StaffPage title={tr("ui.staff.audit.kiemToan")} hint={tr("ui.staff.audit.nhatKyChiThem")}>
      <select aria-label={tr("ui.staff.audit.locNhomHanhDong")} value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} className="min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base sm:w-56 md:min-h-10 md:text-sm">
        {GROUPS.map(([v, l]) => <option key={v} value={v}>{tr(`ui.staff.audit.group.${l}`)}</option>)}
      </select>
      <Card>
        <QueryView q={q} rows={6} empty={{ when: (d) => d.items.length === 0, title: tr("ui.staff.audit.chuaCoBanGhi") }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption={tr("ui.staff.audit.nhatKyKiemToan")} rowKey={(a) => a.id} rows={d.items} cols={[
              { key: "at", label: tr("ui.staff.audit.thoiDiem"), primary: true, render: (a) => fmtDateTime(a.created_at) },
              { key: "who", label: tr("ui.staff.audit.nguoiThucHien"), render: (a) => a.actor_name ?? <span className="text-muted">{tr("ui.staff.audit.heThong")}</span> },
              { key: "act", label: tr("ui.staff.audit.hanhDong"), render: (a) => <span title={a.action}>{ACTION_LABEL[a.action] ?? a.action}</span> },
              { key: "ent", label: tr("ui.staff.audit.doiTuong"), render: (a) => <span className="text-muted">{a.entity_type} #{a.entity_id}</span> },
              { key: "ip", label: "IP", render: (a) => <span className="text-muted">{a.ip ?? "—"}</span>, hideCard: true },
              { key: "det", label: tr("ui.staff.audit.chiTiet"), hideCard: true, render: (a) => a.detail ? <code className="line-clamp-2 max-w-xs break-words text-xs text-muted">{Object.entries(a.detail).map(([k, v]) => `${k}: ${v !== null && typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ")}</code> : <span className="text-muted">—</span> },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
    </StaffPage>
  );
}
