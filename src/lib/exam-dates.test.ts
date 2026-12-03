import { describe, expect, it } from "vitest";
import { computeExamCountdown } from "./exam-dates";

describe("computeExamCountdown", () => {
  it("returns unset when exam_date is null, empty, or malformed", () => {
    expect(computeExamCountdown(null, "2026-12-04")).toEqual({
      status: "unset",
      days: null,
      formattedDate: null,
    });
    expect(computeExamCountdown("", "2026-12-04").status).toBe("unset");
    expect(computeExamCountdown("not-a-date", "2026-12-04").status).toBe("unset");
  });

  it("returns upcoming with exact day delta and formatted date", () => {
    expect(computeExamCountdown("2027-03-06", "2026-12-04")).toEqual({
      status: "upcoming",
      days: 92,
      formattedDate: "Mar 6, 2027",
    });
  });

  it("returns today when exam_date matches today", () => {
    expect(computeExamCountdown("2026-12-05", "2026-12-05")).toEqual({
      status: "today",
      days: 0,
      formattedDate: "Dec 5, 2026",
    });
  });

  it("distinguishes passed exam dates instead of clamping to 0 days", () => {
    expect(computeExamCountdown("2026-11-07", "2026-12-04")).toEqual({
      status: "passed",
      days: 27,
      formattedDate: "Nov 7, 2026",
    });
  });
});
