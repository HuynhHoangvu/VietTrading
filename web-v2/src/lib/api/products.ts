"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Quản lý sản phẩm và giới hạn rủi ro (Pha 6). Endpoint /v1/products/*, /v1/risk/limits chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export interface Product { id: number; symbol: string; name: string; grp: string; status: "active" | "halted" | "delisted"; contract_size: string; tick_size: string; margin_rate: string; maintenance_rate: string; min_qty: string; max_qty: string; qty_step: string; commission_per_lot: string; has_pending: boolean }
export interface ParamChange { id: number; instrument_id: number; symbol: string; status: "pending" | "applied" | "rejected"; old_values: Record<string, string>; new_values: Record<string, string>; reason: string; requested_by: number; requested_at: string; decided_by: number | null; decided_at: string | null }
export interface RiskLimit { scope_kind: "global" | "group" | "instrument"; scope_value: string; max_open_lots: string; updated_at: string }
export const EDITABLE = ["margin_rate", "maintenance_rate", "min_qty", "max_qty", "qty_step", "status"] as const;

const KEY = ["products"] as const;
export const useProducts = () => useQuery({ queryKey: [...KEY, "list"], queryFn: () => call<Product[]>("GET", "/products") });
export const useParamChanges = (enabled = true) => useQuery({ enabled, queryKey: [...KEY, "changes"], queryFn: () => call<ParamChange[]>("GET", "/products/changes") });
export const useRiskLimits = (enabled: boolean) => useQuery({ queryKey: [...KEY, "limits"], enabled, queryFn: () => call<RiskLimit[]>("GET", "/risk/limits") });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useRequestParamChange = () => useAct(({ id, changes, reason }: { id: number; changes: Record<string, string>; reason: string }) => call("POST", `/products/${id}/changes`, { changes, reason }));
export const useDecideParamChange = () => useAct(({ id, decision }: { id: number; decision: "approve" | "reject" }) => call("POST", `/products/changes/${id}/decision`, { decision }));
export const useSetRiskLimit = () => useAct((b: { scope_kind: RiskLimit["scope_kind"]; scope_value: string; max_open_lots: string | null; reason: string }) => call("PUT", "/risk/limits", b));
