import {
  countRoutineDaysInDateKeyRange,
  formatKoreaDateKey,
} from "@/lib/korea-date";
import { calculatePenaltyAccounting } from "@/lib/progress-accounting";
import { calculateWeeklyRoutineProgress } from "@/lib/weekly-routine-progress";
import {
  getSubmissionCompletion,
  type SubmissionPeriod,
} from "@/lib/submission-windows";

export const DEPOSIT_AMOUNT = 15_000;
export const BONUS_SLOTS = 3;

export interface ProgressRecord {
  challenge_id: string;
  routine_type: string;
  record_date: string;
  record_data: unknown;
}

/** Challenge IDs keep historical periods separate; duplicate routine/dates count once. */
export function groupProgressRecords(records: ProgressRecord[]) {
  const byChallenge = new Map<string, Map<string, Set<string>>>();
  for (const record of records) {
    const data = record.record_data;
    if (
      data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      (data as Record<string, unknown>).progressExcluded === true
    )
      continue;
    const dates =
      byChallenge.get(record.challenge_id) ?? new Map<string, Set<string>>();
    const types = dates.get(record.record_date) ?? new Set<string>();
    types.add(record.routine_type);
    dates.set(record.record_date, types);
    byChallenge.set(record.challenge_id, dates);
  }
  return byChallenge;
}

/** Canonical settlement used by the progress screen and admin CSV/Excel.
 * Routine days retain the existing Mon–Sun pooled/makeup rule. The day is
 * `record_date` in Korea time, regardless of when the record was uploaded.
 * Today's unfinished routines are not failures until the next Korea day.
 * Declaration is due in the first routine week. Reviews must be submitted
 * within their admin-configured windows. Each missed deadline adds one failure
 * from the next Korea day; a late submission does not cancel that failure.
 * One happy chance covers the combined failures; deduction cannot exceed deposit.
 */
export function calculateDonationSettlement(input: {
  dateMap: Map<string, Set<string>>;
  registeredTypes: Set<string>;
  rangeStart: string;
  period: SubmissionPeriod;
  declarations: { routine_type: string; created_at: string }[];
  midReviews: { created_at: string }[];
  finalReviews: { created_at: string }[];
  today?: string;
}) {
  const today = input.today ?? formatKoreaDateKey();
  const periodEnd = input.period.end_date;
  const { windows, hasDeclaration, hasMidReview, hasFinalReview } =
    getSubmissionCompletion({ ...input, today });
  const rangeEnd = today < periodEnd ? today : periodEnd;
  const settlementEnd = [
    periodEnd,
    ...Object.values(windows).map((window) => window.endDate),
  ].reduce((latest, date) => (date > latest ? date : latest));
  const isFinal = today > settlementEnd;
  const registered = input.registeredTypes.size > 0;
  const totalRoutineDays = countRoutineDaysInDateKeyRange(
    input.rangeStart,
    periodEnd,
    input.period.excluded_dates,
  );
  const { completedDays, weekdayMissed } = calculateWeeklyRoutineProgress({
    ...input,
    rangeEnd,
    today,
    excludedDates: input.period.excluded_dates,
  });
  const completedBonusSlots =
    Number(hasDeclaration) + Number(hasMidReview) + Number(hasFinalReview);
  const missedBonusSlots = registered
    ? Number(!hasDeclaration && today > windows.declaration.endDate) +
      Number(!hasMidReview && today > windows.midReview.endDate) +
      Number(!hasFinalReview && today > windows.finalReview.endDate)
    : 0;
  const missedDays = weekdayMissed + missedBonusSlots;
  const accounting = calculatePenaltyAccounting(missedDays, 0);
  const penaltyAmount = Math.min(DEPOSIT_AMOUNT, accounting.penaltyAmount);

  return {
    completedDays,
    totalRoutineDays,
    totalAchieved: completedDays + completedBonusSlots,
    totalDays: totalRoutineDays + BONUS_SLOTS,
    hasDeclaration,
    hasMidReview,
    hasFinalReview,
    declarationDeadline: windows.declaration.endDate,
    midReviewStart: windows.midReview.startDate,
    midReviewDeadline: windows.midReview.endDate,
    finalReviewStart: windows.finalReview.startDate,
    finalReviewDeadline: windows.finalReview.endDate,
    weekdayMissed,
    missedBonusSlots,
    missedDays,
    happyChanceUsed: accounting.happyChanceUsed,
    depositAmount: DEPOSIT_AMOUNT,
    penaltyAmount,
    refundAmount: DEPOSIT_AMOUNT - penaltyAmount,
    isFinal,
    asOfDate: today,
  };
}
