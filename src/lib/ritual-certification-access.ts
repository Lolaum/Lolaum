import { isValidDateKey } from "@/lib/korea-date";

// One-day exception requested for Mara. Match the verified account ID, since
// display names can be changed or duplicated. Other dates keep their existing rules.
const MARA_USER_ID = "011eae3a-6527-4508-b9fa-d9d08acc01c0";
const MARA_ONLY_DATE = "2026-12-24";

export function getRitualCertificationDateError(
  userId: string,
  recordDate: string,
): string | null {
  if (!isValidDateKey(recordDate)) return "올바른 인증 날짜를 입력해주세요.";
  if (recordDate === MARA_ONLY_DATE && userId !== MARA_USER_ID) {
    return "2026년 12월 24일은 인증 제외일로, 예외 승인된 회원만 인증할 수 있습니다.";
  }
  return null;
}
