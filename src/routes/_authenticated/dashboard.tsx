import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Flame,
  Target,
  ArrowRight,
  Trophy,
  Sparkles,
  Shield,
  ClipboardList,
  BarChart3,
  Gauge,
  CalendarClock,
  BookOpen,
} from "lucide-react";
import {
  Area,
  AreaChart,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  RadialBarChart,
  RadialBar,
  PolarAngleAxis,
  Radar,
  RadarChart,
  PolarGrid,
  PolarRadiusAxis,
  Tooltip,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { getStaffRole, staffHome, type StaffRole } from "@/lib/admin";
import { liveStreak } from "@/lib/streak";
import { RW_SKILLS, MATH_SKILLS, scoreBand } from "@/lib/sat";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { FocusNextPanel } from "@/components/ai/FocusNextPanel";
import { AttendanceGrid } from "@/components/classes/AttendanceGrid";
import { ScoreBadge } from "@/components/people/ScoreBadge";
import { PersonAvatar } from "@/components/people/PersonAvatar";
import { Panel, PanelGlow, PanelHead, PageHead, EmptyState, Skeleton } from "@/components/ui/panel";
import { Badge, Delta, MeterRow, StatTile, type Tone } from "@/components/ui/metric";
import { listAttendance, type LessonAttendance } from "@/lib/classes";
import { format } from "date-fns";
import {
  buildMockTrend,
  chartReadyTrend,
  completedSessionScore,
  countMockTestsTaken,
  latestMockSummary,
  validateNextTarget,
  type MockSessionRow,
  type MockTrendPoint,
} from "@/lib/dashboard-mocks";
import { DashboardNotificationStack } from "@/components/notifications/DashboardNotificationStack";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/dashboard")({
  component: Dashboard,
  head: () => ({
    meta: [
      { title: "Dashboard — BeyondSAT" },
      {
        name: "description",
        content: "Your SAT prep dashboard: streak, scores, and recommendations.",
      },
    ],
  }),
});

type StudentProfile = {
  target_score: number | null;
  target_rw: number | null;
  target_math: number | null;
  exam_date: string | null;
  level: string | null;
  fears: string[] | null;
  current_streak: number;
  longest_streak: number;
  last_daily_completed_date: string | null;
  last_active_at: string | null;
};

function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function todayYmd(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

type Session = MockSessionRow;

type AttemptRow = {
  is_correct: boolean | null;
  questions: { section: "reading_writing" | "math"; skill: string } | null;
};

function Dashboard() {
  const [name, setName] = useState<string>("");
  const [avatarRef, setAvatarRef] = useState<string | null>(null);
  const [badgeScore, setBadgeScore] = useState<number | null>(null);
  const [badgeLabel, setBadgeLabel] = useState<string | null>(null);
  const [badgeColor, setBadgeColor] = useState<string | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [sp, setSp] = useState<StudentProfile | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [staffRole, setStaffRole] = useState<StaffRole | null>(null);
  const [attendance, setAttendance] = useState<LessonAttendance[]>([]);
  const [dailyExists, setDailyExists] = useState(false);
  const today = format(new Date(), "yyyy-MM-dd");

  useEffect(() => {
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData.user?.id;
      if (!uid) return;
      const [
        { data: prof },
        { data: spData },
        { data: sess },
        { data: att },
        role,
        lessonAtt,
        { data: dt },
      ] = await Promise.all([
        supabase.from("profiles").select("full_name,first_name,avatar_url,badge_score,badge_label,badge_color").eq("id", uid).maybeSingle(),
        supabase
          .from("student_profiles")
          .select(
            "target_score,target_rw,target_math,exam_date,level,fears,current_streak,longest_streak,last_daily_completed_date,last_active_at",
          )
          .eq("user_id", uid)
          .maybeSingle(),
        supabase
          .from("test_sessions")
          .select(
            "id,type,score,rw_score,math_score,completed_at,started_at,total_questions,correct_count,metadata",
          )
          .eq("user_id", uid)
          .in("type", ["mock", "practice", "daily"])
          .order("started_at", { ascending: false })
          .limit(30),
        supabase
          .from("attempts")
          .select("is_correct, questions(section,skill)")
          .eq("user_id", uid)
          .limit(1000),
        getStaffRole(uid),
        listAttendance(uid).catch(() => [] as LessonAttendance[]),
        supabase.from("daily_tests").select("id").eq("date", today).maybeSingle(),
      ]);
      setName(prof?.full_name || prof?.first_name || "Student");
      setAvatarRef(prof?.avatar_url ?? null);
      setBadgeScore(prof?.badge_score ?? null);
      setBadgeLabel(prof?.badge_label ?? null);
      setBadgeColor(prof?.badge_color ?? null);
      setUid(uid);
      setSp((spData as StudentProfile) ?? null);
      setSessions((sess as Session[]) ?? []);
      setAttempts((att as unknown as AttemptRow[]) ?? []);
      setStaffRole(role);
      setAttendance(lessonAtt);
      setDailyExists(!!dt);
      setLoading(false);
    })();
  }, [today]);

  const mocks = sessions;
  const dailyDoneToday = sp?.last_daily_completed_date === today;

  const latest = useMemo(() => latestMockSummary(mocks), [mocks]);
  const [celebrateOpen, setCelebrateOpen] = useState(false);
  const reached =
    uid != null &&
    sp?.target_score != null &&
    latest != null &&
    !latest.incomplete &&
    latest.source === "mock" &&
    latest.score >= sp.target_score;

  useEffect(() => {
    if (!reached || !uid || sp?.target_score == null) return;
    try {
      if (localStorage.getItem(`beyondsat.celebrated-target:${uid}:${sp.target_score}`) === "1") return;
    } catch {
      return;
    }
    setCelebrateOpen(true);
  }, [reached, uid, sp?.target_score]);

  function rememberTarget(target = sp?.target_score) {
    if (!uid || target == null) return;
    try {
      localStorage.setItem(`beyondsat.celebrated-target:${uid}:${target}`, "1");
    } catch {
      /* private mode */
    }
    setCelebrateOpen(false);
  }

  const testsTakenCount = useMemo(() => countMockTestsTaken(mocks), [mocks]);

  const avg = useMemo(() => {
    const mockScores = mocks
      .filter((m) => m.type === "mock" && m.completed_at)
      .map((s) => completedSessionScore(s))
      .filter((v): v is number => v != null);
    if (mockScores.length === 0) return null;
    const mean = mockScores.reduce((a, b) => a + b, 0) / mockScores.length;
    return {
      total: Math.round(mean),
      best: Math.max(...mockScores),
      count: mockScores.length,
    };
  }, [mocks]);

  const trend = useMemo(() => buildMockTrend(mocks, 6), [mocks]);
  const chartTrend = useMemo(() => chartReadyTrend(trend), [trend]);

  const accuracy = useMemo(() => {
    const graded = attempts.filter((a) => a.is_correct != null);
    if (graded.length === 0) return null;
    const bySection = (section: "reading_writing" | "math") => {
      const rows = graded.filter((a) => a.questions?.section === section);
      if (rows.length === 0) return null;
      return Math.round((rows.filter((a) => a.is_correct).length / rows.length) * 100);
    };
    return {
      overall: Math.round((graded.filter((a) => a.is_correct).length / graded.length) * 100),
      rw: bySection("reading_writing"),
      math: bySection("math"),
      answered: graded.length,
    };
  }, [attempts]);

  const radarData = useMemo(() => {
    const skills = [...RW_SKILLS, ...MATH_SKILLS];
    const counts: Record<string, { c: number; t: number }> = {};
    skills.forEach((s) => (counts[s] = { c: 0, t: 0 }));
    for (const a of attempts) {
      const sk = a.questions?.skill;
      if (!sk || !(sk in counts)) continue;
      counts[sk].t += 1;
      if (a.is_correct) counts[sk].c += 1;
    }
    return skills.map((s) => ({
      skill: shortSkill(s),
      value: counts[s].t === 0 ? 0 : Math.round((counts[s].c / counts[s].t) * 100),
    }));
  }, [attempts]);

  const weakest = useMemo(() => {
    const withData = radarData.filter((r) => r.value > 0);
    if (withData.length === 0) return null;
    return withData.sort((a, b) => a.value - b.value)[0];
  }, [radarData]);

  /* `exam_date` is a DATE ("YYYY-MM-DD"); `new Date()` would read it as UTC
     midnight and come out a day short west of Greenwich. Compare local
     midnights instead so the countdown matches the date the user picked. */
  const daysToExam = sp?.exam_date
    ? Math.max(
        0,
        Math.round(
          (parseLocalDate(sp.exam_date).getTime() - parseLocalDate(todayYmd()).getTime()) /
            86400000,
        ),
      )
    : null;

  if (loading) return <DashboardSkeleton />;

  return (
    <div className="space-y-6">
      <DashboardNotificationStack />
      {uid && sp?.target_score != null && latest && !latest.incomplete && (
        <TargetReachedDialog
          open={celebrateOpen}
          score={latest.score}
          target={sp.target_score}
          userId={uid}
          onContinue={() => rememberTarget()}
          onSaved={(next) => {
            rememberTarget();
            setSp((current) => (current ? { ...current, ...next } : current));
          }}
        />
      )}
      <PageHead
        title={`Welcome back, ${name.split(" ")[0]}.`}
        subtitle={
          sp?.target_score
            ? `Target ${sp.target_score}${daysToExam != null ? ` · ${daysToExam} days to exam` : ""}.`
            : "Let's build your prep plan."
        }
        action={
          <span className="inline-flex items-center gap-2">
            <PersonAvatar avatarUrl={avatarRef} name={name} size="md" />
            <ScoreBadge score={badgeScore} label={badgeLabel} color={badgeColor} />
            {staffRole ? (
              <Link
                to={staffHome(staffRole)}
                className="btn-brand group inline-flex items-center gap-2 rounded-xl bg-grad-brand px-4 py-2.5 text-sm font-bold text-white"
              >
                <Shield className="h-4 w-4" />
                {staffRole === "admin"
                  ? "Admin Panel"
                  : staffRole === "teacher"
                    ? "Teaching"
                    : staffRole === "support_teacher"
                      ? "Support Panel"
                      : "Editor Panel"}
                <ArrowRight className="arrow-slide h-4 w-4" />
              </Link>
            ) : null}
          </span>
        }
      />

      {/* Hero row: headline score + accuracy gauge */}
      <div className="grid gap-5 lg:grid-cols-5">
        <ProgressPanel latest={latest} trend={trend} chartTrend={chartTrend} target={sp?.target_score ?? null} />
        <div className="relative lg:col-span-2">
          <AccuracyPanel accuracy={accuracy} />
        </div>
      </div>

      {/* Stat chips */}
      <div className="grid grid-cols-2 gap-4 stagger lg:grid-cols-4">
        <StatTile icon={ClipboardList} value={testsTakenCount} label="Tests taken" accent="slate" />
        <StatTile icon={BarChart3} value={avg?.total ?? 0} label="Average score" accent="brand" />
        <StatTile icon={Trophy} value={avg?.best ?? 0} label="Best score" accent="amber" />
        <StatTile
          icon={Target}
          value={accuracy?.overall ?? 0}
          suffix="%"
          label="Accuracy"
          accent="emerald"
        />
      </div>

      <Panel>
        <AttendanceGrid rows={attendance} />
      </Panel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <DailyPanel
          done={dailyDoneToday}
          streak={liveStreak(sp)}
          dailyExists={dailyExists}
        />
        <StreakPanel
          current={liveStreak(sp)}
          longest={sp?.longest_streak ?? 0}
          daysToExam={daysToExam}
        />
        <FocusNextPanel
          className="lg:col-span-2"
          recs={buildRecs(sp, weakest)}
          weakestSkill={weakest?.skill ?? null}
          accuracy={accuracy?.overall ?? null}
          latestScore={latest?.score ?? null}
          targetScore={sp?.target_score ?? null}
        />
        <RadarPanel data={radarData} hasData={attempts.length > 0} weakest={weakest} />
        <HistoryPanel mocks={mocks} />
        <LessonsShortcutPanel />
      </div>
    </div>
  );
}

/**
 * Headline score + trend. The focal panel of the page, so it gets the ambient
 * glow and the gradient hairline; everything else stays flat by comparison.
 */
function ProgressPanel({
  latest,
  trend,
  chartTrend,
  target,
}: {
  latest: ReturnType<typeof latestMockSummary>;
  trend: MockTrendPoint[];
  chartTrend: MockTrendPoint[];
  target: number | null;
}) {
  const band = latest && !latest.incomplete ? scoreBand(latest.score) : null;
  const gap = latest && !latest.incomplete && target != null ? target - latest.score : null;
  const completedCount = trend.filter((t) => !t.incomplete).length;

  return (
    <Panel tone="soft" className="ring-grad overflow-hidden lg:col-span-3">
      <PanelGlow />
      <div className="relative">
        <PanelHead
          label="Your progress"
          icon={Gauge}
          hint={
            latest?.at
              ? latest.incomplete
                ? `In progress · ${latest.progressPct ?? 0}% answered`
                : latest.source === "mock"
                  ? `Latest mock · ${format(new Date(latest.at), "MMM d, yyyy")}`
                  : latest.source === "daily"
                    ? `Latest daily test · ${format(new Date(latest.at), "MMM d, yyyy")}`
                    : `Latest practice · ${format(new Date(latest.at), "MMM d, yyyy")}`
              : "No scored tests yet"
          }
          action={
            target != null ? (
              <span className="rounded-full bg-brand-800 px-2.5 py-1 text-[10px] font-bold text-white ring-1 ring-brand-400/40">
                Target {target}
              </span>
            ) : undefined
          }
        />

        <div className="mt-3 flex items-end gap-2">
          <span className="pop-in text-5xl font-black leading-none tracking-tight text-white md:text-6xl">
            <AnimatedNumber value={latest?.score ?? 0} />
          </span>
          <span className="pb-1 text-sm font-medium text-brand-100">/ 1600</span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {band && !latest?.incomplete && <Badge label={band.label} tone={band.tone as Tone} />}
          {latest?.incomplete && (
            <Badge label={`${latest.progressPct ?? 0}% complete`} tone="fair" />
          )}
          {latest?.delta != null && !latest.incomplete && (
            <Delta value={latest.delta} suffix="vs last test" />
          )}
          {gap != null && gap > 0 && (
            <span className="text-[11px] font-semibold text-brand-100">{gap} points to target</span>
          )}
          {gap != null && gap <= 0 && <Badge label="Target reached" tone="excellent" />}
          {!latest && (
            <span className="text-xs text-brand-100">
              Your score appears here after your first mock exam.
            </span>
          )}
        </div>

        <div className="mt-5 h-[188px]">
          {trend.length < 1 ? (
            <EmptyState
              className="h-full"
              icon={BarChart3}
              title="No trend yet"
              body="Finish a mock exam and your 400–1600 score starts charting here."
              action={
                <Link
                  to="/practice"
                  className="btn-brand group inline-flex items-center gap-1.5 rounded-lg bg-grad-brand px-3.5 py-2 text-xs font-bold text-white"
                >
                  Take a mock <ArrowRight className="arrow-slide h-3.5 w-3.5" />
                </Link>
              }
            />
          ) : (
            <>
              {completedCount === 1 ? (
                <p className="mb-2 text-xs text-brand-100">
                  {latest?.source === "mock"
                    ? "One scored mock recorded — keep going to compare your trend."
                    : "One finished set so far. Analysis uses a full mock for the 400–1600 score."}
                </p>
              ) : null}
            <ResponsiveContainer width="100%" height="100%" minHeight={188}>
              <AreaChart data={chartTrend} margin={{ top: 12, right: 12, bottom: 0, left: -12 }}>
                {/* Soft brand wash under the line — lighter than the stroke so
                    the data reads first and the fill is only atmosphere. */}
                <defs>
                  <linearGradient id="dashTrend" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#C6C5DA" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="#C6C5DA" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#535291" strokeOpacity={0.55} vertical={false} />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#C6C5DA", fontSize: 11, fontWeight: 600 }}
                  dy={6}
                />
                <YAxis
                  domain={[400, 1600]}
                  ticks={[400, 800, 1200, 1600]}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#C6C5DA", fontSize: 10 }}
                />
                <Tooltip content={<ChartTip suffix=" / 1600" />} />
                <Area
                  type="monotone"
                  dataKey="score"
                  stroke="#FFFFFF"
                  strokeWidth={2.5}
                  fill="url(#dashTrend)"
                  dot={(props: {
                    cx?: number;
                    cy?: number;
                    index?: number;
                    payload?: MockTrendPoint;
                  }) => {
                    if (props.payload?.anchor) return <g key={props.index} />;
                    const incomplete = props.payload?.incomplete;
                    return (
                      <circle
                        key={props.index}
                        cx={props.cx}
                        cy={props.cy}
                        r={4}
                        fill="#0B0761"
                        stroke={incomplete ? "#94a3b8" : "#FFFFFF"}
                        strokeWidth={2}
                        strokeDasharray={incomplete ? "3 2" : undefined}
                      />
                    );
                  }}
                  activeDot={{ r: 6, fill: "#535291", stroke: "#fff", strokeWidth: 2.5 }}
                  animationDuration={900}
                />
              </AreaChart>
            </ResponsiveContainer>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** Radial accuracy gauge + per-section split. */
function AccuracyPanel({
  accuracy,
}: {
  accuracy: { overall: number; rw: number | null; math: number | null; answered: number } | null;
}) {
  const pct = accuracy?.overall ?? 0;
  const tone: Tone = pct >= 90 ? "excellent" : pct >= 75 ? "good" : pct >= 60 ? "fair" : "low";
  const label =
    pct >= 90
      ? "Excellent"
      : pct >= 75
        ? "Strong"
        : pct >= 60
          ? "Fair"
          : pct > 0
            ? "Building"
            : "No data";

  return (
    <Panel className="lg:col-span-2">
      <PanelHead label="Overall accuracy" icon={Target} />

      <div className="relative mx-auto mt-4 h-[164px] w-[164px]">
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart
            data={[{ name: "accuracy", value: pct }]}
            innerRadius="74%"
            outerRadius="100%"
            startAngle={90}
            endAngle={-270}
          >
            <defs>
              {/* Light end of the ramp, so the arc stays legible against the
                  #090654 track it sits on. */}
              <linearGradient id="dashGauge" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#C6C5DA" />
              </linearGradient>
            </defs>
            <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
            <RadialBar
              dataKey="value"
              cornerRadius={14}
              fill="url(#dashGauge)"
              background={{ fill: "#090654" }}
              animationDuration={1100}
            />
          </RadialBarChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <div className="text-3xl font-black leading-none text-white">
            <AnimatedNumber value={pct} suffix="%" />
          </div>
          <div className="mt-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-100">
            {label}
          </div>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        <MeterRow label="Reading & Writing" value={accuracy?.rw ?? null} barClass="bg-white" />
        <MeterRow label="Math" value={accuracy?.math ?? null} barClass="bg-brand-200" />
      </div>

      <p className="mt-4 text-[11px] text-brand-100">
        {accuracy
          ? `Across ${accuracy.answered.toLocaleString()} graded answers.`
          : "Answer some questions to see this."}
      </p>
      <span className="sr-only">
        Accuracy {pct} percent, rated {label}.
      </span>
    </Panel>
  );
}

/** Today's daily test — the one saturated surface on the page. */
function LessonsShortcutPanel() {
  return (
    <Panel interactive>
      <PanelHead label="Lessons" icon={BookOpen} />
      <h3 className="mt-3 text-lg font-black text-white">Taught walkthroughs</h3>
      <p className="mt-1 text-sm text-brand-100">
        Reading & Writing and Math topics with notes, video, and a playlist.
      </p>
      <Link
        to="/lessons"
        className="group mt-4 inline-flex items-center gap-2 text-sm font-bold text-brand-200"
      >
        Browse lessons
        <ArrowRight className="arrow-slide h-4 w-4" />
      </Link>
    </Panel>
  );
}

function DailyPanel({
  done,
  streak,
  dailyExists,
}: {
  done: boolean;
  streak: number;
  dailyExists: boolean;
}) {
  const unavailable = !dailyExists;
  const title = unavailable
    ? "No daily test today"
    : done
      ? "Today's done."
      : "Keep your streak alive";
  const subtitle = unavailable
    ? "Check back when your teacher posts today's set — or jump into Practice."
    : done
      ? `You're ${streak} ${streak === 1 ? "day" : "days"} deep. Come back tomorrow to extend it.`
      : "A quick mixed set. 10–15 minutes, and it feeds your streak.";
  const ctaTo = unavailable || done ? "/practice" : "/practice/daily";
  const ctaLabel = unavailable ? "Browse practice" : done ? "Practice more" : "Start today's test";

  return (
    <Panel tone="brand" className="overflow-hidden lg:col-span-2">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="drift absolute -right-10 -top-16 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
        <div className="spin-slow absolute -bottom-24 -left-16 h-56 w-56 rounded-full border border-white/10" />
      </div>
      <div className="relative flex h-full flex-col">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ring-1 ring-white/20">
              <Sparkles className="h-3 w-3" /> Today's daily test
            </span>
            <h2 className="mt-3 text-2xl font-black tracking-tight text-white">{title}</h2>
            <p className="mt-1.5 max-w-md text-sm text-brand-100">{subtitle}</p>
          </div>
          {/* Lit state reads through fill rather than a warm hue — the palette
              is white + #0B0761 only. */}
          <Flame
            className={
              "h-11 w-11 shrink-0 " + (done && dailyExists ? "fill-white text-white" : "text-brand-200")
            }
          />
        </div>
        <Link
          to={ctaTo}
          className="group mt-6 inline-flex w-fit items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-brand-700 tap shadow-lg shadow-brand-900/30 hover:bg-brand-50"
        >
          {ctaLabel}
          <ArrowRight className="arrow-slide h-4 w-4" />
        </Link>
      </div>
    </Panel>
  );
}

/** Streak counter with the exam countdown tucked underneath. */
function StreakPanel({
  current,
  longest,
  daysToExam,
}: {
  current: number;
  longest: number;
  daysToExam: number | null;
}) {
  return (
    <Panel interactive>
      <PanelHead label="Win streak" icon={Flame} tone="warm" />
      <div className="mt-3 flex items-baseline gap-2">
        <span className="pop-in text-5xl font-black leading-none text-white">
          <AnimatedNumber value={current} />
        </span>
        <span className="text-sm text-brand-100">{current === 1 ? "day" : "days"}</span>
      </div>

      {/* Longest streak as the bar's ceiling, so the fill reads as
          "how close am I to my own record". */}
      <div className="mt-4">
        <MeterRow
          label="Personal best"
          value={current}
          max={Math.max(longest, current, 1)}
          barClass="bg-gradient-to-r from-brand-200 to-white"
          display={`${longest} ${longest === 1 ? "day" : "days"}`}
        />
      </div>

      {/* Exam countdown sits in the deep shade so it reads as a nested box
          inside the brand panel rather than a light cut-out. */}
      <div className="mt-4 flex items-center gap-2 rounded-xl bg-brand-800 px-3 py-2.5 text-xs ring-1 ring-brand-400/40">
        <CalendarClock className="h-4 w-4 shrink-0 text-brand-200" />
        <span className="text-brand-100">
          {daysToExam != null ? (
            <>
              <b className="text-white">{daysToExam}</b> days until your exam
            </>
          ) : (
            "Set an exam date in your profile"
          )}
        </span>
      </div>
    </Panel>
  );
}

/** Per-skill accuracy radar. */
function RadarPanel({
  data,
  hasData,
  weakest,
}: {
  data: { skill: string; value: number }[];
  hasData: boolean;
  weakest: { skill: string; value: number } | null;
}) {
  return (
    <Panel className="lg:col-span-2">
      <PanelHead
        label="Skill radar"
        icon={BarChart3}
        hint={weakest ? `Weakest: ${weakest.skill} at ${weakest.value}%` : undefined}
      />
      <div className="mt-2 h-72">
        {!hasData ? (
          <EmptyState
            className="h-full"
            icon={Target}
            title="Radar is empty"
            body="Answer questions across the eight SAT skill areas and your strengths map out here."
            action={
              <Link
                to="/practice"
                className="btn-ghost inline-flex items-center gap-1.5 rounded-lg border border-brand-300 bg-brand-400 px-3.5 py-2 text-xs font-bold text-white"
              >
                Start practising
              </Link>
            }
          />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart data={data} outerRadius="74%">
              <defs>
                <linearGradient id="dashRadar" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#C6C5DA" stopOpacity={0.16} />
                </linearGradient>
              </defs>
              <PolarGrid stroke="#535291" />
              <PolarAngleAxis
                dataKey="skill"
                tick={{ fill: "#C6C5DA", fontSize: 10.5, fontWeight: 600 }}
              />
              <PolarRadiusAxis angle={90} domain={[0, 100]} tick={false} axisLine={false} />
              <Tooltip content={<ChartTip suffix="% accuracy" />} />
              <Radar
                name="Accuracy"
                dataKey="value"
                stroke="#FFFFFF"
                fill="url(#dashRadar)"
                strokeWidth={2}
                animationDuration={900}
              />
            </RadarChart>
          </ResponsiveContainer>
        )}
      </div>
    </Panel>
  );
}

/** Recent mock exams, newest first. */
function HistoryPanel({ mocks }: { mocks: Session[] }) {
  return (
    <Panel>
      <PanelHead label="Test history" icon={ClipboardList} tone="muted" />
      {mocks.filter((m) => m.completed_at).length === 0 ? (
        <EmptyState
          className="mt-4"
          icon={ClipboardList}
          title="No completed tests yet"
          body="Practice sets, daily tests, and mock exams all show up here once you finish them."
          action={
            <Link
              to="/practice"
              className="btn-brand group inline-flex items-center gap-1.5 rounded-lg bg-grad-brand px-3.5 py-2 text-xs font-bold text-white"
            >
              Take one <ArrowRight className="arrow-slide h-3.5 w-3.5" />
            </Link>
          }
        />
      ) : (
        <ul className="mt-2 divide-y divide-brand-400/30 stagger-fast">
          {mocks
            .filter((m) => m.completed_at)
            .slice(0, 6)
            .map((m) => (
            <li
              key={m.id}
              className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-brand-800"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-white">
                  {m.completed_at ? format(new Date(m.completed_at), "MMM d, yyyy") : "—"}
                </div>
                <div className="text-xs text-brand-100">
                  {m.type === "mock"
                    ? `Mock · R&W ${m.rw_score ?? "—"} · Math ${m.math_score ?? "—"}`
                    : `${m.type === "daily" ? "Daily" : "Practice"} · ${m.correct_count ?? "—"}/${m.total_questions ?? "—"} correct`}
                </div>
              </div>
              <div className="shrink-0 text-xl font-black tabular-nums text-white">
                {m.type === "mock"
                  ? (completedSessionScore(m) ?? "—")
                  : (m.correct_count ?? "—")}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * Recharts tooltip. The default is a white box with a hard border; this matches
 * the app's rounded, shadowed surfaces instead.
 */
function ChartTip({
  active,
  payload,
  label,
  suffix = "",
}: {
  active?: boolean;
  payload?: { value?: number | string; payload?: MockTrendPoint }[];
  label?: string | number;
  suffix?: string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  if (row?.anchor) return null;
  return (
    <div className="rounded-xl border border-brand-400/40 bg-brand-600/95 px-3 py-2 shadow-float backdrop-blur">
      {label != null && (
        <div className="text-[10px] font-bold uppercase tracking-wider text-brand-200">{label}</div>
      )}
      <div className="text-sm font-black tabular-nums text-white">
        {payload[0].value}
        <span className="text-xs font-medium text-brand-100">{suffix}</span>
      </div>
    </div>
  );
}

/** Loading state that mirrors the real layout, so nothing jumps on arrival. */
function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-4 w-48" />
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Skeleton className="h-[360px] rounded-2xl lg:col-span-3" />
        <Skeleton className="h-[360px] rounded-2xl lg:col-span-2" />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[74px] rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Skeleton className="h-52 rounded-2xl lg:col-span-2" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
    </div>
  );
}

function shortSkill(s: string) {
  return s
    .replace("Standard English Conventions", "SE Conv.")
    .replace("Problem-Solving and Data Analysis", "PS & Data")
    .replace("Geometry and Trigonometry", "Geo & Trig")
    .replace("Information and Ideas", "Info & Ideas")
    .replace("Craft and Structure", "Craft & Str.")
    .replace("Expression of Ideas", "Expression")
    .replace("Advanced Math", "Adv. Math");
}

function buildRecs(
  sp: StudentProfile | null,
  weakest: { skill: string; value: number } | null,
): { title: string; desc: string; to: "/practice" }[] {
  const recs: { title: string; desc: string; to: "/practice" }[] = [];
  if (weakest) {
    recs.push({
      title: `Drill ${weakest.skill}`,
      desc: `Your weakest area at ${weakest.value}% accuracy.`,
      to: "/practice",
    });
  }
  if (sp?.fears?.includes("Running out of time")) {
    recs.push({
      title: "Timed mixed set",
      desc: "Build pace with a strict-timer practice set.",
      to: "/practice",
    });
  }
  if (sp?.level === "Just starting" || sp?.level === "Beginner") {
    recs.push({
      title: "Foundations: Algebra",
      desc: "Start with easy-medium Algebra to lock in fundamentals.",
      to: "/practice",
    });
  } else {
    recs.push({
      title: "Full mock exam",
      desc: "Benchmark where you are with a full-length mock exam.",
      to: "/practice",
    });
  }
  if (recs.length < 3) {
    recs.push({
      title: "Today's daily test",
      desc: "Short, mixed, and keeps your streak alive.",
      to: "/practice",
    });
  }
  return recs.slice(0, 3);
}

function TargetReachedDialog({
  open,
  score,
  target,
  userId,
  onContinue,
  onSaved,
}: {
  open: boolean;
  score: number;
  target: number;
  userId: string;
  onContinue: () => void;
  onSaved: (next: { target_score: number; target_rw: number; target_math: number }) => void;
}) {
  const [rw, setRw] = useState("");
  const [math, setMath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reading = Number(rw);
  const maths = Number(math);
  const atCeiling = target >= 1600;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const check = validateNextTarget(reading, maths, target);
    if (check === "ceiling") {
      setError("1600 is the top of the SAT scale.");
      return;
    }
    if (check === "reading") {
      setError("Reading must be a whole number from 200 to 800.");
      return;
    }
    if (check === "math") {
      setError("Math must be a whole number from 200 to 800.");
      return;
    }
    if (check === "low") {
      setError(`The new target must be higher than ${target}.`);
      return;
    }
    if (check === "high") {
      setError("The target cannot be higher than 1600.");
      return;
    }
    const total = check.total;
    setBusy(true);
    setError(null);
    const next = { target_rw: reading, target_math: maths, target_score: total };
    const { data, error: updateError } = await supabase
      .from("student_profiles")
      .update(next)
      .eq("user_id", userId)
      .select("user_id")
      .maybeSingle();
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    if (!data) {
      toast.error("Could not save the new target.");
      return;
    }
    toast.success(`New target is ${total}`);
    onSaved(next);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onContinue()}>
      <DialogContent className="border-brand-400/40 bg-brand-800 text-white">
        <DialogHeader>
          <DialogTitle className="text-white">You reached {target}</DialogTitle>
          <DialogDescription className="text-brand-100">
            {atCeiling
              ? "1600 is the top of the SAT scale. There is no higher target."
              : `Your latest mock is ${score}. Reading and Math each run from 200 to 800, and they add up to the new target.`}
          </DialogDescription>
        </DialogHeader>
        {atCeiling ? (
          <div className="flex justify-end">
            <button
              type="button"
              className="btn-brand rounded-full bg-brand-400 px-4 py-2 text-sm font-bold text-white"
              onClick={onContinue}
            >
              Continue
            </button>
          </div>
        ) : (
        <form onSubmit={(event) => void save(event)} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-bold text-white">
              Reading 200–800
              <input
                className="mt-1 w-full rounded-lg border border-brand-400/40 bg-brand-900 px-3 py-2 text-sm text-white"
                inputMode="numeric"
                value={rw}
                onChange={(event) => setRw(event.target.value.replace(/\D/g, "").slice(0, 3))}
              />
            </label>
            <label className="block text-xs font-bold text-white">
              Math 200–800
              <input
                className="mt-1 w-full rounded-lg border border-brand-400/40 bg-brand-900 px-3 py-2 text-sm text-white"
                inputMode="numeric"
                value={math}
                onChange={(event) => setMath(event.target.value.replace(/\D/g, "").slice(0, 3))}
              />
            </label>
          </div>
          {error && <p className="text-sm font-semibold text-white">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="rounded-full px-4 py-2 text-sm font-bold text-white"
              onClick={onContinue}
            >
              Continue
            </button>
            <button
              type="submit"
              disabled={busy}
              className="btn-brand rounded-full bg-brand-400 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy ? "Saving…" : "Set a new target"}
            </button>
          </div>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
