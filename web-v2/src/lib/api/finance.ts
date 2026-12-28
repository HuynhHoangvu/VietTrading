"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Tài chính (Pha 7): sổ cái, đối soát, điều chỉnh số dư. Endpoint /v1/finance/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export interface TrialRow { kind: string; currency: string; accounts: number; balance: string }
export interface Overview { trial_balance: TrialRow[]; zero_sum_broken: Record<string, string>; transactions: number; unbalanced: number; pending_adjustments: number }
export type TxKind = "deposit" | "withdrawal" | "pnl_settle" | "fee" | "commission_payout" | "adjustment";
export interface Tx { id: number; kind: TxKind; ref_type: string | null; ref_id: number | null; description: string | null; created_by: number | null; created_at: string; entries: number; volume: string; currency: string | null }
export interface TxEntry { id: number; account_id: number; account_kind: string; owner_user_id: number | null; owner_email: string | null; amount: string; currency: string }
export interface TxDetail extends Omit<Tx, "entries" | "volume" | "currency"> { idempotency_key: string; entries: TxEntry[] }
export interface Finding { check: string; ref: number | null; detail: string }
export interface Reconciliation { ok: boolean; findings: Finding[] }
export interface Adjustment { id: number; user_id: number; email: string; target_kind: "client_cash" | "ib_wallet"; counter_kind: "platform_pnl" | "platform_fees" | "platform_clearing"; currency: string; amount: string; reason: string; status: "pending" | "posted" | "rejected"; requested_by: number; requested_at: string; decided_by: number | null; decided_at: string | null; reject_reason: string | null; ledger_transaction_id: number | null }
export interface AdjustIn { user_id: number; target_kind: Adjustment["target_kind"]; counter_kind: Adjustment["counter_kind"]; currency: string; amount: string; reason: string }

const KEY = ["finance"] as const;
export const useOverview = (enabled = true) => useQuery({ enabled, queryKey: [...KEY, "overview"], queryFn: () => call<Overview>("GET", "/finance/overview") });
export const useTxs = (kind: TxKind | "") => useQuery({ queryKey: [...KEY, "tx", kind], queryFn: () => call<Tx[]>("GET", "/finance/transactions", undefined, kind ? { kind } : undefined) });
export const useTx = (id: number | null) => useQuery({ queryKey: [...KEY, "tx", "one", id], enabled: id !== null, queryFn: () => call<TxDetail>("GET", `/finance/transactions/${id}`) });
export const useReconciliation = () => useQuery({ queryKey: [...KEY, "recon"], queryFn: () => call<Reconciliation>("GET", "/finance/reconciliation") });
export const useAdjustments = () => useQuery({ queryKey: [...KEY, "adj"], queryFn: () => call<Adjustment[]>("GET", "/finance/adjustments") });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useRequestAdjustment = () => useAct((b: AdjustIn) => call("POST", "/finance/adjustments", b));
export const useDecideAdjustment = () => useAct(({ id, decision, reject_reason }: { id: number; decision: "approve" | "reject"; reject_reason?: string }) => call("POST", `/finance/adjustments/${id}/decision`, { decision, reject_reason }));
