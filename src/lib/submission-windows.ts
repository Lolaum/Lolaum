import {
  addDaysToDateKey,
  formatKoreaDateKey,
  getDateKeyDayOfWeek,
  parseDateKey,
} from "@/lib/korea-date";
import { getCurrentKoreaWeekRange } from "@/lib/current-week";
import { isAllRoutinesCovered } from "@/lib/declarations";

export interface SubmissionPeriod {
  start_date: string;
  end_date: string;
  excluded_dates?: string[];
  mid_review_start_date?: string | null;
  mid_review_end_date?: string | null;
  final_review_start_date?: string | null;
  final_review_end_date?: string | null;
}

export interface SubmissionWindow {
  startDate: string | null;
  endDate: string;
}

/** Review windows use the admin settings, including dates after the ritual ends.
 * Unconfigured historical periods retain the home reminder's existing defaults.
 */
export function getSubmissionWindows(period: SubmissionPeriod) {
  let firstRoutineDate = period.start_date;
  while (
    firstRoutineDate < period.end_date &&
    [0, 6].includes(getDateKeyDayOfWeek(firstRoutineDate))
  ) {
    firstRoutineDate = addDaysToDateKey(firstRoutineDate, 1);
  }
  const firstWeekEnd = getCurrentKoreaWeekRange(firstRoutineDate).end;
  const totalDays =
    Math.floor(
      (parseDateKey(period.end_date).getTime() -
        parseDateKey(period.start_date).getTime()) /
        86_400_000,
    ) + 1;
  const midOffset = Math.max(0, Math.floor(totalDays / 2) - 1);
  return {
    // Preparing a declaration before the challenge opens is allowed.
    declaration: {
      startDate: null,
      endDate: firstWeekEnd < period.end_date ? firstWeekEnd : period.end_date,
    },
    midReview: {
      startDate:
        period.mid_review_start_date ??
        addDaysToDateKey(period.start_date, midOffset),
      endDate: period.mid_review_end_date ?? period.end_date,
    },
    finalReview: {
      startDate:
        period.final_review_start_date ?? addDaysToDateKey(period.end_date, -1),
      endDate: period.final_review_end_date ?? period.end_date,
    },
  };
}

export function isSubmittedInWindow(
  createdAt: string,
  window: SubmissionWindow,
  today: string,
): boolean {
  const timestamp = new Date(createdAt);
  if (!Number.isFinite(timestamp.getTime())) return false;
  const day = formatKoreaDateKey(timestamp);
  return (
    (!window.startDate || day >= window.startDate) &&
    day <= window.endDate &&
    day <= today
  );
}

/** Achievement screens and settlement must agree on which submissions qualify. */
export function getSubmissionCompletion(input: {
  period: SubmissionPeriod;
  registeredTypes: Set<string>;
  declarations: { routine_type: string; created_at: string }[];
  midReviews: { created_at: string }[];
  finalReviews: { created_at: string }[];
  today?: string;
}) {
  const today = input.today ?? formatKoreaDateKey();
  const windows = getSubmissionWindows(input.period);
  const declarations = input.declarations.filter((row) =>
    isSubmittedInWindow(row.created_at, windows.declaration, today),
  );
  const registered = input.registeredTypes.size > 0;
  return {
    windows,
    declaredTypes: new Set(declarations.map((row) => row.routine_type)),
    hasDeclaration:
      registered && isAllRoutinesCovered(input.registeredTypes, declarations),
    hasMidReview:
      registered &&
      input.midReviews.some((row) =>
        isSubmittedInWindow(row.created_at, windows.midReview, today),
      ),
    hasFinalReview:
      registered &&
      input.finalReviews.some((row) =>
        isSubmittedInWindow(row.created_at, windows.finalReview, today),
      ),
  };
}

export function groupSubmissionsByChallenge<T extends { challenge_id: string }>(
  rows: T[],
) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const submissions = grouped.get(row.challenge_id) ?? [];
    submissions.push(row);
    grouped.set(row.challenge_id, submissions);
  }
  return grouped;
}
