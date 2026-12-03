import { describe, expect, it } from "vitest";
import { safeMediaUrl, safeNavigationUrl } from "./safe-url";

describe("safeNavigationUrl", () => {
  it("keeps site paths and web links", () => {
    expect(safeNavigationUrl("/signup")).toBe("/signup");
    expect(safeNavigationUrl("https://beyondsat.uz/practice")).toBe("https://beyondsat.uz/practice");
  });

  it("rejects file urls and windows paths", () => {
    expect(safeNavigationUrl("file:///C:/Windows/notepad.exe")).toBeNull();
    expect(safeNavigationUrl("file://")).toBeNull();
    expect(safeNavigationUrl("C:\\Users\\javaz\\video.mp4")).toBeNull();
    expect(safeNavigationUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("safeMediaUrl", () => {
  it("rejects a file image and keeps an https image", () => {
    expect(safeMediaUrl("file:///C:/photo.png")).toBeNull();
    expect(safeMediaUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
  });

  it("blocks SVG data URLs while keeping raster base64 data URLs", () => {
    expect(safeMediaUrl("data:image/svg+xml,<svg onload=alert(1)>")).toBeNull();
    expect(safeMediaUrl("data:image/svg+xml;base64,PHN2Zy8+")).toBeNull();
    expect(safeMediaUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(safeMediaUrl("data:image/jpeg;base64,/9j/4AAQ")).toBe("data:image/jpeg;base64,/9j/4AAQ");
    expect(safeMediaUrl("data:image/webp;base64,UklGR")).toBe("data:image/webp;base64,UklGR");
    expect(safeMediaUrl("data:image/gif;base64,R0lGOD")).toBe("data:image/gif;base64,R0lGOD");
  });
});
