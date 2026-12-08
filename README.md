# FocusFlow

FocusFlow is a full-stack learning-support app for web and mobile browsers, designed for children, caregivers, educators, and clinicians. It helps families run activities at a comfortable pace, save session summaries, and share progress with a care team.

## Web and mobile

FocusFlow uses one responsive frontend built with React, Vite, and TypeScript for desktop browsers and mobile. Install it as a progressive web app (PWA) from the browser to launch it from a home-screen or desktop icon. The installed app uses the same accounts and data as the website.

- **iPhone or iPad:** Open FocusFlow in Safari and use **Share → Add to Home Screen**.
- **Android or desktop:** Open the browser menu and choose **Install app** or **Add to Home screen** when available.
- Use the HTTPS deployment to test installation, sign-in, and the optional camera on physical devices. Sign-in, reports, and syncing require a connection. The offline screen stores no learner data.

Browser installation instructions are documented in the [Web.dev PWA installation guide](https://web.dev/learn/pwa/installation).

## Full-stack architecture

| Layer | Implementation |
| --- | --- |
| Web and mobile UI | React 19 for reports, Vite 8, TypeScript, responsive CSS, and installable PWA support |
| API | Express 5 on Node.js for the standalone server and Vercel functions in production for health, account fallback routes, and the optional AI companion |
| Data and identity | Supabase Auth and PostgreSQL with row-level security for learner profiles, session summaries, activities, and clinician guidance |
| Camera processing | MediaPipe runs on the device after the user enables the camera |
| Reports | React charts and summaries from saved sessions, with CSV and print-to-PDF export |

## Using the workspace

- **Sign in** in the top bar opens the dedicated account screen. Use **Create account** there to choose a caregiver, guardian-managed child, or clinician account.
- **Timer** starts or pauses a learning session. The camera is optional. When enabled, MediaPipe processes the video in the browser and shows descriptive head-orientation and blink-like cues.
- **Activities** opens the learner workspace after sign-in. Caregivers can manage learner profiles and sharing. Children can play Shape Match and choose whether to save a completion. Verified clinicians can review shared sessions and send guidance.
- **Reports** summarizes up to 20 recent saved sessions for the selected learner. Filter by date range, switch between session time and session count, or select a daily bar to drill into the session table. Use **Download CSV** to export the visible session rows or **Print / Save PDF** to print the report. **View sample report** uses fictional data and requires no account.
- **Educator notes and AI companion** are available in the Timer view. Notes stay in the browser. The optional AI companion receives a prompt only after the educator enters it, confirms consent, and submits it.

Reports describe session activity and recorded camera signal. Clinical interpretation stays with the learner’s care team. Signing out clears the learner and report views, including when Supabase reports a sign-out from another open tab.

## How educators can use it

- Record what helped a learner feel comfortable, participate, or take a break.
- Ask for ideas such as making a transition more predictable, offering two accessible choices, or adapting an activity around an educator-observed interest.
- Add a suggestion to local notes only after reviewing it, then use professional judgment and the learner's communication and preferences.

The app is intended to support educator reflection and planning, not to monitor a learner or make decisions on their behalf.

## Run locally

Use Node.js 22.12 or later. The Reports screen loads React when first opened. The timer, activities, and account screens use the existing TypeScript workspace.

```sh
npm ci
cp .env.example .env
```

The default provider is Groq. Set `GROQ_API_KEY` in `.env` to enable the optional AI companion; `GROQ_MODEL` defaults to `openai/gpt-oss-20b`. Keep the key server-side and never commit `.env`. You can use OpenAI instead by setting `AI_PROVIDER=openai`, `OPENAI_API_KEY`, and `OPENAI_MODEL`. Without credentials for the selected provider, the rest of the app works and the AI companion remains unavailable.

```sh
npm run dev
```

The frontend runs at `http://127.0.0.1:4173`. Vite proxies `/api` to the Node server at `http://127.0.0.1:8787`. Camera permission is requested only after the educator starts or resumes a session and selects **Start camera**. Camera video is processed locally by MediaPipe; pausing the session stops capture.

For the child activity and clinician guidance pilot, see [pilot setup](docs/pilot-setup.md).

## Set up Supabase accounts

1. In the Supabase project dashboard, open **SQL Editor** and run `supabase/schema.sql` followed by `supabase/learner-pilot.sql` as the project database owner. The second script enables saved activities and clinician guidance.
2. In **Authentication → URL Configuration**, set **Site URL** to the production app origin. Add `http://127.0.0.1:4173` and the production origin to **Redirect URLs** so email confirmation can return to the environment where the user signed up. Keep the Email provider enabled and configure working confirmation email delivery if confirmations are enabled.
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in your local `.env` and restart `npm run dev`. Use the project's publishable key.
4. For Vercel, add those same two variables to the **Production** environment and redeploy so Vite can embed them during the build. For the Groq companion, also set `AI_PROVIDER=groq`, `GROQ_API_KEY`, and `APP_ORIGIN` to the deployed app's HTTPS origin.
5. Sign in as a test caregiver, create a learner, and save a session summary. Verify a second test account as a clinician using the [pilot setup guide](docs/pilot-setup.md). Claim the learner using its share code, open the learner’s report, and verify that revoking access removes it.

The `authConfigured` health flag describes the optional Node/Postgres fallback configured by `DATABASE_URL`. When Supabase is configured, the frontend uses Supabase Auth and its own RLS-backed tables.

## Backend and access checks

- `GET /api/health` checks API availability and reports configured services. The provider flag reflects configuration. Use a synthetic reflection to verify that the provider accepts requests.
- `POST /api/agent/reflection` accepts a short, non-identifying prompt with explicit consent and returns a structured response.
- Supabase authenticates users. Database policies limit learner records to their owners and verified clinicians with an active share. Reopening a report rechecks access for the selected learner.
- Use separate synthetic caregiver and clinician accounts to verify sign-in, a saved session appearing in Reports, sharing, and revocation.

## AI companion and data handling

- The AI request is sent only after the educator enters a prompt, checks the consent box, and submits it. The app does not send camera frames, camera cues, or saved notes automatically.
- The server sends the prompt to the selected provider (Groq Chat Completions by default, or OpenAI Responses API). The API key stays on the server. OpenAI requests use `store: false`; provider-side processing and retention still depend on the provider's account and service terms.
- Groq offers limited free API access, subject to model-specific request and token limits that may change. It is not unlimited or guaranteed to remain free; review the [current Groq rate limits](https://console.groq.com/docs/rate-limits) and [supported models](https://console.groq.com/docs/models). Groq's [strict structured-output support](https://console.groq.com/docs/structured-outputs) currently includes `openai/gpt-oss-20b`, the configured default.
- Do not enter a learner's name, contact details, school, diagnosis, or other identifying/sensitive information. The AI is not a clinician and must not be used to diagnose, infer attention or understanding, or make decisions about a learner.
- Suggestions are optional. An educator must decide whether to use them; **Add to notes** is a deliberate action and stores the text only in this browser.
- The API applies a small in-memory per-IP rate limit and origin check. This is a development baseline, not sufficient protection for an unrestricted public service.

## Privacy and limitations

- Educator notes are kept in this browser's `localStorage`; they are not synced and can be cleared in the notes panel.
- FocusFlow loads the MediaPipe JavaScript package when the camera starts. Its WebAssembly runtime is fetched from jsDelivr and its pretrained face-landmarker model from Google's public static model hosting when camera analysis starts. Those downloads do not receive camera frames.
- Head direction is not eye gaze; forward-facing time is not visual fixation. Camera cues do not measure engagement, learning, or understanding.
- Angles and blink-like observations are approximate and can be affected by lighting, camera placement, mobility, assistive devices, and individual differences. Keep educator judgment and learner comfort central.

## Production setup

Build and run the same-origin Node server:

```sh
npm run build
npm start
```

For deployment, set `HOST=0.0.0.0`, the platform-provided `PORT`, `APP_ORIGIN` to the exact HTTPS origin, and the AI credentials through the host's secret manager. Terminate TLS at a trusted hosting provider or reverse proxy.

**This is not yet ready for unrestricted public use with children.** Before launch, add educator authentication and robust abuse/cost controls for the AI endpoint; complete an accessibility and real-device camera test matrix; establish appropriate consent, retention, incident-response, and data-protection processes; and get qualified privacy/legal review for the jurisdictions and population served. The in-memory rate limit is per process and is not a substitute for these controls.

## Checks

```sh
npm test
npm run build
npm audit
```
