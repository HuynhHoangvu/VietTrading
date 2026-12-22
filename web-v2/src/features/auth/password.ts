/** Quy tắc mật khẩu: PHẢI khớp máy chủ (services/api/signup/router.py weak_password). Máy chủ vẫn là bên quyết định, đây chỉ để báo sớm. */
const COMMON = new Set(["1234567890", "12345678910", "0123456789", "password12", "password123", "password1234", "passw0rd123", "qwertyuiop", "qwerty12345", "qwerty123456", "abcdefghij", "abc1234567", "iloveyou12", "iloveyou123", "admin12345", "admin123456", "welcome123", "welcome1234", "letmein123", "1q2w3e4r5t", "1qaz2wsx3e", "matkhau123", "matkhau1234", "11111111111", "0000000000", "aaaaaaaaaa", "trading123", "trading1234"]);
export const MIN_LEN = 10;

export interface Rule { id: "len" | "mix" | "name" | "common"; label: string; ok: boolean }
export function passwordRules(pw: string, email = ""): Rule[] {
  const p = pw.toLowerCase(), local = email.split("@")[0]!.toLowerCase();
  return [
    { id: "len", label: `Tối thiểu ${MIN_LEN} ký tự`, ok: pw.length >= MIN_LEN },
    { id: "mix", label: "Có cả chữ và số", ok: /[A-Za-z]/.test(pw) && /\d/.test(pw) },
    { id: "name", label: "Không chứa phần tên của email", ok: !(local.length >= 4 && p.includes(local)) && p !== email.toLowerCase() },
    { id: "common", label: "Không phải mật khẩu phổ biến", ok: !COMMON.has(p) && new Set(p).size >= 4 },
  ];
}
/** 0 đến 4: số quy tắc đạt, cộng điểm cho độ dài từ 14 ký tự. Chỉ để hiển thị thanh, không dùng để cho phép hay chặn. */
export function strength(pw: string, email = ""): number {
  if (!pw) return 0;
  const ok = passwordRules(pw, email).filter((r) => r.ok).length;
  return ok < 4 ? Math.min(ok, 2) : pw.length >= 14 ? 4 : 3;
}
export const STRENGTH_LABEL = ["", "Yếu", "Yếu", "Khá", "Mạnh"] as const;
export const passwordOk = (pw: string, email = "") => passwordRules(pw, email).every((r) => r.ok);
