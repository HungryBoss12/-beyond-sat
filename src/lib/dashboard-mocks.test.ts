import { describe, expect, it } from "vitest";
import {
  buildMockTrend,
  chartReadyTrend,
  countMockTestsTaken,
  latestMockSummary,
  mockDisplayScore,
  validateNextTarget,
  type MockSessionRow,
} from "./dashboard-mocks";

const base: MockSessionRow = {
  id: "1",
  type: "mock",
  score: null,
  rw_score: null,
  math_score: null,
  completed_at: null,
  started_at: "2026-08-01T10:00:00Z",
  total_questions: 98,
  correct_count: null,
  metadata: { draft_answers: [{ selectedChoiceId: "a", gridAnswer: "", markedForReview: false }] },
};

describe("dashboard-mocks", () => {
  it("charts incomplete mock progress from draft answers", () => {
    const pt = mockDisplayScore(base);
    expect(pt?.incomplete).toBe(true);
    expect(pt?.score).toBeGreaterThan(400);
  });

  it("charts started mock with no answers at baseline", () => {
    const started: MockSessionRow = {
      ...base,
      metadata: { draft_answers: null },
    };
    const pt = mockDisplayScore(started);
    expect(pt?.score).toBe(400);
    expect(pt?.progressPct).toBe(0);
  });

  it("uses rw+math when total score is missing", () => {
    const completed: MockSessionRow = {
      ...base,
      id: "2",
      score: null,
      rw_score: 640,
      math_score: 660,
      completed_at: "2026-08-02T10:00:00Z",
      metadata: { draft_answers: null },
    };
    expect(mockDisplayScore(completed)?.score).toBe(1300);
  });

  it("does not turn a perfect math module into a 1600 SAT score", () => {
    const moduleOne: MockSessionRow = {
      ...base,
      id: "p1",
      type: "practice",
      score: 22,
      completed_at: "2026-08-03T10:00:00Z",
      correct_count: 22,
      total_questions: 22,
      metadata: { draft_answers: null },
    };
    expect(mockDisplayScore(moduleOne)).toBeNull();
    expect(latestMockSummary([moduleOne])).toBeNull();
  });

  it("buildMockTrend includes practice and mock sessions chronologically", () => {
    const practice: MockSessionRow = {
      ...base,
      id: "p1",
      type: "practice",
      completed_at: "2026-08-01T10:00:00Z",
      correct_count: 10,
      total_questions: 20,
      metadata: { draft_answers: null },
    };
    const completed: MockSessionRow = {
      ...base,
      id: "2",
      score: 1200,
      completed_at: "2026-08-02T10:00:00Z",
      metadata: { draft_answers: null },
    };
    const trend = buildMockTrend([completed, practice]);
    expect(trend.map((point) => point.id)).toEqual(["2"]);
  });

  it("countMockTestsTaken includes practice sessions", () => {
    const practice: MockSessionRow = {
      ...base,
      id: "p1",
      type: "practice",
      completed_at: "2026-08-03T10:00:00Z",
      correct_count: 8,
      total_questions: 10,
      metadata: { draft_answers: null },
    };
    expect(countMockTestsTaken([practice])).toBe(1);
  });

  it("buildMockTrend includes incomplete and completed mocks", () => {
    const completed: MockSessionRow = {
      ...base,
      id: "2",
      score: 1200,
      completed_at: "2026-08-02T10:00:00Z",
      metadata: { draft_answers: null },
    };
    const trend = buildMockTrend([base, completed]);
    expect(trend).toHaveLength(2);
    expect(trend.some((t) => t.incomplete)).toBe(true);
  });

  it("buildMockTrend names a second test on the same day by its kind", () => {
    const first: MockSessionRow = {
      ...base,
      id: "e4ef0000-0000-4000-8000-000000000001",
      score: 900,
      completed_at: "2026-10-12T04:00:00Z",
      metadata: { draft_answers: null },
    };
    const second: MockSessionRow = {
      ...base,
      id: "e4ef0000-0000-4000-8000-000000000002",
      score: 1000,
      completed_at: "2026-10-12T08:00:00Z",
      metadata: { draft_answers: null },
    };
    const third: MockSessionRow = {
      ...base,
      id: "e4ef0000-0000-4000-8000-000000000003",
      score: 1100,
      completed_at: "2026-10-12T12:00:00Z",
      metadata: { draft_answers: null },
    };
    const trend = buildMockTrend([third, first, second]);
    expect(trend.map((point) => point.label)).toEqual(["Oct 12", "Oct 12 · Mock", "Oct 12 · Mock 2"]);
    expect(trend.some((point) => point.label.includes("e4ef"))).toBe(false);
  });

  it("chartReadyTrend adds anchor for single-point charts", () => {
    const trend = buildMockTrend([
      {
        ...base,
        id: "2",
        score: 1180,
        completed_at: "2026-08-02T10:00:00Z",
        metadata: { draft_answers: null },
      },
    ]);
    const chart = chartReadyTrend(trend);
    expect(chart).toHaveLength(2);
    expect(chart[0].anchor).toBe(true);
    expect(chart[1].score).toBe(1180);
  });

  it("latestMockSummary prefers completed score over in-progress", () => {
    const completed: MockSessionRow = {
      ...base,
      id: "2",
      score: 1300,
      rw_score: 650,
      math_score: 650,
      completed_at: "2026-08-02T10:00:00Z",
    };
    const summary = latestMockSummary([base, completed]);
    expect(summary?.score).toBe(1300);
    expect(summary?.incomplete).toBe(false);
  });

  it("latestMockSummary marks a practice score as practice, not a mock", () => {
    const practice: MockSessionRow = {
      ...base,
      id: "p",
      type: "practice",
      completed_at: "2026-09-27T10:00:00Z",
      correct_count: 10,
      total_questions: 22,
    };
    const summary = latestMockSummary([practice]);
    expect(summary).toBeNull();
  });

  it("latestMockSummary falls back to in-progress mock", () => {
    const summary = latestMockSummary([base]);
    expect(summary?.incomplete).toBe(true);
    expect(summary?.progressPct).toBeGreaterThan(0);
  });

  it("countMockTestsTaken includes incomplete and completed mocks", () => {
    const completed: MockSessionRow = {
      ...base,
      id: "2",
      score: 1200,
      completed_at: "2026-08-02T10:00:00Z",
      metadata: { draft_answers: null },
    };
    const started: MockSessionRow = {
      ...base,
      id: "3",
      metadata: { draft_answers: null },
    };
    expect(countMockTestsTaken([base, completed])).toBe(2);
    expect(countMockTestsTaken([started])).toBe(1);
  });

  it("rejects a target above 1600 and a section score outside 200–800", () => {
    expect(validateNextTarget(800, 800, 1600)).toBe("ceiling");
    expect(validateNextTarget(801, 800, 1400)).toBe("reading");
    expect(validateNextTarget(800, 801, 1400)).toBe("math");
    expect(validateNextTarget(800, 800, 1500)).toEqual({ total: 1600 });
    expect(validateNextTarget(700, 700, 1500)).toBe("low");
  });
});
