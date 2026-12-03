import { afterEach, describe, expect, it } from "vitest";
import { createAppServer } from "./http.js";
import { MemoryFocusFlowStore } from "./store.js";

const allowedOrigin = "http://127.0.0.1:4173";

function extractCookie(response: Response): string {
  const raw = response.headers.get("set-cookie");
  if (!raw) throw new Error("Missing Set-Cookie header");
  return raw.split(";")[0] ?? "";
}

describe("accounts, authorization, and descriptive progress summaries", () => {
  let server: ReturnType<typeof createAppServer> | undefined;

  afterEach(async () => {
    if (!server?.listening) return;
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => (error ? reject(error) : resolve()));
    });
    server = undefined;
  });

  async function startWithStore(store?: MemoryFocusFlowStore) {
    server = createAppServer({
      env: { APP_ORIGIN: allowedOrigin },
      staticDirectory: "/nonexistent/focusflow-test-dist",
      store,
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not start test server.");
    return `http://127.0.0.1:${address.port}`;
  }

  it("returns 503 for account routes when database is not configured", async () => {
    const baseUrl = await startWithStore(undefined);
    const health = await fetch(`${baseUrl}/api/health`);
    expect(await health.json()).toMatchObject({ status: "ok", authConfigured: false });

    const me = await fetch(`${baseUrl}/api/auth/me`);
    expect(me.status).toBe(503);
  });

  it("supports caregiver + clinician accounts, share-code access, progress analysis, revocation, and deletion", async () => {
    const store = new MemoryFocusFlowStore();
    const baseUrl = await startWithStore(store);

    const caregiverReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Maya Caregiver",
        email: "maya@example.org",
        password: "strong-password-1",
        role: "caregiver",
      }),
    });
    expect(caregiverReg.status).toBe(201);
    const caregiverCookie = extractCookie(caregiverReg);

    const clinicianReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dr. Patel",
        email: "patel@example.org",
        password: "strong-password-2",
        role: "clinician",
      }),
    });
    expect(clinicianReg.status).toBe(201);
    const clinicianData = (await clinicianReg.json()) as { user: { id: string } };
    const clinicianCookie = extractCookie(clinicianReg);

    const otherCaregiverReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Other User",
        email: "other@example.org",
        password: "strong-password-3",
        role: "caregiver",
      }),
    });
    const otherCookie = extractCookie(otherCaregiverReg);

    // Caregiver creates pseudonymized learner profile
    const createLearner = await fetch(`${baseUrl}/api/learners`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json", Cookie: caregiverCookie },
      body: JSON.stringify({ learnerCode: "L-104" }),
    });
    expect(createLearner.status).toBe(201);
    const { learner } = (await createLearner.json()) as { learner: { id: string; shareCode: string } };

    // Rejects PII in saved notes
    const piiSession = await fetch(`${baseUrl}/api/learners/${learner.id}/sessions`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json", Cookie: caregiverCookie },
      body: JSON.stringify({
        durationSeconds: 300,
        steadyForwardSeconds: 120,
        approximateBlinkCount: 18,
        signalQuality: "steady",
        notes: "Email parent@example.org",
      }),
    });
    expect(piiSession.status).toBe(400);

    // Saves valid descriptive session summary (no video)
    const saveSession = await fetch(`${baseUrl}/api/learners/${learner.id}/sessions`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json", Cookie: caregiverCookie },
      body: JSON.stringify({
        durationSeconds: 300,
        steadyForwardSeconds: 180,
        approximateBlinkCount: 24,
        signalQuality: "steady",
        notes: "Calm transition using visual timer.",
      }),
    });
    expect(saveSession.status).toBe(201);
    const { session } = (await saveSession.json()) as { session: { id: string } };

    // Cross-account access is blocked before sharing
    const unsharedProgress = await fetch(`${baseUrl}/api/learners/${learner.id}/progress`, {
      headers: { Cookie: clinicianCookie },
    });
    expect(unsharedProgress.status).toBe(404);

    const otherProgress = await fetch(`${baseUrl}/api/learners/${learner.id}/progress`, {
      headers: { Cookie: otherCookie },
    });
    expect(otherProgress.status).toBe(404);

    // Clinician claims access via shareCode
    const claim = await fetch(`${baseUrl}/api/learners/claim`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json", Cookie: clinicianCookie },
      body: JSON.stringify({ shareCode: learner.shareCode }),
    });
    expect(claim.status).toBe(200);

    // Clinician can now view descriptive progress analysis
    const clinicianProgress = await fetch(`${baseUrl}/api/learners/${learner.id}/progress`, {
      headers: { Cookie: clinicianCookie },
    });
    expect(clinicianProgress.status).toBe(200);
    const progressPayload = (await clinicianProgress.json()) as {
      progress: { totalSessions: number; averageDurationSeconds: number; disclaimer: string };
    };
    expect(progressPayload.progress.totalSessions).toBe(1);
    expect(progressPayload.progress.averageDurationSeconds).toBe(300);
    expect(progressPayload.progress.disclaimer).toContain("do not measure attention");

    // Clinician cannot export or delete owner's data
    const clinicianExport = await fetch(`${baseUrl}/api/learners/${learner.id}/export`, {
      headers: { Cookie: clinicianCookie },
    });
    expect(clinicianExport.status).toBe(404);

    // Caregiver can export and revoke clinician access
    const ownerExport = await fetch(`${baseUrl}/api/learners/${learner.id}/export`, {
      headers: { Cookie: caregiverCookie },
    });
    expect(ownerExport.status).toBe(200);

    const revoke = await fetch(
      `${baseUrl}/api/learners/${learner.id}/clinicians/${clinicianData.user.id}`,
      { method: "DELETE", headers: { Origin: allowedOrigin, Cookie: caregiverCookie } },
    );
    expect(revoke.status).toBe(200);

    const afterRevoke = await fetch(`${baseUrl}/api/learners/${learner.id}/progress`, {
      headers: { Cookie: clinicianCookie },
    });
    expect(afterRevoke.status).toBe(404);

    // Caregiver can delete session summary and learner profile
    const delSession = await fetch(`${baseUrl}/api/sessions/${session.id}`, {
      method: "DELETE",
      headers: { Origin: allowedOrigin, Cookie: caregiverCookie },
    });
    expect(delSession.status).toBe(200);

    const delLearner = await fetch(`${baseUrl}/api/learners/${learner.id}`, {
      method: "DELETE",
      headers: { Origin: allowedOrigin, Cookie: caregiverCookie },
    });
    expect(delLearner.status).toBe(200);
  });
});
