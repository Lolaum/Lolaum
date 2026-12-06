// Supabase Database 타입 정의
// Supabase CLI로 자동 생성할 수도 있지만, 초기 설정용으로 수동 작성

export type RoutineTypeDB =
  | "morning"
  | "exercise"
  | "reading"
  | "english"
  | "second_language"
  | "recording"
  | "cleanup"
  | "finance"
  | "english_book";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Tables: {
      profiles: {
        Row: {
          id: string;
          name: string;
          username: string;
          email: string;
          avatar_url: string | null;
          emoji: string | null;
          admin_ritual_notifications_enabled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          name: string;
          username: string;
          email: string;
          avatar_url?: string | null;
          emoji?: string | null;
          admin_ritual_notifications_enabled?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          username?: string;
          email?: string;
          avatar_url?: string | null;
          emoji?: string | null;
          admin_ritual_notifications_enabled?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      teams: {
        Row: {
          id: string;
          name: string;
          max_members: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          max_members?: number;
          created_at?: string;
        };
        Update: {
          name?: string;
          max_members?: number;
        };
        Relationships: [];
      };
      team_members: {
        Row: {
          id: string;
          team_id: string;
          user_id: string;
          role: "admin" | "member";
          joined_at: string;
        };
        Insert: {
          id?: string;
          team_id: string;
          user_id: string;
          role?: "admin" | "member";
          joined_at?: string;
        };
        Update: {
          role?: "admin" | "member";
        };
        Relationships: [];
      };
      challenge_periods: {
        Row: {
          id: string;
          start_date: string;
          end_date: string;
          excluded_dates: string[];
          mid_review_start_date: string | null;
          mid_review_end_date: string | null;
          final_review_start_date: string | null;
          final_review_end_date: string | null;
          morning_meet_url: string;
          label: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          start_date: string;
          end_date: string;
          excluded_dates?: string[];
          mid_review_start_date?: string | null;
          mid_review_end_date?: string | null;
          final_review_start_date?: string | null;
          final_review_end_date?: string | null;
          morning_meet_url?: string;
          label?: string | null;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          start_date?: string;
          end_date?: string;
          excluded_dates?: string[];
          mid_review_start_date?: string | null;
          mid_review_end_date?: string | null;
          final_review_start_date?: string | null;
          final_review_end_date?: string | null;
          morning_meet_url?: string;
          label?: string | null;
          is_active?: boolean;
        };
        Relationships: [];
      };
      challenges: {
        Row: {
          id: string;
          team_id: string | null;
          user_id: string | null;
          period_id: string;
          year: number;
          month: number;
          start_date: string;
          end_date: string;
          weekly_target: number;
          total_weeks: number;
          created_at: string;
          reset_at: string | null;
          public_slug: string;
        };
        Insert: {
          id?: string;
          team_id?: string | null;
          user_id?: string | null;
          period_id: string;
          year: number;
          month: number;
          start_date: string;
          end_date: string;
          weekly_target?: number;
          total_weeks?: number;
          created_at?: string;
          reset_at?: string | null;
          public_slug?: string;
        };
        Update: {
          period_id?: string;
          start_date?: string;
          end_date?: string;
          weekly_target?: number;
          total_weeks?: number;
          reset_at?: string | null;
          public_slug?: string;
        };
        Relationships: [];
      };
      challenge_registrations: {
        Row: {
          id: string;
          challenge_id: string;
          user_id: string;
          routine_type: RoutineTypeDB;
          routine_start_time: string | null;
          routine_end_time: string | null;
          registered_at: string;
        };
        Insert: {
          id?: string;
          challenge_id: string;
          user_id: string;
          routine_type: RoutineTypeDB;
          routine_start_time?: string | null;
          routine_end_time?: string | null;
          registered_at?: string;
        };
        Update: {
          routine_type?: RoutineTypeDB;
          routine_start_time?: string | null;
          routine_end_time?: string | null;
        };
        Relationships: [];
      };
      ritual_records: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          routine_type: RoutineTypeDB;
          record_date: string;
          record_data: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          routine_type: RoutineTypeDB;
          record_date: string;
          record_data: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          record_data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      ritual_drafts: {
        Row: {
          id: string;
          user_id: string;
          draft_key: string;
          draft_data: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          draft_key: string;
          draft_data: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          draft_data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      books: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          routine_type: "reading" | "english_book";
          title: string;
          author: string;
          tracking_type: "page" | "percent";
          current_value: number;
          total_value: number;
          cover_image_url: string | null;
          is_completed: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          routine_type: "reading" | "english_book";
          title: string;
          author: string;
          tracking_type: "page" | "percent";
          current_value?: number;
          total_value: number;
          cover_image_url?: string | null;
          is_completed?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          author?: string;
          current_value?: number;
          total_value?: number;
          cover_image_url?: string | null;
          is_completed?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      feeds: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          ritual_record_id: string | null;
          routine_type: RoutineTypeDB;
          feed_date: string;
          feed_data: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          ritual_record_id?: string | null;
          routine_type: RoutineTypeDB;
          feed_date: string;
          feed_data: Json;
          created_at?: string;
        };
        Update: {
          feed_data?: Json;
        };
        Relationships: [];
      };
      feed_comments: {
        Row: {
          id: string;
          feed_id: string;
          user_id: string;
          text: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          feed_id: string;
          user_id: string;
          text: string;
          created_at?: string;
        };
        Update: {
          text?: string;
        };
        Relationships: [];
      };
      feed_reactions: {
        Row: {
          id: string;
          feed_id: string;
          user_id: string;
          emoji: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          feed_id: string;
          user_id: string;
          emoji: string;
          created_at?: string;
        };
        Update: {
          emoji?: string;
        };
        Relationships: [];
      };
      declarations: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          routine_type: RoutineTypeDB;
          answers: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          routine_type: RoutineTypeDB;
          answers: Json;
          created_at?: string;
        };
        Update: {
          answers?: Json;
        };
        Relationships: [];
      };
      mid_reviews: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          good_conditions: string[];
          good_condition_details: Json;
          hard_conditions: string[];
          hard_condition_details: Json;
          why_started: string;
          keep_doing: string;
          will_change: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          good_conditions?: string[];
          good_condition_details?: Json;
          hard_conditions?: string[];
          hard_condition_details?: Json;
          why_started: string;
          keep_doing: string;
          will_change: string;
          created_at?: string;
        };
        Update: {
          good_conditions?: string[];
          good_condition_details?: Json;
          hard_conditions?: string[];
          hard_condition_details?: Json;
          why_started?: string;
          keep_doing?: string;
          will_change?: string;
        };
        Relationships: [];
      };
      daily_completions: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          completion_date: string;
          total_registered: number;
          total_completed: number;
          is_fully_complete: boolean;
          is_happy_chance: boolean;
          has_penalty: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          completion_date: string;
          total_registered: number;
          total_completed: number;
          is_happy_chance?: boolean;
          has_penalty?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          total_registered?: number;
          total_completed?: number;
          is_happy_chance?: boolean;
          has_penalty?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      final_reviews: {
        Row: {
          id: string;
          user_id: string;
          challenge_id: string;
          results: string;
          life_changes: string;
          continuation_choice: "keep" | "adjust" | "other";
          adjustment_note: string;
          feedback: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          challenge_id: string;
          results: string;
          life_changes: string;
          continuation_choice: "keep" | "adjust" | "other";
          adjustment_note?: string;
          feedback?: string;
          created_at?: string;
        };
        Update: {
          results?: string;
          life_changes?: string;
          continuation_choice?: "keep" | "adjust" | "other";
          adjustment_note?: string;
          feedback?: string;
        };
        Relationships: [];
      };
      todos: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          completed: boolean;
          todo_date: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          completed?: boolean;
          todo_date: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          completed?: boolean;
          todo_date?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      admin_deactivated_users: {
        Row: {
          id: string;
          user_id: string;
          reason: string | null;
          deactivated_by: string | null;
          deactivated_at: string;
          reactivated_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          reason?: string | null;
          deactivated_by?: string | null;
          deactivated_at?: string;
          reactivated_at?: string | null;
        };
        Update: {
          reason?: string | null;
          deactivated_by?: string | null;
          deactivated_at?: string;
          reactivated_at?: string | null;
        };
        Relationships: [];
      };
      admin_review_questions: {
        Row: {
          id: string;
          review_type: "mid" | "final";
          question_key: string;
          label: string;
          helper_text: string | null;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          review_type: "mid" | "final";
          question_key: string;
          label: string;
          helper_text?: string | null;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          review_type?: "mid" | "final";
          question_key?: string;
          label?: string;
          helper_text?: string | null;
          sort_order?: number;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      admin_error_logs: {
        Row: {
          id: string;
          source: string;
          message: string;
          metadata: Json | null;
          created_at: string;
          resolved_at: string | null;
        };
        Insert: {
          id?: string;
          source: string;
          message: string;
          metadata?: Json | null;
          created_at?: string;
          resolved_at?: string | null;
        };
        Update: {
          source?: string;
          message?: string;
          metadata?: Json | null;
          created_at?: string;
          resolved_at?: string | null;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          recipient_user_id: string;
          actor_user_id: string | null;
          type: "comment" | "like" | "ritual_completion";
          routine_type: RoutineTypeDB | null;
          feed_id: string | null;
          ritual_record_id: string | null;
          comment_id: string | null;
          is_read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_user_id: string;
          actor_user_id?: string | null;
          type: "comment" | "like" | "ritual_completion";
          routine_type?: RoutineTypeDB | null;
          feed_id?: string | null;
          ritual_record_id?: string | null;
          comment_id?: string | null;
          is_read?: boolean;
          created_at?: string;
        };
        Update: {
          is_read?: boolean;
        };
        Relationships: [];
      };
    };
  };
}

// 편의 타입 aliases
export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type Team = Database["public"]["Tables"]["teams"]["Row"];
export type TeamMember = Database["public"]["Tables"]["team_members"]["Row"];
export type Challenge = Database["public"]["Tables"]["challenges"]["Row"];
export type ChallengeRegistration =
  Database["public"]["Tables"]["challenge_registrations"]["Row"];
export type RitualRecord =
  Database["public"]["Tables"]["ritual_records"]["Row"];
export type RitualDraft = Database["public"]["Tables"]["ritual_drafts"]["Row"];
export type Book = Database["public"]["Tables"]["books"]["Row"];
export type Feed = Database["public"]["Tables"]["feeds"]["Row"];
export type FeedComment = Database["public"]["Tables"]["feed_comments"]["Row"];
export type FeedReaction =
  Database["public"]["Tables"]["feed_reactions"]["Row"];
export type Declaration = Database["public"]["Tables"]["declarations"]["Row"];
export type MidReviewDB = Database["public"]["Tables"]["mid_reviews"]["Row"];
export type FinalReviewDB =
  Database["public"]["Tables"]["final_reviews"]["Row"];
export type DailyCompletion =
  Database["public"]["Tables"]["daily_completions"]["Row"];
export type Todo = Database["public"]["Tables"]["todos"]["Row"];
export type Notification = Database["public"]["Tables"]["notifications"]["Row"];
export type AdminDeactivatedUser =
  Database["public"]["Tables"]["admin_deactivated_users"]["Row"];
export type AdminReviewQuestion =
  Database["public"]["Tables"]["admin_review_questions"]["Row"];
export type AdminErrorLog =
  Database["public"]["Tables"]["admin_error_logs"]["Row"];

// record_data JSONB 타입들
export interface MorningRecordData {
  recordType?: "weekday" | "weekend";
  certPhotoTakenAtTimes?: number[];
  sleepHours: number;
  sleepImprovement?: string;
  condition: "상" | "중" | "하";
  success: string;
  reflection: string;
  image?: string;
  certPhotos?: string[];
}

export interface ExerciseRecordData {
  recordType?: "exercise" | "diet";
  exerciseName: string;
  duration: number;
  macros?: string;
  images?: string[];
  achievement?: string;
  certPhotos?: string[];
}

export interface ReadingRecordData {
  bookId: string;
  trackingType: "page" | "percent";
  startValue: number;
  endValue: number;
  progressAmount: number;
  noteType: "sentence" | "summary";
  note: string;
  thoughts?: string;
  certPhotos?: string[];
}

export interface LanguageRecordData {
  recordType?: "study" | "review_test";
  achievement: string;
  expressions: { word: string; meaning: string; example: string }[];
  images?: string[];
  certPhotos?: string[];
}

export interface FinanceRecordData {
  dailyExpenses: {
    date: string;
    expenses: {
      id: string;
      name: string;
      amount: number;
      type: "emotional" | "necessary" | "value";
    }[];
  }[];
  studyContent: string;
  practice: string;
  certPhotos?: string[];
}

export type CleanupArea =
  | "photo_album"
  | "laptop_folder"
  | "drive"
  | "email"
  | "memo"
  | "desktop"
  | "documents"
  | "desk"
  | "room"
  | "closet"
  | "drawer"
  | "bathroom"
  | "kitchen"
  | "fridge"
  | "bag"
  | "shoe_cabinet"
  | "other";

export type CleanupMetricType = CleanupArea;

export interface CleanupRecordData {
  area: CleanupArea;
  customArea?: string;
  certPhotos: string[];
  metric?: {
    type?: CleanupMetricType;
    label?: string;
    value: number;
    unit?: string;
  };
  metrics?: {
    type?: CleanupMetricType;
    label?: string;
    value: number;
    unit?: string;
  }[];
  note: string;
}

export type RecordingMode = "write" | "read";

export interface RecordingWriteEntry {
  type: "write";
  title?: string; // 글 제목
  content: string; // 작성한 글
  link?: string; // 작성 링크
  duration?: number; // 작성에 걸린 시간 (분)
}

export interface RecordingReadEntry {
  type: "read";
  readAuthorUserId?: string; // 글을 쓴 챌린저 프로필 ID
  readAuthorName?: string; // 이름 변경에도 기록 당시 표시를 유지하는 스냅샷
  readSourceTitle: string; // 레거시 이름 필드(하위 호환)
  readResonatedPart: string; // 마음에 닿은 부분
  readReason: string; // 마음에 닿았던 이유, 닮고 싶은 부분
}

export type RecordingEntry = RecordingWriteEntry | RecordingReadEntry;

export interface RecordingRecordData {
  // 신규: 여러 항목 묶음
  entries?: RecordingEntry[];
  // 레거시 단일 항목 필드 (하위 호환)
  recordType?: RecordingMode;
  title?: string;
  content?: string;
  link?: string;
  duration?: number;
  readSourceTitle?: string;
  readResonatedPart?: string;
  readReason?: string;
  certPhotos?: string[];
}

export function normalizeRecordingEntries(
  d: Pick<
    RecordingRecordData,
    | "entries"
    | "recordType"
    | "title"
    | "content"
    | "link"
    | "duration"
    | "readSourceTitle"
    | "readResonatedPart"
    | "readReason"
  >,
): RecordingEntry[] {
  if (d.entries && d.entries.length > 0) return d.entries;
  if (d.recordType === "read") {
    if (d.readSourceTitle || d.readResonatedPart || d.readReason) {
      return [
        {
          type: "read",
          readAuthorName: d.readSourceTitle ?? "",
          readSourceTitle: d.readSourceTitle ?? "",
          readResonatedPart: d.readResonatedPart ?? "",
          readReason: d.readReason ?? "",
        },
      ];
    }
    return [];
  }
  if (d.content || d.link || d.duration) {
    return [
      {
        type: "write",
        title: d.title ?? "",
        content: d.content ?? "",
        link: d.link,
        duration: d.duration,
      },
    ];
  }
  return [];
}

// routine_type 한글-영문 매핑
export const ROUTINE_TYPE_MAP: Record<string, RoutineTypeDB> = {
  모닝리추얼: "morning",
  운동리추얼: "exercise",
  독서리추얼: "reading",
  영어리추얼: "english",
  제2외국어리추얼: "second_language",
  기록리추얼: "recording",
  정돈리추얼: "cleanup",
  자산관리리추얼: "finance",
  원서읽기리추얼: "english_book",
};

export const ROUTINE_TYPE_LABEL: Record<RoutineTypeDB, string> = {
  morning: "모닝리추얼",
  exercise: "운동리추얼",
  reading: "독서리추얼",
  english: "영어리추얼",
  second_language: "제2외국어리추얼",
  recording: "기록리추얼",
  cleanup: "정돈리추얼",
  finance: "자산관리리추얼",
  english_book: "원서읽기리추얼",
};
