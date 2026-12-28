"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Hàng đợi sự kiện (Pha 8). Endpoint /v1/outbox/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export type OutboxStatus = "pending" | "done" | "dead";
export interface OutboxStats { pending: number; done: number; dead: number; retrying: number; oldest_pending_seconds: number | null }
export interface OutboxEvent { id: number; event_type: string; aggregate_type: string; aggregate_id: number; status: OutboxStatus; attempts: number; max_attempts: number; next_attempt_at: string; last_error: string | null; correlation_id: string; created_at: string; processed_at: string | null }
export interface OutboxDetail extends OutboxEvent { payload: Record<string, unknown>; consumers_done: string[]; audit: { id: number; action: string; entity_type: string; entity_id: string; actor_user_id: number | null; created_at: string }[] }

const KEY = ["outbox"] as const;
export const useOutboxStats = (enabled = true) => useQuery({ enabled, queryKey: [...KEY, "stats"], refetchInterval: 15_000, queryFn: () => call<OutboxStats>("GET", "/outbox/stats") });
export const useOutboxEvents = (status: OutboxStatus | "") => useQuery({ queryKey: [...KEY, "events", status], refetchInterval: 15_000, queryFn: () => call<OutboxEvent[]>("GET", "/outbox/events", undefined, status ? { status } : undefined) });
export const useOutboxEvent = (id: number | null) => useQuery({ queryKey: [...KEY, "event", id], enabled: id !== null, queryFn: () => call<OutboxDetail>("GET", `/outbox/events/${id}`) });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useRetryEvent = () => useAct((id: number) => call("POST", `/outbox/events/${id}/retry`));
export const useRunWorker = () => { const qc = useQueryClient(); return useMutation({ mutationFn: () => call<Record<string, number>>("POST", "/outbox/run"), onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
