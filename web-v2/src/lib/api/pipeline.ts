"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "./raw";

/** Pipeline CRM (Pha 3). Endpoint /v1/pipeline/* chưa có trong contracts/openapi.yaml, gọi qua `call`. */
export const STAGES = ["new_lead", "contacted", "interested", "registered", "verified", "funded", "active", "inactive"] as const;
export type Stage = (typeof STAGES)[number];
export interface PCard { id: number; full_name: string; email: string | null; phone: string | null; stage: Stage; owner_user_id: number | null; owner_name: string | null; source: string; client_user_id: number | null; open_tasks: number; updated_at: string }
export interface Board { stages: { stage: Stage; cards: PCard[] }[]; total: number }
export interface Activity { id: number; kind: "note" | "call" | "meeting" | "stage_change" | "assign"; body: string | null; from_value: string | null; to_value: string | null; created_at: string; actor_name: string | null }
export interface PTask { id: number; lead_id: number; lead_name: string; owner_user_id: number; title: string; due_at: string | null; done_at: string | null }
export interface PipeOwner { id: number; full_name: string; role: string }

const KEY = ["pipeline"] as const, BOARD = [...KEY, "board"] as const;

/** Chuyển card sang cột khác trên bản sao của bảng (dùng cho cập nhật lạc quan, thuần để dễ test). */
export function moveCard(b: Board, id: number, stage: Stage): Board {
  const card = b.stages.flatMap((c) => c.cards).find((c) => c.id === id);
  if (!card || card.stage === stage) return b;
  return { ...b, stages: b.stages.map((c) => ({ ...c, cards: c.stage === stage ? [{ ...card, stage }, ...c.cards] : c.cards.filter((x) => x.id !== id) })) };
}

export const usePipelineBoard = () => useQuery({ queryKey: BOARD, queryFn: () => call<Board>("GET", "/pipeline/board") });
export const useMoveLead = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, stage }: { id: number; stage: Stage }) => call("PATCH", `/pipeline/leads/${id}`, { stage }),
    onMutate: async ({ id, stage }) => {
      await qc.cancelQueries({ queryKey: BOARD });
      const prev = qc.getQueryData<Board>(BOARD);
      if (prev) qc.setQueryData(BOARD, moveCard(prev, id, stage));
      return { prev };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(BOARD, ctx.prev); },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
};
const useAct = <V,>(fn: (v: V) => Promise<unknown>) => { const qc = useQueryClient(); return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) }); };
export const useCreateLead = () => useAct((b: { full_name: string; email?: string; phone?: string; note?: string }) => call("POST", "/pipeline/leads", b));
export const useSetLeadOwner = () => useAct(({ id, owner, reason }: { id: number; owner: number | null; reason?: string }) => call("PUT", `/pipeline/leads/${id}/owner`, { owner_user_id: owner, reason }));
export const useOwners = (enabled: boolean) => useQuery({ queryKey: [...KEY, "owners"], enabled, queryFn: () => call<PipeOwner[]>("GET", "/pipeline/owners") });
export const useActivities = (id: number) => useQuery({ queryKey: [...KEY, "act", id], queryFn: () => call<Activity[]>("GET", `/pipeline/leads/${id}/activities`) });
export const useAddActivity = () => useAct(({ id, kind, body }: { id: number; kind: "note" | "call" | "meeting"; body: string }) => call("POST", `/pipeline/leads/${id}/activities`, { kind, body }));
export const useTasks = () => useQuery({ queryKey: [...KEY, "tasks"], queryFn: () => call<PTask[]>("GET", "/pipeline/tasks") });
export const useAddTask = () => useAct((b: { lead_id: number; title: string; due_at?: string }) => call("POST", "/pipeline/tasks", b));
export const useDoneTask = () => useAct(({ id, done }: { id: number; done: boolean }) => call("PATCH", `/pipeline/tasks/${id}`, { done }));
