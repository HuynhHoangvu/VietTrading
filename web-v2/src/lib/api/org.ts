"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import createClient from "openapi-fetch";
import { authFetch, unwrap } from "./client";

/** Tổ chức nhân sự (Pha 2). Endpoint /v1/org/* chưa nằm trong contracts/openapi.yaml (đề xuất ở docs/DE_XUAT_HOP_DONG_PHA1.md),
 *  nên kiểu viết tay ở đây. Khi hợp đồng có, đổi sang `api` sinh từ schema và xoá file kiểu này. */
export type OrgStatus = "active" | "closed";
export interface OrgMember { user_id: number; full_name: string; email: string; role: string; status: string; job_title: string | null; manager_user_id: number | null }
export interface OrgTeam { id: number; department_id: number; code: string; name: string; status: OrgStatus; members: OrgMember[] }
export interface OrgDepartment { id: number; branch_id: number; code: string; name: string; status: OrgStatus; teams: OrgTeam[]; members: OrgMember[] }
export interface OrgBranch { id: number; code: string; name: string; status: OrgStatus; departments: OrgDepartment[]; members: OrgMember[] }
export interface OrgUnplaced { user_id: number; full_name: string; email: string; role: string; status: string }
export interface OrgTree { organization: { id: number; code: string; name: string } | null; branches: OrgBranch[]; unplaced: OrgUnplaced[] }
export interface Placement { branch_id: number; department_id: number | null; team_id: number | null; job_title: string | null; reason?: string | null }
export interface OrgHistory {
  user_id: number;
  placements: { id: number; branch_id: number; department_id: number | null; team_id: number | null; job_title: string | null; effective_from: string; effective_to: string | null; changed_by: number | null; reason: string | null }[];
  reporting_lines: { id: number; manager_user_id: number; effective_from: string; effective_to: string | null; changed_by: number | null }[];
}
export type UnitKind = "branches" | "departments" | "teams";

interface OrgPaths {
  "/org/tree": { get: { responses: { 200: { content: { "application/json": OrgTree } } } } };
  "/org/branches": { post: { requestBody: { content: { "application/json": { code: string; name: string } } }; responses: { 201: { content: { "application/json": { id: number } } } } } };
  "/org/branches/{id}/departments": { post: { parameters: { path: { id: number } }; requestBody: { content: { "application/json": { code: string; name: string } } }; responses: { 201: { content: { "application/json": { id: number } } } } } };
  "/org/departments/{id}/teams": { post: { parameters: { path: { id: number } }; requestBody: { content: { "application/json": { code: string; name: string } } }; responses: { 201: { content: { "application/json": { id: number } } } } } };
  "/org/{kind}/{id}": { patch: { parameters: { path: { kind: UnitKind; id: number } }; requestBody: { content: { "application/json": { name?: string; status?: OrgStatus } } }; responses: { 200: { content: { "application/json": { id: number } } } } } };
  "/org/staff/{user_id}/placement": { put: { parameters: { path: { user_id: number } }; requestBody: { content: { "application/json": Placement } }; responses: { 200: { content: { "application/json": { changed: boolean } } } } } };
  "/org/staff/{user_id}/manager": { put: { parameters: { path: { user_id: number } }; requestBody: { content: { "application/json": { manager_user_id: number | null } } }; responses: { 200: { content: { "application/json": { changed: boolean } } } } } };
  "/org/staff/{user_id}/history": { get: { parameters: { path: { user_id: number } }; responses: { 200: { content: { "application/json": OrgHistory } } } } };
}
const org = createClient<OrgPaths>({ baseUrl: typeof window === "undefined" ? "http://localhost/v1" : `${window.location.origin}/v1`, fetch: authFetch });

const KEY = ["org"] as const;
export const useOrgTree = () => useQuery({ queryKey: [...KEY, "tree"], queryFn: () => unwrap(org.GET("/org/tree")) });
export const useStaffHistory = (userId: number | null) => useQuery({
  queryKey: [...KEY, "history", userId], enabled: userId !== null,
  queryFn: () => unwrap(org.GET("/org/staff/{user_id}/history", { params: { path: { user_id: userId! } } })),
});

const useOrgMutation = <V,>(fn: (v: V) => Promise<unknown>) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) });
};
export const useCreateUnit = () => useOrgMutation(({ kind, parentId, code, name }: { kind: UnitKind; parentId?: number; code: string; name: string }) => {
  const body = { code, name };
  if (kind === "branches") return unwrap(org.POST("/org/branches", { body }));
  if (kind === "departments") return unwrap(org.POST("/org/branches/{id}/departments", { params: { path: { id: parentId! } }, body }));
  return unwrap(org.POST("/org/departments/{id}/teams", { params: { path: { id: parentId! } }, body }));
});
export const usePatchUnit = () => useOrgMutation(({ kind, id, body }: { kind: UnitKind; id: number; body: { name?: string; status?: OrgStatus } }) =>
  unwrap(org.PATCH("/org/{kind}/{id}", { params: { path: { kind, id } }, body })));
export const usePlaceStaff = () => useOrgMutation(({ userId, body }: { userId: number; body: Placement }) =>
  unwrap(org.PUT("/org/staff/{user_id}/placement", { params: { path: { user_id: userId } }, body })));
export const useSetManager = () => useOrgMutation(({ userId, managerId }: { userId: number; managerId: number | null }) =>
  unwrap(org.PUT("/org/staff/{user_id}/manager", { params: { path: { user_id: userId } }, body: { manager_user_id: managerId } })));
