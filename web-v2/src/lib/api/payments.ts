"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, authFetch, unwrap } from "./client";
import { ApiError, type Problem } from "./problem";
import type { components } from "./schema";
import { pollDelay } from "@/lib/payments/logic";

type S = components["schemas"];
export const pk = { config: ["payments-config"] as const, list: ["payments"] as const, one: (id: number) => ["payment", id] as const, ret: (q: string) => ["payment-return", q] as const };

export const usePaymentConfig = (enabled = true) => useQuery({ queryKey: pk.config, enabled, staleTime: 5 * 60_000, retry: false, queryFn: () => unwrap(api.GET("/payments/config")) });
export const usePayments = (enabled = true) => useQuery({ queryKey: pk.list, enabled, queryFn: () => unwrap(api.GET("/payments", { params: { query: { page_size: 20 } } })) });

/** Tạo đơn nạp. Chưa làm mới số dư: tiền chỉ vào sổ khi cổng báo về máy chủ (IPN). */
export const useCreatePayment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, key }: { body: S["PaymentCreate"]; key: string }) => unwrap(api.POST("/payments/vnpay/create", { params: { header: { "Idempotency-Key": key } }, body })),
    onSettled: () => qc.invalidateQueries({ queryKey: pk.list }),
  });
};

/** Hỏi lại một đơn tới khi ở trạng thái cuối hoặc quá 30 giây (2 giây một lần). `startedAt` đổi thì tính lại từ đầu. */
export const usePaymentPoll = (id: number | null | undefined, startedAt: number) => useQuery({
  queryKey: pk.one(id ?? 0), enabled: !!id, retry: false, staleTime: 0, gcTime: 0,
  queryFn: () => unwrap(api.GET("/payments/{id}", { params: { path: { id: id! } } })),
  refetchInterval: (q) => pollDelay(q.state.data?.status, Date.now() - startedAt),
});

/** GET /payments/vnpay/return: gửi nguyên các tham số vnp_* để máy chủ kiểm chữ ký. Kết quả chỉ để biết đơn nào, KHÔNG dùng để kết luận đã nạp. */
export const usePaymentReturn = (vnp: Record<string, string>, enabled: boolean) => {
  const qs = new URLSearchParams(vnp).toString();
  return useQuery({
    queryKey: pk.ret(qs), enabled, retry: false, staleTime: 0, gcTime: 0,
    queryFn: async (): Promise<S["PaymentReturn"]> => {
      const res = await authFetch(new Request(`${window.location.origin}/v1/payments/vnpay/return?${qs}`));
      if (res.ok) return (await res.json()) as S["PaymentReturn"];
      const b = (await res.json().catch(() => null)) as Partial<Problem> | null;
      throw new ApiError({ type: b?.type ?? "about:blank", title: b?.title ?? res.statusText, status: res.status, ...b });
    },
  });
};
