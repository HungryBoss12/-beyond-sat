import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminSelect } from "./AdminSelect";

const DATE_OPTIONS = [
  { value: "2026-12-05", label: "Saturday, December 5, 2026 — December 2026" },
  { value: "2027-03-13", label: "Saturday, March 13, 2027 — March 2027" },
];

describe("AdminSelect DOM safety", () => {
  it("wraps placeholder text in a span inside SelectValue so browser translation never breaks removeChild", () => {
    const html = renderToStaticMarkup(
      createElement(AdminSelect, {
        tone: "light",
        value: "",
        onValueChange: () => {},
        placeholder: "Select an exam date…",
        options: DATE_OPTIONS,
      }),
    );

    // SelectValue's inner span must contain a dedicated child <span> wrapping the placeholder text,
    // not a bare text node directly under SelectValue.
    expect(html).toContain("<span>Select an exam date…</span>");
  });

  it("renders the selected option label inside its own span directly in SelectValue (no portal bare text)", () => {
    const html = renderToStaticMarkup(
      createElement(AdminSelect, {
        tone: "light",
        value: "2026-12-05",
        onValueChange: () => {},
        placeholder: "Select an exam date…",
        options: DATE_OPTIONS,
      }),
    );

    expect(html).toContain("<span>Saturday, December 5, 2026 — December 2026</span>");
  });

  it("keeps Radix Select strictly controlled instead of flipping undefined -> string", () => {
    const src = readFileSync(resolve(process.cwd(), "src/components/admin/AdminSelect.tsx"), "utf8");
    expect(src).not.toContain("value={value || undefined}");
    expect(src).toContain("<span>{opt.label}</span>");
  });
});

describe("Onboarding & Profile exam date label markup", () => {
  it("does not wrap AdminSelect and the manual-mode toggle button inside a single <label>", () => {
    for (const rel of [
      "src/routes/_authenticated/onboarding.tsx",
      "src/routes/_authenticated/profile.tsx",
    ]) {
      const src = readFileSync(resolve(process.cwd(), rel), "utf8");
      const examDateIdx = src.indexOf("Select an exam date");
      expect(examDateIdx).toBeGreaterThan(-1);
      const surrounding = src.slice(Math.max(0, examDateIdx - 1200), examDateIdx + 600);
      expect(surrounding, `${rel} still wraps AdminSelect in <label>`).not.toMatch(
        /<label\b[^>]*>[\s\S]*?Exam date[\s\S]*?<AdminSelect/,
      );
    }
  });
});
