# FocusFlow Privacy, Identity & Data-Flow Specification (Phase 2)

## 1. Account & Access Model
- **Adult-only accounts**: Accounts are restricted to `caregiver` (educator/caregiver) and `clinician` (doctor/therapist) roles. Learners/children do not create or manage accounts.
- **Pseudonymized learner codes**: Caregivers create learner entries using a non-identifying code (e.g. `L-104`, alphanumeric/dash/underscore only). Real names, birthdates, and diagnoses are not stored.
- **Explicit clinician sharing**: Each learner entry has a generated `shareCode`. A clinician can view a learner's descriptive progress only after claiming that `shareCode`. Caregivers can revoke clinician access at any time (`DELETE /api/learners/:id/clinicians/:clinicianId`).
- **Authentication**: Passwords are hashed with `scrypt` + per-user 16-byte random salt (`server/auth.ts`). Sessions use `HttpOnly`, `SameSite=Lax` (`Secure` on HTTPS) cookies backed by SHA-256 hashed tokens in Postgres (`auth_sessions`).

## 2. Data Classification & Minimization
| Data | Stored Where | Shared With Clinician? | Raw Video? |
| :--- | :--- | :--- | :--- |
| Webcam frames | Browser memory only (MediaPipe WASM) | Never | Never recorded or uploaded |
| Session summary (`durationSeconds`, `steadyForwardSeconds`, `approximateBlinkCount`, `signalQuality`, non-identifying `notes`) | Postgres (`session_summaries`) when `DATABASE_URL` is configured | Yes, only when `clinician_access` is granted | None |
| AI reflection prompts | Sent to configured provider (`Groq` or `OpenAI`) only on explicit per-request consent | Never stored in DB | None |

## 3. Non-Diagnostic Progress Analysis
- Clinician and caregiver progress views compute descriptive aggregates only (`totalSessions`, `averageDurationSeconds`, `averageSteadyForwardSeconds`, `averageBlinkCount`).
- Every progress response includes `PROGRESS_DISCLAIMER`: *"Descriptive session summary only. Camera cues are approximate proxies and do not measure attention, understanding, or clinical status."*

## 4. Retention, Export & Deletion
- Caregivers can export a learner's JSON summary (`GET /api/learners/:id/export`) and delete individual session summaries (`DELETE /api/sessions/:id`) or entire learner records (`DELETE /api/learners/:id`, cascading all summaries and clinician access grants).
- Email and phone patterns are rejected in saved session notes and AI prompts (`containsObviousIdentifier`).

## 5. Threat & Authorization Controls
- **Cross-account isolation**: All learner and session routes verify `owner_user_id` or `clinician_access` before returning data; unauthorized requests return `404`.
- **Origin enforcement**: All state-changing (`POST`, `DELETE`) endpoints verify `Origin === resolveAllowedOrigin(env)`.
- **Graceful unconfigured mode**: When `DATABASE_URL` is unset, account/progress endpoints return `503` while local session, camera, and `localStorage` notes remain usable.
