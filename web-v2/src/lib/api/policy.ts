"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "./client";
import type { components } from "./schema";
import { tr } from "@/i18n/runtime";

/** Mức quy định, phí, lịch sử, chi trả hoa hồng. Chỉ gọi endpoint đã có trong contracts/openapi.yaml; quyền do API quyết định. */
type S = components["schemas"];
export type PolicySetting = S["PolicySetting"];
export type FeeItem = S["FeeItem"];
export type CommissionPeriod = S["CommissionPeriod"];
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== null)) as T;
const inv = (qc: ReturnType<typeof useQueryClient>) => () => qc.invalidateQueries({ queryKey: ["policy"] });

export const usePolicySettings = () => useQuery({ queryKey: ["policy", "settings"], queryFn: () => unwrap(api.GET("/policy/settings")) });
export const usePutSetting = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: ({ key, value, reason }: { key: string; value: string; reason: string }) => unwrap(api.PUT("/policy/settings/{key}", { params: { path: { key } }, body: { value, reason } })), onSettled: inv(qc) }); };
export const useFees = (grp: string, q: string, page: number) => useQuery({
  queryKey: ["policy", "fees", grp, q, page], placeholderData: keepPreviousData,
  queryFn: () => unwrap(api.GET("/policy/fees", { params: { query: clean({ grp: grp || undefined, q: q.trim() || undefined, page, page_size: 25 }) } })),
});
export const usePutFee = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: ({ id, commission_per_lot, reason }: { id: number; commission_per_lot: string; reason: string }) => unwrap(api.PUT("/policy/fees/{id}", { params: { path: { id } }, body: { commission_per_lot, reason } })), onSettled: inv(qc) }); };
export const usePutGroupFee = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: (body: { grp: string; commission_per_lot: string; reason: string }) => unwrap(api.PUT("/policy/fees", { body })), onSettled: inv(qc) }); };
export const usePolicyHistory = (prefix: string, page: number) => useQuery({
  queryKey: ["policy", "history", prefix, page], placeholderData: keepPreviousData,
  queryFn: () => unwrap(api.GET("/policy/history", { params: { query: clean({ prefix: prefix || undefined, page, page_size: 15 }) } })),
});
export const usePatchRebate = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: ({ user_id, rebate_per_lot, reason }: { user_id: number; rebate_per_lot: string; reason: string }) => unwrap(api.PATCH("/ib/nodes/{user_id}", { params: { path: { user_id } }, body: { rebate_per_lot, reason } })),
  onSettled: () => { inv(qc)(); qc.invalidateQueries({ queryKey: ["crm"] }); } }); };

export const usePeriods = (page: number) => useQuery({ queryKey: ["policy", "periods", page], placeholderData: keepPreviousData, queryFn: () => unwrap(api.GET("/commission-periods", { params: { query: { page, page_size: 15 } } })) });
export const usePeriod = (id: number | null) => useQuery({ queryKey: ["policy", "period", id], enabled: id != null, queryFn: () => unwrap(api.GET("/commission-periods/{id}", { params: { path: { id: id! } } })) });
export const useCreatePeriod = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: (body: { from: string; to: string }) => unwrap(api.POST("/commission-periods", { body })), onSettled: inv(qc) }); };
export const useApprovePeriod = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: (id: number) => unwrap(api.POST("/commission-periods/{id}/approve", { params: { path: { id } } })), onSettled: () => { inv(qc)(); qc.invalidateQueries({ queryKey: ["ib-wallet"] }); } }); };
export const useCancelPeriod = () => { const qc = useQueryClient(); return useMutation({
  mutationFn: (id: number) => unwrap(api.POST("/commission-periods/{id}/cancel", { params: { path: { id } } })), onSettled: inv(qc) }); };
export const useIbWallet = (enabled = true) => useQuery({ queryKey: ["ib-wallet"], enabled, queryFn: () => unwrap(api.GET("/ib/wallet")) });

/** Nhãn dễ đọc cho subject trong lịch sử: fee:XAU-USD, setting:four_eyes_usd, rebate:12. */
export function subjectLabel(subject: string): string {
  const [kind, rest] = [subject.split(":")[0], subject.slice(subject.indexOf(":") + 1)];
  if (kind === "fee") return tr("ui.api.policy.phi", { rest });
  if (kind === "rebate") return `Rebate IB #${rest}`;
  if (kind === "setting") return rest === "ib_max_rebate_per_lot" ? tr("ui.api.policy.tranRebateIb") : rest === "four_eyes_usd" ? tr("ui.api.policy.nguongBonMat") : rest;
  return subject;
}
