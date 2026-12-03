import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkMaintenance, clearMaintenanceCache } from "@/lib/maintenance";
import { resetRateLimits } from "@/lib/rate-limit";
import * as serverEnv from "@/lib/server-env";
import { handleVocabAdminCard, handleVocabAdminDeck } from "@/lib/vocab/handlers/admin-decks";
import { handleVocabReview, handleVocabSession } from "@/lib/vocab/handlers/session";
import { handleUinfoFlush } from "@/lib/uinfo/summarize";

const updateUserByIdMock = vi.fn();
const fromMock = vi.fn();
const rpcMock = vi.fn();

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        updateUserById: (...args: unknown[]) => updateUserByIdMock(...args),
      },
    },
    from: (...args: unknown[]) => fromMock(...args),
    rpc: (...args: unknown[]) => rpcMock(...args),
  },
  resetSupabaseAdmin: () => {},
  ensureSupabaseAdmin: () => {},
}));

const { handleClaimStudentInvite } = await import("@/lib/auth/student-invite-handler");

const ENV = {
  SUPABASE_URL: "http://supabase.local",
  SUPABASE_PUBLISHABLE_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-jwt",
};

beforeEach(() => {
  resetRateLimits();
  clearMaintenanceCache();
  updateUserByIdMock.mockReset();
  fromMock.mockReset();
  rpcMock.mockReset();
  rpcMock.mockResolvedValue({ data: { ok: true, retry_after: 0 }, error: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Dec 2026 audit migration (20261204000001_audit_hardening_dec2026.sql)", () => {
  const path = "supabase/migrations/20261204000001_audit_hardening_dec2026.sql";

  it("closes anon SELECT on classes and lessons, guards support_prepare_windows, and revokes legacy is_admin", () => {
    expect(existsSync(path)).toBe(true);
    const sql = readFileSync(path, "utf8").replace(/\r\n/g, "\n");

    expect(sql).toMatch(/DROP POLICY IF EXISTS "classes read active" ON public\.classes;/);
    expect(sql).toMatch(
      /CREATE POLICY "classes read active"\s+ON public\.classes\s+FOR SELECT\s+TO authenticated\s+USING \(active = true\);/,
    );

    expect(sql).toMatch(/DROP POLICY IF EXISTS "Read published lessons" ON public\.lessons;/);
    expect(sql).toMatch(
      /CREATE POLICY "Read published lessons"\s+ON public\.lessons\s+FOR SELECT\s+TO authenticated\s+USING \(published = true\);/,
    );

    const fnStart = sql.indexOf("FUNCTION public.support_prepare_windows(");
    expect(fnStart).toBeGreaterThan(-1);
    const fnEnd = sql.indexOf("$$;", fnStart);
    const fnBody = sql.slice(fnStart, fnEnd);
    expect(fnBody).toContain("public.bs_is_self_banned()");

    expect(sql).toMatch(/p\.proname\s*=\s*'is_admin'/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
  });
});

describe("maintenance.ts admin bypass", () => {
  it("calls bs_is_admin (never legacy is_admin) during maintenance mode", async () => {
    const calledUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.endsWith("/rest/v1/rpc/get_maintenance_state")) {
          return new Response(JSON.stringify([{ enabled: true, message: "Upgrading" }]), {
            status: 200,
          });
        }
        if (url.endsWith("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "00000000-0000-4000-8000-0000000000a1" }), {
            status: 200,
          });
        }
        if (url.endsWith("/rest/v1/rpc/bs_is_admin")) {
          return new Response("true", { status: 200 });
        }
        return new Response("false", { status: 403 });
      }),
    );

    const req = new Request("https://beyondsat.uz/dashboard", {
      headers: { authorization: "Bearer admin-jwt" },
    });
    const state = await checkMaintenance(req, ENV, Date.now());
    expect(state).toBeNull();
    expect(calledUrls.some((u) => u.endsWith("/rest/v1/rpc/bs_is_admin"))).toBe(true);
    expect(calledUrls.some((u) => u.endsWith("/rest/v1/rpc/is_admin"))).toBe(false);
  });
});

describe("serviceRestHeaders", () => {
  it("omits Authorization Bearer for opaque sb_secret_ keys and keeps it for JWT keys", () => {
    const fn = (serverEnv as { serviceRestHeaders?: (k: string) => Record<string, string> })
      .serviceRestHeaders;
    expect(typeof fn).toBe("function");

    const opaque = fn!("sb_secret_abc123") as Record<string, string>;
    expect(opaque.apikey).toBe("sb_secret_abc123");
    expect(opaque.Authorization).toBeUndefined();
    expect(opaque.authorization).toBeUndefined();

    const legacy = fn!("eyJhbGciOiJIUzI1NiJ9.payload.sig") as Record<string, string>;
    expect(legacy.apikey).toBe("eyJhbGciOiJIUzI1NiJ9.payload.sig");
    expect(legacy.Authorization).toBe("Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig");
  });
});

describe("UUID validation on vocab & uinfo handlers", () => {
  function stubStaffAuth() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), {
            status: 200,
          });
        }
        if (url.includes("/rest/v1/profiles")) {
          return new Response(JSON.stringify([{ banned: false, deleted_at: null }]), {
            status: 200,
          });
        }
        if (url.endsWith("/rest/v1/rpc/bs_is_staff") || url.endsWith("/rest/v1/rpc/bs_is_admin")) {
          return new Response("true", { status: 200 });
        }
        return new Response("[]", { status: 200 });
      }),
    );
  }

  it("rejects non-UUID deckId and cardId with 400", async () => {
    stubStaffAuth();

    const deckRes = await handleVocabAdminDeck(
      new Request("http://localhost/api/vocab/admin/deck/not-a-uuid", {
        method: "PATCH",
        headers: { authorization: "Bearer tok", "content-type": "application/json" },
        body: JSON.stringify({ title: "New" }),
      }),
      ENV,
      "not-a-uuid",
    );
    expect(deckRes.status).toBe(400);

    const cardRes = await handleVocabAdminCard(
      new Request("http://localhost/api/vocab/admin/card/not-a-uuid", {
        method: "DELETE",
        headers: { authorization: "Bearer tok" },
      }),
      ENV,
      "not-a-uuid",
    );
    expect(cardRes.status).toBe(400);

    const sessRes = await handleVocabSession(
      new Request("http://localhost/api/vocab/session?deckId=not-a-uuid", {
        method: "GET",
        headers: { authorization: "Bearer tok" },
      }),
      ENV,
    );
    expect(sessRes.status).toBe(400);

    const revRes = await handleVocabReview(
      new Request("http://localhost/api/vocab/review", {
        method: "POST",
        headers: { authorization: "Bearer tok", "content-type": "application/json" },
        body: JSON.stringify({ cardId: "not-a-uuid", rating: 3 }),
      }),
      ENV,
    );
    expect(revRes.status).toBe(400);
  });

  it("rejects non-UUID target userId in handleUinfoFlush and chunks uinfo_log deletes", async () => {
    const deleteCalls: string[] = [];
    const oldTs = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const fakeLogs = Array.from({ length: 250 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      k: "q",
      d: "ok",
      created_at: oldTs,
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), {
            status: 200,
          });
        }
        if (url.includes("/rest/v1/profiles")) {
          return new Response(JSON.stringify([{ banned: false, deleted_at: null }]), {
            status: 200,
          });
        }
        if (url.endsWith("/rest/v1/rpc/bs_is_admin")) {
          return new Response("true", { status: 200 });
        }
        if (url.includes("/rest/v1/uinfo_log") && init?.method === "DELETE") {
          deleteCalls.push(url);
          return new Response(null, { status: 204 });
        }
        if (url.includes("/rest/v1/uinfo_log")) {
          return new Response(JSON.stringify(fakeLogs), { status: 200 });
        }
        if (url.includes("/rest/v1/uinfo")) {
          return new Response(JSON.stringify([{ summary: "Existing summary." }]), { status: 200 });
        }
        return new Response("[]", { status: 200 });
      }),
    );

    const badRes = await handleUinfoFlush(
      new Request("http://localhost/api/ai/uinfo", {
        method: "POST",
        headers: { authorization: "Bearer admin-tok", "content-type": "application/json" },
        body: JSON.stringify({ userId: "not-a-uuid" }),
      }),
      ENV,
    );
    expect(badRes.status).toBe(400);

    const okRes = await handleUinfoFlush(
      new Request("http://localhost/api/ai/uinfo", {
        method: "POST",
        headers: { authorization: "Bearer admin-tok", "content-type": "application/json" },
        body: JSON.stringify({ userId: "22222222-2222-4222-8222-222222222222" }),
      }),
      ENV,
    );
    expect(okRes.status).toBe(200);
    expect(deleteCalls.length).toBe(3);
  });
});

describe("student-invite claim ordering", () => {
  it("does not mutate auth.users password/email if profiles update fails", async () => {
    const inviteRow = {
      id: "inv-1",
      student_id: "stu-1",
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      activates_at: null,
      used_at: null,
      students: {
        id: "stu-1",
        full_name: "Ali Valiyev",
        user_id: "33333333-3333-4333-8333-333333333333",
        claimed_at: null,
      },
    };

    fromMock.mockImplementation((table: string) => {
      if (table === "student_invites") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: inviteRow, error: null }),
            }),
          }),
          update: (patch: { used_at: string | null }) => ({
            eq: () => ({
              is: () => ({
                select: async () => ({ data: [{ id: "inv-1" }], error: null }),
              }),
              eq: async () => ({ data: patch.used_at === null ? [{ id: "inv-1" }] : [], error: null }),
            }),
          }),
        };
      }
      if (table === "user_roles") {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
          update: () => ({
            eq: async () => ({
              data: null,
              error: { message: 'duplicate key value violates unique constraint "profiles_username_key"' },
            }),
          }),
        };
      }
      return {
        update: () => ({
          eq: async () => ({ data: null, error: null }),
        }),
      };
    });

    updateUserByIdMock.mockResolvedValue({ data: { user: {} }, error: null });

    const res = await handleClaimStudentInvite(
      new Request("http://localhost/api/auth/student-invite-claim", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" },
        body: JSON.stringify({
          token: "a".repeat(32),
          name: "Ali Valiyev",
          username: "alivaliyev",
          password: "StrongPassword123!",
        }),
      }),
      ENV,
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(updateUserByIdMock).not.toHaveBeenCalled();
  });
});

describe("admin.payments role guards", () => {
  it("allows teacher on /admin/payments while keeping /admin/payments/ledger admin-only", () => {
    const paymentsSrc = readFileSync("src/routes/_authenticated/admin.payments.tsx", "utf8");
    const ledgerSrc = readFileSync("src/routes/_authenticated/admin.payments.ledger.tsx", "utf8");

    expect(paymentsSrc).toMatch(/role !== "admin" && role !== "teacher"/);
    expect(ledgerSrc).toMatch(/beforeLoad/);
    expect(ledgerSrc).toMatch(/role !== "admin"/);
  });
});
