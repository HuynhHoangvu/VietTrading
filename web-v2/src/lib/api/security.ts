"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "./client";
import type { components } from "./schema";

/** Bảo mật tài khoản: 2FA, xác minh/đổi email, xoá tài khoản, quên/đặt lại mật khẩu. Chỉ gọi endpoint có trong contracts/openapi.yaml. */
export type SecurityState = components["schemas"]["SecurityState"];
const KEY = ["me", "security"];
export const useSecurityState = () => useQuery({ queryKey: KEY, queryFn: () => unwrap(api.GET("/me/security")) });
const inv = (qc: ReturnType<typeof useQueryClient>) => () => qc.invalidateQueries({ queryKey: KEY });
export const useMfaSetup = () => useMutation({ mutationFn: () => unwrap(api.POST("/me/2fa/setup")) });
export const useMfaEnable = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (code: string) => unwrap(api.POST("/me/2fa/enable", { body: { code } })), onSuccess: inv(qc) }); };
export const useMfaDisable = () => { const qc = useQueryClient(); return useMutation({ mutationFn: (b: { password: string; code: string }) => unwrap(api.POST("/me/2fa/disable", { body: b })), onSuccess: inv(qc) }); };
export const useVerifyRequest = () => useMutation({ mutationFn: () => unwrap(api.POST("/me/email/verify-request")) });
export const useChangeEmail = () => useMutation({ mutationFn: (b: { new_email: string; password: string }) => unwrap(api.POST("/me/email", { body: b })) });
export const useDeleteAccount = () => useMutation({ mutationFn: (password: string) => unwrap(api.POST("/me/delete", { body: { password } })) });
export const forgotPassword = (email: string) => unwrap(api.POST("/auth/forgot", { body: { email } }));
export const resetPassword = (token: string, new_password: string) => unwrap(api.POST("/auth/reset", { body: { token, new_password } }));
export const verifyEmail = (token: string) => unwrap(api.POST("/auth/verify-email", { body: { token } }));
