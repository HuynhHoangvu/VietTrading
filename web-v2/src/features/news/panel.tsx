"use client";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { QueryView } from "@/components/ui/states";
import { fmtDateTime } from "@/lib/format";
import { useHeadlines, useNewsPush, useUpcomingEvents, type NewsItem } from "@/lib/api/news";
import { tr, trMap } from "@/i18n/runtime";

const SRC: Record<string, string> = trMap({ fed: "ui.news.panel.src.fed", ecb: "ui.news.panel.src.ecb", bea: "ui.news.panel.src.bea", calendar: "ui.news.panel.src.calendar" });
const IMPACT_TONE: Record<string, "down" | "warn" | "neutral"> = { High: "down", Medium: "warn", Low: "neutral" };

function Event({ e }: { e: NewsItem }) {
  const imp = e.impact && IMPACT_TONE[e.impact] ? { tone: IMPACT_TONE[e.impact]!, label: tr(`ui.news.panel.impact.${e.impact}`) } : undefined;
  return (
    <li className="flex items-start justify-between gap-2 py-2 text-sm" data-testid="news-event">
      <div className="min-w-0"><p className="truncate font-medium">{e.country && <span className="mr-1.5 text-muted">{e.country}</span>}{e.title}</p>
        <p className="text-xs text-muted tabular-nums">{fmtDateTime(e.published_at)}{e.forecast ? tr("ui.news.panel.duBao", { forecast: e.forecast }) : ""}{e.previous ? tr("ui.news.panel.kyTruoc", { previous: e.previous }) : ""}</p></div>
      {imp && <Badge tone={imp.tone} title={tr("ui.news.panel.mucTacDongTheo")}>{imp.label}</Badge>}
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
        <div className="mb-1 flex items-center justify-between"><h2 className="text-sm font-semibold">{tr("ui.news.panel.lichKinhTeSap")}</h2><span className="text-[11px] text-muted">{tr("ui.news.panel.gioDiaPhuong")}</span></div>
        <QueryView q={ev} rows={3} empty={{ when: (d) => d.items.length === 0, title: tr("ui.news.panel.chuaCoSuKien") }} render={(d) => <ul className="divide-y divide-line">{d.items.map((e) => <Event key={e.id} e={e} />)}</ul>} />
      </Card>
      <Card>
        <div className="mb-1 flex items-center justify-between"><h2 className="text-sm font-semibold">{tr("ui.news.panel.tinViMo")}</h2>{live ? <Badge tone="up">{tr("ui.news.panel.capNhatTucThi")}</Badge> : <span className="text-[11px] text-muted">{tr("ui.news.panel.lamMoiMoi5")}</span>}</div>
        <QueryView q={hl} rows={3} empty={{ when: (d) => d.items.length === 0, title: tr("ui.news.panel.chuaCoTin") }} render={(d) => <ul className="divide-y divide-line">{d.items.map((n) => <Headline key={n.id} n={n} />)}</ul>} />
        <p className="mt-2 text-[11px] text-muted">{tr("ui.news.panel.nguon")}</p>
      </Card>
    </div>
  );
}
