import { describe, expect, it } from "vitest";
import type { SavedSessionSummary } from "./account-api";
import { summarizeReport } from "./report-summary";

const now = new Date(2026, 11, 6, 12);
function session(day: number, durationSeconds: number, signalQuality = "idle"): SavedSessionSummary {
  return {
    id: String(day), createdAt: new Date(2026, 11, day, 12).toISOString(),
    durationSeconds, signalQuality, steadyForwardSeconds: 0, approximateBlinkCount: null, notes: "",
  };
}

describe("session report aggregation", () => {
  it("filters by local calendar dates and groups saved durations", () => {
    const report = summarizeReport([session(7, 10), session(6, 120, "steady"), session(6, 30), session(1, 90), session(-1, 100)], 7, now);
    expect(report.days).toEqual([
      { day: "2026-12-01", seconds: 90, sessions: 1 },
      { day: "2026-12-06", seconds: 150, sessions: 2 },
    ]);
    expect(report.seconds).toBe(240);
    expect(report.averageSeconds).toBe(80);
    expect(report.cameraSessions).toBe(1);
  });

  it("handles an empty period and skips invalid timestamps", () => {
    const invalid = { ...session(6, 500), createdAt: "invalid" };
    expect(summarizeReport([invalid], 0, now)).toMatchObject({
      included: [], days: [], seconds: 0, averageSeconds: 0, cameraSessions: 0,
    });
  });
});
