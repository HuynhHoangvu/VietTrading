import type { DrawingGroup, DrawingToolModule } from "./types";
import { TOOLS } from "./tools";
import { tr } from "@/i18n/runtime";

const tools = new Map<string, DrawingToolModule>();
export function registerTool(m: DrawingToolModule): void {
  if (tools.has(m.id)) throw new Error(tr("ui.trade.chart.drawings.registry.congCuVeTrung", { id: m.id }));
  tools.set(m.id, m);
}
export const getTool = (id: string): DrawingToolModule | undefined => tools.get(id);
export const listTools = (): DrawingToolModule[] => [...tools.values()];
export const GROUP_ORDER: DrawingGroup[] = ["line", "fib", "shape", "annotation", "measure", "position"];
/** Công cụ gom theo nhóm (đúng thứ tự nhóm, bỏ nhóm rỗng), để thanh công cụ tự sinh. */
export const toolsByGroup = (): { group: DrawingGroup; tools: DrawingToolModule[] }[] =>
  GROUP_ORDER.map((group) => ({ group, tools: listTools().filter((t) => t.group === group) })).filter((g) => g.tools.length);

TOOLS.forEach(registerTool);
