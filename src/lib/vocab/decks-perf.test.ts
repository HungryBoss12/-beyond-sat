import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fromMock = vi.fn();
const rpcMock = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => fromMock(...args),
    rpc: (...args: unknown[]) => rpcMock(...args),
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
    },
  },
}));

const { fetchDeckPickerRows } = await import("./client");
const { startVocabReminderPoll } = await import("./reminders");

const migrationSql = readFileSync(
  "supabase/migrations/20261130181710_vocab_rls_and_deck_overview_perf.sql",
  "utf8",
).replace(/\r\n/g, "\n");

function sqlFunctionBody(qualifiedName: string): string {
  const marker = `FUNCTION ${qualifiedName}(`;
  const start = migrationSql.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const end = migrationSql.indexOf("$$;", start);
  expect(end).toBeGreaterThan(start);
  return migrationSql.slice(start, end);
}

beforeEach(() => {
  fromMock.mockReset();
  rpcMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startVocabReminderPoll", () => {
  it("skips the immediate fetch on mount when immediate is false and still polls on the interval", async () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    // Ensure window alias exists in node test env
    vi.stubGlobal("window", globalThis);

    const getDueCount = vi.fn(async () => 4);
    const stop = startVocabReminderPoll(getDueCount, "Vocab", { immediate: false });

    await Promise.resolve();
    expect(getDueCount).not.toHaveBeenCalled();
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(getDueCount).toHaveBeenCalledTimes(1);

    stop();
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(getDueCount).toHaveBeenCalledTimes(1);
  });

  it("retains immediate execution by default when options are omitted", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);

    const getDueCount = vi.fn(async () => 0);
    const stop = startVocabReminderPoll(getDueCount, "Vocab");

    await Promise.resolve();
    expect(getDueCount).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("fetchDeckPickerRows", () => {
  function mockDecksQuery(rows: Record<string, unknown>[]) {
    const secondOrder = vi.fn(async () => ({ data: rows, error: null }));
    const firstOrder = vi.fn(() => ({ order: secondOrder }));
    const select = vi.fn(() => ({ order: firstOrder }));
    fromMock.mockReturnValue({ select });
  }

  it("skips vocab_creator_names RPC when no published deck has an owner_id", async () => {
    mockDecksQuery([
      {
        id: "folder-1",
        title: "Root",
        description: null,
        parent_id: null,
        sort_order: 0,
        is_folder: true,
        path: "Root",
        created_at: "2026-01-01T00:00:00Z",
        owner_id: null,
        visibility: "published",
      },
      {
        id: "deck-1",
        title: "Unit 1",
        description: null,
        parent_id: "folder-1",
        sort_order: 1,
        is_folder: false,
        path: "Root::Unit 1",
        created_at: "2026-01-01T00:00:00Z",
        owner_id: null,
        visibility: "published",
      },
    ]);

    rpcMock.mockImplementation(async (fn: string) => {
      if (fn === "vocab_deck_overview") {
        return {
          data: [
            {
              deck_id: "deck-1",
              new_count: 15,
              learning_count: 2,
              review_count: 3,
              total_count: 20,
              last_studied: "2026-11-30T10:00:00Z",
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC call: ${fn}`);
    });

    const rows = await fetchDeckPickerRows();
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("vocab_deck_overview");

    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === "folder-1")).toMatchObject({
      cardCount: 20,
      newCount: 15,
      learningCount: 2,
      reviewCount: 3,
      dueCount: 18,
      ownerUsername: null,
    });
    expect(rows.find((r) => r.id === "deck-1")).toMatchObject({
      cardCount: 20,
      newCount: 15,
      learningCount: 2,
      reviewCount: 3,
      dueCount: 18,
      lastStudied: "2026-11-30T10:00:00Z",
      ownerUsername: null,
    });
  });

  it("queries vocab_creator_names only for owned decks and survives cyclic parent_id", async () => {
    mockDecksQuery([
      {
        id: "sys-deck",
        title: "System Deck",
        description: null,
        parent_id: null,
        sort_order: 0,
        is_folder: false,
        path: null,
        created_at: "2026-01-01T00:00:00Z",
        owner_id: null,
        visibility: "published",
      },
      {
        id: "user-deck",
        title: "Student Deck",
        description: null,
        parent_id: "cycle-a",
        sort_order: 1,
        is_folder: false,
        path: null,
        created_at: "2026-01-01T00:00:00Z",
        owner_id: "student-1",
        visibility: "published",
      },
      {
        id: "cycle-a",
        title: "Folder A",
        description: null,
        parent_id: "cycle-b",
        sort_order: 2,
        is_folder: true,
        path: null,
        created_at: "2026-01-01T00:00:00Z",
        owner_id: null,
        visibility: "published",
      },
      {
        id: "cycle-b",
        title: "Folder B",
        description: null,
        parent_id: "cycle-a",
        sort_order: 3,
        is_folder: true,
        path: null,
        created_at: "2026-01-01T00:00:00Z",
        owner_id: null,
        visibility: "published",
      },
    ]);

    rpcMock.mockImplementation(async (fn: string, args?: Record<string, unknown>) => {
      if (fn === "vocab_deck_overview") {
        return {
          data: [
            {
              deck_id: "sys-deck",
              new_count: 5,
              learning_count: 0,
              review_count: 0,
              total_count: 5,
              last_studied: null,
            },
            {
              deck_id: "user-deck",
              new_count: 10,
              learning_count: 1,
              review_count: 2,
              total_count: 13,
              last_studied: null,
            },
          ],
          error: null,
        };
      }
      if (fn === "vocab_creator_names") {
        expect(args).toEqual({ p_ids: ["user-deck"] });
        return { data: [{ id: "user-deck", username: "kamronbek" }], error: null };
      }
      throw new Error(`Unexpected RPC call: ${fn}`);
    });

    const rows = await fetchDeckPickerRows();
    expect(rpcMock).toHaveBeenCalledWith("vocab_creator_names", { p_ids: ["user-deck"] });
    expect(rows.find((r) => r.id === "user-deck")?.ownerUsername).toBe("kamronbek");
    expect(rows.find((r) => r.id === "sys-deck")?.ownerUsername).toBeNull();
    expect(rows.find((r) => r.id === "cycle-a")?.cardCount).toBe(13);
  });
});

describe("20261130181710_vocab_rls_and_deck_overview_perf.sql", () => {
  it("short-circuits role helpers on user_roles before bs_admin_session_fresh", () => {
    for (const fn of [
      "public.bs_is_admin",
      "public.bs_is_editor",
      "public.bs_is_staff",
      "private.has_role",
    ]) {
      const body = sqlFunctionBody(fn);
      const rolesIdx = body.indexOf("FROM public.user_roles");
      const freshIdx = body.indexOf("public.bs_admin_session_fresh()");
      expect(rolesIdx).toBeGreaterThan(-1);
      expect(freshIdx).toBeGreaterThan(rolesIdx);
      expect(body).toContain("(SELECT auth.uid())");
    }
  });

  it("wraps banned accounts blocked restrictive policies in InitPlans", () => {
    expect(migrationSql).toContain(
      "USING ((SELECT NOT public.bs_is_self_banned())) WITH CHECK ((SELECT NOT public.bs_is_self_banned()))",
    );
    expect(migrationSql).toContain(
      "USING ((SELECT NOT public.bs_is_self_banned()) OR id = (SELECT auth.uid()))",
    );
  });

  it("splits vocab write policies off SELECT and wraps RLS helpers in InitPlans", () => {
    for (const table of ["vocab_decks", "vocab_cards", "vocab_quizzes", "vocab_quiz_questions"]) {
      expect(migrationSql).toContain(
        `DROP POLICY IF EXISTS "${table} staff write" ON public.${table}`,
      );
      expect(migrationSql).toContain(
        `DROP POLICY IF EXISTS "${table} owner write" ON public.${table}`,
      );
      expect(migrationSql).toContain(`CREATE POLICY "${table} staff insert" ON public.${table}`);
      expect(migrationSql).toContain(`CREATE POLICY "${table} owner insert" ON public.${table}`);
    }
    expect(migrationSql).toContain(
      'CREATE POLICY "user_card_states own" ON public.user_card_states\n  FOR ALL TO authenticated\n  USING (user_id = (SELECT auth.uid()))',
    );
    expect(migrationSql).toContain(
      'CREATE POLICY "admins read all user_card_states" ON public.user_card_states\n  FOR SELECT TO authenticated\n  USING ((SELECT public.bs_is_admin()))',
    );
  });

  it("optimizes vocab_deck_overview, vocab_new_cards, vocab_due_count, and vocab_creator_names", () => {
    const overview = sqlFunctionBody("public.vocab_deck_overview");
    expect(overview).toContain("WHERE s.user_id = (SELECT auth.uid())");
    expect(overview).not.toMatch(/SECURITY\s+DEFINER/i);

    const newCards = sqlFunctionBody("public.vocab_new_cards");
    expect(newCards).toContain("s.user_id = (SELECT auth.uid())");
    expect(newCards).not.toMatch(/SECURITY\s+DEFINER/i);

    const dueCount = sqlFunctionBody("public.vocab_due_count");
    expect(dueCount).toContain("public.bs_is_self_banned()");
    expect(dueCount).toContain("WHERE NOT t.is_banned");

    const creatorNames = sqlFunctionBody("public.vocab_creator_names");
    expect(creatorNames).toContain("public.bs_is_self_banned()");
    expect(creatorNames).toContain("WHERE NOT me.is_banned");
  });

  it("creates covering and ordering indexes and preserves function grants", () => {
    expect(migrationSql).toContain("CREATE INDEX IF NOT EXISTS vocab_cards_deck_id_id_idx");
    expect(migrationSql).toContain("CREATE INDEX IF NOT EXISTS vocab_cards_deck_created_id_idx");
    expect(migrationSql).toContain("CREATE INDEX IF NOT EXISTS vocab_cards_created_id_idx");
    expect(migrationSql).toContain("CREATE INDEX IF NOT EXISTS user_card_states_user_overview_idx");
    expect(migrationSql).toContain(
      "REVOKE ALL ON FUNCTION public.vocab_deck_overview() FROM PUBLIC, anon;",
    );
    expect(migrationSql).toContain(
      "GRANT EXECUTE ON FUNCTION public.vocab_deck_overview() TO authenticated, service_role;",
    );
  });
});
