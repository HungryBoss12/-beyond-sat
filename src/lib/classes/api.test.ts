import { beforeEach, describe, expect, it, vi } from "vitest";
import { errorMessage } from "@/lib/utils";

function makeJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

const getSessionMock = vi.fn<(...args: unknown[]) => unknown>();
const getUserMock = vi.fn<(...args: unknown[]) => unknown>();
const singleMock = vi.fn<(...args: unknown[]) => unknown>();
const selectMock = vi.fn<(...args: unknown[]) => { single: typeof singleMock }>(() => ({
  single: singleMock,
}));
const insertMock = vi.fn<(...args: unknown[]) => { select: typeof selectMock }>(() => ({
  select: selectMock,
}));
const fromMock = vi.fn<(...args: unknown[]) => { insert: typeof insertMock }>(() => ({
  insert: insertMock,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => getSessionMock(...args),
      getUser: (...args: unknown[]) => getUserMock(...args),
    },
    from: (...args: unknown[]) => fromMock(...args),
  },
}));

const { createClass } = await import("./api");

describe("errorMessage", () => {
  it("extracts messages from plain PostgREST error objects as well as Error instances", () => {
    expect(errorMessage(new Error("boom"), "fallback")).toBe("boom");
    expect(
      errorMessage(
        { code: "42501", message: 'new row violates row-level security policy for table "classes"' },
        "Could not create class",
      ),
    ).toBe('new row violates row-level security policy for table "classes"');
    expect(errorMessage({ code: "42501", message: "   " }, "Could not create class")).toBe(
      "Could not create class",
    );
    expect(errorMessage(null, "Could not create class")).toBe("Could not create class");
  });
});

describe("createClass", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const freshToken = makeJwt({
      amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 60 }],
    });
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: freshToken, user: { id: "admin-1" } } },
    });
    getUserMock.mockImplementation(() => {
      throw new Error("createClass should not block on auth.getUser()");
    });
  });

  it("rejects empty class names before calling Supabase", async () => {
    await expect(createClass({ name: "   " })).rejects.toThrow(/class name/i);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("creates a class using the current session without calling auth.getUser()", async () => {
    const row = { id: "cls-1", name: "SAT 15", active: true };
    singleMock.mockResolvedValue({ data: row, error: null });

    const created = await createClass({ name: "  SAT 15  " });
    expect(created).toEqual(row);
    expect(insertMock).toHaveBeenCalledWith({
      name: "SAT 15",
      description: null,
      created_by: "admin-1",
    });
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("throws a real Error with a clear session-expired message when the admin session is stale", async () => {
    const staleToken = makeJwt({
      amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 13 * 3600 }],
    });
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: staleToken, user: { id: "admin-1" } } },
    });

    await expect(createClass({ name: "SAT 15" })).rejects.toThrow(/session expired/i);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("wraps plain PostgREST 42501 errors into a real Error with an actionable message", async () => {
    singleMock.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: 'new row violates row-level security policy for table "classes"',
      },
    });

    await expect(createClass({ name: "SAT 15" })).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && /sign in again|permission/i.test(err.message),
    );
  });

  it("wraps other plain PostgREST errors into a real Error preserving their message", async () => {
    singleMock.mockResolvedValue({
      data: null,
      error: { code: "23514", message: "class name constraint failed" },
    });

    await expect(createClass({ name: "SAT 15" })).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.message === "class name constraint failed",
    );
  });
});
