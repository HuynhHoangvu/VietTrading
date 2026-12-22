"use client";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { useDemoAction } from "@/lib/api/hooks";
import { friendly } from "@/lib/api/problem";
import { isDemoAccount, useAccount } from "@/lib/account";
import { newKey } from "@/lib/trading/idempotency";

/** Nút "Đặt lại tài khoản demo" (trước nằm trên thanh DEMO, nay đặt cạnh nút nhận tiền ảo ở Ví). */
export function ResetDemo() {
  const { account, role } = useAccount();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const m = useDemoAction("reset", account?.id ?? 0);
  if (role !== "client" || !isDemoAccount(account)) return null;
  const go = () => m.mutate({ key: newKey() }, {
    onSuccess: () => { setOpen(false); toast({ title: "Đã đặt lại tài khoản demo", description: "Lệnh và vị thế đã xoá, số dư demo được cấp lại." }); },
    onError: (e) => toast({ title: "Chưa đặt lại được", description: friendly(e).message, tone: "error" }),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><button className="inline-flex min-h-11 items-center gap-1 rounded-sm text-xs text-muted underline-offset-2 hover:text-fg hover:underline md:min-h-6"><RotateCcw className="size-3.5" aria-hidden />Đặt lại tài khoản demo</button></DialogTrigger>
      <DialogContent title="Đặt lại tài khoản demo?" description="Xoá toàn bộ lệnh và vị thế của tài khoản demo và cấp lại số dư tiền ảo ban đầu. Không ảnh hưởng tiền thật vì không có tiền thật.">
        <div className="flex justify-end gap-2">
          <DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose>
          <Button onClick={go} loading={m.isPending}>Đặt lại</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
