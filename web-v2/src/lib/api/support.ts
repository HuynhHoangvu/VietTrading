"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Hỗ trợ khách hàng (Pha 9). Endpoint /v1/support/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export type TicketStatus = "open" | "pending" | "resolved" | "closed";
export type Priority = "low" | "normal" | "high" | "urgent";
export type Category = "account" | "funding" | "trading" | "kyc" | "other";
export type Sla = "ok" | "at_risk" | "breached" | "met";
export interface Ticket { id: number; user_id: number; email?: string; assignee_name?: string | null; subject: string; category: Category; priority: Priority; status: TicketStatus; assigned_to: number | null; sla: Sla; sla_due_at: string; first_response_at: string | null; created_at: string; updated_at: string }
export interface TicketMessage { id: number; author_user_id: number; author_name: string; author_role: string; body: string; is_internal: boolean; created_at: string }
export interface TicketDetail extends Ticket { messages: TicketMessage[] }
export interface KbArticle { slug: string; title_vi: string; title_en: string; body_vi: string; body_en: string; published: boolean }

const KEY = ["support"] as const;
export const useMyTickets = () => useQuery({ queryKey: [...KEY, "mine"], queryFn: () => call<Ticket[]>("GET", "/support/tickets/mine") });
export const useMyTicket = (id: number | null) => useQuery({ queryKey: [...KEY, "mine", id], enabled: id !== null, queryFn: () => call<TicketDetail>("GET", `/support/tickets/mine/${id}`) });
export const useTickets = (status: TicketStatus | "", assigned: "" | "me" | "none", enabled = true) => useQuery({ enabled, queryKey: [...KEY, "list", status, assigned], refetchInterval: 30_000, queryFn: () => call<Ticket[]>("GET", "/support/tickets", undefined, { status, assigned }) });
export const useTicket = (id: number | null) => useQuery({ queryKey: [...KEY, "one", id], enabled: id !== null, queryFn: () => call<TicketDetail>("GET", `/support/tickets/${id}`) });
export const useKb = () => useQuery({ queryKey: [...KEY, "kb"], queryFn: () => call<KbArticle[]>("GET", "/support/kb") });
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useCreateTicket = () => useAct((b: { subject: string; category: Category; body: string }) => call("POST", "/support/tickets", b));
export const useMyReply = () => useAct(({ id, body }: { id: number; body: string }) => call("POST", `/support/tickets/mine/${id}/messages`, { body }));
export const useStaffReply = () => useAct(({ id, body, internal }: { id: number; body: string; internal: boolean }) => call("POST", `/support/tickets/${id}/messages`, { body, internal }));
export const usePatchTicket = () => useAct(({ id, ...b }: { id: number; status?: TicketStatus; priority?: Priority }) => call("PATCH", `/support/tickets/${id}`, b));
export const useAssignTicket = () => useAct(({ id, user_id }: { id: number; user_id: number | null }) => call("PUT", `/support/tickets/${id}/assignee`, { user_id }));
