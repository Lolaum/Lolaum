"use server";

import { logAdminError } from "@/lib/admin-error-log";
import { getCurrentUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getActivePeriod, getEffectiveStart } from "@/lib/current-challenge";
import { groupSubmissionsByChallenge } from "@/lib/submission-windows";
import {
  BONUS_SLOTS,
  calculateDonationSettlement,
  groupProgressRecords,
} from "@/lib/donation-settlement";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import {
  getEngagementPointSummariesByUser,
  type EngagementPointHistoryEntry,
} from "@/lib/engagement-points";
import {
  countRoutineDaysInDateKeyRange,
  getKoreaTodayWithinRange,
  formatKoreaDateKey,
} from "@/lib/korea-date";

export interface ChallengerProgress extends ReturnType<
  typeof calculateDonationSettlement
> {
  userId: string;
  name: string;
  avatarUrl: string | null;
  emoji: string | null;
  points: number;
  completedDays: number; // 인증 완료 횟수
  totalAchieved: number; // 달성 합계
  totalDays: number; // 유저별 만점 (평일 목표 + 선언/중간회고/최종회고 각 1회)
  penaltyAmount: number; // 기부금 (원)
  happyChanceUsed: boolean; // 인증·선언·회고 실패 전체에서 1회 면제
  hasDeclaration: boolean;
  hasMidReview: boolean;
  hasFinalReview: boolean;
  effectiveStart: string;
  registeredRoutineCount: number;
  dailyCompletedRoutineCounts: Record<string, number>;
}

export interface ProgressPageData {
  periodId: string;
  periodLabel: string;
  periods: {
    id: string;
    label: string | null;
    start_date: string;
    end_date: string;
  }[];
  me: ChallengerProgress | null;
  challengers: ChallengerProgress[];
  pointMembers: ChallengerProgress[];
  pointHistoryByUser: Record<string, EngagementPointHistoryEntry[]>;
  totalDays: number; // 활성 기간 평일 수 + 3 보너스
  periodStart: string;
  periodEnd: string;
  today: string;
}

/** Progress and historical settlement share the same calculator as admin exports. */
export async function getProgressPageData(periodId?: string): Promise<{
  data?: ProgressPageData;
  error?: string;
}> {
  let currentUserId: string | null = null;

  try {
    const user = await getCurrentUser();
    if (!user) return { error: "인증이 필요합니다." };
    currentUserId = user.id;

    // 진행표는 모든 챌린저의 데이터를 보여주므로 admin 클라이언트 사용
    const admin = createAdminClient();

    const periodsRes = await fetchAllRows(
      admin
        .from("challenge_periods")
        .select(
          "id, label, start_date, end_date, excluded_dates, mid_review_start_date, mid_review_end_date, final_review_start_date, final_review_end_date",
        )
        .order("start_date", { ascending: false })
        .order("id"),
    );
    if (periodsRes.error) return { error: periodsRes.error.message };
    const periods = periodsRes.data ?? [];
    const today = formatKoreaDateKey();
    const { period: selectedPeriod, error: periodError } = periodId
      ? {
          period: periods.find((item) => item.id === periodId),
          error: "선택한 리추얼 기간을 찾을 수 없습니다.",
        }
      : await getActivePeriod();
    // Keep historical settlement reachable between active challenge periods.
    const period =
      selectedPeriod ??
      (!periodId && periodError === "활성 챌린지 기간이 없습니다."
        ? (periods.find((item) => item.start_date <= today) ?? periods[0])
        : null);
    if (!period) {
      return { error: periodError ?? "활성 챌린지 기간이 없습니다." };
    }
    const periodMetadata = {
      periodId: period.id,
      periodLabel: period.label || `${period.start_date} ~ ${period.end_date}`,
      periods,
    };

    const periodTotalRoutineDays = countRoutineDaysInDateKeyRange(
      period.start_date,
      period.end_date,
      period.excluded_dates,
    );
    const periodTotalDaysWithBonus = periodTotalRoutineDays + BONUS_SLOTS;

    // 1. 활성 기간의 모든 챌린지 + 프로필
    const { data: challenges, error: cError } = await fetchAllRows(
      admin
        .from("challenges")
        .select(
          "id, user_id, reset_at, profiles!inner(id, name, avatar_url, emoji)",
        )
        .eq("period_id", period.id)
        .order("id"),
    );

    if (cError) {
      await logAdminError("api.progress.challenges.fetch", cError.message, {
        periodId: period.id,
        userId: user.id,
      });
      return { error: cError.message };
    }
    if (!challenges || challenges.length === 0) {
      return {
        data: {
          ...periodMetadata,
          me: null,
          challengers: [],
          pointMembers: [],
          pointHistoryByUser: {},
          totalDays: periodTotalDaysWithBonus,
          periodStart: period.start_date,
          periodEnd: period.end_date,
          today: getKoreaTodayWithinRange(period.end_date),
        },
      };
    }

    type ChallengeRow = {
      id: string;
      user_id: string;
      reset_at: string | null;
      profiles: {
        id: string;
        name: string;
        avatar_url: string | null;
        emoji: string | null;
      };
    };

    const rows = challenges as unknown as ChallengeRow[];
    const challengeIds = rows.map((r) => r.id);
    const pointSummariesByUserPromise = getEngagementPointSummariesByUser(
      admin,
      rows.map((row) => row.user_id),
      period.id,
      period.start_date,
    );

    // 2. 리추얼 기록 + 선언/회고를 한 번에 조회
    //    홈 달성률과 같은 기준으로 실제 ritual_records에서 날짜별 완료 여부를 계산한다.
    const [
      regRes,
      recordsRes,
      declRes,
      midRevRes,
      finalRevRes,
      pointSummariesByUser,
    ] = await Promise.all([
      fetchAllRows(
        admin
          .from("challenge_registrations")
          .select("user_id, challenge_id, routine_type")
          .in("challenge_id", challengeIds)
          .order("id"),
      ),
      fetchAllRows(
        admin
          .from("ritual_records")
          .select(
            "user_id, challenge_id, routine_type, record_date, record_data",
          )
          .in("challenge_id", challengeIds)
          .gte("record_date", period.start_date)
          .lte("record_date", period.end_date)
          .order("id"),
      ),
      fetchAllRows(
        admin
          .from("declarations")
          .select("user_id, routine_type, challenge_id, created_at")
          .in("challenge_id", challengeIds)
          .order("id"),
      ),
      fetchAllRows(
        admin
          .from("mid_reviews")
          .select("user_id, challenge_id, created_at")
          .in("challenge_id", challengeIds)
          .order("id"),
      ),
      fetchAllRows(
        admin
          .from("final_reviews")
          .select("user_id, challenge_id, created_at")
          .in("challenge_id", challengeIds)
          .order("id"),
      ),
      pointSummariesByUserPromise,
    ]);

    if (regRes.error) {
      await logAdminError(
        "api.progress.registrations.fetch",
        regRes.error.message,
        {
          periodId: period.id,
          userId: user.id,
          challengeCount: challengeIds.length,
        },
      );
      return { error: regRes.error.message };
    }
    if (recordsRes.error) {
      await logAdminError(
        "api.progress.records.fetch",
        recordsRes.error.message,
        {
          periodId: period.id,
          userId: user.id,
          challengeCount: challengeIds.length,
        },
      );
      return { error: recordsRes.error.message };
    }
    if (declRes.error) {
      await logAdminError(
        "api.progress.declarations.fetch",
        declRes.error.message,
        {
          periodId: period.id,
          userId: user.id,
          challengeCount: challengeIds.length,
        },
      );
      return { error: declRes.error.message };
    }
    if (midRevRes.error) {
      await logAdminError(
        "api.progress.mid-reviews.fetch",
        midRevRes.error.message,
        {
          periodId: period.id,
          userId: user.id,
          challengeCount: challengeIds.length,
        },
      );
      return { error: midRevRes.error.message };
    }
    if (finalRevRes.error) {
      await logAdminError(
        "api.progress.final-reviews.fetch",
        finalRevRes.error.message,
        {
          periodId: period.id,
          userId: user.id,
          challengeCount: challengeIds.length,
        },
      );
      return { error: finalRevRes.error.message };
    }

    const registeredTypesByChallenge = new Map<string, Set<string>>();
    const registeredUserIds = new Set<string>();
    for (const registration of regRes.data ?? []) {
      const types =
        registeredTypesByChallenge.get(registration.challenge_id) ??
        new Set<string>();
      types.add(registration.routine_type);
      registeredTypesByChallenge.set(registration.challenge_id, types);
      registeredUserIds.add(registration.user_id);
    }
    const declarationsByChallenge = groupSubmissionsByChallenge(
      declRes.data ?? [],
    );
    const midReviewsByChallenge = groupSubmissionsByChallenge(
      midRevRes.data ?? [],
    );
    const finalReviewsByChallenge = groupSubmissionsByChallenge(
      finalRevRes.data ?? [],
    );
    const recordTypesByChallenge = groupProgressRecords(recordsRes.data ?? []);
    const rangeEnd = getKoreaTodayWithinRange(period.end_date);

    const allChallengers: ChallengerProgress[] = rows.map((r) => {
      const registeredTypes =
        registeredTypesByChallenge.get(r.id) ?? new Set<string>();
      const effectiveStart = getEffectiveStart(period.start_date, r.reset_at);
      const dateMap =
        recordTypesByChallenge.get(r.id) ?? new Map<string, Set<string>>();
      const settlement = calculateDonationSettlement({
        dateMap,
        registeredTypes,
        rangeStart: effectiveStart,
        period,
        declarations: declarationsByChallenge.get(r.id) ?? [],
        midReviews: midReviewsByChallenge.get(r.id) ?? [],
        finalReviews: finalReviewsByChallenge.get(r.id) ?? [],
        today,
      });
      const dailyCompletedRoutineCounts = Object.fromEntries(
        [...dateMap]
          .filter(([date]) => date >= effectiveStart && date <= rangeEnd)
          .map(([date, types]) => [
            date,
            [...registeredTypes].filter((type) => types.has(type)).length,
          ]),
      );
      return {
        ...settlement,
        userId: r.user_id,
        name: r.profiles.name,
        avatarUrl: r.profiles.avatar_url,
        emoji: r.profiles.emoji,
        points: pointSummariesByUser.get(r.user_id)?.points ?? 0,
        effectiveStart,
        registeredRoutineCount: registeredTypes.size,
        dailyCompletedRoutineCounts,
      };
    });

    // 나와 나머지 분리 (달성 합계 내림차순)
    const me = registeredUserIds.has(user.id)
      ? (allChallengers.find((c) => c.userId === user.id) ?? null)
      : null;
    const challengers = allChallengers
      .filter((c) => c.userId !== user.id && registeredUserIds.has(c.userId))
      .sort((a, b) => b.totalAchieved - a.totalAchieved);

    return {
      data: {
        ...periodMetadata,
        me,
        challengers,
        pointMembers: allChallengers,
        pointHistoryByUser: Object.fromEntries(
          [...pointSummariesByUser].map(([userId, summary]) => [
            userId,
            summary.history,
          ]),
        ),
        totalDays: periodTotalDaysWithBonus,
        periodStart: period.start_date,
        periodEnd: period.end_date,
        today: rangeEnd,
      },
    };
  } catch (e) {
    console.error("getProgressPageData error:", e);
    await logAdminError("api.progress.getProgressPageData", e, {
      userId: currentUserId,
    });
    return { error: "진행표 조회 중 오류가 발생했습니다." };
  }
}
