"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useSession, type User } from "@/lib/auth/session";
import { isRole, type Role } from "@/lib/permissions";

type Acct = NonNullable<User["accounts"]>[number];
interface Ctx { role: Role | null; user: User | null; accounts: Acct[]; account: Acct | undefined; setAccountId: (id: number) => void }
const C = createContext<Ctx>({ role: null, user: null, accounts: [], account: undefined, setAccountId: () => {} });
export const useAccount = () => useContext(C);
/** Loại tài khoản (trading_accounts.mode). Thiếu `mode` thì coi là demo (an toàn: không bật nạp tiền). */
export const accountMode = (a: Acct | undefined): "demo" | "live" => (a?.mode === "live" ? "live" : "demo");
export const isDemoAccount = (a: Acct | undefined): boolean => !!a && accountMode(a) === "demo";
export const isLiveAccount = (a: Acct | undefined): boolean => !!a && accountMode(a) === "live";

export function AccountProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const [picked, setPicked] = useState<number | null>(() => { try { return Number(localStorage.getItem("account-id")) || null; } catch { return null; } });
  const value = useMemo<Ctx>(() => {
    const accounts = user?.accounts ?? [];
    const account = accounts.find((a) => a.id === picked) ?? accounts[0];
    return { role: isRole(user?.role) ? user.role : null, user, accounts, account, setAccountId: (id) => { setPicked(id); try { localStorage.setItem("account-id", String(id)); } catch { /* bỏ qua */ } } };
  }, [user, picked]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
