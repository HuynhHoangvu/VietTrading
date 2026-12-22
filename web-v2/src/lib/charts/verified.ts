import report from "./verification.generated.json";

/** Registry chỉ báo ĐÃ KIỂM CHỨNG. Dữ liệu đọc từ verification.generated.json, do `verification.test.ts` sinh (UPDATE_VERIFICATION=1 pnpm test verification)
 *  từ kết quả đối chiếu thật; test cũng so lại từng lần chạy, nên không thể sửa tay file JSON để đổi nhãn. Quy tắc: verified = có ít nhất 2 nguồn độc lập đạt. */
export interface VerifiedSource { source: string; version: string; license: string; type: "library" | "definition"; points: number; maxDev: number; tol: number; skip: number }
export interface VerifiedEntry { verified: boolean; sources: VerifiedSource[]; conventions: { source: string; note: string; maxDev: number; skip: number }[]; note?: string }
export const VERIFICATION = report.indicators as unknown as Record<string, VerifiedEntry>;
export const VERIFIED_INDICATORS: ReadonlySet<string> = new Set(Object.entries(VERIFICATION).filter(([, e]) => e.verified).map(([k]) => k));
export const isVerified = (kind: string): boolean => VERIFIED_INDICATORS.has(kind);
