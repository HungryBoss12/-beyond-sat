import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ScoreBadge } from "@/components/people/ScoreBadge";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  LogOut,
  Target,
  Flame,
  Trophy,
  ClipboardList,
  Pencil,
  Save,
  X,
  Loader2,
  Sparkles,
  KeyRound,
  Link2,
  Wallet,
  Award,
  Camera,
} from "lucide-react";
import { UserAvatar } from "@/components/people/UserAvatar";
import { AvatarPicker } from "@/components/people/AvatarPicker";
import { useAvatarUrls } from "@/lib/avatar/urls";
import { BIO_MAX } from "@/lib/avatar/paths";
import { getStaffRole } from "@/lib/admin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { formatGrade } from "@/lib/utils";
import { AdminSelect } from "@/components/admin/AdminSelect";
import { DateTimeField } from "@/components/ui/date-time-field";
import { HighlightShortcutsCard } from "@/components/HighlightShortcutsCard";
import { PageHead, Panel as Surface, PanelGlow, Skeleton } from "@/components/ui/panel";
import { HeadSkeleton, PanelGridSkeleton, ListSkeleton } from "@/components/ui/skeletons";
import { ClassChatSetupForm } from "@/components/classes/ClassChatSetupForm";
import { AttendanceGrid } from "@/components/classes/AttendanceGrid";
import {
  getChatProfile,
  listAttendance,
  type ChatProfile,
  type LessonAttendance,
} from "@/lib/classes";
import { linkGoogleAccount } from "@/lib/auth/google";
import { signOutCurrent } from "@/lib/auth/account-switcher";
import { pathAfterSignIn } from "@/lib/auth/after-sign-in";
import { displayAccountEmail } from "@/lib/auth/login-email";
import { studentBillingHome } from "@/lib/billing/api";
import { formatUzs } from "@/lib/billing/money";
import { loadNick, saveNick } from "@/lib/profile-nick";
import { BADGE_COLORS } from "@/lib/people/badge";

export const Route = createFileRoute("/_authenticated/profile")({
  component: Profile,
  head: () => ({
    meta: [
      { title: "Profile — BeyondSAT" },
      { name: "description", content: "Your BeyondSAT profile, stats, and history." },
    ],
  }),
});

type ProfileRow = {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  badge_score: number | null;
  badge_label: string | null;
  badge_color: string | null;
  city: string | null;
  school: string | null;
  grade: number | null;
  birth_date: string | null;
  bio: string | null;
  avatar_url: string | null;
};

type StudentRow = {
  target_score: number | null;
  target_rw: number | null;
  target_math: number | null;
  exam_date: string | null;
  time_bucket: string | null;
  fears: string[];
  level: string | null;
  current_streak: number;
  longest_streak: number;
};

type ExamDateOpt = { id: string; exam_date: string; label: string | null };

/* `exam_date` is a Postgres DATE, so it arrives as a bare "YYYY-MM-DD" and
   `new Date()` would read it as UTC midnight — one day early west of
   Greenwich. Build a local date instead so the day shown is the day stored. */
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

type Session = {
  id: string;
  type: "practice" | "daily" | "mock";
  score: number | null;
  rw_score: number | null;
  math_score: number | null;
  correct_count: number | null;
  total_questions: number | null;
  completed_at: string;
};

function Profile() {
  const navigate = useNavigate();
  const [uid, setUid] = useState<string>("");
  const [email, setEmail] = useState<string>("");
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [nick, setNick] = useState("");
  const [student, setStudent] = useState<StudentRow | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [attemptsTotal, setAttemptsTotal] = useState(0);
  const [correctTotal, setCorrectTotal] = useState(0);
  const [dateOptions, setDateOptions] = useState<ExamDateOpt[]>([]);
  const [chat, setChat] = useState<ChatProfile | null>(null);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const avatarUrls = useAvatarUrls([avatarPath]);
  const avatarSrc = avatarPath ? (avatarUrls.get(avatarPath) ?? null) : null;
  const [isStaff, setIsStaff] = useState(false);
  const [attendance, setAttendance] = useState<LessonAttendance[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingInfo, setEditingInfo] = useState(false);
  const [editingGoals, setEditingGoals] = useState(false);
  const [saving, setSaving] = useState(false);
  const [googleLinked, setGoogleLinked] = useState(false);
  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordInfo, setPasswordInfo] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  async function reloadChat(userId: string) {
    const [c, att] = await Promise.all([
      getChatProfile(userId).catch(() => null),
      listAttendance(userId).catch(() => [] as LessonAttendance[]),
    ]);
    setChat(c);
    setAttendance(att);
  }

  useEffect(() => {
    setAvatarPath(chat?.avatar_url ?? null);
  }, [chat?.avatar_url]);

  useEffect(() => {
    if (!uid) return;
    void getStaffRole(uid).then((role) => setIsStaff(role !== null));
  }, [uid]);

  useEffect(() => {
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const u = userData.user;
      if (!u) return;
      setUid(u.id);
      setEmail(displayAccountEmail(u.email) ?? "");
      setGoogleLinked((u.identities ?? []).some((i) => i.provider === "google"));
      const [{ data: p }, { data: sp }, { data: sess }, { data: att }, { data: dates }] =
        await Promise.all([
          supabase.from("profiles").select("*").eq("id", u.id).maybeSingle(),
          supabase.from("student_profiles").select("*").eq("user_id", u.id).maybeSingle(),
          supabase
            .from("test_sessions")
            .select("id,type,score,rw_score,math_score,correct_count,total_questions,completed_at")
            .eq("user_id", u.id)
            .not("completed_at", "is", null)
            .order("completed_at", { ascending: false })
            .limit(50),
          supabase.from("attempts").select("is_correct").eq("user_id", u.id),
          supabase
            .from("exam_dates")
            .select("id,exam_date,label")
            .eq("active", true)
            .gte("exam_date", todayYmd())
            .order("exam_date", { ascending: true }),
        ]);
      setProfile(p as ProfileRow | null);
      setNick(await loadNick(u.id).catch(() => ""));
      setStudent(sp as StudentRow | null);
      setSessions((sess ?? []) as Session[]);
      setDateOptions((dates ?? []) as ExamDateOpt[]);
      const rows = (att ?? []) as { is_correct: boolean | null }[];
      setAttemptsTotal(rows.length);
      setCorrectTotal(rows.filter((r) => r.is_correct).length);
      await reloadChat(u.id);
      setLoading(false);
    })();
  }, []);

  async function signOut() {
    const next = await signOutCurrent();
    if (next) {
      window.location.assign(await pathAfterSignIn());
      return;
    }
    navigate({ to: "/signin", replace: true });
  }

  async function handleLinkGoogle() {
    setGoogleError(null);
    setLinkingGoogle(true);
    try {
      await linkGoogleAccount();
    } catch (err) {
      setLinkingGoogle(false);
      const msg = (err as Error).message ?? "Could not connect Google.";
      setGoogleError(
        /already/i.test(msg)
          ? "That Google account is already used by another BeyondSAT user."
          : msg,
      );
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordInfo(null);
    if (newPassword.length < 8) {
      setPasswordError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords don't match.");
      return;
    }
    setSavingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSavingPassword(false);
    if (error) {
      setPasswordError(error.message);
      return;
    }
    setNewPassword("");
    setConfirmPassword("");
    setPasswordInfo("Password updated.");
  }

  const accuracy = attemptsTotal === 0 ? null : Math.round((correctTotal / attemptsTotal) * 100);
  const mocks = useMemo(() => sessions.filter((s) => s.type === "mock"), [sessions]);
  const bestMock = useMemo(() => {
    const scored = mocks.filter((m) => m.score != null) as (Session & { score: number })[];
    return scored.length ? Math.max(...scored.map((m) => m.score)) : null;
  }, [mocks]);
  const daysToExam = student?.exam_date
    ? Math.max(
        0,
        Math.round(
          (parseLocalDate(student.exam_date).getTime() - parseLocalDate(todayYmd()).getTime()) /
            86400000,
        ),
      )
    : null;

  const displayName =
    chat?.username ||
    profile?.full_name ||
    [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") ||
    email.split("@")[0] ||
    "Student";
  /* Admin-created students already have username + class_id and chat_setup_completed.
     Nudge users who still need a chat username (class is assigned by admins only). */
  const needsClassSetup = !chat?.chat_setup_completed;

  async function saveInfo(form: Partial<ProfileRow> & { nick?: string }) {
    if (!uid) return;
    setSaving(true);
    const nextNick = form.nick ?? nick;
    const { data, error } = await supabase
      .from("profiles")
      .update({
        city: form.city,
        school: form.school,
        grade: form.grade,
        birth_date: form.birth_date,
        bio: form.bio,
      })
      .eq("id", uid)
      .select("*")
      .maybeSingle();
    if (error) {
      setSaving(false);
      alert(error.message);
      return;
    }
    try {
      await saveNick(uid, nextNick);
    } catch (err) {
      setSaving(false);
      alert(err instanceof Error ? err.message : "Could not save nick");
      return;
    }
    setSaving(false);
    setProfile(data as ProfileRow);
    setNick(nextNick.trim().slice(0, 32));
    setEditingInfo(false);
  }

  async function saveGoals(form: Partial<StudentRow>) {
    if (!uid) return;
    setSaving(true);
    const { data, error } = await supabase
      .from("student_profiles")
      .update(form)
      .eq("user_id", uid)
      .select("*")
      .maybeSingle();
    setSaving(false);
    if (error) {
      alert(error.message);
      return;
    }
    setStudent(data as StudentRow);
    setEditingGoals(false);
  }

  /* Profile-shaped placeholder rather than a spinner: identity card, the two
     editable panels, then history. The layout is already correct when the real
     data lands, so nothing reflows. */
  if (loading) {
    return (
      <div className="space-y-6">
        <HeadSkeleton />
        <Skeleton className="h-56 rounded-2xl md:h-52" />
        <PanelGridSkeleton height={280} />
        <ListSkeleton rows={4} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHead title="Profile" subtitle="Your account, goals and test history." />

      {needsClassSetup && (
        <Surface tone="brand" className="p-6 md:p-8">
          <PanelGlow />
          <h2 className="mb-1 text-lg font-black text-white">Finish your Classes setup</h2>
          <p className="mb-4 text-sm text-white">
            Pick a username for Classes chat. Your teacher assigns your class group.
          </p>
          <ClassChatSetupForm
            compact
            submitLabel="Save class profile"
            onDone={() => void reloadChat(uid)}
          />
        </Surface>
      )}

      {/* Identity card — the one focal brand surface on this screen. */}
      <Surface tone="brand" className="overflow-hidden p-6 md:p-8">
        <PanelGlow />
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={() => setEditingInfo(true)}
            aria-label="Change profile photo"
            className="relative shrink-0 self-start rounded-full shadow-brand sm:self-auto"
          >
            <UserAvatar src={avatarSrc} name={displayName} size="lg" />
            <span className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full bg-brand-800 text-white ring-2 ring-brand-400">
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-2xl font-black md:text-3xl">
              <span className="truncate">{displayName}</span>
              {nick ? <span className="truncate text-base font-semibold text-brand-100">{nick}</span> : null}
              <ScoreBadge score={profile?.badge_score} label={profile?.badge_label} color={profile?.badge_color} />
            </div>
            <div className="truncate text-sm text-brand-100">
              {email || (chat?.username ? `@${chat.username}` : "")}
            </div>
            {chat?.username && (
              <div className="mt-1 text-xs font-semibold text-brand-100">@{chat.username}</div>
            )}
            {student?.level && (
              <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-brand-400 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-white">
                <Sparkles className="h-3 w-3" /> {student.level}
              </span>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setEditingInfo(true)}
              className="btn-ghost inline-flex items-center gap-2 rounded-lg border border-brand-300/60 bg-brand-800 px-3 py-2 text-sm font-bold text-white"
            >
              <Pencil className="h-4 w-4" /> Edit profile
            </button>
            <button
              onClick={signOut}
              className="btn-ghost inline-flex items-center gap-2 rounded-lg border border-brand-300/60 bg-brand-800 px-3 py-2 text-sm font-bold text-white"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
        <div className="stagger mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            icon={<Flame className="h-4 w-4 fill-brand-100 text-brand-100" />}
            label="Current streak"
            value={`${student?.current_streak ?? 0}d`}
          />
          <Stat
            icon={<Trophy className="h-4 w-4 text-brand-100" />}
            label="Longest"
            value={`${student?.longest_streak ?? 0}d`}
          />
          <Stat
            icon={<Target className="h-4 w-4 text-brand-100" />}
            label="Best mock"
            value={bestMock != null ? String(bestMock) : "—"}
          />
          <Stat
            icon={<ClipboardList className="h-4 w-4 text-brand-100" />}
            label="Accuracy"
            value={accuracy != null ? `${accuracy}%` : "—"}
          />
        </div>
      </Surface>

      {profile?.badge_score != null && (
        <BadgeLookCard
          score={profile.badge_score}
          label={profile.badge_label}
          color={profile.badge_color}
          onSaved={(next) => setProfile((current) => (current ? { ...current, ...next } : current))}
        />
      )}

      <Surface className="p-5">
        <AttendanceGrid rows={attendance} />
      </Surface>

      <MoneyCard />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Personal info */}
        <Panel
          title="Personal info"
          editing={false}
          onEdit={() => setEditingInfo(true)}
          onCancel={() => setEditingInfo(false)}
        >
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <Field label="Name" value={profile?.full_name} />
            <Field label="Nick" value={nick} />
            <div className="col-span-2">
              <Field label="Bio" value={profile?.bio} />
            </div>
            <Field label="City" value={profile?.city} />
            {isStaff ? null : (
              <>
                <Field label="School" value={profile?.school} />
                <Field label="Grade" value={formatGrade(profile?.grade)} />
                <Field
                  label="Birth date"
                  value={
                    profile?.birth_date ? format(new Date(profile.birth_date), "MMM d, yyyy") : null
                  }
                />
              </>
            )}
          </dl>
        </Panel>
        <EditProfileDialog
          open={editingInfo}
          onClose={() => setEditingInfo(false)}
          profile={profile}
          nick={nick}
          displayName={displayName}
          avatarPath={avatarPath}
          onAvatar={setAvatarPath}
          showStudentFields={!isStaff}
          onSave={saveInfo}
          saving={saving}
        />

        {/* Goals */}
        <Panel
          title="Goals"
          editing={editingGoals}
          onEdit={() => setEditingGoals(true)}
          onCancel={() => setEditingGoals(false)}
        >
          {editingGoals ? (
            <GoalsForm
              student={student}
              onSave={saveGoals}
              saving={saving}
              dateOptions={dateOptions}
            />
          ) : (
            <dl className="space-y-3 text-sm">
              <Field
                label="English (R&W) target"
                value={student?.target_rw ? `${student.target_rw} / 800` : null}
              />
              <Field
                label="Math target"
                value={student?.target_math ? `${student.target_math} / 800` : null}
              />
              <Field
                label="Total target"
                value={student?.target_score ? `${student.target_score} / 1600` : null}
              />
              <Field
                label="Exam date"
                value={
                  student?.exam_date
                    ? `${format(parseLocalDate(student.exam_date), "MMM d, yyyy")}${
                        daysToExam != null
                          ? ` (${daysToExam} day${daysToExam === 1 ? "" : "s"} left)`
                          : ""
                      }`
                    : null
                }
              />
            </dl>
          )}
        </Panel>
      </div>

      <Surface tone="brand" className="relative overflow-hidden p-5">
        <PanelGlow />
        <div className="relative">
        <h2 className="text-lg font-black text-white">Account</h2>
        <p className="mt-1 text-sm text-brand-100">
          Change your password here. Connect Google when you want to sign in with it later.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {googleLinked ? (
            <span className="pop-in inline-flex items-center gap-1.5 rounded-full bg-brand-800 px-3 py-1.5 text-xs font-bold text-white shadow-brand">
              <Link2 className="h-3.5 w-3.5" /> Google connected
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void handleLinkGoogle()}
              disabled={linkingGoogle}
              className="btn-ghost inline-flex items-center gap-2 rounded-lg border border-brand-300/60 bg-brand-800 px-3 py-2 text-sm font-bold text-white shadow-panel transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-200/60 disabled:opacity-50"
            >
              {linkingGoogle ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
              Connect Google
            </button>
          )}
        </div>
        {googleError && (
          <p className="pop-in mt-3 rounded-lg bg-brand-900 px-3 py-2 text-sm font-semibold text-white ring-1 ring-brand-300/60">
            {googleError}
          </p>
        )}
        <form onSubmit={(e) => void handleChangePassword(e)} className="stagger mt-5 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-brand-100">
              New password
            </span>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              className="w-full rounded-lg border border-brand-400/50 bg-brand-800 px-3 py-2 text-sm text-white outline-none transition duration-200 [color-scheme:dark] placeholder:text-brand-200 focus:border-brand-200 focus:ring-2 focus:ring-brand-300/40"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-brand-100">
              Confirm password
            </span>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              className="w-full rounded-lg border border-brand-400/50 bg-brand-800 px-3 py-2 text-sm text-white outline-none transition duration-200 [color-scheme:dark] placeholder:text-brand-200 focus:border-brand-200 focus:ring-2 focus:ring-brand-300/40"
            />
          </label>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={savingPassword}
              className="btn-brand inline-flex items-center gap-2 rounded-lg bg-brand-400 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {savingPassword ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Update password
            </button>
            {passwordInfo && <span className="pop-in text-sm font-semibold text-white">{passwordInfo}</span>}
            {passwordError && <span className="pop-in text-sm font-semibold text-brand-100">{passwordError}</span>}
          </div>
        </form>
        </div>
      </Surface>

      <HighlightShortcutsCard />

      {/* History */}
      <Surface>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black text-white">Test history</h2>
          <span className="text-xs text-brand-100">{sessions.length} completed</span>
        </div>
        {sessions.length === 0 ? (
          <p className="mt-4 text-sm text-brand-100">
            You haven't finished any tests yet.{" "}
            <Link
              to="/practice"
              className="font-bold text-white underline-offset-2 hover:underline"
            >
              Start practicing
            </Link>
            .
          </p>
        ) : (
          <ul className="stagger-fast mt-3 divide-y divide-brand-400/40">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold capitalize text-white">{s.type}</div>
                  <div className="text-xs text-brand-100">
                    {format(new Date(s.completed_at), "MMM d, yyyy · h:mm a")}
                  </div>
                </div>
                <div className="text-right">
                  {s.type === "mock" && s.score != null ? (
                    <div>
                      <div className="text-lg font-black tabular-nums text-white">{s.score}</div>
                      <div className="text-[11px] text-brand-100">
                        R&W {s.rw_score ?? "—"} · Math {s.math_score ?? "—"}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="text-lg font-black tabular-nums text-white">
                        {s.correct_count ?? 0}/{s.total_questions ?? 0}
                      </div>
                      <div className="text-[11px] text-brand-100">
                        {s.total_questions
                          ? Math.round(((s.correct_count ?? 0) / s.total_questions) * 100)
                          : 0}
                        %
                      </div>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Surface>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl bg-brand-800 px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-100">
        {icon} {label}
      </div>
      <div className="pop-in mt-1 text-2xl font-black tabular-nums text-white">{value}</div>
    </div>
  );
}

function Panel({
  title,
  editing,
  onEdit,
  onCancel,
  children,
}: {
  title: string;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  return (
    <Surface>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-black text-white">{title}</h2>
        {editing ? (
          <button
            onClick={onCancel}
            className="tap inline-flex items-center gap-1.5 text-xs font-bold text-brand-100 hover:text-white"
          >
            <X className="h-3.5 w-3.5" /> Cancel
          </button>
        ) : (
          <button
            onClick={onEdit}
            className="tap inline-flex items-center gap-1.5 text-xs font-bold text-white underline-offset-2 hover:underline"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        )}
      </div>
      <div className="mt-4">{children}</div>
    </Surface>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wider text-brand-100">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-white">
        {value || <span className="text-brand-200">—</span>}
      </dd>
    </div>
  );
}

function EditProfileDialog({
  open,
  onClose,
  profile,
  nick,
  displayName,
  avatarPath,
  onAvatar,
  showStudentFields,
  onSave,
  saving,
}: {
  open: boolean;
  onClose: () => void;
  profile: ProfileRow | null;
  nick: string;
  displayName: string;
  avatarPath: string | null;
  onAvatar: (path: string | null) => void;
  showStudentFields: boolean;
  onSave: (v: Partial<ProfileRow> & { nick?: string }) => void;
  saving: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-brand-400/40 bg-brand-800 text-white sm:rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-white">Edit profile</DialogTitle>
          <DialogDescription className="text-brand-100">
            Your photo and bio are visible to every signed-in user. Your name and username are
            changed by an admin.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <EditProfileForm
            profile={profile}
            nick={nick}
            displayName={displayName}
            avatarPath={avatarPath}
            onAvatar={onAvatar}
            showStudentFields={showStudentFields}
            onSave={onSave}
            saving={saving}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EditProfileForm({
  profile,
  nick,
  displayName,
  avatarPath,
  onAvatar,
  showStudentFields,
  onSave,
  saving,
}: {
  profile: ProfileRow | null;
  nick: string;
  displayName: string;
  avatarPath: string | null;
  onAvatar: (path: string | null) => void;
  showStudentFields: boolean;
  onSave: (v: Partial<ProfileRow> & { nick?: string }) => void;
  saving: boolean;
}) {
  const [nextNick, setNextNick] = useState(nick);
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [city, setCity] = useState(profile?.city ?? "");
  const [school, setSchool] = useState(profile?.school ?? "");
  const [grade, setGrade] = useState(profile?.grade != null ? String(profile.grade) : "");
  const [birth, setBirth] = useState(profile?.birth_date ?? "");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          nick: nextNick,
          bio: bio.trim() || null,
          city: city || null,
          ...(showStudentFields
            ? {
                school: school || null,
                grade: grade ? Number(grade) : null,
                birth_date: birth || null,
              }
            : {}),
        });
      }}
      className="space-y-4"
    >
      <AvatarPicker value={avatarPath} name={displayName} onChange={onAvatar} />
      <div>
        <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-brand-100">
          Name
        </span>
        <p className="rounded-lg border border-white/15 bg-brand-800/40 px-3 py-2 text-sm font-semibold text-white">
          {profile?.full_name || "—"}
        </p>
      </div>
      <label className="block">
        <span className="mb-1 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-brand-100">
          Bio
          <span className="tabular-nums normal-case tracking-normal">
            {bio.length}/{BIO_MAX}
          </span>
        </span>
        <textarea
          value={bio}
          maxLength={BIO_MAX}
          rows={2}
          onChange={(e) => setBio(e.target.value)}
          placeholder="A few words about you"
          className="block w-full resize-none rounded-lg border border-brand-400/60 bg-brand-800 px-3 py-2 text-sm text-white placeholder:text-brand-200 focus:border-brand-200 focus:outline-none"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Nick" value={nextNick} onChange={setNextNick} maxLength={32} />
        <Input label="City" value={city} onChange={setCity} />
        {showStudentFields ? (
          <>
            <Input label="School" value={school} onChange={setSchool} />
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-brand-100">
                Grade
              </span>
              <AdminSelect
                tone="light"
                value={grade}
                onValueChange={setGrade}
                placeholder="Select…"
                options={[
                  { value: "5", label: "5th" },
                  { value: "6", label: "6th" },
                  { value: "7", label: "7th" },
                  { value: "8", label: "8th" },
                  { value: "9", label: "9th" },
                  { value: "10", label: "10th" },
                  { value: "11", label: "11th" },
                  { value: "12", label: "12th" },
                  { value: "13", label: "Graduated" },
                ]}
              />
            </label>
            <Input label="Birth date" value={birth} onChange={setBirth} type="date" />
          </>
        ) : null}
      </div>
      <div className="flex justify-end">
        <SaveButton saving={saving} />
      </div>
    </form>
  );
}
function GoalsForm({
  student,
  onSave,
  saving,
  dateOptions,
}: {
  student: StudentRow | null;
  onSave: (v: Partial<StudentRow>) => void;
  saving: boolean;
  dateOptions: ExamDateOpt[];
}) {
  const initialDate = student?.exam_date ?? "";
  const dateInList = dateOptions.some((d) => d.exam_date === initialDate);
  /* Prefill whatever is saved, in or out of the published list. It used to be
     dropped when it wasn't an option, which meant opening Goals and pressing
     Save silently wiped the user's exam date — `exam_date: examDate || null`
     writes null for an empty string. */
  const [examDate, setExamDate] = useState(initialDate);
  /* A saved date that isn't one of the published options was chosen
     deliberately (typed manually during onboarding), so edit it as free text
     rather than forcing it back onto the select. */
  const [manual, setManual] = useState(initialDate !== "" && !dateInList);
  /* With nothing published there is nothing to select, so manual entry is the
     only control that can be shown — otherwise the field is a dead end. */
  const showManual = manual || dateOptions.length === 0;
  const [targetRw, setTargetRw] = useState(
    student?.target_rw != null ? String(student.target_rw) : "",
  );
  const [targetMath, setTargetMath] = useState(
    student?.target_math != null ? String(student.target_math) : "",
  );
  const rw = Number(targetRw);
  const math = Number(targetMath);
  const validRw = rw >= 200 && rw <= 800;
  const validMath = math >= 200 && math <= 800;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          exam_date: examDate || null,
          target_rw: validRw ? rw : null,
          target_math: validMath ? math : null,
          target_score: validRw && validMath ? rw + math : null,
        });
      }}
      className="space-y-3"
    >
      <div className="grid grid-cols-2 gap-3">
        <Input
          label="English (R&W) 200–800"
          value={targetRw}
          onChange={setTargetRw}
          type="number"
        />
        <Input label="Math 200–800" value={targetMath} onChange={setTargetMath} type="number" />
      </div>
      <div className="flex justify-between rounded-lg border border-brand-400/50 bg-brand-800 px-3 py-2 text-sm">
        <span className="text-[11px] font-bold uppercase tracking-wider text-brand-100">Total</span>
        <span className="font-black tabular-nums text-white">
          {validRw && validMath ? `${rw + math} / 1600` : "—"}
        </span>
      </div>
      <div>
        <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-brand-100">
          Exam date
        </span>
        {showManual ? (
          <>
            <DateTimeField dateOnly value={examDate} onChange={setExamDate} />
            {dateOptions.length === 0 && (
              <span className="mt-1 block text-[11px] text-brand-200">
                No official dates published yet — enter the date you plan to sit the SAT.
              </span>
            )}
          </>
        ) : (
          <AdminSelect
            tone="light"
            value={examDate}
            onValueChange={setExamDate}
            placeholder="Select an exam date…"
            options={dateOptions.map((d) => {
              const parsed = parseLocalDate(d.exam_date);
              const formatted = Number.isNaN(parsed.getTime())
                ? d.exam_date
                : format(parsed, "MMM d, yyyy");
              return {
                value: d.exam_date,
                label: `${formatted}${d.label ? ` — ${d.label}` : ""}`,
              };
            })}
          />
        )}
        {dateOptions.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setManual((m) => !m);
              setExamDate("");
            }}
            className="mt-1.5 text-xs font-bold text-brand-100 underline decoration-brand-300 underline-offset-2 transition-colors hover:text-white"
          >
            {manual ? "Choose from published dates" : "My date isn't listed — enter it myself"}
          </button>
        )}
      </div>
      <div className="flex justify-end">
        <SaveButton saving={saving} />
      </div>
    </form>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  maxLength?: number;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-brand-100">
        {label}
      </span>
      {type === "date" ? (
        <DateTimeField dateOnly value={value} onChange={onChange} />
      ) : (
        <input
          type={type}
          value={value}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          className="block w-full rounded-lg border border-brand-400/60 bg-brand-800 px-3 py-2 text-sm text-white placeholder:text-brand-200 focus:border-brand-200 focus:outline-none"
        />
      )}
    </label>
  );
}

function MoneyCard() {
  const [money, setMoney] = useState<{
    balance: bigint;
    recent: { id: string; kind: string; amount_uzs: bigint; note: string | null; occurred_on: string }[];
  } | null>(null);
  useEffect(() => {
    void studentBillingHome()
      .then(setMoney)
      .catch(() => setMoney({ balance: 0n, recent: [] }));
  }, []);
  return (
    <Surface tone="brand" className="relative overflow-hidden p-5">
      <PanelGlow />
      <div className="relative">
        <div className="flex items-center gap-2">
          <Wallet className="h-5 w-5" aria-hidden="true" />
          <h2 className="text-lg font-black text-white">Balance</h2>
        </div>
        <p className="mt-2 text-3xl font-black tabular-nums text-white">
          {money ? formatUzs(money.balance) : "…"}
        </p>
        <ul className="mt-4 space-y-1 text-sm text-white">
          {(money?.recent ?? []).length === 0 ? (
            <li>No payments yet.</li>
          ) : (
            money!.recent.map((row) => (
              <li key={row.id} className="tabular-nums">
                <span className="font-bold">
                  {row.kind === "charge" || row.kind === "refund" ? "−" : "+"}
                  {formatUzs(row.amount_uzs)}
                </span>
                <span>
                  {" "}
                  · {row.note || row.kind} · {row.occurred_on}
                </span>
              </li>
            ))
          )}
        </ul>
      </div>
    </Surface>
  );
}

function BadgeLookCard({
  score,
  label,
  color,
  onSaved,
}: {
  score: number;
  label: string | null;
  color: string | null;
  onSaved: (next: { badge_label: string | null; badge_color: string | null }) => void;
}) {
  const [text, setText] = useState(label ?? "");
  const [picked, setPicked] = useState<string | null>(color);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText(label ?? "");
    setPicked(color);
  }, [label, color]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const nextLabel = text.trim() || null;
    const { error: rpcError } = await supabase.rpc("set_my_badge_look", {
      p_label: nextLabel,
      p_color: picked,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    onSaved({ badge_label: nextLabel, badge_color: picked });
    window.dispatchEvent(
      new CustomEvent("beyondsat-badge", { detail: { label: nextLabel, color: picked } }),
    );
  }

  return (
    <Surface tone="brand" className="relative overflow-hidden p-5">
      <PanelGlow />
      <form onSubmit={save} className="relative space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Award className="h-5 w-5" aria-hidden="true" />
          <h2 className="text-lg font-black text-white">Badge</h2>
          <ScoreBadge score={score} label={text} color={picked} />
        </div>
        <p className="text-sm text-brand-100">
          Leave the text empty to show your SAT score. Anyone who can see the badge sees this text.
          Automatic color follows the score.
        </p>
        <Input label="Text" value={text} maxLength={16} onChange={setText} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={picked == null}
            onClick={() => setPicked(null)}
            className={badgeChip(picked == null)}
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
              <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            Automatic
          </button>
          {BADGE_COLORS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={picked === item.id}
              onClick={() => setPicked(item.id)}
              className={badgeChip(picked === item.id)}
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
                <circle cx="8" cy="8" r="6" fill={item.color} />
              </svg>
              {item.label}
            </button>
          ))}
        </div>
        {error ? <p className="text-sm font-semibold text-white">{error}</p> : null}
        <div className="flex justify-end">
          <SaveButton saving={saving} />
        </div>
      </form>
    </Surface>
  );
}

function badgeChip(on: boolean) {
  return (
    "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-bold text-white ring-1 " +
    (on ? "bg-brand-400 ring-white" : "bg-brand-800 ring-brand-300/60")
  );
}

function SaveButton({ saving }: { saving: boolean }) {
  return (
    <button
      type="submit"
      disabled={saving}
      className="btn-brand inline-flex items-center gap-2 rounded-lg bg-brand-400 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
    >
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
    </button>
  );
}
