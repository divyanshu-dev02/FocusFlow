import { describe, expect, it } from "vitest";
import { createSessionReportCsv, summarizeSessions, type SessionRecord } from "./workspace-data";

const session: SessionRecord = {
  id: "session-1",
  learnerId: "learner-1",
  taskId: null,
  startedAt: "2026-12-09T10:00:00.000Z",
  endedAt: "2026-12-09T10:12:30.000Z",
  durationSeconds: 750,
  cameraUsed: true,
  blinkCount: 6,
  forwardFacingSeconds: 300,
  trackingQuality: "steady",
};

describe("session reporting helpers", () => {
  it("summarizes only recorded session totals and leaves unavailable cues out of averages", () => {
    const summary = summarizeSessions([
      session,
      { ...session, id: "session-2", cameraUsed: false, blinkCount: null, forwardFacingSeconds: null },
      { ...session, id: "session-3", blinkCount: null, forwardFacingSeconds: null, trackingQuality: null },
    ]);

    expect(summary).toEqual({
      sessionCount: 3,
      totalDurationSeconds: 2_250,
      cameraSessionCount: 2,
      blinkObservationCount: 1,
      totalApproximateBlinks: 6,
      forwardFacingObservationCount: 1,
      totalForwardFacingSeconds: 300,
    });
  });

  it("exports quoted session details with the non-diagnostic interpretation note", () => {
    const csv = createSessionReportCsv(
      { id: "learner-1", displayName: "Kai", createdAt: "2026-12-09T00:00:00.000Z", accessRole: "guardian" },
      [session],
      [],
    );

    expect(csv).toContain('"Learner alias","Session ID","Started at"');
    expect(csv).toContain('"Kai","session-1"');
    expect(csv).toContain("not a measure of focus, learning, or understanding");
  });

  it("escapes spreadsheet formula prefixes in learner and task-provided text", () => {
    const csv = createSessionReportCsv(
      {
        id: "learner-1",
        displayName: "=HYPERLINK(\"bad\")",
        createdAt: "2026-12-09T00:00:00.000Z",
        accessRole: "educator",
      },
      [{ ...session, taskId: "task-1" }],
      [{
        id: "task-1",
        learnerId: "learner-1",
        title: "+SUM(1,1)",
        instructions: "Try it",
        createdAt: "2026-12-09T00:00:00.000Z",
        status: "assigned",
        completedAt: null,
        celebrationStars: 0,
      }],
    );

    expect(csv).toContain(`"'=HYPERLINK(""bad"")"`);
    expect(csv).toContain(`"'+SUM(1,1)"`);
  });
});
