"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Tuân thủ (Pha 9): xác minh danh tính và vụ việc. Endpoint /v1/compliance/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export type KycStatus = "pending" | "needs_info" | "approved" | "rejected";
export type DocType = "id_card" | "passport" | "address_proof" | "selfie";
export interface KycDoc { doc_type: DocType; file_name: string }
export interface KycItem { id: number; user_id: number; email: string; full_name: string; status: KycStatus; submitted_at: string; reviewed_at: string | null; review_note: string | null; documents: KycDoc[] }
export interface MyKyc { kyc_status: "none" | "pending" | "verified" | "rejected"; request: { id: number; status: KycStatus; submitted_at: string; review_note: string | null; documents: KycDoc[] } | null }
export type CaseStatus = "open" | "in_review" | "escalated" | "closed";
export type CaseKind = "kyc_review" | "suspicious_activity" | "sanction_screening" | "other";
export type Severity = "low" | "medium" | "high";
export interface CaseItem { id: number; user_id: number | null; email: string | null; kind: CaseKind; severity: Severity; status: CaseStatus; summary: string; resolution: string | null; assigned_to: number | null; created_at: string; closed_at: string | null }
export interface CaseDetail extends CaseItem { notes: { id: number; author_user_id: number; author_name: string; body: string; created_at: string }[] }

const KEY = ["compliance"] as const;
export const useMyKyc = () => useQuery({ queryKey: [...KEY, "mine"], queryFn: () => call<MyKyc>("GET", "/compliance/kyc/mine") });
export const useKycQueue = (status: KycStatus | "", enabled = true) => useQuery({ enabled, queryKey: [...KEY, "kyc", status], queryFn: () => call<KycItem[]>("GET", "/compliance/kyc", undefined, status ? { status } : undefined) });
export const useCases = (status: CaseStatus | "", enabled = true) => useQuery({ enabled, queryKey: [...KEY, "cases", status], queryFn: () => call<CaseItem[]>("GET", "/compliance/cases", undefined, status ? { status } : undefined) });
export const useCase = (id: number | null) => useQuery({ queryKey: [...KEY, "case", id], enabled: id !== null, queryFn: () => call<CaseDetail>("GET", `/compliance/cases/${id}`) });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useSubmitKyc = () => useAct((documents: KycDoc[]) => call("POST", "/compliance/kyc", { documents }));
export const useDecideKyc = () => useAct(({ id, decision, note }: { id: number; decision: "approve" | "reject" | "needs_info"; note?: string }) => call("POST", `/compliance/kyc/${id}/decision`, { decision, note }));
export const useOpenCase = () => useAct((b: { user_id?: number; kind: CaseKind; severity: Severity; summary: string }) => call("POST", "/compliance/cases", b));
export const usePatchCase = () => useAct(({ id, ...b }: { id: number; status?: CaseStatus; resolution?: string; assign_me?: boolean }) => call("PATCH", `/compliance/cases/${id}`, b));
export const useAddCaseNote = () => useAct(({ id, body }: { id: number; body: string }) => call("POST", `/compliance/cases/${id}/notes`, { body }));
