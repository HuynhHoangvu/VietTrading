"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "./client";
import type { components } from "./schema";

/** Khu nhân viên: người dùng, phân công, kiểm toán, rủi ro, mã giới thiệu. Chỉ gọi endpoint đã có trong contracts/openapi.yaml. */
type S = components["schemas"];
export type StaffUser = S["StaffUser"];
export type AuditEntry = S["AuditEntry"];
export type RiskAccount = S["RiskAccount"];
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== null)) as T;

export const staffKeys = { users: ["staff", "users"] as const, audit: ["staff", "audit"] as const, risk: ["staff", "risk"] as const };

export const useStaffUsers = (role: string, q: string, page: number) => useQuery({
  queryKey: [...staffKeys.users, role, q, page], placeholderData: keepPreviousData,
  queryFn: () => unwrap(api.GET("/staff/users", { params: { query: clean({ role: (role || undefined) as Exclude<StaffUser["role"], "client"> | undefined, q: q.trim() || undefined, page, page_size: 25 }) } })),
});
export const useCreateStaff = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (body: S["StaffCreate"]) => unwrap(api.POST("/staff/users", { body })), onSettled: () => qc.invalidateQueries({ queryKey: ["staff"] }) });
};
export const usePatchStaff = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: S["StaffPatch"] }) => unwrap(api.PATCH("/staff/users/{id}", { params: { path: { id } }, body })),
    onSettled: () => qc.invalidateQueries({ queryKey: ["staff"] }),
  });
};
export const useAssignCustomer = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, support_user_id }: { id: number; support_user_id: number | null }) => unwrap(api.PUT("/customers/{id}/assignment", { params: { path: { id } }, body: { support_user_id } })),
    onSettled: () => qc.invalidateQueries({ queryKey: ["crm"] }),
  });
};
export const useAuditLog = (action: string, page: number) => useQuery({
  queryKey: [...staffKeys.audit, action, page], placeholderData: keepPreviousData,
  queryFn: () => unwrap(api.GET("/audit-log", { params: { query: clean({ action: action || undefined, page, page_size: 30 }) } })),
});
export const useRiskAccounts = () => useQuery({ queryKey: staffKeys.risk, refetchInterval: 15_000, queryFn: () => unwrap(api.GET("/risk/accounts", { params: { query: { limit: 100 } } })) });
export const useFreeze = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, freeze, reason }: { id: number; freeze: boolean; reason: string }) => unwrap(api.POST("/risk/accounts/{id}/freeze", { params: { path: { id } }, body: { freeze, reason } })),
    onSettled: () => qc.invalidateQueries({ queryKey: staffKeys.risk }),
  });
};

/** Tra mã giới thiệu khi đăng ký (công khai). Trả tên IB đã che hoặc null nếu mã sai. */
export async function lookupReferral(code: string): Promise<string | null> {
  const r = await api.GET("/referral/{code}", { params: { path: { code } } });
  return r.data?.ib_name ?? null;
}

export const ACTION_LABEL: Record<string, string> = {
  "funding.approve": "Duyệt nạp/rút", "funding.reject": "Từ chối nạp/rút", "funding.decision_denied": "Duyệt bị chặn", "customer.create": "Tạo khách", "customer.assign": "Phân công khách",
  "staff.create": "Tạo nhân viên", "staff.update": "Sửa nhân viên", "risk.freeze": "Đóng băng tài khoản", "risk.unfreeze": "Mở lại tài khoản", "auth.login_failed": "Đăng nhập sai",
  "trading.position_close": "Đóng vị thế", "trading.order_cancel": "Hủy lệnh",
};
