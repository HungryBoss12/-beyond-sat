import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Flame,
  Target,
  ArrowRight,
  Shield,
  ClipboardList,
  BarChart3,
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
import { computeExamCountdown, type ExamCountdown } from "@/lib/exam-dates";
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
        supabase
          .from("profiles")
          .select("full_name,first_name,avatar_url,badge_score,badge_label,badge_color")
          .eq("id", uid)
          .maybeSingle(),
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
      if (localStorage.getItem(`beyondsat.celebrated-target:${uid}:${sp.target_score}`) === "1")
        return;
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

  const countdown = useMemo(() => computeExamCountdown(sp?.exam_date, today), [sp?.exam_date, today]);

  if (loading) return <DashboardSkeleton />;

  const firstName = name.split(" ")[0] || "Student";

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

      {/* Command Header */}
      <header className="border-b border-[var(--sx-border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />
            <span className="sx-eyebrow">BeyondSAT // Student Telemetry</span>
          </div>
          <ExamStatusChip countdown={countdown} />
        </div>

        <div className="mt-4 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h1 className="text-3xl font-normal tracking-tight text-white md:text-4xl">
              Welcome back, {firstName}.
            </h1>
            <p className="mt-1.5 font-mono text-xs uppercase tracking-[0.08em] text-brand-200">
              {sp?.target_score ? (
                <>
                  Target <span className="text-white">{sp.target_score}</span>
                  {" · "}
                  {countdown.status === "upcoming"
                    ? `${countdown.days} ${countdown.days === 1 ? "day" : "days"} to ${countdown.formattedDate}`
                    : countdown.status === "today"
                      ? `Exam day · ${countdown.formattedDate}`
                      : countdown.status === "passed"
                        ? `Exam passed (${countdown.formattedDate}) · update date in profile`
                        : "Set an upcoming SAT exam date in profile"}
                </>
              ) : (
                "Telemetry ready · build your prep plan"
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
            <PersonAvatar avatarUrl={avatarRef} name={name} size="md" />
            <ScoreBadge score={badgeScore} label={badgeLabel} color={badgeColor} />
            {staffRole ? (
              <Link
                to={staffHome(staffRole)}
                className="sx-pill-primary group px-5 py-2.5 text-sm"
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
            ) : (
              <Link to="/practice" className="sx-pill-primary group px-5 py-2.5 text-sm">
                Start Practice
                <ArrowRight className="arrow-slide h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* 4-Column Hairline Telemetry Strip */}
      <section
        aria-label="Key metrics"
        className="sx-strip grid grid-cols-2 divide-y divide-[var(--sx-border)] overflow-hidden lg:grid-cols-4 lg:divide-x lg:divide-y-0"
      >
        <TelemetryCell code="01" label="Tests taken" value={testsTakenCount} />
        <TelemetryCell code="02" label="Average score" value={avg?.total ?? 0} />
        <TelemetryCell code="03" label="Peak score" value={avg?.best ?? 0} />
        <TelemetryCell code="04" label="Accuracy" value={accuracy?.overall ?? 0} suffix="%" />
      </section>

      {/* Primary Analytical Row */}
      <div className="grid gap-5 lg:grid-cols-12">
        <ProgressPanel
          latest={latest}
          trend={trend}
          chartTrend={chartTrend}
          target={sp?.target_score ?? null}
        />
        <AccuracyPanel accuracy={accuracy} />
      </div>

      {/* Attendance Matrix */}
      <section className="sx-panel p-5 md:p-6">
        <AttendanceGrid rows={attendance} variant="spacexai" />
      </section>

      {/* Daily Mission + Streak & Exam Countdown */}
      <div className="grid gap-5 lg:grid-cols-12">
        <DailyPanel
          done={dailyDoneToday}
          streak={liveStreak(sp)}
          dailyExists={dailyExists}
        />
        <StreakPanel
          current={liveStreak(sp)}
          longest={sp?.longest_streak ?? 0}
          countdown={countdown}
        />
      </div>

      {/* Beyond AI Terminal Console */}
      <FocusNextPanel
        variant="spacexai"
        recs={buildRecs(sp, weakest)}
        weakestSkill={weakest?.skill ?? null}
        accuracy={accuracy?.overall ?? null}
        latestScore={latest?.score ?? null}
        targetScore={sp?.target_score ?? null}
      />

      {/* Skill Radar + Test History + Lessons Shortcut */}
      <div className="grid gap-5 lg:grid-cols-12">
        <RadarPanel data={radarData} hasData={attempts.length > 0} weakest={weakest} />
        <HistoryPanel mocks={mocks} />
        <LessonsShortcutPanel />
      </div>
    </div>
  );
}

function ExamStatusChip({ countdown }: { countdown: ExamCountdown }) {
  if (countdown.status === "upcoming") {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--sx-border-strong)] bg-[var(--sx-surface)] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-brand-100">
        <CalendarClock className="h-3.5 w-3.5 text-white" />
        T-{countdown.days}D · {countdown.formattedDate}
      </span>
    );
  }
  if (countdown.status === "today") {
    return (
      <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-wider text-[#060530]">
        <CalendarClock className="h-3.5 w-3.5" />
        Exam Day · {countdown.formattedDate}
      </span>
    );
  }
  return (
    <Link
      to="/profile"
      className="sx-pill-ghost px-3 py-1 text-[11px] uppercase tracking-wider"
    >
      <CalendarClock className="h-3.5 w-3.5" />
      {countdown.status === "passed"
        ? `Exam passed · pick next date`
        : "Set SAT exam date"}
      <ArrowRight className="h-3 w-3" />
    </Link>
  );
}

function TelemetryCell({
  code,
  label,
  value,
  suffix = "",
}: {
  code: string;
  label: string;
  value: number;
  suffix?: string;
}) {
  return (
    <div className="px-5 py-4 transition-colors hover:bg-white/[0.025]">
      <div className="flex items-center justify-between gap-2">
        <span className="sx-eyebrow">{label}</span>
        <span className="font-mono text-[10px] text-brand-300">{code}</span>
      </div>
      <div className="mt-2 font-mono text-3xl font-light tracking-tight text-white tabular-nums">
        <AnimatedNumber value={value} suffix={suffix} />
      </div>
    </div>
  );
}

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

  const hint = latest?.at
    ? latest.incomplete
      ? `IN PROGRESS · ${latest.progressPct ?? 0}% ANSWERED`
      : latest.source === "mock"
        ? `LATEST MOCK · ${format(new Date(latest.at), "MMM d, yyyy").toUpperCase()}`
        : latest.source === "daily"
          ? `LATEST DAILY · ${format(new Date(latest.at), "MMM d, yyyy").toUpperCase()}`
          : `LATEST PRACTICE · ${format(new Date(latest.at), "MMM d, yyyy").toUpperCase()}`
    : "NO SCORED TESTS YET";

  return (
    <section className="sx-panel sx-grid-bg overflow-hidden p-5 md:p-6 lg:col-span-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="sx-eyebrow">01 // Score Trajectory</div>
          <div className="mt-1 font-mono text-[11px] text-brand-200">{hint}</div>
        </div>
        {target != null ? (
          <span className="rounded-full border border-[var(--sx-border-strong)] bg-[var(--sx-well)] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-white">
            Target {target}
          </span>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-baseline gap-2.5">
        <span className="font-mono text-5xl font-light leading-none tracking-tight text-white tabular-nums md:text-6xl">
          <AnimatedNumber value={latest?.score ?? 0} />
        </span>
        <span className="font-mono text-sm text-brand-300">/ 1600</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 font-mono text-[11px]">
        {band && !latest?.incomplete && (
          <span className="rounded-full border border-[var(--sx-border-strong)] bg-[var(--sx-well)] px-2.5 py-0.5 uppercase tracking-wider text-white">
            {band.label}
          </span>
        )}
        {latest?.incomplete && (
          <span className="rounded-full border border-[var(--sx-border-strong)] bg-[var(--sx-well)] px-2.5 py-0.5 uppercase tracking-wider text-brand-100">
            {latest.progressPct ?? 0}% complete
          </span>
        )}
        {latest?.delta != null && !latest.incomplete && (
          <span className="rounded-full border border-[var(--sx-border)] bg-[var(--sx-well)] px-2.5 py-0.5 text-white tabular-nums">
            {latest.delta >= 0 ? `+${latest.delta}` : `−${Math.abs(latest.delta)}`} vs last
          </span>
        )}
        {gap != null && gap > 0 && (
          <span className="text-brand-200 tabular-nums">{gap} pts to target</span>
        )}
        {gap != null && gap <= 0 && (
          <span className="rounded-full bg-white px-2.5 py-0.5 font-medium uppercase tracking-wider text-[#060530]">
            Target reached
          </span>
        )}
        {!latest && (
          <span className="text-brand-200">
            Score telemetry begins after your first mock exam.
          </span>
        )}
      </div>

      <div className="mt-6 h-[196px]">
        {trend.length < 1 ? (
          <div className="grid h-full place-content-center justify-items-center rounded-md border border-dashed border-[var(--sx-border-strong)] bg-[var(--sx-well)]/70 px-4 text-center">
            <BarChart3 className="mb-2 h-5 w-5 text-brand-200" />
            <div className="text-sm font-medium text-white">No trend data yet</div>
            <p className="mt-1 max-w-xs text-xs text-brand-200">
              Finish a mock exam and your 400–1600 trajectory will plot here.
            </p>
            <Link to="/practice" className="sx-pill-primary mt-4 px-4 py-2 text-xs">
              Take a mock <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <>
            {completedCount === 1 ? (
              <p className="mb-2 font-mono text-[11px] text-brand-200">
                {latest?.source === "mock"
                  ? "One scored mock logged — complete another to plot delta."
                  : "One set logged. Full mocks plot the 400–1600 score curve."}
              </p>
            ) : null}
            <ResponsiveContainer width="100%" height="100%" minHeight={196}>
              <AreaChart data={chartTrend} margin={{ top: 10, right: 12, bottom: 0, left: -12 }}>
                <defs>
                  <linearGradient id="sxTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.18} />
                    <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="rgba(198,197,218,0.14)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  axisLine={{ stroke: "rgba(198,197,218,0.18)" }}
                  tickLine={false}
                  tick={{ fill: "#9F9FC2", fontSize: 10, fontFamily: "Geist Mono, monospace" }}
                  dy={6}
                />
                <YAxis
                  domain={[400, 1600]}
                  ticks={[400, 800, 1200, 1600]}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#9F9FC2", fontSize: 10, fontFamily: "Geist Mono, monospace" }}
                />
                <Tooltip content={<ChartTip suffix=" / 1600" />} />
                <Area
                  type="monotone"
                  dataKey="score"
                  stroke="#FFFFFF"
                  strokeWidth={2}
                  fill="url(#sxTrendFill)"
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
                        r={3.5}
                        fill="#060530"
                        stroke={incomplete ? "#9F9FC2" : "#FFFFFF"}
                        strokeWidth={2}
                        strokeDasharray={incomplete ? "3 2" : undefined}
                      />
                    );
                  }}
                  activeDot={{ r: 5, fill: "#FFFFFF", stroke: "#060530", strokeWidth: 2 }}
                  animationDuration={800}
                />
              </AreaChart>
            </ResponsiveContainer>
          </>
        )}
      </div>
    </section>
  );
}

function AccuracyPanel({
  accuracy,
}: {
  accuracy: { overall: number; rw: number | null; math: number | null; answered: number } | null;
}) {
  const pct = accuracy?.overall ?? 0;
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
    <section className="sx-panel flex flex-col justify-between p-5 md:p-6 lg:col-span-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="sx-eyebrow">02 // Accuracy</div>
          <h2 className="mt-1 text-base font-medium tracking-tight text-white">
            Section precision
          </h2>
        </div>
        <Target className="h-4 w-4 text-brand-200" />
      </div>

      <div className="relative mx-auto my-4 h-[156px] w-[156px]">
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart
            data={[{ name: "accuracy", value: pct }]}
            innerRadius="78%"
            outerRadius="100%"
            startAngle={90}
            endAngle={-270}
          >
            <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
            <RadialBar
              dataKey="value"
              cornerRadius={4}
              fill="#FFFFFF"
              background={{ fill: "rgba(198,197,218,0.12)" }}
              animationDuration={900}
            />
          </RadialBarChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <div className="font-mono text-3xl font-light leading-none text-white tabular-nums">
            <AnimatedNumber value={pct} suffix="%" />
          </div>
          <div className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-brand-200">
            {label}
          </div>
        </div>
      </div>

      <div className="space-y-3.5">
        <HairlineMeter label="Reading & Writing" value={accuracy?.rw ?? null} fillClass="bg-white" />
        <HairlineMeter label="Math" value={accuracy?.math ?? null} fillClass="bg-brand-200" />
      </div>

      <p className="mt-4 border-t border-[var(--sx-border)] pt-3 font-mono text-[11px] text-brand-200">
        {accuracy
          ? `Across ${accuracy.answered.toLocaleString()} graded answers.`
          : "Answer questions to populate precision metrics."}
      </p>
      <span className="sr-only">
        Accuracy {pct} percent, rated {label}.
      </span>
    </section>
  );
}

function HairlineMeter({
  label,
  value,
  max = 100,
  fillClass = "bg-white",
  display,
}: {
  label: string;
  value: number | null;
  max?: number;
  fillClass?: string;
  display?: string;
}) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate text-brand-100">{label}</span>
        <span className="shrink-0 font-mono font-medium tabular-nums text-white">
          {display ?? (value == null ? "—" : `${value}%`)}
        </span>
      </div>
      <div className="sx-meter-track mt-1.5">
        <div
          className={`h-full transition-[width] duration-700 ${fillClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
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
    ? "No daily set scheduled"
    : done
      ? "Today's set complete."
      : "Keep your streak active";
  const subtitle = unavailable
    ? "Check back when your teacher posts today's set — or launch a custom practice drill."
    : done
      ? `Current streak: ${streak} ${streak === 1 ? "day" : "days"}. Return tomorrow to extend it.`
      : "A focused 10–15 minute mixed set that advances your daily streak.";
  const ctaTo = unavailable || done ? "/practice" : "/practice/daily";
  const ctaLabel = unavailable ? "Browse practice" : done ? "Practice more" : "Start today's test";
  const statusTag = unavailable ? "STANDBY" : done ? "COMPLETE" : "ACTIVE";

  return (
    <section className="sx-panel sx-grid-bg flex flex-col justify-between p-5 md:p-6 lg:col-span-7">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="sx-eyebrow">06 // Daily Mission</span>
            <span className="rounded-full border border-[var(--sx-border-strong)] bg-[var(--sx-well)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-white">
              {statusTag}
            </span>
          </div>
          <h2 className="mt-3 text-2xl font-normal tracking-tight text-white">{title}</h2>
          <p className="mt-1.5 max-w-md text-sm text-brand-100">{subtitle}</p>
        </div>
        <Flame
          className={
            "h-9 w-9 shrink-0 " + (done && dailyExists ? "fill-white text-white" : "text-brand-300")
          }
        />
      </div>
      <div className="mt-6">
        <Link to={ctaTo} className="sx-pill-primary group px-5 py-2.5 text-sm">
          {ctaLabel}
          <ArrowRight className="arrow-slide h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}

function StreakPanel({
  current,
  longest,
  countdown,
}: {
  current: number;
  longest: number;
  countdown: ExamCountdown;
}) {
  return (
    <section className="sx-panel flex flex-col justify-between p-5 md:p-6 lg:col-span-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="sx-eyebrow">07 // Streak &amp; Exam</span>
          <Flame className="h-4 w-4 text-brand-200" />
        </div>
        <div className="mt-3 flex items-baseline gap-2">
          <span className="font-mono text-5xl font-light leading-none text-white tabular-nums">
            <AnimatedNumber value={current} />
          </span>
          <span className="font-mono text-xs uppercase tracking-wider text-brand-200">
            {current === 1 ? "day" : "days"}
          </span>
        </div>

        <div className="mt-5">
          <HairlineMeter
            label="Personal record"
            value={current}
            max={Math.max(longest, current, 1)}
            fillClass="bg-white"
            display={`${longest} ${longest === 1 ? "day" : "days"}`}
          />
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-3 rounded-md border border-[var(--sx-border)] bg-[var(--sx-well)] px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <CalendarClock className="h-4 w-4 shrink-0 text-brand-200" />
          <div className="min-w-0">
            {countdown.status === "upcoming" ? (
              <>
                <div className="font-mono text-xs font-medium text-white tabular-nums">
                  T-{countdown.days} {countdown.days === 1 ? "day" : "days"}
                </div>
                <div className="truncate font-mono text-[11px] text-brand-200">
                  Target SAT: {countdown.formattedDate}
                </div>
              </>
            ) : countdown.status === "today" ? (
              <>
                <div className="font-mono text-xs font-medium text-white">Exam day</div>
                <div className="truncate font-mono text-[11px] text-brand-200">
                  {countdown.formattedDate}
                </div>
              </>
            ) : countdown.status === "passed" ? (
              <>
                <div className="font-mono text-xs font-medium text-white">Exam date passed</div>
                <div className="truncate font-mono text-[11px] text-brand-200">
                  {countdown.formattedDate} · pick your next SAT
                </div>
              </>
            ) : (
              <>
                <div className="font-mono text-xs font-medium text-white">No exam date set</div>
                <div className="truncate font-mono text-[11px] text-brand-200">
                  Choose an upcoming 2026–2028 SAT date
                </div>
              </>
            )}
          </div>
        </div>
        <Link
          to="/profile"
          className="sx-pill-ghost shrink-0 px-3 py-1 text-[10px] uppercase tracking-wider"
        >
          {countdown.status === "upcoming" ? "Edit" : "Update"}
        </Link>
      </div>
    </section>
  );
}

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
    <section className="sx-panel p-5 md:p-6 lg:col-span-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="sx-eyebrow">09 // Skill Matrix</div>
          <h2 className="mt-1 text-base font-medium tracking-tight text-white">
            Domain proficiency
          </h2>
        </div>
        {weakest ? (
          <span className="rounded-full border border-[var(--sx-border)] bg-[var(--sx-well)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-brand-100">
            Focus: {weakest.skill} ({weakest.value}%)
          </span>
        ) : null}
      </div>

      <div className="mt-3 h-72">
        {!hasData ? (
          <div className="grid h-full place-content-center justify-items-center rounded-md border border-dashed border-[var(--sx-border-strong)] bg-[var(--sx-well)]/70 px-4 text-center">
            <Target className="mb-2 h-5 w-5 text-brand-200" />
            <div className="text-sm font-medium text-white">Radar awaiting data</div>
            <p className="mt-1 max-w-xs text-xs text-brand-200">
              Answer questions across the eight SAT skill areas to map your strengths.
            </p>
            <Link to="/practice" className="sx-pill-ghost mt-4 px-4 py-2 text-xs">
              Start practising
            </Link>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart data={data} outerRadius="72%">
              <PolarGrid stroke="rgba(198,197,218,0.18)" />
              <PolarAngleAxis
                dataKey="skill"
                tick={{ fill: "#C6C5DA", fontSize: 10, fontFamily: "Geist Mono, monospace" }}
              />
              <PolarRadiusAxis angle={90} domain={[0, 100]} tick={false} axisLine={false} />
              <Tooltip content={<ChartTip suffix="% accuracy" />} />
              <Radar
                name="Accuracy"
                dataKey="value"
                stroke="#FFFFFF"
                fill="#FFFFFF"
                fillOpacity={0.14}
                strokeWidth={1.75}
                animationDuration={800}
              />
            </RadarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

function HistoryPanel({ mocks }: { mocks: Session[] }) {
  const completed = mocks.filter((m) => m.completed_at).slice(0, 6);

  return (
    <section className="sx-panel flex flex-col p-5 md:p-6 lg:col-span-6">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="sx-eyebrow">10 // Test Log</div>
          <h2 className="mt-1 text-base font-medium tracking-tight text-white">Recent sessions</h2>
        </div>
        <ClipboardList className="h-4 w-4 text-brand-200" />
      </div>

      {completed.length === 0 ? (
        <div className="mt-4 grid flex-1 place-content-center justify-items-center rounded-md border border-dashed border-[var(--sx-border-strong)] bg-[var(--sx-well)]/70 px-4 py-8 text-center">
          <ClipboardList className="mb-2 h-5 w-5 text-brand-200" />
          <div className="text-sm font-medium text-white">No completed sessions yet</div>
          <p className="mt-1 max-w-xs text-xs text-brand-200">
            Practice sets, daily tests, and full mocks appear here once completed.
          </p>
          <Link to="/practice" className="sx-pill-primary mt-4 px-4 py-2 text-xs">
            Take one <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--sx-border)] border-t border-[var(--sx-border)]">
          {completed.map((m) => (
            <li
              key={m.id}
              className="flex items-center justify-between gap-3 py-3 transition-colors hover:bg-white/[0.025]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs uppercase tracking-wider text-white">
                    {m.completed_at ? format(new Date(m.completed_at), "MMM d, yyyy") : "—"}
                  </span>
                  <span className="rounded border border-[var(--sx-border)] bg-[var(--sx-well)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-brand-200">
                    {m.type}
                  </span>
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-brand-200">
                  {m.type === "mock"
                    ? `R&W ${m.rw_score ?? "—"} · Math ${m.math_score ?? "—"}`
                    : `${m.correct_count ?? "—"}/${m.total_questions ?? "—"} correct`}
                </div>
              </div>
              <div className="shrink-0 font-mono text-xl font-light tabular-nums text-white">
                {m.type === "mock" ? (completedSessionScore(m) ?? "—") : (m.correct_count ?? "—")}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function LessonsShortcutPanel() {
  return (
    <section className="sx-panel sx-panel-interactive flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6 lg:col-span-12">
      <div className="flex items-start gap-3.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-[var(--sx-border-strong)] bg-[var(--sx-well)] text-white">
          <BookOpen className="h-4 w-4" />
        </span>
        <div>
          <div className="sx-eyebrow">11 // Curriculum</div>
          <h3 className="mt-0.5 text-base font-medium tracking-tight text-white">
            Taught walkthroughs &amp; topic notes
          </h3>
          <p className="mt-0.5 text-xs text-brand-200">
            Structured Reading &amp; Writing and Math lessons with video explanations and playlists.
          </p>
        </div>
      </div>
      <Link
        to="/lessons"
        className="sx-pill-ghost group shrink-0 self-start px-4 py-2 text-xs uppercase tracking-wider sm:self-auto"
      >
        Browse lessons
        <ArrowRight className="arrow-slide h-3.5 w-3.5" />
      </Link>
    </section>
  );
}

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
    <div className="rounded-md border border-[var(--sx-border-strong)] bg-[#060530]/95 px-3 py-2 backdrop-blur">
      {label != null && (
        <div className="font-mono text-[10px] uppercase tracking-wider text-brand-200">{label}</div>
      )}
      <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-white">
        {payload[0].value}
        <span className="text-xs text-brand-200">{suffix}</span>
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-3 border-b border-[var(--sx-border)] pb-6">
        <div className="sx-skeleton h-3 w-48 rounded" />
        <div className="sx-skeleton h-9 w-72 rounded" />
        <div className="sx-skeleton h-4 w-56 rounded" />
      </div>
      <div className="sx-strip grid grid-cols-2 divide-x divide-[var(--sx-border)] lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2 px-5 py-4">
            <div className="sx-skeleton h-3 w-20 rounded" />
            <div className="sx-skeleton h-8 w-16 rounded" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="sx-panel sx-skeleton h-[360px] lg:col-span-7" />
        <div className="sx-panel sx-skeleton h-[360px] lg:col-span-5" />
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
      <DialogContent className="border-brand-400/40 bg-[#090647] text-white">
        <DialogHeader>
          <DialogTitle className="font-normal tracking-tight text-white">
            You reached {target}
          </DialogTitle>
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
              className="rounded-full bg-white px-4 py-2 text-sm font-medium text-[#060530]"
              onClick={onContinue}
            >
              Continue
            </button>
          </div>
        ) : (
          <form onSubmit={(event) => void save(event)} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="block font-mono text-xs text-brand-100">
                Reading 200–800
                <input
                  className="mt-1 w-full rounded-md border border-brand-400/40 bg-[#050428] px-3 py-2 font-mono text-sm text-white"
                  inputMode="numeric"
                  value={rw}
                  onChange={(event) => setRw(event.target.value.replace(/\D/g, "").slice(0, 3))}
                />
              </label>
              <label className="block font-mono text-xs text-brand-100">
                Math 200–800
                <input
                  className="mt-1 w-full rounded-md border border-brand-400/40 bg-[#050428] px-3 py-2 font-mono text-sm text-white"
                  inputMode="numeric"
                  value={math}
                  onChange={(event) => setMath(event.target.value.replace(/\D/g, "").slice(0, 3))}
                />
              </label>
            </div>
            {error && <p className="font-mono text-xs text-white">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="rounded-full px-4 py-2 text-sm font-medium text-brand-100 hover:text-white"
                onClick={onContinue}
              >
                Continue
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-white px-4 py-2 text-sm font-medium text-[#060530] disabled:opacity-60"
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
