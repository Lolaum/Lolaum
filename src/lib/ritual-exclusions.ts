import { addDaysToDateKey, isValidDateKey } from "@/lib/korea-date";

export interface ExcludedDateRange {
  startDate: string;
  endDate: string;
}

/** Expand an inclusive range into the dates used by certification accounting. */
export function expandExcludedDateRange(
  range: ExcludedDateRange,
  period: ExcludedDateRange,
): { dates: string[]; error?: string } {
  if (!range.startDate && !range.endDate) return { dates: [] };
  if (!range.startDate || !range.endDate) {
    return {
      dates: [],
      error: "인증 제외 시작일과 종료일을 모두 선택해주세요.",
    };
  }
  if (!isValidDateKey(range.startDate) || !isValidDateKey(range.endDate)) {
    return {
      dates: [],
      error: "올바른 인증 제외 시작일과 종료일을 선택해주세요.",
    };
  }
  if (range.startDate > range.endDate) {
    return {
      dates: [],
      error: "인증 제외 시작일은 종료일보다 빠르거나 같아야 합니다.",
    };
  }
  if (
    !isValidDateKey(period.startDate) ||
    !isValidDateKey(period.endDate) ||
    range.startDate < period.startDate ||
    range.endDate > period.endDate
  ) {
    return {
      dates: [],
      error: "인증 제외 기간은 리추얼 시작일과 종료일 사이여야 합니다.",
    };
  }

  const dates: string[] = [];
  for (
    let date = range.startDate;
    date <= range.endDate;
    date = addDaysToDateKey(date, 1)
  ) {
    dates.push(date);
  }
  return { dates };
}

/** Display saved dates as non-overlapping, consecutive ranges. */
export function groupExcludedDates(
  dates: readonly string[],
): ExcludedDateRange[] {
  const ranges: ExcludedDateRange[] = [];
  for (const date of [...new Set(dates)].sort()) {
    const previous = ranges[ranges.length - 1];
    if (previous && addDaysToDateKey(previous.endDate, 1) === date) {
      previous.endDate = date;
    } else {
      ranges.push({ startDate: date, endDate: date });
    }
  }
  return ranges;
}
