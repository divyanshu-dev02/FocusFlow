import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  completeTask,
  createLearner,
  createTask,
  enterDemo,
  listLearners,
  listSessions,
  listTasks,
  saveSession,
} from "./supabase";
import type { AccessRole, SessionRecord } from "./workspace-data";

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => {
      values.clear();
    },
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, String(value));
    },
  };
}

describe("local demo workspace", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { localStorage: createMemoryStorage() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["educator", "guardian", "therapist", "caregiver"] as const)(
    "seeds a usable %s workspace with an assigned activity",
    async (role: AccessRole) => {
      const user = await enterDemo("Demo account", role);
      const learners = await listLearners(user);

      expect(learners).toHaveLength(1);
      expect(learners[0]).toMatchObject({
        displayName: "Demo learner",
        accessRole: role,
      });

      const tasks = await listTasks(user, learners[0]!.id);
      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({
        title: "Choose a story together",
        status: "assigned",
      });
    },
  );

  it("supports assigning and completing tasks and saving a timer-only session", async () => {
    const user = await enterDemo("Caregiver demo", "caregiver");
    const learner = (await listLearners(user))[0]!;
    const task = (await listTasks(user, learner.id))[0]!;

    await completeTask(user, task.id);
    expect((await listTasks(user, learner.id))[0]?.status).toBe("completed");
    await expect(completeTask(user, task.id)).rejects.toThrow("already completed");

    const session: SessionRecord = {
      id: "demo-session",
      learnerId: learner.id,
      taskId: task.id,
      startedAt: "2026-12-10T00:00:00.000Z",
      endedAt: "2026-12-10T00:05:00.000Z",
      durationSeconds: 300,
      cameraUsed: false,
      blinkCount: null,
      forwardFacingSeconds: null,
      trackingQuality: null,
    };
    await saveSession(user, session);
    expect(await listSessions(user, learner.id)).toEqual([session]);

    await expect(
      saveSession(user, {
        ...session,
        id: "camera-session",
        cameraUsed: true,
        blinkCount: 2,
      }),
    ).rejects.toThrow("Camera observations are not available");
    await expect(createTask(user, learner.id, "Restricted task", "Not allowed.")).rejects.toThrow(
      "cannot create them",
    );
    await expect(createLearner(user, "Restricted learner")).rejects.toThrow(
      "cannot create learner profiles",
    );
  });

  it("keeps local demo learner lists separated by selected role", async () => {
    const educator = await enterDemo("Educator demo", "educator");
    const caregiver = await enterDemo("Caregiver demo", "caregiver");

    const educatorLearners = await listLearners(educator);
    const caregiverLearners = await listLearners(caregiver);

    expect(educatorLearners[0]?.accessRole).toBe("educator");
    expect(caregiverLearners[0]?.accessRole).toBe("caregiver");
    expect(educatorLearners[0]?.id).not.toBe(caregiverLearners[0]?.id);
  });

  it("allows guardians to create additional demo tasks", async () => {
    const user = await enterDemo("Guardian demo", "guardian");
    const learner = (await listLearners(user))[0]!;

    const task = await createTask(user, learner.id, "Take a movement break", "Choose a stretch.");
    expect(task).toMatchObject({
      learnerId: learner.id,
      status: "assigned",
      celebrationStars: 0,
    });
  });
});
