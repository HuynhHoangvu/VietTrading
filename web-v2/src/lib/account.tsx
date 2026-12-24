"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { takeAccess, useSession, type User } from "@/lib/auth/session";
import { useQuery } from "@tanstack/react-query";
import { call } from "@/lib/api/raw";
import { isAnyRole, type AnyRole } from "@/lib/permissions";

type Acct = NonNullable<User["accounts"]>[number];
interface Ctx { role: AnyRole | null; /** mọi vai trò đang giữ, vai trò chính đứng đầu */ roles: AnyRole[]; /** false khi còn đang tải danh sách vai trò: chưa nên quyết định chặn route */ rolesReady: boolean; user: User | null; accounts: Acct[]; account: Acct | undefined; setAccountId: (id: number) => void }
const C = createContext<Ctx>({ role: null, roles: [], rolesReady: true, user: null, accounts: [], account: undefined, setAccountId: () => {} });
export const useAccount = () => useContext(C);
/** Loại tài khoản (trading_accounts.mode). Thiếu `mode` thì coi là demo (an toàn: không bật nạp tiền). */
export const accountMode = (a: Acct | undefined): "demo" | "live" => (a?.mode === "live" ? "live" : "demo");
export const isDemoAccount = (a: Acct | undefined): boolean => !!a && accountMode(a) === "demo";
export const isLiveAccount = (a: Acct | undefined): boolean => !!a && accountMode(a) === "live";

export function AccountProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const [picked, setPicked] = useState<number | null>(() => { try { return Number(localStorage.getItem("account-id")) || null; } catch { return null; } });
  // Vai trò đang giữ lấy từ /me/access; lỗi hoặc chưa có thì chỉ dùng vai trò chính (an toàn: ít quyền hơn, không nhiều hơn).
  const access = useQuery({ queryKey: ["me", "access", user?.id], enabled: !!user, staleTime: 5 * 60_000, queryFn: async () => (await takeAccess()) ?? call<{ roles: string[] }>("GET", "/me/access") });
  const value = useMemo<Ctx>(() => {
    const accounts = user?.accounts ?? [];
    const account = accounts.find((a) => a.id === picked) ?? accounts[0];
    const role = isAnyRole(user?.role) ? user.role : null;
    const roles = role ? [role, ...(access.data?.roles ?? []).filter((r): r is AnyRole => isAnyRole(r) && r !== role)] : [];
    return { role, roles, rolesReady: !user || access.status !== "pending", user, accounts, account, setAccountId: (id) => { setPicked(id); try { localStorage.setItem("account-id", String(id)); } catch { /* bỏ qua */ } } };
  }, [user, picked, access.data, access.status]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
