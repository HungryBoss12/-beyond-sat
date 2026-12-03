import { format } from "date-fns";

export type ExamCountdown =
  | { status: "unset"; days: null; formattedDate: null }
  | { status: "passed"; days: number; formattedDate: string }
  | { status: "today"; days: 0; formattedDate: string }
  | { status: "upcoming"; days: number; formattedDate: string };

/** Parse a bare YYYY-MM-DD DATE column at local midnight (avoids UTC off-by-one). */
export function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** Local calendar date as YYYY-MM-DD. */
export function todayYmd(now = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

/**
 * Compute exam countdown state from a student's saved `exam_date` (YYYY-MM-DD).
 * Distinguishes past dates from exam day so stale dates prompt the student to
 * pick a new upcoming SAT date instead of showing "0 days to exam".
 */
export function computeExamCountdown(
  examDate: string | null | undefined,
  today = todayYmd(),
): ExamCountdown {
  if (!examDate || !/^\d{4}-\d{2}-\d{2}$/.test(examDate.trim())) {
    return { status: "unset", days: null, formattedDate: null };
  }
  const target = parseLocalDate(examDate.trim());
  const current = parseLocalDate(today);
  if (Number.isNaN(target.getTime()) || Number.isNaN(current.getTime())) {
    return { status: "unset", days: null, formattedDate: null };
  }
  const diffDays = Math.round((target.getTime() - current.getTime()) / 86_400_000);
  const formattedDate = format(target, "MMM d, yyyy");
  if (diffDays < 0) {
    return { status: "passed", days: Math.abs(diffDays), formattedDate };
  }
  if (diffDays === 0) {
    return { status: "today", days: 0, formattedDate };
  }
  return { status: "upcoming", days: diffDays, formattedDate };
}
