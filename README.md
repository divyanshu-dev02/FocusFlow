# FocusFlow

FocusFlow is an educator-led learning-support app. It can help educators record their own observations, reflect on a learning session, and explore optional, strengths-based teaching ideas. It is not a diagnostic, attention-scoring, or learner-monitoring system.

## What works today

- Responsive session workspace with a timer, pause/resume, optional webcam processing, and locally saved educator notes with a clear control.
- MediaPipe's pretrained Face Landmarker runs in the browser to provide approximate head orientation, broad forward-facing dwell, and blink-like eye movement cues.
- An optional AI educator companion can suggest low-risk, reversible teaching ideas from a prompt the educator deliberately enters. The educator reviews suggestions; the app never changes an activity automatically.
- Optional Supabase accounts support learner profiles, clinician sharing, and saved session summaries. Educator notes stay in the browser.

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

For the child activity and clinician guidance pilot, see [pilot setup](docs/pilot-setup.md).

## Set up Supabase accounts

1. In the Supabase project dashboard, open **SQL Editor** and run `supabase/schema.sql` as the project database owner. The script can also be rerun on an existing FocusFlow schema to replace the policies while retaining records.
2. In **Authentication → URL Configuration**, set **Site URL** to the production app origin. Add `http://127.0.0.1:4173` and the production origin to **Redirect URLs** so email confirmation can return to the environment where the user signed up. Keep the Email provider enabled and configure working confirmation email delivery if confirmations are enabled.
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in your local `.env` and restart `npm run dev`. Use the project's publishable key.
4. For Vercel, add those same two variables to the **Production** environment and redeploy so Vite can embed them during the build. For the Groq companion, also set `AI_PROVIDER=groq`, `GROQ_API_KEY`, and `APP_ORIGIN` to the deployed app's HTTPS origin.
5. Sign in as a test caregiver, create a learner, and save a session summary. With a second test account registered as a clinician, claim the learner using its share code, check that the summary is visible, and verify that revoking access removes it.

The `authConfigured` health flag describes the optional Node/Postgres fallback configured by `DATABASE_URL`. When Supabase is configured, the frontend uses Supabase Auth and its own RLS-backed tables.

## AI companion and data handling

- The AI request is sent only after the educator enters a prompt, checks the consent box, and submits it. The app does not send camera frames, camera cues, or saved notes automatically.
- The server sends the prompt to the selected provider (Groq Chat Completions by default, or OpenAI Responses API). The API key stays on the server. OpenAI requests use `store: false`; provider-side processing and retention still depend on the provider's account and service terms.
- Groq offers limited free API access, subject to model-specific request and token limits that may change. It is not unlimited or guaranteed to remain free; review the [current Groq rate limits](https://console.groq.com/docs/rate-limits) and [supported models](https://console.groq.com/docs/models). Groq's [strict structured-output support](https://console.groq.com/docs/structured-outputs) currently includes `openai/gpt-oss-20b`, the configured default.
- Do not enter a learner's name, contact details, school, diagnosis, or other identifying/sensitive information. The AI is not a clinician and must not be used to diagnose, infer attention or understanding, or make decisions about a learner.
- Suggestions are optional. An educator must decide whether to use them; **Add to notes** is a deliberate action and stores the text only in this browser.
- The API applies a small in-memory per-IP rate limit and origin check. This is a development baseline, not sufficient protection for an unrestricted public service.

## Privacy and limitations

- Educator notes are kept in this browser's `localStorage`; they are not synced and can be cleared in the notes panel.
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

**This is not yet ready for unrestricted public use with children.** Before launch, add educator authentication and robust abuse/cost controls for the AI endpoint; complete an accessibility and real-device camera test matrix; establish appropriate consent, retention, incident-response, and data-protection processes; and get qualified privacy/legal review for the jurisdictions and population served. The in-memory rate limit is per process and is not a substitute for these controls.

## Checks

```sh
npm test
npm run build
npm audit
```
