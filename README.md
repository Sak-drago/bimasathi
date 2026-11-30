# BimaSathi — WhatsApp and assisted-service workspace

## Run it (judges)

No keys, no `.env` file and no setup needed. You only need Docker.

```sh
docker compose up
```

1. Wait for `BimaSathi listening on port 3000; database ready.` (the first build takes a few minutes).
2. Open **http://localhost:3000**. Pick a language, then sign in to the operator workspace: leave **Email blank**, password **`bimasathi-demo-operator`** (also shown on the login page).
3. Five labelled sample farmers are already in the case queue. The **Voice desk** (`/desk.html`) is in the left menu.
4. Stop with `Ctrl+C`; `docker compose down -v` also deletes the demo database.

Port 3000 busy? Run `HOST_PORT=3100 docker compose up` and open http://localhost:3100.

Features that need a key show a yellow "key not set" box in the workspace and voice desk, and their API answers `503` with `"code": "KEY_NOT_SET"`. Everything else works without keys.

| Feature | Keys (copy `.env.example` to `.env`) |
| --- | --- |
| Voice input (speech to text) | `SARVAM_API_KEY`, `VOICE_ENABLED=true` |
| Spoken replies (text to speech) | `SARVAM_API_KEY`, `SPEECH_OUTPUT_ENABLED=true` |
| AI understanding and translation | `SARVAM_API_KEY`, `AI_ENABLED=true` |
| WhatsApp bot (receive and send) | `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `WHATSAPP_SEND_ENABLED=true` |
| Your own operator password | `OPERATOR_PASSWORD` (turns demo mode off) |

The app uses no AWS, Twilio, Gemini or OpenAI keys.

The active runtime is a self-hosted Node.js application, PostgreSQL database and private evidence storage deployed with Docker. WhatsApp and the website share cases, reviewed fields, documents, tasks, consent and audit history. No AWS runtime or managed database is used. Speech uses Sarvam Saaras v4 and Bulbul v4 Flash; AI assistance uses Sarvam-105B with source-linked, unconfirmed suggestions. Document text extraction/OCR runs locally.

The home page opens the operator case workspace. Its navigation includes the voice desk at `/desk.html`. Farmers start claims through WhatsApp and can open private case, capture and document links from the bot. [Sak-drago/bimasathi repository](https://github.com/Sak-drago/bimasathi)

For a fresh clone without keys, run `docker compose up -d --build` and open http://localhost:3000. The app shows its demo operator password only when no private operator password is configured. Add your own private configuration to enable the connected services.

For an existing installation with `.env.selfhost`, use `node scripts/docker-selfhost.js up -d --build`. This helper retains the `bimasathi-selfhost` project name, existing database/evidence volumes and configured host port. Set `COMPOSE_PROJECT_NAME` explicitly if your installation uses another project name. Keep environment files and private ZIP exports out of GitHub.

Open **http://localhost:3100/** for the operator workspace. Sign in as project administrator with a blank email and the existing `OPERATOR_PASSWORD` from ignored `.env.selfhost`. Staff need case-specific farmer approval to access cases.

```powershell
npm.cmd install
npm.cmd run setup
npm.cmd run docker:up
```

Open http://localhost:3100. Read `OPERATOR_PASSWORD` in the ignored `.env.selfhost` file locally to sign in. Do not paste that file into chat or commit it. Setup preserves any existing `.env.selfhost` and does not reset the database.

See [WHATSAPP_SETUP.md](WHATSAPP_SETUP.md) for the exact Meta steps. Your personal WhatsApp number does not need to be changed. Obtain a separate number for the bot. The existing application token can be reused if it has access to the new number/account.

## What works now

- WhatsApp introduction, saved language choice, native menus and guided intake across the 11 selected speech languages, with corrections, undo and separate cases.
- Evidence uploads with crop-photo, identity-proof, crop-proof, land-record, policy and receipt categories; restricted identity access, scoped camera tasks, quality/duplicate flags and original-file history.
- Human document reading, missing-item concierge, source mismatches, sourced deadline rules, tasks and consented follow-ups.
- Versioned claim/grievance/request/handover PDFs; farmer approval; separate sourced submission, acknowledgement, survey and payment records.
- Helper and staff permissions with farmer-only approval, expiry and revocation; named staff roles, audit integrity, scoped analytics and incident counts.
- Translated operator workspace and private farmer case pages with a language selector, remembered preferences, microphone capture, read-aloud, field dictation, spoken navigation, review confirmation and AI-assisted source reading.

See [FEATURE_COVERAGE.md](FEATURE_COVERAGE.md) for all W01–W28 and O01–O21 mappings, boundaries, WhatsApp commands and access instructions. AI results remain reviewable candidates; live institutional integrations and field-validated dialect accuracy are not asserted.

## Speech and AI setup

See [VOICE_AI_SETUP.md](VOICE_AI_SETUP.md) for Sarvam account and Sarvam-105B setup, private configuration, activation, testing, WhatsApp commands, website voice controls, pricing and current limits. The old Wispr source is retained as reference; the active runtime uses the user-approved Sarvam stack.

## Case access

Send `BIMASATHI`, then `MENU` to **+91 8882726993**. To approve the local operator workspace, send `HUMAN`, select `REQUEST OPERATOR local-administrator`, review the scope and send `APPROVE PERMISSION` followed by the returned ID. `PERMISSIONS` lists or revokes access. Admin accounts do not bypass case consent.

Send `PORTAL` for a private farmer website link or `CAPTURE` for a camera task. Private links expire and should not be forwarded. Generated PDFs and saved drafts are separate from official submission.

## Verification

The voice desk shares `CLM-...` cases with WhatsApp and the operator workspace. Staff need farmer-approved access before editing existing cases. Existing case records and private WhatsApp links continue to work.

Voice input/output uses the existing Sarvam settings on all pages: `SARVAM_API_KEY`, `VOICE_ENABLED=true`, `SPEECH_OUTPUT_ENABLED=true`, and `AI_ENABLED=true` with `SARVAM_CHAT_MODEL=sarvam-105b` for interpretation. No new provider key is required. Recognition detects the input language; an explicit spoken/menu language choice controls replies and is remembered. HTTPS and microphone/camera permission are required. The recorder stops after a speech pause, another mic press, or its duration limit. Speech and AI interpretation require a network connection.

The service worker caches the operator shell for offline reloads. API responses, private links and farmer files stay outside the cache. Stable draft/request/upload IDs prevent retry duplication and conflicting changes require a fresh review.

Area decimals are preserved; acres/hectares must be explicit. Local units are not converted from a language preference. Partial dates remain unanswered. Corrections take priority over confirmation. The timer is shown only when a verified case rule supplies a deadline. Camera quality indicators remain advisory and gallery import time is not represented as original capture time.

```powershell
npm.cmd test
npm.cmd run test:browser
node scripts/docker-selfhost.js run --rm --no-deps -e RUN_DB_TESTS=1 -e RUN_DOCUMENT_TESTS=1 -e RUN_AUDIO_TESTS=1 app npm test
```

The browser suite needs the development dependencies and Playwright Chromium (`npx.cmd playwright install chromium` on a fresh checkout). It uses an isolated mock API and synthetic microphone/audio; it never contacts Meta or a paid model. A custom installed Chromium can be selected with `PLAYWRIGHT_CHROMIUM_PATH`. Regenerate voice-desk translations after dictionary changes with `node scripts/build-desk-copy.js`.

Apply these additive migrations and application changes with `npm.cmd run docker:up`. This preserves the existing database/evidence volumes and running tunnel. Real handset permissions, rural noise/dialect recognition and pronunciation still need physical-device/native-speaker acceptance checks; passing mocked-provider tests does not certify those.

The integration suite uses a unique disposable PostgreSQL schema and removes only that schema. It never sends WhatsApp messages. The production database and evidence use persistent named volumes. `docker:down` retains them; do not use `down -v` unless you intend to erase application data.

## Old source

The earlier AWS/SAM application and React dashboard are excluded from this repository. The active website lives in `server/public`. When switching an existing checkout from the old repository, preserve its uncommitted work in a local backup or stash before checking out this repository; do not overwrite it or reintroduce removed cloud-deployment files. The self-hosted service does not access or migrate historical cloud data.

Use a stable HTTPS domain and keep Docker running on your own machine or a non-AWS server for judging. The optional quick tunnel is temporary; its hostname can change when restarted.

## Dedicated number selected

The user selected **+91 8882726993** and confirmed it is unused on WhatsApp. Its value is saved in private configuration; the personal number remains protected. The new app token and App Secret are now connected. Meta reports the number CONNECTED and VERIFIED. App/account subscriptions are configured, live replies are enabled, and a real WhatsApp message received a delivered reply confirmed by the user.

Once the real Phone Number ID and Messaging/WABA ID are saved locally, run `npm.cmd run whatsapp:finish-setup` **from the host repository**. It verifies the exact number/account, refuses personal/coexistence/unverified numbers, generates and privately saves a two-step PIN only when registration is needed, registers the verified number, subscribes the account with readback, and enables replies/reloads Docker only after Meta confirms the number is connected. Meta's publishing and billing requirements remain applicable.

If the temporary tunnel expires, run `npm.cmd run whatsapp:refresh-webhook` **on the host**. It replaces only the tunnel, checks the public verification challenge, and updates/readbacks the app callback. It uses HTTP/2 to avoid the observed unreliable QUIC connection.

If a replacement tunnel is already running, `node scripts/refresh-webhook.js --reuse-tunnel` retries webhook registration without replacing that tunnel or changing its address again.
