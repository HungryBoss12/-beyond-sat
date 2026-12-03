import {
  callRpc,
  readEnv,
  readSupabaseConfig,
  serviceRestHeaders,
  type VerifiedUser,
} from "@/lib/server-env";
import { DEFAULT_MODELS } from "@/lib/ai/router";
import { jsonReadError, readJsonLimited } from "@/lib/http/read-json";
import { sharedRateLimit } from "@/lib/shared-rate-limit";
import { userIsBanned } from "@/lib/vocab/rest";

const FLUSH_COUNT = 24;
const FLUSH_AGE_MS = 12 * 60 * 60 * 1000;
const DELETE_CHUNK_SIZE = 100;
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type LogRow = { id: string; k: string; d: string; created_at: string };

function json(
  body: unknown,
  init?: number | { status: number; headers?: Record<string, string> },
): Response {
  const status = typeof init === "number" ? init : (init?.status ?? 200);
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    ...(typeof init === "number" ? {} : (init?.headers ?? {})),
  };
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleUinfoFlush(request: Request, env: unknown): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const config = readSupabaseConfig(env);
  const serviceKey = readEnv(env, "SUPABASE_SERVICE_ROLE_KEY");
  if (!config || !serviceKey) return json({ error: "Server is not configured" }, 500);

  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "Sign in required" }, 401);

  const userRes = await fetch(`${config.url}/auth/v1/user`, {
    headers: { apikey: config.anonKey, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return json({ error: "Your session has expired." }, 401);
  const user = (await userRes.json()) as VerifiedUser;
  if (!user.id) return json({ error: "Your session has expired." }, 401);
  const banned = await userIsBanned(config, token, user.id);
  if (banned === "unknown") return json({ error: "Could not verify account" }, 503);
  if (banned === "yes") return json({ error: "This account is banned." }, 403);

  /* One flush per 10 minutes per user (plan H1). A flush is a billable
     OpenRouter call over the user's own activity log, so it must not be
     spammable. Per-isolate caveat applies (lib/rate-limit.ts). */
  const limit = await sharedRateLimit(env, `uinfo-flush:${user.id}`, 1, 1 / 10);
  if (!limit.ok) {
    return new Response(null, {
      status: 204,
      headers: { "retry-after": String(limit.retryAfter) },
    });
  }

  let targetId = user.id;
  const contentLen = request.headers.get("content-length");
  if (request.body && contentLen !== "0") {
    const read = await readJsonLimited<{ userId?: string }>(request);
    if (!read.ok) {
      if (read.status === 413) return json(jsonReadError(413), 413);
    } else if (read.value?.userId && read.value.userId !== user.id) {
      if (typeof read.value.userId !== "string" || !UUID_RE.test(read.value.userId)) {
        return json({ error: "Invalid user ID" }, 400);
      }
      const admin = await callRpc<boolean>(config, "bs_is_admin", token);
      if (!admin) return json({ error: "Forbidden" }, 403);
      targetId = read.value.userId;
    }
  }

  const result = await flushUinfo(env, config.url, serviceKey, targetId);
  return json(result, 200);
}

export async function loadUinfoSummary(env: unknown, userId: string): Promise<string> {
  const url = readEnv(env, "SUPABASE_URL") ?? readEnv(env, "VITE_SUPABASE_URL");
  const key = readEnv(env, "SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return "";
  const res = await fetch(
    `${url}/rest/v1/uinfo?user_id=eq.${encodeURIComponent(userId)}&select=summary`,
    { headers: serviceRestHeaders(key) },
  );
  if (!res.ok) return "";
  const rows = (await res.json()) as { summary?: string }[];
  return (rows[0]?.summary ?? "").trim();
}

async function flushUinfo(
  env: unknown,
  url: string,
  key: string,
  userId: string,
): Promise<{ flushed: boolean; pending: number }> {
  const logsRes = await fetch(
    `${url}/rest/v1/uinfo_log?user_id=eq.${encodeURIComponent(userId)}&select=id,k,d,created_at&order=created_at.asc`,
    { headers: serviceRestHeaders(key) },
  );
  if (!logsRes.ok) return { flushed: false, pending: 0 };
  const logs = (await logsRes.json()) as LogRow[];
  if (logs.length === 0) return { flushed: false, pending: 0 };

  const oldest = new Date(logs[0].created_at).getTime();
  const ripe = logs.length >= FLUSH_COUNT || Date.now() - oldest >= FLUSH_AGE_MS;
  if (!ripe) return { flushed: false, pending: logs.length };

  const prevRes = await fetch(
    `${url}/rest/v1/uinfo?user_id=eq.${encodeURIComponent(userId)}&select=summary`,
    { headers: serviceRestHeaders(key) },
  );
  const prev = prevRes.ok
    ? ((await prevRes.json()) as { summary?: string }[])[0]?.summary ?? ""
    : "";

  const lines = logs
    .map((row) => {
      const k = String(row.k ?? "").replace(/[^a-z]/g, "").slice(0, 4);
      const d = String(row.d ?? "-").replace(/[^A-Za-z0-9_./:-]/g, "").slice(0, 64);
      return `${k}:${d || "-"}`;
    })
    .join(" ");
  const apiKey = readEnv(env, "OPENROUTER_API_KEY");
  let summary = prev;
  if (apiKey) {
    const written = await writeSummary(apiKey, prev, lines);
    if (written) summary = written;
  }
  if (!summary) {
    summary = `Recent activity codes: ${lines.slice(0, 400)}.`;
  }

  const upsertRes = await fetch(`${url}/rest/v1/uinfo?on_conflict=user_id`, {
    method: "POST",
    headers: { ...serviceRestHeaders(key), Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ user_id: userId, summary, updated_at: new Date().toISOString() }),
  });
  if (!upsertRes.ok) {
    console.error(`[uinfo] summary upsert failed (${upsertRes.status})`);
    return { flushed: false, pending: logs.length };
  }

  for (let i = 0; i < logs.length; i += DELETE_CHUNK_SIZE) {
    const chunk = logs.slice(i, i + DELETE_CHUNK_SIZE);
    const delRes = await fetch(
      `${url}/rest/v1/uinfo_log?id=in.(${chunk.map((row) => encodeURIComponent(row.id)).join(",")})`,
      {
        method: "DELETE",
        headers: serviceRestHeaders(key),
      },
    );
    if (!delRes.ok) {
      console.error(`[uinfo] log cleanup chunk failed (${delRes.status})`);
    }
  }

  return { flushed: true, pending: 0 };
}

async function writeSummary(apiKey: string, previous: string, events: string): Promise<string> {
  const model = DEFAULT_MODELS.quick;
  const prompt =
    "Merge the previous UInfo with these compact activity codes into 8–12 sentences. " +
    "SAT habits, strengths, weak spots, and recent study pattern only. " +
    "Do not quote the codes. Do not address the student.\n\n" +
    `Previous:\n${previous || "(none)"}\n\nCodes:\n${events}`;

  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "HTTP-Referer": "https://beyondsat.app",
      "X-Title": "Beyond SAT",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
      max_tokens: 500,
      stream: false,
    }),
  });
  if (!response.ok) return "";
  const data = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
  const content = data.choices?.[0]?.message?.content;
  return typeof content === "string" ? content.trim() : "";
}
