"use client";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { QueryView } from "@/components/ui/states";
import { fmtDateTime } from "@/lib/format";
import { useHeadlines, useNewsPush, useUpcomingEvents, type NewsItem } from "@/lib/api/news";

const SRC: Record<string, string> = { fed: "Fed", ecb: "ECB", bea: "BEA", calendar: "Lịch" };
const IMPACT: Record<string, { label: string; tone: "down" | "warn" | "neutral" }> = { High: { label: "Cao", tone: "down" }, Medium: { label: "Vừa", tone: "warn" }, Low: { label: "Thấp", tone: "neutral" } };

function Event({ e }: { e: NewsItem }) {
  const imp = e.impact ? IMPACT[e.impact] : undefined;
  return (
    <li className="flex items-start justify-between gap-2 py-2 text-sm" data-testid="news-event">
      <div className="min-w-0"><p className="truncate font-medium">{e.country && <span className="mr-1.5 text-muted">{e.country}</span>}{e.title}</p>
        <p className="text-xs text-muted tabular-nums">{fmtDateTime(e.published_at)}{e.forecast ? ` · Dự báo ${e.forecast}` : ""}{e.previous ? ` · Kỳ trước ${e.previous}` : ""}</p></div>
      {imp && <Badge tone={imp.tone} title="Mức tác động theo nguồn lịch">{imp.label}</Badge>}
    </li>
  );
}

function Headline({ n }: { n: NewsItem }) {
  const body = <><p className="font-medium">{n.title}</p><p className="text-xs text-muted"><Badge className="mr-1.5">{SRC[n.source] ?? n.source}</Badge><span className="tabular-nums">{fmtDateTime(n.published_at)}</span></p></>;
  return <li className="py-2 text-sm" data-testid="news-headline">{n.url ? <a href={n.url} target="_blank" rel="noopener noreferrer" className="block hover:underline">{body}</a> : body}</li>;
}

/** Bảng tin vĩ mô: lịch kinh tế sắp tới và tin mới nhất. Chỉ tiêu đề và link tới nguồn gốc. */
export function NewsPanel() {
  const live = useNewsPush(), ev = useUpcomingEvents(6), hl = useHeadlines(6);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <div className="mb-1 flex items-center justify-between"><h2 className="text-sm font-semibold">Lịch kinh tế sắp tới</h2><span className="text-[11px] text-muted">Giờ địa phương</span></div>
        <QueryView q={ev} rows={3} empty={{ when: (d) => d.items.length === 0, title: "Chưa có sự kiện sắp tới" }} render={(d) => <ul className="divide-y divide-line">{d.items.map((e) => <Event key={e.id} e={e} />)}</ul>} />
      </Card>
      <Card>
        <div className="mb-1 flex items-center justify-between"><h2 className="text-sm font-semibold">Tin vĩ mô</h2>{live ? <Badge tone="up">Cập nhật tức thì</Badge> : <span className="text-[11px] text-muted">Làm mới mỗi 5 phút</span>}</div>
        <QueryView q={hl} rows={3} empty={{ when: (d) => d.items.length === 0, title: "Chưa có tin" }} render={(d) => <ul className="divide-y divide-line">{d.items.map((n) => <Headline key={n.id} n={n} />)}</ul>} />
        <p className="mt-2 text-[11px] text-muted">Nguồn: Fed, ECB, BEA (RSS công khai); lịch kinh tế từ nguồn công khai không chính thức. Tiêu đề kèm link bài gốc.</p>
      </Card>
    </div>
  );
}
