export const KOREA_TIME_ZONE = "Asia/Seoul";

export function formatKoreaDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: KOREA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function parseDateKey(dateKey: string): Date {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function formatDateKeyUTC(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const date = parseDateKey(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateKeyUTC(date);
}

export function getDateKeyDayOfWeek(dateKey: string): number {
  return parseDateKey(dateKey).getUTCDay();
}

/** Only used for legacy period data without an excluded_dates field. */
const LEGACY_EXCLUDED_DATES = ["2026-09-24", "2026-09-25"];

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && formatDateKeyUTC(date) === value;
}

export function getRoutineExcludedDates(period: {
  start_date: string;
  end_date: string;
  excluded_dates?: string[];
}): string[] {
  return [...new Set(period.excluded_dates ?? LEGACY_EXCLUDED_DATES)]
    .filter((date) => date >= period.start_date && date <= period.end_date)
    .sort();
}

/** Excluded days are optional makeup days, with no required certification. */
export function isExcludedRoutineDate(
  dateKey: string,
  excludedDates: readonly string[] = LEGACY_EXCLUDED_DATES,
): boolean {
  return excludedDates.includes(dateKey);
}

export function countRoutineDaysInDateKeyRange(
  startDate: string,
  endDate: string,
  excludedDates?: readonly string[],
): number {
  let count = 0;
  for (
    let current = startDate;
    current <= endDate;
    current = addDaysToDateKey(current, 1)
  ) {
    const dayOfWeek = getDateKeyDayOfWeek(current);
    if (
      dayOfWeek !== 0 &&
      dayOfWeek !== 6 &&
      !isExcludedRoutineDate(current, excludedDates)
    )
      count++;
  }
  return count;
}

export function getKoreaTodayWithinRange(endDate: string): string {
  const today = formatKoreaDateKey();
  return today < endDate ? today : endDate;
}
