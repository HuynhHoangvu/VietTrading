"use client";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { QueryView } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account";
import { friendly } from "@/lib/api/problem";
import { subjectLabel, useFees, usePolicyHistory, usePolicySettings, usePutFee, usePutGroupFee, usePutSetting, type PolicySetting } from "@/lib/api/policy";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { can, denyReason } from "@/lib/permissions";
import { Pager, StaffPage } from "./shared";

const GROUP_LABEL: Record<string, string> = { crypto: "Tiền số", metal: "Kim loại", energy: "Năng lượng", index: "Chỉ số", equity: "Cổ phiếu", fx: "Ngoại hối", agri: "Nông sản" };
const SELECT = "min-h-11 rounded-md border border-line bg-bg px-3 text-base md:min-h-10 md:text-sm";

/** Hộp thoại sửa một giá trị số kèm lý do bắt buộc (mọi thay đổi quy định đều ghi lịch sử). */
export function ValueDialog({ title, description, unit, initial, trigger, onSubmit }: {
  title: string; description: string; unit: string; initial: string; trigger: string; onSubmit: (value: string, reason: string) => Promise<unknown>;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false), [value, setValue] = useState(initial), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [errs, setErrs] = useState<Record<string, string>>({});
  const go = async () => {
    const e: Record<string, string> = {};
    if (!/^\d+(\.\d+)?$/.test(value.trim())) e.value = "Nhập một số không âm, ví dụ 3 hoặc 2.5.";
    if (reason.trim().length < 3) e.reason = "Nhập lý do (ít nhất 3 ký tự), sẽ lưu trong lịch sử.";
    if (Object.keys(e).length) { setErrs(e); return; }
    setBusy(true);
    try { await onSubmit(value.trim(), reason.trim()); toast({ title: "Đã lưu và ghi lịch sử" }); setOpen(false); setReason(""); }
    catch (x) { const f = friendly(x); setErrs({ ...f.fields, form: f.message }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setValue(initial); setErrs({}); } }}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{trigger}</Button>
      <DialogContent title={title} description={description}>
        <div className="space-y-3">
          <Field label={`Giá trị mới (${unit})`} htmlFor="pv-value" error={errs.value}><Input id="pv-value" inputMode="decimal" value={value} onChange={(e) => { setValue(e.target.value); setErrs({}); }} invalid={!!errs.value} /></Field>
          <Field label="Lý do" htmlFor="pv-reason" error={errs.reason}><Input id="pv-reason" value={reason} onChange={(e) => { setReason(e.target.value); setErrs({}); }} invalid={!!errs.reason} /></Field>
          {errs.form && <p role="alert" className="text-sm text-down">{errs.form}</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose><Button loading={busy} onClick={go}>Lưu</Button></div>
      </DialogContent>
    </Dialog>
  );
}

const trim = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);
const ruleNote: Record<string, string> = {
  ib_max_rebate_per_lot: "Rebate gốc của mọi IB không được vượt mức này. Hoa hồng còn bị chặn thêm theo phí thực thu của từng lệnh.",
  four_eyes_usd: "Nạp/rút lớn hơn mức này chỉ quản lý hoặc quản trị duyệt; vai trò rủi ro bị chặn. Không liên quan số dư tài khoản demo.",
};

function SettingCard({ s, editable }: { s: PolicySetting; editable: boolean }) {
  const put = usePutSetting();
  return (
    <Card className="space-y-2">
      <p className="text-sm font-semibold">{s.label}</p>
      <p className="text-2xl font-bold tabular-nums" data-testid={`setting-${s.key}`}>{trim(s.value)} <span className="text-sm font-normal text-muted">{s.unit}</span></p>
      <p className="text-xs text-muted">{ruleNote[s.key]}</p>
      <p className="text-xs text-muted">{s.updated_at ? `Sửa lần cuối ${fmtDateTime(s.updated_at)}${s.updated_by_name ? ` bởi ${s.updated_by_name}` : ""}` : "Đang dùng giá trị mặc định"}</p>
      {editable
        ? <ValueDialog title={s.label} description={`Giới hạn ${trim(s.min)} đến ${trim(s.max)} ${s.unit}.`} unit={s.unit} initial={trim(s.value)} trigger="Sửa" onSubmit={(value, reason) => put.mutateAsync({ key: s.key, value, reason })} />
        : <p className="text-xs text-muted">Chỉ quản trị được sửa.</p>}
    </Card>
  );
}

function FeeEditor({ id, symbol, current }: { id: number; symbol: string; current: string }) {
  const put = usePutFee();
  return <ValueDialog title={`Phí ${symbol}`} description="Phí thu của khách mỗi lot, mỗi chiều (mở và đóng). Áp dụng cho lệnh mở hoặc đóng từ lúc lưu." unit="USD/lot" initial={trim(current)} trigger="Sửa"
    onSubmit={(value, reason) => put.mutateAsync({ id, commission_per_lot: value, reason })} />;
}

function GroupFeeEditor({ grp }: { grp: string }) {
  const put = usePutGroupFee();
  return <ValueDialog title={`Phí cả nhóm ${GROUP_LABEL[grp] ?? grp}`} description="Đặt cùng một mức phí cho mọi sản phẩm đang niêm yết trong nhóm. Mỗi sản phẩm đổi được ghi một dòng lịch sử." unit="USD/lot" initial="0" trigger="Đặt cả nhóm"
    onSubmit={(value, reason) => put.mutateAsync({ grp, commission_per_lot: value, reason })} />;
}

export function Policy() {
  const { role } = useAccount(), editable = can(role, "policy.edit");
  const settings = usePolicySettings();
  const [grp, setGrp] = useState(""), [text, setText] = useState(""), [q, setQ] = useState(""), [page, setPage] = useState(1), [hp, setHp] = useState(1), [prefix, setPrefix] = useState("");
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const fees = useFees(grp, q, page), hist = usePolicyHistory(prefix, hp);
  return (
    <StaffPage title="Phí và quy định" hint={`Mọi mức dưới đây là cấu hình riêng, không dùng chung với số dư demo. ${editable ? "" : denyReason(role, "policy.edit") ?? ""} Mỗi lần sửa cần lý do và được lưu vĩnh viễn trong lịch sử.`}>
      <QueryView q={settings} rows={2} render={(d) => <div className="grid gap-3 md:grid-cols-2">{d.items.map((s) => <SettingCard key={s.key} s={s} editable={editable} />)}</div>} />

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Phí thu của khách (USD mỗi lot, mỗi chiều)</h2>
        <p className="text-xs text-muted">Phí thu cả lúc mở và lúc đóng. Sản phẩm phí 0 thì sàn không có thu nhập, nên IB cũng không có hoa hồng từ sản phẩm đó.</p>
        <QueryView q={fees} rows={3} render={(d) => (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {d.groups.map((g) => (
              <div key={g.grp} className="flex items-center justify-between gap-2 rounded-md border border-line p-2 text-sm">
                <div><p className="font-medium">{GROUP_LABEL[g.grp] ?? g.grp} <span className="text-muted">({g.count})</span></p>
                  <p className="text-xs text-muted tabular-nums">{g.min === g.max ? `${trim(g.min)} USD/lot` : `${trim(g.min)} đến ${trim(g.max)} USD/lot`}</p></div>
                {editable && <GroupFeeEditor grp={g.grp} />}
              </div>))}
          </div>
        )} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 sm:max-w-xs"><span className="sr-only">Tìm sản phẩm</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Tìm mã hoặc tên sản phẩm" className="pl-9" type="search" /></label>
          <select aria-label="Lọc nhóm" value={grp} onChange={(e) => { setGrp(e.target.value); setPage(1); }} className={`${SELECT} sm:w-44`}>
            <option value="">Mọi nhóm</option>{Object.entries(GROUP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <QueryView q={fees} rows={5} empty={{ when: (d) => d.items.length === 0, title: "Không có sản phẩm nào khớp" }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Phí theo sản phẩm" rowKey={(f) => f.id} rows={d.items} cols={[
              { key: "sym", label: "Sản phẩm", primary: true, render: (f) => <span className="font-medium">{f.symbol}</span> },
              { key: "name", label: "Tên", render: (f) => <span className="text-muted">{f.name}</span>, hideCard: true },
              { key: "grp", label: "Nhóm", render: (f) => GROUP_LABEL[f.grp] ?? f.grp },
              { key: "fee", label: "Phí mỗi lot mỗi chiều", align: "right", render: (f) => Number(f.commission_per_lot) === 0 ? <Badge tone="neutral">Không thu phí</Badge> : <span className="tabular-nums">{fmtMoney(f.commission_per_lot)}</span> },
              { key: "act", label: "", align: "right", render: (f) => editable ? <FeeEditor id={f.id} symbol={f.symbol} current={f.commission_per_lot} /> : null },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setPage} />
          </div>
        )} />
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Lịch sử thay đổi</h2>
          <select aria-label="Lọc lịch sử" value={prefix} onChange={(e) => { setPrefix(e.target.value); setHp(1); }} className={`${SELECT} sm:w-48`}>
            <option value="">Tất cả</option><option value="fee:">Phí sản phẩm</option><option value="setting:">Mức quy định</option><option value="rebate:">Rebate IB</option>
          </select>
        </div>
        <QueryView q={hist} rows={4} empty={{ when: (d) => d.items.length === 0, title: "Chưa có thay đổi nào" }} render={(d) => (
          <div className="space-y-3">
            <DataTable caption="Lịch sử thay đổi quy định" rowKey={(h) => h.id} rows={d.items} cols={[
              { key: "at", label: "Thời điểm", primary: true, render: (h) => fmtDateTime(h.created_at) },
              { key: "what", label: "Đối tượng", render: (h) => subjectLabel(h.subject) },
              { key: "chg", label: "Giá trị", render: (h) => <span className="tabular-nums">{h.old_value == null ? "—" : trim(h.old_value)} → <span className="font-semibold">{trim(h.new_value)}</span></span> },
              { key: "who", label: "Người sửa", render: (h) => h.changed_by_name ?? "—" },
              { key: "why", label: "Lý do", render: (h) => <span className="text-muted">{h.reason}</span> },
            ]} />
            <Pager page={d.page} total={d.total} size={d.page_size} onPage={setHp} />
          </div>
        )} />
      </Card>
    </StaffPage>
  );
}
