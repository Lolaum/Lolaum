"use server";

import { revalidatePath } from "next/cache";
import { login, signup } from "@/api/auth";
import { getAdminEmails, isAdminEmail } from "@/lib/admin-auth";
import { logAdminError } from "@/lib/admin-error-log";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEffectiveStart } from "@/lib/current-challenge";
import { declarationQuestions } from "@/lib/declarationQuestions";
import { formatKoreaDateKey, isValidDateKey } from "@/lib/korea-date";
import {
  calculateDonationSettlement,
  groupProgressRecords,
} from "@/lib/donation-settlement";
import { groupSubmissionsByChallenge } from "@/lib/submission-windows";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { getCurrentUser } from "@/lib/supabase/server";
import type { RoutineType } from "@/types/routines/declaration";
import {
  ROUTINE_TYPE_LABEL,
  type Database,
  type Json,
  type Profile,
  type RoutineTypeDB,
} from "@/types/supabase";

type ChallengePeriod = Database["public"]["Tables"]["challenge_periods"]["Row"];
type AdminDeactivatedUser =
  Database["public"]["Tables"]["admin_deactivated_users"]["Row"];
type AdminReviewQuestion =
  Database["public"]["Tables"]["admin_review_questions"]["Row"];
type AdminErrorLog = Database["public"]["Tables"]["admin_error_logs"]["Row"];
type RitualRecord = Database["public"]["Tables"]["ritual_records"]["Row"];

export interface AdminRegisteredRoutine {
  id: string;
  challengeId: string;
  periodId: string | null;
  periodLabel: string;
  routineType: RoutineTypeDB;
  routineLabel: string;
}

export interface AdminUserStatus extends Profile {
  deactivated?: AdminDeactivatedUser | null;
  routineCount: number;
  routines: AdminRegisteredRoutine[];
}

export interface AdminMorningAttendanceUser {
  userId: string;
  name: string;
  username: string;
  email: string;
  challengeId: string;
  periodId: string;
  periodLabel: string;
}

export interface AdminMorningAttendanceExclusion {
  id: string;
  userId: string;
  name: string;
  username: string;
  challengeId: string;
  recordDate: string;
  reason: string | null;
  updatedAt: string;
}

export interface AdminExportRow {
  [key: string]: string | number | boolean | null;
}

export interface AdminDonationExportRow
  extends AdminExportRow, ReturnType<typeof calculateDonationSettlement> {
  periodId: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  effectiveStart: string;
  challengeId: string;
  userId: string;
  name: string;
}

export interface AdminDeclarationExportRow extends AdminExportRow {
  periodId: string;
  name: string;
  routineLabel: string;
  routineStartTime: string;
  routineEndTime: string;
  contents: string;
  createdAt: string;
}

export interface AdminMidReviewExportRow extends AdminExportRow {
  periodId: string;
  periodLabel: string;
  userId: string;
  name: string;
  username: string;
  email: string;
  challengeId: string;
  reviewId: string;
  goodConditions: string;
  goodConditionDetails: string;
  hardConditions: string;
  hardConditionDetails: string;
  whyStarted: string;
  keepDoing: string;
  willChange: string;
  createdAt: string;
}

export interface AdminFinalReviewExportRow extends AdminExportRow {
  periodId: string;
  periodLabel: string;
  userId: string;
  name: string;
  username: string;
  email: string;
  challengeId: string;
  reviewId: string;
  results: string;
  lifeChanges: string;
  continuationChoice: string;
  adjustmentNote: string;
  feedback: string;
  createdAt: string;
}

export interface AdminDashboardData {
  adminEmail: string;
  periods: ChallengePeriod[];
  users: AdminUserStatus[];
  reviewQuestions: AdminReviewQuestion[];
  errorLogs: AdminErrorLog[];
  morningAttendanceUsers: AdminMorningAttendanceUser[];
  morningAttendanceExclusions: AdminMorningAttendanceExclusion[];
  donationExportRows: AdminDonationExportRow[];
  declarationExportRows: AdminDeclarationExportRow[];
  midReviewExportRows: AdminMidReviewExportRow[];
  finalReviewExportRows: AdminFinalReviewExportRow[];
  unsupportedTables: string[];
}

function isMissingRelationError(
  error: { message?: string; code?: string } | null,
) {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    /does not exist|schema cache|Could not find the table|relation .* does not exist/i.test(
      error.message ?? "",
    )
  );
}

function getRecordDataObject(recordData: unknown): Record<string, unknown> {
  return recordData &&
    typeof recordData === "object" &&
    !Array.isArray(recordData)
    ? (recordData as Record<string, unknown>)
    : {};
}

function isExcludedFromProgress(recordData: unknown): boolean {
  return getRecordDataObject(recordData).progressExcluded === true;
}

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user?.email) {
    return { user: null, error: "관리자 로그인이 필요합니다." };
  }

  const adminEmails = getAdminEmails();
  if (adminEmails.length === 0) {
    return {
      user: null,
      error:
        "관리자 이메일 목록이 설정되지 않았습니다. LOLAUM_ADMIN_EMAILS 또는 ADMIN_EMAILS를 설정해주세요.",
    };
  }

  if (!isAdminEmail(user.email)) {
    return { user: null, error: "관리자 권한이 없습니다." };
  }

  return { user, error: null };
}

export async function adminLogin(input: { email: string; password: string }) {
  const result = await login(input);
  if (result.error) return result;

  if (!isAdminEmail(input.email)) {
    return {
      error: "로그인은 되었지만 관리자 이메일로 등록되어 있지 않습니다.",
    };
  }

  revalidatePath("/admin");
  return { success: true };
}

export async function adminSignup(input: {
  username: string;
  email: string;
  password: string;
  inviteCode: string;
}) {
  const expectedCode = process.env.LOLAUM_ADMIN_INVITE_CODE;
  if (!expectedCode) {
    return { error: "관리자 가입 코드가 설정되지 않았습니다." };
  }
  if (input.inviteCode !== expectedCode) {
    return { error: "관리자 가입 코드가 올바르지 않습니다." };
  }

  if (!isAdminEmail(input.email)) {
    return { error: "관리자 이메일 허용 목록에 없는 계정입니다." };
  }

  const result = await signup({
    name: input.username.trim(),
    username: input.username.trim(),
    email: input.email.trim(),
    password: input.password,
  });

  if (result.error) return result;
  return { success: true };
}

export async function getAdminDashboardData(): Promise<{
  data?: AdminDashboardData;
  error?: string;
}> {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };

  const admin = createAdminClient();
  const unsupportedTables: string[] = [];

  const [
    periodsRes,
    profilesRes,
    registrationsRes,
    challengesRes,
    recordsRes,
    midReviewsRes,
    finalReviewsRes,
    declarationsRes,
  ] = await Promise.all([
    fetchAllRows(
      admin
        .from("challenge_periods")
        .select("*")
        .order("start_date", { ascending: false })
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("challenge_registrations")
        .select(
          "id, user_id, challenge_id, routine_type, routine_start_time, routine_end_time",
        )
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("challenges")
        .select("id, user_id, period_id, created_at, reset_at")
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("ritual_records")
        .select(
          "id, user_id, challenge_id, routine_type, record_date, record_data, updated_at",
        )
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("mid_reviews")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("final_reviews")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id"),
    ),
    fetchAllRows(
      admin
        .from("declarations")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false }),
    ),
  ]);

  if (periodsRes.error) {
    await logAdminError("admin.periods.fetch", periodsRes.error.message);
    return { error: periodsRes.error.message };
  }
  if (profilesRes.error) {
    await logAdminError("admin.profiles.fetch", profilesRes.error.message);
    return { error: profilesRes.error.message };
  }
  if (registrationsRes.error) {
    await logAdminError(
      "admin.registrations.fetch",
      registrationsRes.error.message,
    );
    return { error: registrationsRes.error.message };
  }
  if (challengesRes.error) {
    await logAdminError("admin.challenges.fetch", challengesRes.error.message);
    return { error: challengesRes.error.message };
  }
  if (recordsRes.error) {
    await logAdminError("admin.records.fetch", recordsRes.error.message);
    return { error: recordsRes.error.message };
  }
  if (midReviewsRes.error) {
    await logAdminError("admin.mid-reviews.fetch", midReviewsRes.error.message);
    return { error: midReviewsRes.error.message };
  }
  if (finalReviewsRes.error) {
    await logAdminError(
      "admin.final-reviews.fetch",
      finalReviewsRes.error.message,
    );
    return { error: finalReviewsRes.error.message };
  }
  if (declarationsRes.error) {
    await logAdminError(
      "admin.declarations.fetch",
      declarationsRes.error.message,
    );
    return { error: declarationsRes.error.message };
  }

  const [deactivatedRes, questionsRes, logsRes] = await Promise.all([
    admin
      .from("admin_deactivated_users")
      .select("*")
      .is("reactivated_at", null)
      .order("deactivated_at", { ascending: false }),
    admin
      .from("admin_review_questions")
      .select("*")
      .order("review_type", { ascending: true }),
    admin
      .from("admin_error_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const deactivatedUsers = deactivatedRes.error
    ? []
    : (deactivatedRes.data ?? []);
  const reviewQuestions = questionsRes.error ? [] : (questionsRes.data ?? []);
  const errorLogs = logsRes.error ? [] : (logsRes.data ?? []);

  if (isMissingRelationError(deactivatedRes.error))
    unsupportedTables.push("admin_deactivated_users");
  if (isMissingRelationError(questionsRes.error))
    unsupportedTables.push("admin_review_questions");
  if (isMissingRelationError(logsRes.error))
    unsupportedTables.push("admin_error_logs");

  if (deactivatedRes.error && !isMissingRelationError(deactivatedRes.error)) {
    await logAdminError(
      "admin.deactivated.fetch",
      deactivatedRes.error.message,
    );
  }
  if (questionsRes.error && !isMissingRelationError(questionsRes.error)) {
    await logAdminError("admin.questions.fetch", questionsRes.error.message);
  }
  if (logsRes.error && !isMissingRelationError(logsRes.error)) {
    unsupportedTables.push("admin_error_logs");
  }

  const profileById = new Map(
    (profilesRes.data ?? []).map((profile) => [profile.id, profile]),
  );
  const periods = periodsRes.data ?? [];
  const periodById = new Map(periods.map((period) => [period.id, period]));
  const periodLabel = (periodId: string) => {
    const period = periodById.get(periodId);
    if (!period) return periodId;
    return period.label || `${period.start_date} ~ ${period.end_date}`;
  };
  const challengeById = new Map(
    (challengesRes.data ?? []).map((challenge) => [challenge.id, challenge]),
  );
  const deactivatedByUser = new Map(
    deactivatedUsers.map((row) => [row.user_id, row]),
  );
  const routinesByUser = new Map<string, AdminRegisteredRoutine[]>();
  for (const row of registrationsRes.data ?? []) {
    const challenge = challengeById.get(row.challenge_id);
    const periodId = challenge?.period_id ?? null;
    const routineType = row.routine_type as RoutineTypeDB;
    const list = routinesByUser.get(row.user_id) ?? [];
    list.push({
      id: row.id,
      challengeId: row.challenge_id,
      periodId,
      periodLabel: periodId ? periodLabel(periodId) : "기간 없음",
      routineType,
      routineLabel: ROUTINE_TYPE_LABEL[routineType],
    });
    routinesByUser.set(row.user_id, list);
  }

  const users = (profilesRes.data ?? []).map((profile) => {
    const routines = routinesByUser.get(profile.id) ?? [];
    return {
      ...profile,
      deactivated: deactivatedByUser.get(profile.id) ?? null,
      routineCount: routines.length,
      routines,
    };
  });
  const activePeriod = periods.find((period) => period.is_active);
  const morningAttendanceUsers: AdminMorningAttendanceUser[] = activePeriod
    ? (registrationsRes.data ?? [])
        .map((registration) => {
          if (registration.routine_type !== "morning") return null;
          const challenge = challengeById.get(registration.challenge_id);
          if (!challenge || challenge.period_id !== activePeriod.id)
            return null;
          const profile = profileById.get(registration.user_id);
          if (!profile) return null;

          return {
            userId: registration.user_id,
            name: profile.name,
            username: profile.username,
            email: profile.email,
            challengeId: registration.challenge_id,
            periodId: activePeriod.id,
            periodLabel: periodLabel(activePeriod.id),
          };
        })
        .filter((row): row is AdminMorningAttendanceUser => row !== null)
        .sort((a, b) => a.name.localeCompare(b.name, "ko"))
    : [];
  const morningAttendanceExclusions: AdminMorningAttendanceExclusion[] = (
    recordsRes.data ?? []
  )
    .map((record) => {
      if (record.routine_type !== "morning") return null;
      if (!isExcludedFromProgress(record.record_data)) return null;
      const challenge = challengeById.get(record.challenge_id);
      if (!challenge || challenge.period_id !== activePeriod?.id) return null;
      const profile = profileById.get(record.user_id);
      const recordData = getRecordDataObject(record.record_data);

      return {
        id: record.id,
        userId: record.user_id,
        name: profile?.name ?? "",
        username: profile?.username ?? "",
        challengeId: record.challenge_id,
        recordDate: record.record_date,
        reason:
          typeof recordData.progressExcludedReason === "string"
            ? recordData.progressExcludedReason
            : null,
        updatedAt: record.updated_at,
      };
    })
    .filter((row): row is AdminMorningAttendanceExclusion => row !== null)
    .sort((a, b) => b.recordDate.localeCompare(a.recordDate));

  const challengesByPeriod = new Map<string, typeof challengesRes.data>();
  for (const challenge of challengesRes.data ?? []) {
    const list = challengesByPeriod.get(challenge.period_id) ?? [];
    list.push(challenge);
    challengesByPeriod.set(challenge.period_id, list);
  }

  const userRegisteredTypesByChallenge = new Map<string, Set<string>>();
  for (const registration of registrationsRes.data ?? []) {
    const challenge = challengeById.get(registration.challenge_id);
    if (!challenge?.user_id) continue;

    const challengeTypes =
      userRegisteredTypesByChallenge.get(registration.challenge_id) ??
      new Set<string>();
    challengeTypes.add(registration.routine_type);
    userRegisteredTypesByChallenge.set(
      registration.challenge_id,
      challengeTypes,
    );
  }

  const recordTypesByChallenge = groupProgressRecords(recordsRes.data ?? []);
  const declarationsByChallenge = groupSubmissionsByChallenge(
    declarationsRes.data ?? [],
  );
  const midReviewsByChallenge = groupSubmissionsByChallenge(
    midReviewsRes.data ?? [],
  );
  const finalReviewsByChallenge = groupSubmissionsByChallenge(
    finalReviewsRes.data ?? [],
  );
  const today = formatKoreaDateKey();

  const donationExportRows: AdminDonationExportRow[] = [];
  for (const period of periods) {
    const periodChallenges = challengesByPeriod.get(period.id) ?? [];
    for (const challenge of periodChallenges) {
      if (!challenge.user_id) continue;
      const profile = profileById.get(challenge.user_id);
      const registeredTypes =
        userRegisteredTypesByChallenge.get(challenge.id) ?? new Set<string>();
      if (registeredTypes.size === 0) continue;
      const effectiveStart = getEffectiveStart(
        period.start_date,
        challenge.reset_at,
      );
      const settlement = calculateDonationSettlement({
        dateMap: recordTypesByChallenge.get(challenge.id) ?? new Map(),
        registeredTypes,
        rangeStart: effectiveStart,
        period,
        declarations: declarationsByChallenge.get(challenge.id) ?? [],
        midReviews: midReviewsByChallenge.get(challenge.id) ?? [],
        finalReviews: finalReviewsByChallenge.get(challenge.id) ?? [],
        today,
      });
      donationExportRows.push({
        ...settlement,
        name: profile?.name ?? "",
        periodId: period.id,
        periodLabel: periodLabel(period.id),
        periodStart: period.start_date,
        periodEnd: period.end_date,
        effectiveStart,
        challengeId: challenge.id,
        userId: challenge.user_id,
      });
    }
  }

  const registrationByRoutine = new Map(
    (registrationsRes.data ?? []).map((registration) => [
      `${registration.challenge_id}:${registration.user_id}:${registration.routine_type}`,
      registration,
    ]),
  );
  const declarationExportRows: AdminDeclarationExportRow[] = (
    declarationsRes.data ?? []
  ).flatMap((declaration) => {
    const challenge = challengeById.get(declaration.challenge_id);
    if (!challenge) return [];
    const profile = profileById.get(declaration.user_id);
    const registration = registrationByRoutine.get(
      `${declaration.challenge_id}:${declaration.user_id}:${declaration.routine_type}`,
    );
    const routineLabel = ROUTINE_TYPE_LABEL[declaration.routine_type];
    const questions = declarationQuestions[routineLabel as RoutineType] ?? [];
    const answers = Array.isArray(declaration.answers)
      ? declaration.answers
      : [];
    const certMethodIndex = answers.findIndex(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        item.questionId === "cert_method",
    );
    const contents = answers
      .slice(0, certMethodIndex === -1 ? answers.length : certMethodIndex)
      .flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        if (
          typeof item.questionId !== "string" ||
          typeof item.answer !== "string"
        )
          return [];
        const label = questions.find(
          (question) => question.id === item.questionId,
        )?.label;
        return [`${label ?? item.questionId}\n${item.answer}`];
      })
      .join("\n\n");
    return [
      {
        periodId: challenge.period_id,
        name: profile?.name ?? "",
        routineLabel,
        routineStartTime: registration?.routine_start_time?.slice(0, 5) ?? "",
        routineEndTime: registration?.routine_end_time?.slice(0, 5) ?? "",
        contents,
        createdAt: declaration.created_at,
      },
    ];
  });

  const midReviewExportRows: AdminMidReviewExportRow[] = (
    midReviewsRes.data ?? []
  )
    .map((review) => {
      const challenge = challengeById.get(review.challenge_id);
      if (
        !challenge ||
        !userRegisteredTypesByChallenge.has(review.challenge_id)
      )
        return null;
      const profile = profileById.get(review.user_id);
      const periodId = challenge.period_id;
      return {
        periodId,
        periodLabel: periodLabel(periodId),
        userId: review.user_id,
        name: profile?.name ?? "",
        username: profile?.username ?? "",
        email: profile?.email ?? "",
        challengeId: review.challenge_id,
        reviewId: review.id,
        goodConditions: review.good_conditions.join(", "),
        goodConditionDetails: JSON.stringify(
          review.good_condition_details ?? {},
        ),
        hardConditions: review.hard_conditions.join(", "),
        hardConditionDetails: JSON.stringify(
          review.hard_condition_details ?? {},
        ),
        whyStarted: review.why_started,
        keepDoing: review.keep_doing,
        willChange: review.will_change,
        createdAt: review.created_at,
      };
    })
    .filter((row): row is AdminMidReviewExportRow => row !== null);

  const finalReviewExportRows: AdminFinalReviewExportRow[] = (
    finalReviewsRes.data ?? []
  )
    .map((review) => {
      const challenge = challengeById.get(review.challenge_id);
      if (
        !challenge ||
        !userRegisteredTypesByChallenge.has(review.challenge_id)
      )
        return null;
      const profile = profileById.get(review.user_id);
      const periodId = challenge.period_id;
      return {
        periodId,
        periodLabel: periodLabel(periodId),
        userId: review.user_id,
        name: profile?.name ?? "",
        username: profile?.username ?? "",
        email: profile?.email ?? "",
        challengeId: review.challenge_id,
        reviewId: review.id,
        results: review.results,
        lifeChanges: review.life_changes,
        continuationChoice:
          review.continuation_choice === "keep"
            ? "유지하고 싶다"
            : review.continuation_choice === "adjust"
              ? "조정이 필요하다"
              : review.adjustment_note || "기타",
        adjustmentNote: review.adjustment_note,
        feedback: review.feedback,
        createdAt: review.created_at,
      };
    })
    .filter((row): row is AdminFinalReviewExportRow => row !== null);

  return {
    data: {
      adminEmail: user.email ?? "",
      periods,
      users,
      reviewQuestions,
      errorLogs,
      morningAttendanceUsers,
      morningAttendanceExclusions,
      donationExportRows,
      declarationExportRows,
      midReviewExportRows,
      finalReviewExportRows,
      unsupportedTables,
    },
  };
}

export async function upsertChallengePeriod(input: {
  id?: string;
  label: string;
  startDate: string;
  endDate: string;
  excludedDates?: string[];
  midReviewStartDate?: string;
  midReviewEndDate?: string;
  finalReviewStartDate?: string;
  finalReviewEndDate?: string;
  isActive: boolean;
}) {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };
  if (!input.startDate || !input.endDate)
    return { error: "기간을 입력해주세요." };
  if (!isValidDateKey(input.startDate) || !isValidDateKey(input.endDate))
    return { error: "올바른 시작일과 종료일을 입력해주세요." };
  if (input.startDate > input.endDate)
    return { error: "시작일은 종료일보다 빠르거나 같아야 합니다." };
  if (
    input.excludedDates !== undefined &&
    (!Array.isArray(input.excludedDates) ||
      input.excludedDates.some((date) => !isValidDateKey(date)))
  ) {
    return { error: "인증 제외 날짜를 올바른 날짜 형식으로 입력해주세요." };
  }
  const excludedDates =
    input.excludedDates === undefined
      ? undefined
      : [...new Set(input.excludedDates)].sort();
  if (
    excludedDates?.some(
      (date) => date < input.startDate || date > input.endDate,
    )
  ) {
    return {
      error: "인증 제외 날짜는 리추얼 시작일과 종료일 사이여야 합니다.",
    };
  }
  if (Boolean(input.midReviewStartDate) !== Boolean(input.midReviewEndDate)) {
    return { error: "중간회고 노출 시작일과 종료일을 모두 입력해주세요." };
  }
  if (
    input.midReviewStartDate &&
    input.midReviewEndDate &&
    input.midReviewStartDate > input.midReviewEndDate
  ) {
    return {
      error: "중간회고 노출 시작일은 종료일보다 빠르거나 같아야 합니다.",
    };
  }
  if (
    Boolean(input.finalReviewStartDate) !== Boolean(input.finalReviewEndDate)
  ) {
    return { error: "최종회고 노출 시작일과 종료일을 모두 입력해주세요." };
  }
  if (
    input.finalReviewStartDate &&
    input.finalReviewEndDate &&
    input.finalReviewStartDate > input.finalReviewEndDate
  ) {
    return {
      error: "최종회고 노출 시작일은 종료일보다 빠르거나 같아야 합니다.",
    };
  }

  const admin = createAdminClient();
  // Check migration readiness before changing the currently active period.
  if (excludedDates !== undefined) {
    const schema = await admin
      .from("challenge_periods")
      .select("excluded_dates")
      .limit(0);
    if (schema.error) {
      if (schema.error.code === "42703" || schema.error.code === "PGRST204") {
        return {
          error:
            "인증 제외 날짜 저장을 위한 데이터베이스 업데이트가 필요합니다.",
        };
      }
      return { error: schema.error.message };
    }
  }
  if (input.isActive) {
    const inactive = await admin
      .from("challenge_periods")
      .update({ is_active: false })
      .eq("is_active", true);
    if (inactive.error) return { error: inactive.error.message };
  }

  const basePayload = {
    label: input.label.trim() || null,
    start_date: input.startDate,
    end_date: input.endDate,
    is_active: input.isActive,
    ...(excludedDates !== undefined ? { excluded_dates: excludedDates } : {}),
  };
  const reviewWindowPayload = {
    mid_review_start_date: input.midReviewStartDate || null,
    mid_review_end_date: input.midReviewEndDate || null,
    final_review_start_date: input.finalReviewStartDate || null,
    final_review_end_date: input.finalReviewEndDate || null,
  };
  const payload = { ...basePayload, ...reviewWindowPayload };

  const result = input.id
    ? await admin.from("challenge_periods").update(payload).eq("id", input.id)
    : await admin.from("challenge_periods").insert(payload);

  if (result.error) {
    await logAdminError("admin.period.upsert", result.error.message, payload);
    return { error: result.error.message };
  }

  revalidatePath("/admin");
  revalidatePath("/home");
  revalidatePath("/ritual");
  revalidatePath("/progress");
  revalidatePath("/recap/2026");
  return { success: true };
}

export async function setUserDeactivated(input: {
  userId: string;
  reason: string;
  deactivated: boolean;
}) {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };

  const admin = createAdminClient();
  if (input.deactivated) {
    const result = await admin.from("admin_deactivated_users").insert({
      user_id: input.userId,
      reason: input.reason.trim() || null,
      deactivated_by: user.id,
    });
    if (result.error) {
      await logAdminError("admin.user.deactivate", result.error.message, {
        userId: input.userId,
      });
      return { error: result.error.message };
    }
  } else {
    const result = await admin
      .from("admin_deactivated_users")
      .update({ reactivated_at: new Date().toISOString() })
      .eq("user_id", input.userId)
      .is("reactivated_at", null);
    if (result.error) {
      await logAdminError("admin.user.reactivate", result.error.message, {
        userId: input.userId,
      });
      return { error: result.error.message };
    }
  }

  revalidatePath("/admin");
  return { success: true };
}

export async function updateMorningMeetUrl(input: {
  periodId: string;
  morningMeetUrl: string;
}): Promise<{ success?: boolean; morningMeetUrl?: string; error?: string }> {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };

  const value = input.morningMeetUrl.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { error: "올바른 Google Meet 링크를 입력해주세요." };
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== "meet.google.com" ||
    url.pathname === "/"
  ) {
    return {
      error: "https://meet.google.com/으로 시작하는 링크를 입력해주세요.",
    };
  }

  const morningMeetUrl = url.toString();
  const admin = createAdminClient();
  const result = await admin
    .from("challenge_periods")
    .update({ morning_meet_url: morningMeetUrl })
    .eq("id", input.periodId)
    .eq("is_active", true)
    .select("id")
    .maybeSingle();

  if (result.error) {
    await logAdminError("admin.morning-meet-url.update", result.error.message, {
      periodId: input.periodId,
    });
    return { error: result.error.message };
  }
  if (!result.data) {
    return { error: "활성 리추얼 기간을 찾을 수 없습니다." };
  }

  revalidatePath("/admin");
  revalidatePath("/home/morning");
  return { success: true, morningMeetUrl };
}

export async function deleteRegisteredRoutine(input: {
  registrationId: string;
}): Promise<{ success?: boolean; error?: string }> {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };

  const admin = createAdminClient();
  const { data: registration, error: fetchError } = await admin
    .from("challenge_registrations")
    .select("id, user_id, challenge_id, routine_type")
    .eq("id", input.registrationId)
    .maybeSingle();

  if (fetchError) {
    await logAdminError("admin.routine.delete.fetch", fetchError.message, {
      registrationId: input.registrationId,
    });
    return { error: fetchError.message };
  }
  if (!registration) return { error: "삭제할 리추얼 신청을 찾을 수 없습니다." };

  const { error: deleteError } = await admin
    .from("challenge_registrations")
    .delete()
    .eq("id", input.registrationId);

  if (deleteError) {
    await logAdminError("admin.routine.delete", deleteError.message, {
      registrationId: input.registrationId,
    });
    return { error: deleteError.message };
  }

  const { error: declarationError } = await admin
    .from("declarations")
    .delete()
    .eq("user_id", registration.user_id)
    .eq("challenge_id", registration.challenge_id)
    .eq("routine_type", registration.routine_type);

  if (declarationError) {
    await logAdminError(
      "admin.routine.delete.declaration",
      declarationError.message,
      {
        registrationId: input.registrationId,
      },
    );
    return { error: declarationError.message };
  }

  revalidatePath("/admin");
  revalidatePath("/");
  revalidatePath("/ritual");
  return { success: true };
}

async function recomputeDailyCompletionWithProgressExclusions(input: {
  admin: ReturnType<typeof createAdminClient>;
  userId: string;
  challengeId: string;
  recordDate: string;
}) {
  const [registrationsRes, recordsRes] = await Promise.all([
    input.admin
      .from("challenge_registrations")
      .select("routine_type")
      .eq("user_id", input.userId)
      .eq("challenge_id", input.challengeId),
    input.admin
      .from("ritual_records")
      .select("routine_type, record_data")
      .eq("user_id", input.userId)
      .eq("challenge_id", input.challengeId)
      .eq("record_date", input.recordDate),
  ]);

  if (registrationsRes.error) return { error: registrationsRes.error.message };
  if (recordsRes.error) return { error: recordsRes.error.message };

  const registeredTypes = new Set(
    (registrationsRes.data ?? []).map(
      (row: { routine_type: RoutineTypeDB }) => row.routine_type,
    ),
  );
  const completedTypes = new Set(
    (recordsRes.data ?? [])
      .filter((row: { record_data: unknown }) => {
        return !isExcludedFromProgress(row.record_data);
      })
      .map((row: { routine_type: RoutineTypeDB }) => row.routine_type),
  );
  const totalRegistered = registeredTypes.size;
  const totalCompleted = Array.from(registeredTypes).filter((routineType) =>
    completedTypes.has(routineType),
  ).length;

  if (totalRegistered === 0) return {};

  const result = await input.admin.from("daily_completions").upsert(
    {
      user_id: input.userId,
      challenge_id: input.challengeId,
      completion_date: input.recordDate,
      total_registered: totalRegistered,
      total_completed: totalCompleted,
      is_happy_chance: totalCompleted < totalRegistered,
      has_penalty: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,challenge_id,completion_date" },
  );

  if (result.error) return { error: result.error.message };
  return {};
}

export async function setMorningAttendanceExcluded(input: {
  userId: string;
  challengeId: string;
  recordDate: string;
  excluded: boolean;
  reason?: string;
}): Promise<{ success?: boolean; error?: string }> {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };
  if (!input.userId || !input.challengeId || !input.recordDate) {
    return { error: "사용자와 날짜를 선택해주세요." };
  }

  const admin = createAdminClient();
  const { data: registration, error: registrationError } = await admin
    .from("challenge_registrations")
    .select("id")
    .eq("user_id", input.userId)
    .eq("challenge_id", input.challengeId)
    .eq("routine_type", "morning")
    .maybeSingle();

  if (registrationError) {
    await logAdminError(
      "admin.morning-attendance.registration.fetch",
      registrationError.message,
      input,
    );
    return { error: registrationError.message };
  }
  if (!registration) {
    return {
      error: "선택한 사용자는 해당 기간에 모닝리추얼을 신청하지 않았습니다.",
    };
  }

  const { data: records, error: recordsError } = await admin
    .from("ritual_records")
    .select("*")
    .eq("user_id", input.userId)
    .eq("challenge_id", input.challengeId)
    .eq("routine_type", "morning")
    .eq("record_date", input.recordDate);

  if (recordsError) {
    await logAdminError(
      "admin.morning-attendance.records.fetch",
      recordsError.message,
      input,
    );
    return { error: recordsError.message };
  }
  if (!records?.length) {
    return { error: "선택한 날짜의 모닝리추얼 기록이 없습니다." };
  }

  const updates = (records as RitualRecord[]).map((record) => {
    const recordData = getRecordDataObject(record.record_data);
    const nextRecordData = { ...recordData };
    if (input.excluded) {
      nextRecordData.progressExcluded = true;
      nextRecordData.progressExcludedReason =
        input.reason?.trim() || "admin_morning_attendance_exclusion";
    } else {
      delete nextRecordData.progressExcluded;
      delete nextRecordData.progressExcludedReason;
    }

    return admin
      .from("ritual_records")
      .update({
        record_data: nextRecordData as Json,
        updated_at: new Date().toISOString(),
      })
      .eq("id", record.id);
  });

  const updateResults = await Promise.all(updates);
  const failedUpdate = updateResults.find((result) => result.error);
  if (failedUpdate?.error) {
    await logAdminError(
      "admin.morning-attendance.records.update",
      failedUpdate.error.message,
      input,
    );
    return { error: failedUpdate.error.message };
  }

  const recompute = await recomputeDailyCompletionWithProgressExclusions({
    admin,
    userId: input.userId,
    challengeId: input.challengeId,
    recordDate: input.recordDate,
  });
  if (recompute.error) {
    await logAdminError(
      "admin.morning-attendance.daily.recompute",
      recompute.error,
      input,
    );
    return { error: recompute.error };
  }

  revalidatePath("/admin");
  revalidatePath("/progress");
  revalidatePath("/ritual");
  revalidatePath("/home");
  return { success: true };
}

export async function upsertReviewQuestion(input: {
  reviewType: "mid" | "final";
  questionKey: string;
  label: string;
  helperText: string;
  isActive: boolean;
}) {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };
  if (!input.questionKey.trim() || !input.label.trim()) {
    return { error: "질문 키와 라벨을 입력해주세요." };
  }

  const payload = {
    review_type: input.reviewType,
    question_key: input.questionKey.trim(),
    label: input.label.trim(),
    helper_text: input.helperText.trim() || null,
    is_active: input.isActive,
    updated_at: new Date().toISOString(),
  };

  const admin = createAdminClient();
  const result = await admin
    .from("admin_review_questions")
    .upsert(payload, { onConflict: "review_type,question_key" });

  if (result.error) {
    await logAdminError(
      "admin.review-question.upsert",
      result.error.message,
      payload,
    );
    return { error: result.error.message };
  }

  revalidatePath("/admin");
  return { success: true };
}

export async function resolveErrorLog(id: string) {
  const { user, error } = await requireAdmin();
  if (!user) return { error: error ?? "관리자 권한이 없습니다." };

  const admin = createAdminClient();
  const result = await admin
    .from("admin_error_logs")
    .update({ resolved_at: new Date().toISOString() })
    .eq("id", id);
  if (result.error) return { error: result.error.message };

  revalidatePath("/admin");
  return { success: true };
}

export async function isUserDeactivatedForRitual(userId: string): Promise<{
  deactivated: boolean;
  error?: string;
}> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("admin_deactivated_users")
      .select("id")
      .eq("user_id", userId)
      .is("reactivated_at", null)
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingRelationError(error)) return { deactivated: false };
      await logAdminError("ritual.deactivation-check", error.message, {
        userId,
      });
      return { deactivated: false, error: error.message };
    }

    return { deactivated: Boolean(data) };
  } catch (e) {
    const message =
      e instanceof Error ? e.message : "Unknown deactivation check error";
    await logAdminError("ritual.deactivation-check", message, { userId });
    return { deactivated: false, error: message };
  }
}
