import { describe, expect, it } from "vitest";
import { canAccessView, ROLE_CAPABILITIES, type WorkspaceView } from "./workspace-permissions";

describe("role workspaces", () => {
  it("gives caregivers session and task workflows without analytics or admin controls", () => {
    const caregiverViews: WorkspaceView[] = ["overview", "session", "learners", "tasks"];
    expect(ROLE_CAPABILITIES.caregiver.views).toEqual(caregiverViews);
    expect(ROLE_CAPABILITIES.caregiver).toMatchObject({
      manageLearners: false,
      assignTasks: false,
      reviewReports: false,
      cameraObservations: false,
      useNotes: false,
      useCompanion: false,
    });
  });

  it("lets therapists review and plan with shared learners without managing profiles", () => {
    expect(canAccessView("therapist", "progress")).toBe(true);
    expect(canAccessView("therapist", "companion")).toBe(true);
    expect(ROLE_CAPABILITIES.therapist.manageLearners).toBe(false);
    expect(ROLE_CAPABILITIES.therapist.assignTasks).toBe(true);
  });

  it("keeps learner management and reporting available to guardians and educators", () => {
    for (const role of ["guardian", "educator"] as const) {
      expect(canAccessView(role, "learners")).toBe(true);
      expect(canAccessView(role, "progress")).toBe(true);
      expect(ROLE_CAPABILITIES[role].manageLearners).toBe(true);
    }
    expect(canAccessView("guardian", "companion")).toBe(false);
    expect(canAccessView("educator", "companion")).toBe(true);
  });
});
