# FocusFlow pilot setup

Use a staging Supabase project and synthetic learner profiles for the initial review. Build the app with the staging project's URL and publishable key. Run `supabase/schema.sql` and then `supabase/learner-pilot.sql` in that project's SQL Editor. The new workflow uses Supabase Auth. The legacy Node/Postgres mode continues to support its original caregiver and clinician session summaries.

## Account and sharing flow

1. A guardian uses an email they control to register a **Child / Patient (guardian-managed)** account. Sign in and add one pseudonymous learner profile. The child can complete Shape Match without enabling their camera. A completion is recorded only after **Save completion**.
2. A clinician registers separately. In the pilot, an authorized operator verifies the clinician outside the app and sets the boolean `focusflow_clinician_verified` in the clinician's **app metadata** using the Supabase Admin API. A clinician must sign out and back in after verification. Signup metadata alone grants no clinician access.
3. The guardian gives the verified clinician the learner's share code. The clinician claims it, reads saved sessions and activity counts, and can send written guidance. The guardian and child can read the guidance in the child account.
4. The guardian may revoke access. Revocation rotates the share code and blocks further access by the removed clinician. An upgrade of the base schema also rotates legacy short codes.

Camera processing stays in the browser. The viewer can start or stop it independently of the matching activity. The summary stores elapsed time, approximate forward-facing time, blink count when the signal is available, and signal quality. Scratch notes stay local when saving a new summary. Shape Match saves a completion event rather than guesses or camera frames.

## Research and release

Engagnition is described by the authors as an academic-research dataset under an EULA. It is excluded from the app and all model training. The existing head pose and eye measurements are descriptive camera cues. The live display includes estimated yaw, pitch and roll, EAR, approximate average blink duration and blink frequency. A separate study would need a calibrated reference, participant-level evaluation, representative participants, and appropriate permissions before making claims about fixation or engagement.

Before a child-facing release, validate the workflows with a supervised pilot, implement verifiable guardian consent and clinician onboarding, define access auditing and retention and deletion procedures, and complete device, accessibility, privacy, and security reviews. Have qualified counsel and clinical reviewers evaluate the intended use and launch jurisdiction before making health or clinical claims.

- [Engagnition study and dataset use restrictions](https://www.nature.com/articles/s41597-024-03132-3)

## Feature plan and value

| Phase | Feature | Who it helps and how | How to check it |
| --- | --- | --- | --- |
| 1. Verify the pilot | Guardian-managed child accounts, a camera-optional session, and Shape Match with an explicit save | Children can play at their pace and stop when they want. Guardians can review what was saved. | Run the full flow on phone and desktop, including keyboard play and camera-disabled play. |
| 1. Verify the pilot | Verified clinician accounts, shared learner history, written guidance, and access revocation | Clinicians can review the same summaries the guardian sees and send a practical follow-up. Guardians control access. | Use separate guardian, clinician, and unrelated accounts. Revoke access and confirm the removed clinician cannot reopen the learner. |
| 2. Improve repeat use | Add a few untimed activities, let guardians choose favourites, and give clinicians a way to suggest an activity | Children get variety and choice. Families can find the next suggested activity without searching through notes. | Ask pilot families to start and stop activities and open a suggestion without coaching. |
| 2. Improve repeat use | A readable timeline with date filters and a clear export | Caregivers and clinicians can prepare for a review and discuss what happened across sessions. | Check that the timeline separates voluntary activity completions, session summaries, and clinician guidance. |
| 3. Prepare for release | Guardian consent, clinician verification, access audit history, retention and deletion, account recovery, accessibility and device testing | Families have a clear record of who can access their data. Support staff can resolve access problems and respond to deletion requests. | Review the complete account lifecycle and resolve the issues found in a supervised pilot before opening public signup. |
| Research track | Compare webcam gaze estimates with a calibrated reference on appropriately consented data | Researchers can establish where webcam measurements are reliable enough for a defined use. | Evaluate by participant and device. Require separate evidence before introducing any fixation or engagement claim. |

Useful pilot measures include time to start the first activity, whether the child can pause independently, whether guardians understand what is saved, and whether clinicians can find a session and send a suggestion. Collect these with informed pilot participants and synthetic accounts first.
