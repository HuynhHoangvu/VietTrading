"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Plan hoa hồng có phiên bản và sổ hoa hồng (Pha 5). Endpoint /v1/commission/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export type CalcType = "per_lot" | "tiered" | "revenue_share" | "cpa";
export type PlanStatus = "draft" | "active" | "archived";
export type EntryStatus = "pending" | "under_review" | "approved" | "accrued" | "paid" | "rejected" | "reversed";
export interface RuleDto { level: number; rate: string; tier_min_lots: string }
export interface PlanDto { id: number; plan_key: string; version: number; name: string; calc_type: CalcType; status: PlanStatus; budget_per_lot: string; instrument_group: string | null; requires_review: boolean; used: boolean; assigned: number; created_by: number; rules: RuleDto[] }
export interface PlanInput { plan_key: string; name: string; calc_type: CalcType; budget_per_lot: string; instrument_group?: string | null; requires_review: boolean; rules: { level: number; rate: string; tier_min_lots?: string }[] }
export interface EntryDto { id: number; trade_id: number; ib_user_id: number; ib_name: string; lots: string; rate: string; amount: string; currency: string; status: EntryStatus; plan_id: number | null; plan_version: number | null; rule_level: number | null; period_id: number | null; created_at: string }
export interface Paged<T> { page: number; page_size: number; total: number; items: T[] }

const KEY = ["commission"] as const;
export const usePlans = () => useQuery({ queryKey: [...KEY, "plans"], queryFn: () => call<PlanDto[]>("GET", "/commission/plans") });
export const useEntries = (status: string, page: number) => useQuery({ queryKey: [...KEY, "entries", status, page], queryFn: () => call<Paged<EntryDto>>("GET", "/commission/entries", undefined, { status, page }) });
export const useMyEntries = (enabled: boolean) => useQuery({ queryKey: [...KEY, "mine"], enabled, queryFn: () => call<Paged<EntryDto>>("GET", "/commission/entries/mine") });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useCreatePlan = () => useAct((b: PlanInput) => call("POST", "/commission/plans", b));
export const useEditPlan = () => useAct(({ id, ...b }: { id: number } & Partial<Omit<PlanInput, "plan_key" | "calc_type">>) => call("PUT", `/commission/plans/${id}`, b));
export const useNewVersion = () => useAct((id: number) => call("POST", `/commission/plans/${id}/new-version`));
export const useActivatePlan = () => useAct((id: number) => call("POST", `/commission/plans/${id}/activate`, {}));
export const useArchivePlan = () => useAct((id: number) => call("POST", `/commission/plans/${id}/archive`));
export const useAssignPlan = () => useAct(({ ibId, planId }: { ibId: number; planId: number | null }) => call("PUT", `/commission/ib/${ibId}/plan`, { plan_id: planId }));
export const useReviewEntry = () => useAct(({ id, decision, note }: { id: number; decision: "approve" | "reject"; note?: string }) => call("POST", `/commission/entries/${id}/review`, { decision, note }));
export const useReverseEntry = () => useAct(({ id, reason }: { id: number; reason: string }) => call("POST", `/commission/entries/${id}/reverse`, { reason }));
