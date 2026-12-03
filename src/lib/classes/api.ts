import { supabase } from "@/integrations/supabase/client";
import { adminSessionExpired } from "@/lib/auth/session-policy";
import { errorMessage } from "@/lib/utils";
import type {
  ChatAttachment,
  ChatMessage,
  ChatMute,
  ChatProfile,
  ChatThread,
  ClassRow,
  ClassSubject,
  HomeworkAssignment,
  HomeworkFile,
  HomeworkSubmission,
  HomeworkSubmissionStatus,
  LessonAttendance,
} from "./types";
import { quoteFilterValue } from "@/lib/postgrest-filter";
import { normalizeUsername } from "./types";

/** Loose casts — Classes tables ship ahead of regenerated supabase types. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

const db = supabase as unknown as AnyClient;

const CLASS_COLS =
  "id,name,description,active,archived_at,created_at,schedule_days,start_time,end_time,room,level,teacher_id,starts_on";

export async function listActiveClasses(): Promise<ClassRow[]> {
  const { data, error } = await db
    .from("classes")
    .select(CLASS_COLS)
    .eq("active", true)
    .is("archived_at", null)
    .order("name");
  if (error) throw error;
  return (data ?? []) as ClassRow[];
}

export async function listAllClasses(): Promise<ClassRow[]> {
  const { data, error } = await db
    .from("classes")
    .select(CLASS_COLS)
    .is("archived_at", null)
    .order("name");
  if (error) throw error;
  return (data ?? []) as ClassRow[];
}

export async function listArchivedClasses(): Promise<ClassRow[]> {
  const { data, error } = await db
    .from("classes")
    .select(CLASS_COLS)
    .not("archived_at", "is", null)
    .order("archived_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ClassRow[];
}

export async function getClass(id: string): Promise<ClassRow | null> {
  const { data, error } = await db.from("classes").select(CLASS_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data ?? null) as ClassRow | null;
}

export async function archiveClass(id: string): Promise<void> {
  const { error } = await db.rpc("admin_archive_class", { p_class_id: id });
  if (error) throw error;
}

export async function restoreClass(id: string): Promise<void> {
  const { error } = await db.rpc("admin_restore_class", { p_class_id: id });
  if (error) throw error;
}

export async function purgeArchivedClass(id: string): Promise<void> {
  const { error } = await db.rpc("admin_purge_archived_class", { p_class_id: id });
  if (error) throw error;
}

export async function createClass(input: {
  name: string;
  description?: string | null;
}): Promise<ClassRow> {
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error("Please enter a class name.");
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const session = sessionData.session;
  if (session?.access_token && adminSessionExpired(session.access_token)) {
    throw new Error("Your admin session expired. Please sign in again to create a class.");
  }
  const { data, error } = await db
    .from("classes")
    .insert({
      name: trimmedName,
      description: input.description?.trim() || null,
      created_by: session?.user?.id ?? null,
    })
    .select(CLASS_COLS)
    .single();
  if (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "42501") {
      throw new Error("Permission denied. Your admin session may have expired — please sign in again.");
    }
    throw new Error(errorMessage(error, "Could not create class"));
  }
  return data as ClassRow;
}

export async function updateClass(
  id: string,
  patch: Partial<
    Pick<
      ClassRow,
      | "name"
      | "description"
      | "active"
      | "schedule_days"
      | "start_time"
      | "end_time"
      | "room"
      | "level"
      | "teacher_id"
      | "starts_on"
    >
  >,
): Promise<void> {
  const next = { ...patch };
  if (typeof next.name === "string") next.name = next.name.trim();
  if (typeof next.description === "string") next.description = next.description.trim() || null;
  if (next.name === "") throw new Error("Group name cannot be empty.");
  const { error } = await db.from("classes").update(next).eq("id", id);
  if (error) throw error;
  if (next.name) {
    const { error: tErr } = await db
      .from("chat_threads")
      .update({ title: `${next.name} · Class` })
      .eq("class_id", id)
      .eq("kind", "class_group");
    if (tErr) throw tErr;
  }
}

export async function joinClass(classId: string): Promise<void> {
  const { error } = await db.rpc("join_class", { p_class_id: classId });
  if (error) throw error;
}

export async function listClassMembers(
  classId: string,
): Promise<{ user_id: string; joined_at: string }[]> {
  const { data, error } = await db
    .from("class_memberships")
    .select("user_id,joined_at")
    .eq("class_id", classId)
    .order("joined_at");
  if (error) throw error;
  return (data ?? []) as { user_id: string; joined_at: string }[];
}

/** Staff: add a user to a class (moves them if they already belong elsewhere). */
export async function addClassMember(
  classId: string,
  userId: string,
  opts?: { status?: "active" | "trial" | "frozen" | "left"; enrolledOn?: string | null },
): Promise<void> {
  const { error } = await db.rpc("admin_set_class_member", {
    p_class_id: classId,
    p_user_id: userId,
    p_status: opts?.status ?? "active",
    p_enrolled_on: opts?.enrolledOn ?? null,
  });
  if (error) throw error;
}

/** Staff: remove a user from a class. */
export async function removeClassMember(classId: string, userId: string): Promise<void> {
  const { error } = await db
    .from("class_memberships")
    .delete()
    .eq("class_id", classId)
    .eq("user_id", userId);
  if (error) throw error;
}

const CHAT_DIRECTORY_COLS =
  "id,username,avatar_url,telegram_username,telegram_connected_at,chat_setup_completed,class_id,full_name,first_name,last_name,badge_score,badge_label,badge_color";

function fromDirectory(rows: unknown): ChatProfile[] {
  return ((rows ?? []) as Omit<ChatProfile, "email">[]).map((p) => ({ ...p, email: null }));
}

export async function getChatProfile(userId?: string): Promise<ChatProfile | null> {
  let uid = userId;
  if (!uid) {
    const { data } = await supabase.auth.getUser();
    uid = data.user?.id;
  }
  if (!uid) return null;
  const { data, error } = await db
    .from("profiles")
    .select(
      "id,username,avatar_url,telegram_username,telegram_connected_at,chat_setup_completed,class_id,full_name,first_name,last_name,email,badge_score,badge_label,badge_color",
    )
    .eq("id", uid)
    .maybeSingle();
  if (error) throw error;
  if (data) return data as ChatProfile;

  const { data: dir, error: dirErr } = await db
    .from("chat_directory")
    .select(CHAT_DIRECTORY_COLS)
    .eq("id", uid)
    .maybeSingle();
  if (dirErr) throw dirErr;
  if (!dir) return null;
  return { ...(dir as Omit<ChatProfile, "email">), email: null };
}

export async function saveChatSetup(input: {
  username: string;
  avatar_url?: string | null;
  telegram_username?: string | null;
}): Promise<void> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Not signed in");
  const username = normalizeUsername(input.username);
  const { error: pErr } = await db
    .from("profiles")
    .update({
      username,
      // Only a new photo is written. An empty value must never wipe the saved one.
      ...(input.avatar_url ? { avatar_url: input.avatar_url } : {}),
      telegram_username: input.telegram_username?.replace(/^@/, "").trim() || null,
      chat_setup_completed: true,
    })
    .eq("id", u.user.id);
  if (pErr) throw pErr;
}

export async function searchUsersByUsername(q: string, limit = 20): Promise<ChatProfile[]> {
  const needle = normalizeUsername(q);
  if (needle.length < 2) return [];
  const { data, error } = await db
    .from("chat_directory")
    .select(CHAT_DIRECTORY_COLS)
    .ilike("username", `${needle}%`)
    .limit(limit);
  if (error) throw error;
  return fromDirectory(data);
}

const ADMIN_PROFILE_COLS =
  "id,username,avatar_url,telegram_username,telegram_connected_at,chat_setup_completed,class_id,full_name,first_name,last_name,email,last_seen_at";

function sanitizeSearchNeedle(q: string): string {
  return q
    .trim()
    .replace(/^@/, "")
    .replace(/[%(),.\\"]/g, "")
    .slice(0, 80);
}

/** Staff search by name, username, or email (includes users who haven't finished Classes setup). */
export async function searchUsersForAdmin(q: string, limit = 20): Promise<ChatProfile[]> {
  const needle = sanitizeSearchNeedle(q);
  if (needle.length < 2) return [];
  const { data, error } = await db
    .from("profiles")
    .select(ADMIN_PROFILE_COLS)
    .or(
      [
        `username.ilike.${quoteFilterValue(`${needle}%`)}`,
        `email.ilike.${quoteFilterValue(`%${needle}%`)}`,
        `full_name.ilike.${quoteFilterValue(`%${needle}%`)}`,
        `first_name.ilike.${quoteFilterValue(`${needle}%`)}`,
        `last_name.ilike.${quoteFilterValue(`${needle}%`)}`,
      ].join(","),
    )
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as ChatProfile[];
  return attachClassMemberships(rows);
}

/** Staff browse: students not already in this class (membership-aware). */
export async function listUsersForAdmin(opts?: {
  excludeClassId?: string;
  limit?: number;
}): Promise<ChatProfile[]> {
  const limit = opts?.limit ?? 80;
  const excludeClassId = opts?.excludeClassId;
  let excludeIds: string[] = [];
  if (excludeClassId) {
    const { data: members, error: mErr } = await db
      .from("class_memberships")
      .select("user_id")
      .eq("class_id", excludeClassId);
    if (mErr) throw mErr;
    excludeIds = ((members ?? []) as { user_id: string }[]).map((m) => m.user_id);
  }

  let query = db.from("profiles").select(ADMIN_PROFILE_COLS).order("full_name").limit(limit);
  if (excludeIds.length > 0) {
    query = query.not("id", "in", `(${excludeIds.map((id) => `"${id}"`).join(",")})`);
  }
  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as ChatProfile[];
  return attachClassMemberships(rows);
}

/** Keep every class membership. A later row must not replace an earlier one. */
async function attachClassMemberships(rows: ChatProfile[]): Promise<ChatProfile[]> {
  if (rows.length === 0) return rows;
  const ids = rows.map((r) => r.id);
  const { data: memberships, error } = await db
    .from("class_memberships")
    .select("user_id,class_id")
    .in("user_id", ids);
  if (error) throw error;
  const byUser = new Map<string, string[]>();
  for (const membership of (memberships ?? []) as { user_id: string; class_id: string }[]) {
    const list = byUser.get(membership.user_id) ?? [];
    if (!list.includes(membership.class_id)) list.push(membership.class_id);
    byUser.set(membership.user_id, list);
  }
  return rows.map((row) => {
    const classIds = byUser.get(row.id) ?? (row.class_id ? [row.class_id] : []);
    return {
      ...row,
      class_ids: classIds,
      class_id: classIds[0] ?? row.class_id ?? null,
    };
  });
}

export async function listMyThreads(): Promise<ChatThread[]> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return [];
  const { data: memberships, error: mErr } = await db
    .from("chat_thread_members")
    .select("thread_id")
    .eq("user_id", u.user.id);
  if (mErr) throw mErr;
  const ids = ((memberships ?? []) as { thread_id: string }[]).map((m) => m.thread_id);
  if (ids.length === 0) return [];
  const { data, error } = await db
    .from("chat_threads")
    .select("id,kind,class_id,subject,title,pinned,updated_at,created_at")
    .in("id", ids)
    .order("pinned", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as ChatThread[];
  // Subject groups first (Maths, EBRW), then class group, then directs
  return rows.sort((a, b) => {
    const rank = (t: ChatThread) => {
      if (t.kind === "subject_group" && t.subject === "math") return 0;
      if (t.kind === "subject_group" && t.subject === "ebrw") return 1;
      if (t.kind === "class_group") return 2;
      return 3;
    };
    const d = rank(a) - rank(b);
    if (d !== 0) return d;
    return b.updated_at.localeCompare(a.updated_at);
  });
}

export async function listThreadMessages(
  threadId: string,
  limit = 80,
  opts?: { includeDeleted?: boolean },
): Promise<{ messages: ChatMessage[]; attachments: ChatAttachment[] }> {
  let q = db
    .from("chat_messages")
    .select("id,thread_id,sender_id,body,created_at,edited_at,deleted_at")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (!opts?.includeDeleted) q = q.is("deleted_at", null);
  const { data, error } = await q;
  if (error) throw error;
  const messages = ((data ?? []) as ChatMessage[]).slice().reverse();
  const ids = messages.map((m) => m.id);
  if (ids.length === 0) return { messages, attachments: [] };
  const { data: atts, error: aErr } = await db
    .from("chat_message_attachments")
    .select("id,message_id,storage_path,file_name,mime_type,byte_size")
    .in("message_id", ids);
  if (aErr) throw aErr;
  return { messages, attachments: (atts ?? []) as ChatAttachment[] };
}

export async function sendMessage(
  threadId: string,
  body: string,
  attachments?: {
    storage_path: string;
    file_name: string;
    mime_type?: string | null;
    byte_size?: number | null;
  }[],
): Promise<ChatMessage> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Not signed in");
  const { data, error } = await db
    .from("chat_messages")
    .insert({ thread_id: threadId, sender_id: u.user.id, body: body.trim() })
    .select("id,thread_id,sender_id,body,created_at,edited_at,deleted_at")
    .single();
  if (error) throw error;
  const msg = data as ChatMessage;
  if (attachments && attachments.length > 0) {
    const { error: aErr } = await db.from("chat_message_attachments").insert(
      attachments.map((a) => ({
        message_id: msg.id,
        storage_path: a.storage_path,
        file_name: a.file_name,
        mime_type: a.mime_type ?? null,
        byte_size: a.byte_size ?? null,
      })),
    );
    if (aErr) throw aErr;
  }
  return msg;
}

export async function openDirectThread(otherUserId: string): Promise<string> {
  const { data, error } = await db.rpc("open_direct_thread", { p_other_user_id: otherUserId });
  if (error) throw error;
  return data as string;
}

export async function getDirectPeerProfiles(
  threadIds: string[],
): Promise<Map<string, ChatProfile>> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user || threadIds.length === 0) return new Map();
  const { data: members, error } = await db
    .from("chat_thread_members")
    .select("thread_id,user_id")
    .in("thread_id", threadIds);
  if (error) throw error;
  const peerIds = new Set<string>();
  const threadPeer = new Map<string, string>();
  for (const m of (members ?? []) as { thread_id: string; user_id: string }[]) {
    if (m.user_id === u.user.id) continue;
    peerIds.add(m.user_id);
    threadPeer.set(m.thread_id, m.user_id);
  }
  if (peerIds.size === 0) return new Map();
  const { data: profiles, error: pErr } = await db
    .from("chat_directory")
    .select(CHAT_DIRECTORY_COLS)
    .in("id", [...peerIds]);
  if (pErr) throw pErr;
  const byId = new Map(fromDirectory(profiles).map((p) => [p.id, p]));
  const out = new Map<string, ChatProfile>();
  for (const [tid, uid] of threadPeer) {
    const p = byId.get(uid);
    if (p) out.set(tid, p);
  }
  return out;
}

export async function listHomework(
  classId: string,
  subject?: ClassSubject,
): Promise<HomeworkAssignment[]> {
  let q = db
    .from("homework_assignments")
    .select(
      "id,class_id,subject,title,body,due_at,created_at,created_by,var_kind,lesson_id,max_score,video_url",
    )
    .eq("class_id", classId)
    .order("created_at", { ascending: false });
  if (subject) q = q.eq("subject", subject);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as HomeworkAssignment[];
}

export async function createHomework(input: {
  class_id: string;
  subject: ClassSubject;
  title: string;
  body: string;
  due_at?: string | null;
  var_kind?: "vocab" | "assignment" | "article" | "formulas" | null;
  lesson_id?: string | null;
  max_score?: number | null;
  video_url?: string | null;
}): Promise<HomeworkAssignment> {
  const { data: u } = await supabase.auth.getUser();
  const { data, error } = await db
    .from("homework_assignments")
    .insert({
      class_id: input.class_id,
      subject: input.subject,
      title: input.title.trim(),
      body: input.body.trim(),
      due_at: input.due_at || null,
      created_by: u.user?.id ?? null,
      var_kind: input.var_kind ?? null,
      lesson_id: input.lesson_id ?? null,
      max_score: input.max_score ?? null,
      video_url: input.video_url ?? null,
    })
    .select(
      "id,class_id,subject,title,body,due_at,created_at,created_by,var_kind,lesson_id,max_score,video_url",
    )
    .single();
  if (error) throw error;
  return data as HomeworkAssignment;
}

export async function listHomeworkFiles(assignmentIds: string[]): Promise<HomeworkFile[]> {
  if (assignmentIds.length === 0) return [];
  const { data, error } = await db
    .from("homework_files")
    .select("id,assignment_id,storage_path,file_name,mime_type,byte_size")
    .in("assignment_id", assignmentIds);
  if (error) throw error;
  return (data ?? []) as HomeworkFile[];
}

export async function addHomeworkFiles(
  assignmentId: string,
  files: {
    storage_path: string;
    file_name: string;
    mime_type?: string | null;
    byte_size?: number | null;
  }[],
): Promise<void> {
  if (files.length === 0) return;
  const { error } = await db.from("homework_files").insert(
    files.map((f) => ({
      assignment_id: assignmentId,
      storage_path: f.storage_path,
      file_name: f.file_name,
      mime_type: f.mime_type ?? null,
      byte_size: f.byte_size ?? null,
    })),
  );
  if (error) throw error;
}

export async function getMySubmission(assignmentId: string): Promise<HomeworkSubmission | null> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return null;
  const { data, error } = await db
    .from("homework_submissions")
    .select(
      "id,assignment_id,student_id,note,status,reviewed_by,reviewed_at,review_note,score,graded_at,created_at",
    )
    .eq("assignment_id", assignmentId)
    .eq("student_id", u.user.id)
    .maybeSingle();
  if (error) throw error;
  return (data as HomeworkSubmission) ?? null;
}

export async function upsertSubmission(input: {
  assignment_id: string;
  note: string;
}): Promise<HomeworkSubmission> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Not signed in");
  const existing = await getMySubmission(input.assignment_id);
  const status: HomeworkSubmissionStatus =
    existing?.status === "accepted" || existing?.status === "reviewed"
      ? existing.status
      : "submitted";
  const { data, error } = await db
    .from("homework_submissions")
    .upsert(
      {
        assignment_id: input.assignment_id,
        student_id: u.user.id,
        note: input.note.trim(),
        status,
      },
      { onConflict: "assignment_id,student_id" },
    )
    .select(
      "id,assignment_id,student_id,note,status,reviewed_by,reviewed_at,review_note,score,graded_at,created_at",
    )
    .single();
  if (error) throw error;
  return data as HomeworkSubmission;
}

export async function addSubmissionFiles(
  submissionId: string,
  files: {
    storage_path: string;
    file_name: string;
    mime_type?: string | null;
    byte_size?: number | null;
  }[],
): Promise<void> {
  if (files.length === 0) return;
  const { error } = await db.from("homework_submission_files").insert(
    files.map((f) => ({
      submission_id: submissionId,
      storage_path: f.storage_path,
      file_name: f.file_name,
      mime_type: f.mime_type ?? null,
      byte_size: f.byte_size ?? null,
    })),
  );
  if (error) throw error;
}

export async function listSubmissionsForAssignment(
  assignmentId: string,
): Promise<HomeworkSubmission[]> {
  const { data, error } = await db
    .from("homework_submissions")
    .select(
      "id,assignment_id,student_id,note,status,reviewed_by,reviewed_at,review_note,score,graded_at,created_at",
    )
    .eq("assignment_id", assignmentId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as HomeworkSubmission[];
}

export async function reviewSubmission(
  id: string,
  status: HomeworkSubmissionStatus,
  review_note?: string | null,
  score?: number | null,
): Promise<void> {
  const { data: u } = await supabase.auth.getUser();
  const patch: Record<string, unknown> = {
    status,
    review_note: review_note ?? null,
    reviewed_by: u.user?.id ?? null,
    reviewed_at: new Date().toISOString(),
  };
  if (score === null) {
    patch.score = null;
    patch.graded_at = null;
  } else if (typeof score === "number" && Number.isFinite(score)) {
    patch.score = score;
    patch.graded_at = new Date().toISOString();
  }
  const { error } = await db.from("homework_submissions").update(patch).eq("id", id);
  if (error) throw error;
}

export async function listClassAttendanceOnDate(
  classId: string,
  lessonDate: string,
  subject?: ClassSubject | null,
): Promise<LessonAttendance[]> {
  let q = db
    .from("lesson_attendance")
    .select("id,class_id,user_id,subject,lesson_date,participated,note")
    .eq("class_id", classId)
    .eq("lesson_date", lessonDate);
  q = subject ? q.eq("subject", subject) : q.is("subject", null);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as LessonAttendance[];
}

export async function listAttendance(userId: string, days = 370): Promise<LessonAttendance[]> {
  const since = new Date();
  since.setDate(since.getDate() - days);
  const ymd = since.toISOString().slice(0, 10);
  const { data, error } = await db
    .from("lesson_attendance")
    .select("id,class_id,user_id,subject,lesson_date,participated,note")
    .eq("user_id", userId)
    .gte("lesson_date", ymd)
    .order("lesson_date", { ascending: true });
  if (error) throw error;
  return (data ?? []) as LessonAttendance[];
}

export async function markAttendance(input: {
  class_id: string;
  user_id: string;
  lesson_date: string;
  subject?: ClassSubject | null;
  participated?: boolean;
  note?: string | null;
}): Promise<void> {
  const { data: u } = await supabase.auth.getUser();
  const subject = input.subject ?? null;
  // Partial unique with NULL subject is awkward in Postgres; delete then insert.
  let del = db
    .from("lesson_attendance")
    .delete()
    .eq("class_id", input.class_id)
    .eq("user_id", input.user_id)
    .eq("lesson_date", input.lesson_date);
  del = subject == null ? del.is("subject", null) : del.eq("subject", subject);
  const { error: dErr } = await del;
  if (dErr) throw dErr;
  const { error } = await db.from("lesson_attendance").insert({
    class_id: input.class_id,
    user_id: input.user_id,
    lesson_date: input.lesson_date,
    subject,
    participated: input.participated ?? true,
    note: input.note ?? null,
    marked_by: u.user?.id ?? null,
  });
  if (error) throw error;
}

export async function editMessage(id: string, body: string): Promise<void> {
  const { error } = await db.from("chat_messages").update({ body: body.trim() }).eq("id", id);
  if (error) throw error;
}

export async function deleteMessage(id: string): Promise<void> {
  const { error } = await db
    .from("chat_messages")
    .update({ deleted_at: new Date().toISOString(), body: "" })
    .eq("id", id);
  if (error) throw error;
}

export async function listClassThreads(classId: string): Promise<ChatThread[]> {
  const { data, error } = await db
    .from("chat_threads")
    .select("id,kind,class_id,subject,title,pinned,updated_at,created_at")
    .eq("class_id", classId)
    .order("pinned", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ChatThread[];
}

export async function listMutes(classId: string): Promise<ChatMute[]> {
  const { data, error } = await db
    .from("chat_mutes")
    .select("id,user_id,thread_id,class_id,muted_by,reason,muted_until,created_at")
    .eq("class_id", classId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ChatMute[];
}

export async function muteUser(input: {
  user_id: string;
  class_id?: string | null;
  thread_id?: string | null;
  reason?: string | null;
  muted_until?: string | null;
}): Promise<void> {
  const { data: u } = await supabase.auth.getUser();
  if (!input.class_id && !input.thread_id) throw new Error("Mute needs a class or thread.");
  if (input.class_id && input.thread_id) throw new Error("Mute either class-wide or one thread.");
  await unmuteUser({
    user_id: input.user_id,
    class_id: input.class_id,
    thread_id: input.thread_id,
  }).catch(() => undefined);
  const { error } = await db.from("chat_mutes").insert({
    user_id: input.user_id,
    class_id: input.class_id ?? null,
    thread_id: input.thread_id ?? null,
    muted_by: u.user?.id ?? null,
    reason: input.reason?.trim() || null,
    muted_until: input.muted_until ?? null,
  });
  if (error) throw error;
}

export async function unmuteUser(input: {
  user_id: string;
  class_id?: string | null;
  thread_id?: string | null;
}): Promise<void> {
  let q = db.from("chat_mutes").delete().eq("user_id", input.user_id);
  if (input.class_id) q = q.eq("class_id", input.class_id);
  else if (input.thread_id) q = q.eq("thread_id", input.thread_id);
  else throw new Error("Unmute needs a class or thread.");
  const { error } = await q;
  if (error) throw error;
}

/** Whether the current user is muted in this thread (class-wide or thread). */
export async function amIMutedInThread(threadId: string): Promise<boolean> {
  const { data, error } = await db.rpc("bs_is_chat_muted", { _thread_id: threadId });
  if (error) throw error;
  return Boolean(data);
}

/** Signed URL for in-app display (images, previews). Do not force download. */
export async function signedUrl(
  bucket: "chat-uploads" | "homework-uploads",
  path: string,
): Promise<string> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

/** Sign with Content-Disposition: attachment and trigger a browser download. */
export async function downloadStorageFile(
  bucket: "chat-uploads" | "homework-uploads",
  path: string,
  fileName: string,
): Promise<void> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600, {
    download: fileName,
  });
  if (error) throw error;
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
