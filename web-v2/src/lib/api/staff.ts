"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "./client";
import type { components } from "./schema";
import { trMap } from "@/i18n/runtime";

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

export const ACTION_LABEL: Record<string, string> = trMap(Object.fromEntries(
  ["funding.approve", "funding.reject", "funding.decision_denied", "customer.create", "customer.assign", "staff.create", "staff.update", "risk.freeze", "risk.unfreeze", "auth.login_failed", "trading.position_close", "trading.order_cancel",
    "auth.login", "auth.logout", "auth.login_google", "auth.google_failed", "auth.login_blocked", "auth.register", "auth.register_google", "auth.forgot_requested", "auth.password_reset", "auth.password_change", "auth.password_change_failed", "auth.email_verified", "auth.email_change_requested", "auth.email_changed", "auth.refresh_reuse", "auth.sessions_revoke_others", "user.profile_update", "user.deleted", "demo.open_account", "demo.fund_account", "demo.reset_account", "funding.create", "trading.order", "payment.create", "payment.credited", "ledger.adjust_request", "payout.period_create", "payout.period_approve", "payout.period_cancel", "commission.plan_create", "commission.plan_edit", "commission.plan_version", "commission.plan_activate", "commission.plan_archive", "commission.plan_assign", "commission.entry_reverse", "partner.apply", "partner.status", "partner.tree_change_request", "policy.fee", "policy.fee_group", "policy.rebate", "policy.setting", "product.change_request", "risk.limit_set", "roles.grant", "roles.revoke", "org.placement", "org.reporting_line", "org.unit_update", "org.branch_create", "org.department_create", "org.team_create", "pipeline.lead_create", "pipeline.stage", "pipeline.assign", "kyc.submit", "kyc.decided", "case.open", "case.update", "ticket.create", "ticket.reply", "ticket.update", "ticket.assign", "kb.put", "outbox.retry", "outbox.run"]
    .map((a) => [a, `ui.api.staff.action.${a.replace(".", "_")}`]),
));
