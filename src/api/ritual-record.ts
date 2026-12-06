"use server";

import { revalidatePath } from "next/cache";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import {
  getActivePeriod,
  getCurrentChallengeId,
  getEffectiveStart,
} from "@/lib/current-challenge";
import { getCurrentKoreaWeekRange } from "@/lib/current-week";
import { normalizeRecordDataImages } from "@/lib/record-data-images";
import { validateMorningPhotos } from "@/lib/morning";
import { getRitualCertificationDateError } from "@/lib/ritual-certification-access";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  insertRecordingReadNotifications,
  insertRitualCompletionNotifications,
} from "@/lib/notifications/insert";
import type { Json, RitualRecord, RoutineTypeDB } from "@/types/supabase";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseAnyClient = { from: (...args: any[]) => any };

const ROUTINE_HOME_PATH: Record<RoutineTypeDB, string> = {
  morning: "/home/morning",
  exercise: "/home/exercise",
  reading: "/home/reading",
  english: "/home/english",
  second_language: "/home/second-language",
  recording: "/home/recording",
  cleanup: "/home/cleanup",
  finance: "/home/finance",
  english_book: "/home/english-book",
};

function revalidateRitualSurfaces(routineType?: RoutineTypeDB) {
  revalidatePath("/home");
  revalidatePath("/feeds");
  revalidatePath("/progress");
  revalidatePath("/ritual");
  if (routineType) {
    revalidatePath(ROUTINE_HOME_PATH[routineType]);
  }
}

function getRecordDataObject(recordData: Json): Record<string, unknown> {
  return recordData &&
    typeof recordData === "object" &&
    !Array.isArray(recordData)
    ? (recordData as Record<string, unknown>)
    : {};
}

async function validateMorningCertification(input: {
  supabase: SupabaseAnyClient;
  userId: string;
  challengeId: string;
  recordData: Json;
}): Promise<string | null> {
  const data = getRecordDataObject(input.recordData);
  if (
    data.recordType !== "weekend" &&
    !data.image &&
    (!Array.isArray(data.certPhotos) || data.certPhotos.length === 0)
  ) return null;

  // 선언에 저장된 본인·해당 챌린지의 시간을 사용한다. 클라이언트가 보낸 마감 시간은 신뢰하지 않는다.
  const { data: routine, error } = await input.supabase
    .from("challenge_registrations")
    .select("routine_start_time")
    .eq("user_id", input.userId)
    .eq("challenge_id", input.challengeId)
    .eq("routine_type", "morning")
    .order("registered_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) return "선언한 모닝 시간을 확인하지 못했습니다. 다시 시도해주세요.";

  return validateMorningPhotos(
    data.certPhotos,
    data.certPhotoTakenAtTimes,
    routine?.routine_start_time,
  );
}

function hasRecordingReadEntry(recordData: Json): boolean {
  const data = getRecordDataObject(recordData);
  const entries = data.entries;

  if (Array.isArray(entries)) {
    return entries.some(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        (entry as Record<string, unknown>).type === "read",
    );
  }

  return data.recordType === "read";
}

function getRecordingReadAuthorIds(recordData: Json): string[] {
  const entries = getRecordDataObject(recordData).entries;
  if (!Array.isArray(entries)) return [];

  return [
    ...new Set(
      entries.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const row = entry as Record<string, unknown>;
        return row.type === "read" && typeof row.readAuthorUserId === "string"
          ? [row.readAuthorUserId]
          : [];
      }),
    ),
  ];
}

async function normalizeRecordingReadAuthors(input: {
  recordData: Json;
  currentUserId: string;
  challengeId: string;
  requireLinkedAuthors: boolean;
}): Promise<{ data?: Json; error?: string }> {
  const data = getRecordDataObject(input.recordData);
  if (!Array.isArray(data.entries)) return { data: input.recordData };

  const readEntries = data.entries.filter(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      (entry as Record<string, unknown>).type === "read",
  );
  if (readEntries.length === 0) return { data: input.recordData };

  const admin = createAdminClient();
  const { data: challenge, error: challengeError } = await admin
    .from("challenges")
    .select("period_id")
    .eq("id", input.challengeId)
    .maybeSingle();
  if (challengeError || !challenge?.period_id) {
    return {
      error: challengeError?.message ?? "챌린지 기간을 확인할 수 없어요.",
    };
  }

  const { data: periodChallenges, error: periodChallengesError } = await admin
    .from("challenges")
    .select("id")
    .eq("period_id", challenge.period_id);
  if (periodChallengesError) return { error: periodChallengesError.message };
  const challengeIds = (periodChallenges ?? []).map((row) => row.id);
  const { data: registrations, error: registrationsError } = challengeIds.length
    ? await admin
        .from("challenge_registrations")
        .select("user_id")
        .in("challenge_id", challengeIds)
    : { data: [], error: null };
  if (registrationsError) return { error: registrationsError.message };

  const participantIds = [
    ...new Set(
      (registrations ?? [])
        .map((row) => row.user_id)
        .filter((userId) => userId !== input.currentUserId),
    ),
  ];
  const { data: profiles, error: profilesError } = participantIds.length
    ? await admin.from("profiles").select("id, name").in("id", participantIds)
    : { data: [], error: null };
  if (profilesError) return { error: profilesError.message };
  const authorMap = new Map((profiles ?? []).map((row) => [row.id, row.name]));

  const normalizedEntries: unknown[] = [];
  for (const entry of data.entries) {
    if (!entry || typeof entry !== "object") {
      normalizedEntries.push(entry);
      continue;
    }
    const row = entry as Record<string, unknown>;
    if (row.type !== "read") {
      normalizedEntries.push(entry);
      continue;
    }

    const authorId =
      typeof row.readAuthorUserId === "string" ? row.readAuthorUserId : "";
    if (!authorId) {
      if (input.requireLinkedAuthors) {
        return { error: "글을 쓴 챌린저를 선택해 주세요." };
      }
      normalizedEntries.push(entry);
      continue;
    }

    const authorName = authorMap.get(authorId);
    if (!authorName) {
      return { error: "현재 참여 중인 챌린저만 선택할 수 있어요." };
    }
    normalizedEntries.push({
      ...row,
      readAuthorUserId: authorId,
      readAuthorName: authorName,
      readSourceTitle: authorName,
    });
  }

  return {
    data: { ...data, entries: normalizedEntries } as Json,
  };
}

async function getWeeklySpecialRitualDates(input: {
  supabase: SupabaseAnyClient;
  userId: string;
  challengeId: string;
  routineType: "exercise" | "recording";
  recordDate: string;
  excludeRecordId?: string;
}): Promise<{ dates?: Set<string>; error?: string }> {
  const { start, end } = getCurrentKoreaWeekRange(input.recordDate);
  let query = input.supabase
    .from("ritual_records")
    .select("id, record_date, record_data")
    .eq("user_id", input.userId)
    .eq("challenge_id", input.challengeId)
    .eq("routine_type", input.routineType)
    .gte("record_date", start)
    .lte("record_date", end);

  if (input.excludeRecordId) {
    query = query.neq("id", input.excludeRecordId);
  }

  const { data, error } = await query;
  if (error) return { error: error.message };

  const dates = new Set<string>();
  for (const row of data ?? []) {
    const recordData = row.record_data as Json;
    const isSpecial =
      input.routineType === "exercise"
        ? getRecordDataObject(recordData).recordType === "diet"
        : hasRecordingReadEntry(recordData);

    if (isSpecial) {
      dates.add(row.record_date as string);
    }
  }

  return { dates };
}

async function validateWeeklySpecialRitualLimit(input: {
  supabase: SupabaseAnyClient;
  userId: string;
  challengeId: string;
  routineType: RoutineTypeDB;
  recordDate: string;
  recordData: Json;
  excludeRecordId?: string;
}): Promise<{ error?: string }> {
  const isDietRecord =
    input.routineType === "exercise" &&
    getRecordDataObject(input.recordData).recordType === "diet";
  const hasReadRecord =
    input.routineType === "recording" &&
    hasRecordingReadEntry(input.recordData);

  if (!isDietRecord && !hasReadRecord) return {};

  const routineType = isDietRecord ? "exercise" : "recording";
  const { dates, error } = await getWeeklySpecialRitualDates({
    supabase: input.supabase,
    userId: input.userId,
    challengeId: input.challengeId,
    routineType,
    recordDate: input.recordDate,
    excludeRecordId: input.excludeRecordId,
  });
  if (error) return { error };

  const nextDates = new Set(dates ?? []);
  nextDates.add(input.recordDate);

  if (nextDates.size > 2) {
    return {
      error: isDietRecord
        ? "식단 기록은 일주일 중 2일까지만 선택할 수 있습니다."
        : "글 읽기 대체는 일주일 중 2일까지만 선택할 수 있습니다.",
    };
  }

  return {};
}

async function recomputeDailyCompletion(input: {
  supabase: SupabaseAnyClient;
  userId: string;
  challengeId: string;
  recordDate: string;
}) {
  const [registrationsRes, recordsRes] = await Promise.all([
    input.supabase
      .from("challenge_registrations")
      .select("routine_type")
      .eq("user_id", input.userId)
      .eq("challenge_id", input.challengeId),
    input.supabase
      .from("ritual_records")
      .select("routine_type")
      .eq("user_id", input.userId)
      .eq("challenge_id", input.challengeId)
      .eq("record_date", input.recordDate),
  ]);

  const registeredTypes = new Set(
    (registrationsRes.data ?? []).map(
      (r: { routine_type: RoutineTypeDB }) => r.routine_type,
    ),
  );
  const totalRegistered = registeredTypes.size;
  const completedTypes = new Set(
    (recordsRes.data ?? []).map(
      (r: { routine_type: RoutineTypeDB }) => r.routine_type,
    ),
  );
  const totalCompleted = Array.from(registeredTypes).filter((routineType) =>
    completedTypes.has(routineType),
  ).length;

  if (totalRegistered > 0) {
    await input.supabase.from("daily_completions").upsert(
      {
        user_id: input.userId,
        challenge_id: input.challengeId,
        completion_date: input.recordDate,
        total_registered: totalRegistered,
        total_completed: totalCompleted,
      },
      { onConflict: "user_id,challenge_id,completion_date" },
    );
  }
}

export async function getRitualRecords(input: {
  challengeId: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  routineType?: RoutineTypeDB;
}): Promise<{ data?: RitualRecord[]; error?: string }> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "인증이 필요합니다." };
  }

  const supabase = await createClient();
  let query = supabase
    .from("ritual_records")
    .select("*")
    .eq("user_id", user.id)
    .eq("challenge_id", input.challengeId);

  if (input.date) {
    query = query.eq("record_date", input.date);
  } else {
    if (input.dateFrom) {
      query = query.gte("record_date", input.dateFrom);
    }

    if (input.dateTo) {
      query = query.lte("record_date", input.dateTo);
    }
  }

  if (input.routineType) {
    query = query.eq("routine_type", input.routineType);
  }

  const { data, error } = await query
    .order("record_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) return { error: error.message };
  return { data: data ?? [] };
}

export async function createRitualRecord(input: {
  challengeId: string;
  routineType: RoutineTypeDB;
  recordDate: string;
  recordData: Json;
}): Promise<{ data?: RitualRecord; error?: string }> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "인증이 필요합니다." };
  }

  const dateError = getRitualCertificationDateError(user.id, input.recordDate);
  if (dateError) return { error: dateError };

  const supabase = await createClient();
  if (input.routineType === "morning") {
    const photoError = await validateMorningCertification({
      supabase,
      userId: user.id,
      challengeId: input.challengeId,
      recordData: input.recordData,
    });
    if (photoError) return { error: photoError };
  }
  const linkedAuthors =
    input.routineType === "recording"
      ? await normalizeRecordingReadAuthors({
          recordData: input.recordData,
          currentUserId: user.id,
          challengeId: input.challengeId,
          requireLinkedAuthors: true,
        })
      : { data: input.recordData };
  if (!linkedAuthors.data) {
    return { error: linkedAuthors.error ?? "챌린저를 확인할 수 없어요." };
  }
  const recordData = await normalizeRecordDataImages(
    linkedAuthors.data,
    user.id,
  );
  const { error: limitError } = await validateWeeklySpecialRitualLimit({
    supabase,
    userId: user.id,
    challengeId: input.challengeId,
    routineType: input.routineType,
    recordDate: input.recordDate,
    recordData,
  });
  if (limitError) return { error: limitError };

  // 하루에 여러 기록 허용 (INSERT), 달성률은 Set으로 하루 1회만 인정
  const { data, error } = await supabase
    .from("ritual_records")
    .insert({
      user_id: user.id,
      challenge_id: input.challengeId,
      routine_type: input.routineType,
      record_date: input.recordDate,
      record_data: recordData,
    })
    .select()
    .single();

  if (error) return { error: error.message };

  await recomputeDailyCompletion({
    supabase,
    userId: user.id,
    challengeId: input.challengeId,
    recordDate: input.recordDate,
  });
  revalidateRitualSurfaces(input.routineType);

  // 관리자(롤라/지로)에게 리추얼 인증 완료 알림 발송
  if (data?.id) {
    await insertRitualCompletionNotifications({
      actorUserId: user.id,
      routineType: input.routineType,
      ritualRecordId: data.id,
    });
    if (input.routineType === "recording") {
      await insertRecordingReadNotifications({
        recipientUserIds: getRecordingReadAuthorIds(recordData),
        actorUserId: user.id,
        ritualRecordId: data.id,
      });
    }
  }

  return { data };
}

/** challengeId 자동 조회 후 기록 생성 (UI에서 직접 호출용) */
export async function createRitualRecordAuto(input: {
  routineType: RoutineTypeDB;
  recordDate: string;
  recordData: Json;
}): Promise<{ data?: RitualRecord; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "인증이 필요합니다." };
  const dateError = getRitualCertificationDateError(user.id, input.recordDate);
  if (dateError) return { error: dateError };

  const { challengeId, error: challengeError } = await getCurrentChallengeId();

  if (!challengeId) {
    return { error: challengeError ?? "챌린지를 찾을 수 없습니다." };
  }

  return createRitualRecord({
    challengeId,
    routineType: input.routineType,
    recordDate: input.recordDate,
    recordData: input.recordData,
  });
}

/**
 * 기존 ritual_record 수정.
 * record_data만 갱신. 사진(certPhotos/images/image)은 호출 측에서 기존 값을 합쳐 보내야 한다.
 */
export async function updateRitualRecord(
  id: string,
  recordData: Json,
): Promise<{ error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "인증이 필요합니다." };

  const supabase = await createClient();
  const { data: target, error: fetchErr } = await supabase
    .from("ritual_records")
    .select("challenge_id, record_date, routine_type, record_data")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchErr) return { error: fetchErr.message };
  if (!target) return { error: "기록을 찾을 수 없습니다." };

  const dateError = getRitualCertificationDateError(user.id, target.record_date);
  if (dateError) return { error: dateError };

  if (target.routine_type === "morning") {
    const previous = getRecordDataObject(target.record_data as Json);
    const next = getRecordDataObject(recordData);
    const samePhotos =
      JSON.stringify(previous.certPhotos) === JSON.stringify(next.certPhotos) &&
      previous.image === next.image;
    // 사진을 바꾸지 않는 회고 수정에서는 기존 촬영 정보와 과거 인증을 보존한다.
    if (
      samePhotos &&
      next.certPhotoTakenAtTimes === undefined &&
      previous.certPhotoTakenAtTimes !== undefined
    ) {
      recordData = { ...next, certPhotoTakenAtTimes: previous.certPhotoTakenAtTimes } as Json;
    }
    const sameTimes =
      next.certPhotoTakenAtTimes === undefined ||
      JSON.stringify(previous.certPhotoTakenAtTimes) === JSON.stringify(next.certPhotoTakenAtTimes);
    if (!samePhotos || !sameTimes || previous.recordType !== next.recordType) {
      const photoError = await validateMorningCertification({
        supabase,
        userId: user.id,
        challengeId: target.challenge_id,
        recordData,
      });
      if (photoError) return { error: photoError };
    }
  }

  const imageNormalizedRecordData = await normalizeRecordDataImages(recordData, user.id);

  const linkedAuthors =
    target.routine_type === "recording"
      ? await normalizeRecordingReadAuthors({
          recordData: imageNormalizedRecordData,
          currentUserId: user.id,
          challengeId: target.challenge_id,
          requireLinkedAuthors: false,
        })
      : { data: imageNormalizedRecordData };
  if (!linkedAuthors.data) {
    return { error: linkedAuthors.error ?? "챌린저를 확인할 수 없어요." };
  }
  const normalizedRecordData = linkedAuthors.data;

  const { error: limitError } = await validateWeeklySpecialRitualLimit({
    supabase,
    userId: user.id,
    challengeId: target.challenge_id,
    routineType: target.routine_type,
    recordDate: target.record_date,
    recordData: normalizedRecordData,
    excludeRecordId: id,
  });
  if (limitError) return { error: limitError };

  const { error } = await supabase
    .from("ritual_records")
    .update({ record_data: normalizedRecordData })
    .eq("id", id)
    .eq("user_id", user.id)
    .select()
    .single();

  if (error) return { error: error.message };
  if (target.routine_type === "recording") {
    const previousAuthors = new Set(
      getRecordingReadAuthorIds(target.record_data as Json),
    );
    const addedAuthors = getRecordingReadAuthorIds(normalizedRecordData).filter(
      (authorId) => !previousAuthors.has(authorId),
    );
    await insertRecordingReadNotifications({
      recipientUserIds: addedAuthors,
      actorUserId: user.id,
      ritualRecordId: id,
    });
  }
  revalidateRitualSurfaces(target.routine_type);
  return {};
}

/**
 * ritual_record 삭제. 본인 기록만 삭제 가능.
 * 삭제 후 같은 (user, challenge, date)의 daily_completions 카운트를 재계산한다.
 */
export async function deleteRitualRecord(
  id: string,
): Promise<{ error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "인증이 필요합니다." };

  const supabase = await createClient();

  // 삭제 전에 challenge_id, record_date, routine_type 확인 (집계/캐시 갱신용)
  const { data: target, error: fetchErr } = await supabase
    .from("ritual_records")
    .select("id, challenge_id, record_date, routine_type")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (fetchErr) return { error: fetchErr.message };
  if (!target) return { error: "기록을 찾을 수 없습니다." };

  const { error } = await supabase
    .from("ritual_records")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { error: error.message };

  await recomputeDailyCompletion({
    supabase,
    userId: user.id,
    challengeId: target.challenge_id,
    recordDate: target.record_date,
  });
  revalidateRitualSurfaces(target.routine_type);

  return {};
}

/** 내 기록 가져오기 (challengeId 자동) */
export async function getMyRitualRecords(input: {
  routineType?: RoutineTypeDB;
  date?: string;
  currentPeriodOnly?: boolean;
}): Promise<{ data?: RitualRecord[]; error?: string }> {
  const { period, error: periodError } = input.currentPeriodOnly
    ? await getActivePeriod()
    : { period: null, error: undefined };

  if (input.currentPeriodOnly) {
    if (!period)
      return { error: periodError ?? "활성 챌린지 기간이 없습니다." };
  }

  const {
    challengeId,
    resetAt,
    error: challengeError,
  } = await getCurrentChallengeId({ allowEnded: true });

  if (!challengeId) {
    return { error: challengeError ?? "챌린지를 찾을 수 없습니다." };
  }

  return getRitualRecords({
    challengeId,
    routineType: input.routineType,
    date: input.date,
    dateFrom:
      input.currentPeriodOnly && period
        ? getEffectiveStart(period.start_date, resetAt)
        : undefined,
    dateTo: input.currentPeriodOnly && period ? period.end_date : undefined,
  });
}

export async function getMyRitualRecordsAcrossChallenges(input: {
  routineTypes: RoutineTypeDB[];
}): Promise<{ data?: RitualRecord[]; error?: string }> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "인증이 필요합니다." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ritual_records")
    .select("*")
    .eq("user_id", user.id)
    .in("routine_type", input.routineTypes)
    .order("record_date", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) return { error: error.message };
  return { data: data ?? [] };
}
