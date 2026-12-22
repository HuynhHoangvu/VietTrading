"use client";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { QueryView } from "@/components/ui/states";
import { ACTION_LABEL, useAuditLog } from "@/lib/api/staff";
import { fmtDateTime } from "@/lib/format";
import { Pager, StaffPage } from "./shared";

const GROUPS: [string, string][] = [["", "Mọi hành động"], ["funding.", "Nạp/rút"], ["customer.", "Khách hàng"], ["staff.", "Nhân viên"], ["risk.", "Rủi ro"], ["trading.", "Giao dịch"], ["auth.", "Đăng nhập"]];

export function Audit() {
  const [action, setAction] = useState(""), [page, setPage] = useState(1);
  const q = useAuditLog(action, page);
  return (
    <StaffPage title="Kiểm toán" hint="Nhật ký chỉ thêm, không sửa không xóa. Vai trò rủi ro chỉ thấy hành động rủi ro, giao dịch, nạp/rút và tài khoản.">
      <select aria-label="Lọc nhóm hành động" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} className="min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base sm:w-56 md:min-h-10 md:text-sm">
        {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <Card>
        <QueryView q={q} rows={6} empty={{ when: (d) => d.items.length === 0, title: "Chưa có bản ghi nào" }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Nhật ký kiểm toán" rowKey={(a) => a.id} rows={d.items} cols={[
              { key: "at", label: "Thời điểm", primary: true, render: (a) => fmtDateTime(a.created_at) },
              { key: "who", label: "Người thực hiện", render: (a) => a.actor_name ?? <span className="text-muted">Hệ thống</span> },
              { key: "act", label: "Hành động", render: (a) => <span title={a.action}>{ACTION_LABEL[a.action] ?? a.action}</span> },
              { key: "ent", label: "Đối tượng", render: (a) => <span className="text-muted">{a.entity_type} #{a.entity_id}</span> },
              { key: "ip", label: "IP", render: (a) => <span className="text-muted">{a.ip ?? "—"}</span>, hideCard: true },
              { key: "det", label: "Chi tiết", hideCard: true, render: (a) => a.detail ? <code className="line-clamp-2 max-w-xs break-all text-xs text-muted">{JSON.stringify(a.detail)}</code> : <span className="text-muted">—</span> },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>
    </StaffPage>
  );
}
