import { describe, expect, it } from "vitest";
import { activeSegmentIndex, formatBytes, formatClock, parseSnippet } from "./format";

describe("formatClock", () => {
  it("formats minutes and seconds", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65.9)).toBe("1:05");
  });
  it("adds hours for long recordings", () => {
    expect(formatClock(3725)).toBe("1:02:05");
  });
  it("copes with bad input", () => {
    expect(formatClock(undefined)).toBe("0:00");
    expect(formatClock(-4)).toBe("0:00");
  });
});

describe("parseSnippet", () => {
  it("separates highlighted words", () => {
    expect(parseSnippet("I take [[metformin]] daily")).toEqual([
      { text: "I take ", mark: false },
      { text: "metformin", mark: true },
      { text: " daily", mark: false },
    ]);
  });
  it("handles text with no highlight", () => {
    expect(parseSnippet("plain")).toEqual([{ text: "plain", mark: false }]);
  });
});

describe("activeSegmentIndex", () => {
  const segments = [{ start: 0 }, { start: 5 }, { start: 9.5 }];
  it("finds the line being spoken", () => {
    expect(activeSegmentIndex(segments, 0)).toBe(0);
    expect(activeSegmentIndex(segments, 7)).toBe(1);
    expect(activeSegmentIndex(segments, 100)).toBe(2);
  });
  it("returns -1 before the first line", () => {
    expect(activeSegmentIndex([{ start: 3 }], 1)).toBe(-1);
  });
});

describe("formatBytes", () => {
  it("uses KB and MB", () => {
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(0)).toBe("");
  });
});
