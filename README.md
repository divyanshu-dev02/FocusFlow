# FocusFlow

FocusFlow is an educator-led learning-support app. It can help educators record their own observations, reflect on a learning session, and explore optional, strengths-based teaching ideas. It is not a diagnostic, attention-scoring, or learner-monitoring system.

## What works today

- Responsive session workspace with a timer, pause/resume, optional webcam processing, and locally saved educator notes with a clear control.
- Separate Overview, Learning session, Learners, Learning tasks, Progress & reports, Observations, Educator notes, and AI companion views, with route-aware navigation instead of one long dashboard scroll.
- Sign-up and sign-in for guardian, educator, therapist, and caregiver workspaces when Supabase is configured. Learner access is shared only with confirmed accounts invited by the learner-profile owner.
- Optional learner aliases, supportive task assignments with a small completion celebration, and a session history with CSV export.
- Finished sessions can store duration, an optional linked task, approximate blink observations, broad forward-facing time, and tracking quality. Camera video is never recorded or uploaded.
- MediaPipe's pretrained Face Landmarker runs in the browser to provide approximate head orientation, broad forward-facing dwell, and blink-like eye movement cues.
- An optional AI educator companion can suggest low-risk, reversible teaching ideas from a prompt the educator deliberately enters. The educator reviews suggestions; the app never changes an activity automatically.
- No custom-trained FocusFlow engagement model or dataset is included. No focus score, diagnosis, or model accuracy result is claimed.

## How educators can use it

- Record what helped a learner feel comfortable, participate, or take a break.
- Ask for ideas such as making a transition more predictable, offering two accessible choices, or adapting an activity around an educator-observed interest.
- Add a suggestion to local notes only after reviewing it, then use professional judgment and the learner's communication and preferences.

The app is intended to support educator reflection and planning, not to monitor a learner or make decisions on their behalf.

## Run locally

```sh
npm install
cp .env.example .env
```

The default provider is Groq. Set `GROQ_API_KEY` in `.env` to enable the optional AI companion; `GROQ_MODEL` defaults to `openai/gpt-oss-20b`. Keep the key server-side and never commit `.env`. You can use OpenAI instead by setting `AI_PROVIDER=openai`, `OPENAI_API_KEY`, and `OPENAI_MODEL`. Without credentials for the selected provider, the rest of the app works and the AI companion remains unavailable.

```sh
npm run dev
```

The app runs at `http://127.0.0.1:4173`. Camera permission is requested only after the educator starts or resumes a session and selects **Start camera**. Camera video is processed locally by MediaPipe; pausing the session stops capture.

Without Supabase settings, the app offers a **local demo profile**, including in production previews, so the workflow can be explored before cloud setup. It includes a fictional learner and starter activity for the selected role. It is not authentication: the profile and demo data are stored in this browser and are visible to anyone using the same browser profile. Use invented details only. Once Supabase is configured, production uses account sign-in instead; local demo access remains development-only.

## AI companion and data handling

- The AI request is sent only after the educator enters a prompt, checks the consent box, and submits it. The app does not send camera frames, camera cues, or saved notes automatically.
- The server sends the prompt to the selected provider (Groq Chat Completions by default, or OpenAI Responses API). The API key stays on the server. OpenAI requests use `store: false`; provider-side processing and retention still depend on the provider's account and service terms.
- Groq offers limited free API access, subject to model-specific request and token limits that may change. It is not unlimited or guaranteed to remain free; review the [current Groq rate limits](https://console.groq.com/docs/rate-limits) and [supported models](https://console.groq.com/docs/models). Groq's [strict structured-output support](https://console.groq.com/docs/structured-outputs) currently includes `openai/gpt-oss-20b`, the configured default.
- Do not enter a learner's name, contact details, school, diagnosis, or other identifying/sensitive information. The AI is not a clinician and must not be used to diagnose, infer attention or understanding, or make decisions about a learner.
- Suggestions are optional. An educator must decide whether to use them; **Add to notes** is a deliberate action and stores the text only in this browser.
- The API applies a small in-memory per-IP rate limit and origin check. This is a development baseline, not sufficient protection for an unrestricted public service.

## Accounts, shared records, and privacy

- Supabase Auth and Postgres are used only when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are configured. Run both SQL files in `supabase/migrations/` in order before enabling account sign-in.
- Set Supabase Auth's site URL and redirect allowlist for the local app and deployed app. The account role is self-selected at sign-up; each learner's owner assigns collaborator roles, and the role-scoped migration enforces permissions in the database.
- Educators can manage learner profiles, assign activities, review reports, use camera observations, keep local notes, and use the optional AI companion. Guardians can manage their learner profiles, coordinate activities, and review reports and observations; the AI companion is reserved for educators and therapists. Therapists can review shared learners, assign activities, and use the review tools, but cannot create or share learner profiles. Caregivers can view assigned learners and activities, mark activities complete, and record a session timer; reports, notes, AI, and camera analysis are not available to that role.
- Shared records contain learner aliases, optional task titles/instructions, session timestamps/duration, and approximate camera cue counts/quality. Do not enter a learner's legal name, contact details, school, diagnosis, or other identifying/sensitive information.
- Educator notes remain in per-account browser `localStorage`; they are not shared, included in CSV reports, or uploaded to Supabase.
- Local demo profiles and data are not encrypted or protected from other people using the same browser profile. Do not use real learner information in demo mode. Demo data is not shared across browsers or devices.
- The MediaPipe JavaScript package is bundled with the app. Its WebAssembly runtime is fetched from jsDelivr and its pretrained face-landmarker model from Google's public static model hosting when camera analysis starts. Those downloads do not receive camera frames.
- Head direction is not eye gaze; forward-facing time is not visual fixation. Camera cues do not measure engagement, learning, or understanding.
- Angles and blink-like observations are approximate and can be affected by lighting, camera placement, mobility, assistive devices, and individual differences. Keep educator judgment and learner comfort central.

## Production setup

Build and run the same-origin Node server:

```sh
npm run build
npm start
```

For deployment, set `HOST=0.0.0.0`, the platform-provided `PORT`, `APP_ORIGIN` to the exact HTTPS origin, and the AI credentials through the host's secret manager. Terminate TLS at a trusted hosting provider or reverse proxy.

### Deploy to Vercel

The repository includes Vercel configuration for the Vite static app and serverless API routes. Import `divyanshu-dev02/FocusFlow` in Vercel, select the `divyanshu-dev02-focusflow-mvp` branch, and deploy. Vercel uses `npm run build` and the `dist` output directory.

In the Vercel project settings, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the deployment environment, after applying the SQL migration and configuring Supabase Auth redirects. These are public client settings; database row-level security is required and must remain enabled. Add `AI_PROVIDER=groq`, `GROQ_MODEL=openai/gpt-oss-20b`, and `GROQ_API_KEY` as an encrypted environment variable for the environments you enable. Set `APP_ORIGIN` to the deployed HTTPS origin if you want to pin origin validation; otherwise, the API validates against the request's own origin. Never commit or paste the AI API key into repository files. A key exposed in chat should be revoked and replaced before adding it to Vercel.

**This is not yet ready for unrestricted public use with children.** Before launch, provision and verify the Supabase project and access policies, add robust abuse/cost controls for the AI endpoint, complete an accessibility and real-device camera test matrix, establish appropriate consent, retention, incident-response, and data-protection processes, and get qualified privacy/legal review for the jurisdictions and population served. The in-memory rate limit is per process and is not a substitute for these controls.

## Checks

```sh
npm test
npm run build
npm audit
```
