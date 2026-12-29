"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LoadingState } from "@/components/ui/states";
import { bootstrap, useSession } from "@/lib/auth/session";
import { homeFor, isAnyRole } from "@/lib/permissions";

export default function Home() {
  const s = useSession(), router = useRouter();
  useEffect(() => { void bootstrap(); }, []);
  useEffect(() => {
    if (s.status === "anonymous") router.replace("/login");
    if (s.status === "authenticated") router.replace(homeFor(isAnyRole(s.user?.role) ? s.user.role : null));
  }, [s, router]);
  return <main className="p-6"><LoadingState rows={2} /></main>;
}
