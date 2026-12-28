"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Đối tác IB và Trader Referral (Pha 4). Endpoint /v1/partner/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export type IbStatus = "not_applied" | "pending" | "active" | "suspended" | "rejected" | "terminated";
export interface PartnerMe {
  ib_status: IbStatus; applied_at: string | null; decision_reason: string | null; trader_code: string;
  ib: { referral_code: string; rebate_per_lot: string; has_parent: boolean } | null;
  referrals: { id: number; name: string; status: "registered" | "qualified" | "rewarded" | "void"; created_at: string }[];
}
export interface Application { user_id: number; full_name: string; email: string; status: Exclude<IbStatus, "not_applied">; message: string | null; applied_at: string; decided_at: string | null; decision_reason: string | null; rebate_per_lot: string | null; parent_user_id: number | null; client_count: number }
export interface TreeChange { id: number; user_id: number; full_name: string; new_parent_user_id: number | null; new_parent_name: string | null; move_subtree: boolean; status: "pending" | "approved" | "rejected" | "applied" | "cancelled"; effective_at: string; reason: string | null; requested_by: number; requested_at: string; decided_by: number | null; applied_at: string | null }

const KEY = ["partner"] as const;
export const usePartnerMe = () => useQuery({ queryKey: [...KEY, "me"], queryFn: () => call<PartnerMe>("GET", "/partner/me") });
export const useApplications = (status: string, enabled = true) => useQuery({ enabled, queryKey: [...KEY, "apps", status], queryFn: () => call<Application[]>("GET", "/partner/applications", undefined, { status }) });
export const useTreeChanges = (enabled = true) => useQuery({ enabled, queryKey: [...KEY, "changes"], queryFn: () => call<TreeChange[]>("GET", "/partner/tree-changes") });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useApply = () => useAct((message: string) => call("POST", "/partner/apply", { message: message || undefined }));
export const useDecideApplication = () => useAct(({ userId, ...b }: { userId: number; decision: "approve" | "reject"; reason?: string; parent_user_id?: number | null; rebate_per_lot?: string }) => call("POST", `/partner/applications/${userId}/decision`, b));
export const useSetIbStatus = () => useAct(({ userId, status, reason }: { userId: number; status: "active" | "suspended" | "terminated"; reason?: string }) => call("POST", `/partner/${userId}/status`, { status, reason }));
export const useRequestChange = () => useAct((b: { user_id: number; new_parent_user_id: number | null; move_subtree: boolean; effective_at?: string; reason?: string }) => call("POST", "/partner/tree-changes", b));
export const useDecideChange = () => useAct(({ id, decision }: { id: number; decision: "approve" | "reject" }) => call("POST", `/partner/tree-changes/${id}/decision`, { decision }));
