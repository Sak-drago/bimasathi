<p align="center">
  <img src="docs/assets/bimasathi-mark.png" width="96" alt="BimaSathi crop protection and voice logo">
</p>

<h1 align="center">BimaSathi</h1>

<p align="center"><strong>Crop insurance claim preparation in the farmer’s own voice.</strong></p>

<p align="center">
  <a href="https://wa.me/918882726993?text=BIMASATHI"><img src="https://img.shields.io/badge/WhatsApp-Try_the_bot-25D366?style=flat-square&logo=whatsapp&logoColor=white" alt="Try BimaSathi on WhatsApp"></a>
  <img src="https://img.shields.io/badge/Node.js-22.x-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22.x">
  <img src="https://img.shields.io/badge/PostgreSQL-17+-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 17+">
  <img src="https://img.shields.io/badge/Docker-Compose_ready-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose ready">
</p>

<p align="center">
  <a href="#try-the-whatsapp-bot">WhatsApp bot</a> ·
  <a href="#watch-bimasathi-in-action">Demo video</a> ·
  <a href="#run-the-judge-demo">Run the demo</a> ·
  <a href="#product-walkthrough">Product walkthrough</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#enable-connected-services">Configuration</a>
</p>

After crop loss, farmers have to describe the damage, gather evidence, and complete insurer-specific paperwork under deadline pressure. BimaSathi lets a farmer start with a WhatsApp voice note in their own language. It extracts draft answers, asks for missing details, guides evidence collection, and prepares a downloadable claim pack. With the farmer’s permission, an operator can review and continue that same case from the browser.

<p align="center">
  <img src="docs/assets/claim-pipeline.png" width="100%" alt="BimaSathi claim preparation pipeline from farmer voice note to operator review">
</p>

| Start here | Best for | Entry point |
| --- | --- | --- |
| **WhatsApp bot** | Experiencing the farmer journey | Send `BIMASATHI` to **+91 88827 26993** |
| **Judge demo** | Running the complete local product | `docker compose up --build` |
| **Hosted workspace** | Reviewing the operator experience | [Open the live workspace](https://bimasathi-production.up.railway.app/) |
| **Architecture** | Understanding the system design | [Jump to architecture](#architecture) |

## Watch BimaSathi in action

<p align="center">
  <a href="https://youtu.be/cmeH9pYsItg">
    <img src="docs/assets/bimasathi-demo-thumbnail.jpg" width="900" alt="Watch the BimaSathi Demo on YouTube">
  </a>
</p>

<p align="center">
  <a href="https://youtu.be/cmeH9pYsItg"><strong>▶ Watch the BimaSathi Demo on YouTube</strong></a>
</p>

## Try the WhatsApp bot

Send **`BIMASATHI`** to **+91 88827 26993**, the dedicated BimaSathi business number. You can also open the chat using the link below and tap **Send**. Then choose your language and select **New claim** or **Continue claim**.

[Open BimaSathi on WhatsApp](https://wa.me/918882726993?text=BIMASATHI)

## Open the hosted website

The Railway website opens the operator workspace and requires operator sign-in.

[Open the hosted BimaSathi workspace](https://bimasathi-production.up.railway.app/)

## Run the judge demo

From the repository root, run this command with Docker Compose v2.

```sh
docker compose up --build
```

1. Wait for `BimaSathi listening on port 3000; database ready.`
2. Open [http://localhost:3000](http://localhost:3000). BimaSathi opens at its main screen.
3. Choose a language and open the operator workspace. Leave **Email** blank and enter **`bimasathi-demo-operator`** as the password. The demo login displays the password.
4. Open a labelled sample farmer in the case queue. Use **Overview**, **Evidence**, and **Documents** to see the case information and available actions. Open **Voice desk** from the workspace for a guided intake surface.

The command starts the web app and PostgreSQL with no `.env` file or provider credentials. The judge demo includes the operator workspace, sample cases, and case actions. The integration banner identifies optional features whose keys are unset. Select a language and continue using the text and on-screen controls.

Use `Ctrl+C` to stop the foreground run. Docker keeps PostgreSQL and evidence in named volumes. Set `HOST_PORT` to another available port before starting Compose to change the host port.

## Product walkthrough

### Farmer on WhatsApp

1. Start the conversation, choose a language, and select **New claim** or **Continue claim**.
2. Choose the insurer printed on the policy. BimaSathi selects the corresponding SBI General or ICICI Lombard template and asks the questions applicable to that form.
3. Describe the loss in a voice note or answer one question at a time. BimaSathi proposes details such as crop, loss date, affected area, and location, then asks for remaining answers. Confirmed profile details carry forward to later drafts for that farmer.
4. Choose a proof category, then attach a photo or PDF. Categories include crop photos, crop proof, land records, policy documents, receipts, and identity proof. An existing profile identity proof can be reused. The guided camera link supports capture and review in the browser.
5. Review the insurer form, correct individual fields, and explicitly confirm the final review. Download the filled draft form or request a claim preparation pack from **Documents**.
6. Ask for human help when needed. BimaSathi shows the access request so the farmer can approve its scope for the selected case.

### Operator workspace

The case queue and **Voice desk** give staff an assisted intake surface. Tabs cover intake and review, evidence, documents, tasks, timeline, survey, payment, appeals, permissions, and audit history. Operators can capture or attach evidence, review originals, correct specific fields, prepare documents, and record follow-up actions. With voice enabled, operators can dictate values, navigate case tabs by voice, and read prompts aloud. Staff access is bound to the farmer’s case-level permission, scope, and expiry.

WhatsApp can also issue private browser links for a farmer’s case, capture task, or document. These links open the corresponding owned case or resource. Farmers and consented operators work from the same case record.

<p align="center">
  <img src="docs/assets/shared-case-workflow.png" width="100%" alt="Farmer and operator workflows synchronized through one canonical case record">
</p>

## Architecture

<p align="center">
  <img src="docs/assets/technical-architecture.png" width="100%" alt="BimaSathi technical architecture showing channels, application core, services, worker, and durable storage">
</p>

<details>
<summary><strong>View the detailed component graph</strong></summary>

```mermaid
flowchart LR
    Farmer["Farmer on WhatsApp"] <-->|Messages, media, and replies| Meta["Meta WhatsApp Cloud API"]
    Meta -->|Signed webhook| App["Node.js and Express"]
    FarmerWeb["Private farmer portal and camera"] <-->|Scoped HTTPS| App
    Operator["Operator workspace and Voice desk"] <-->|Authenticated HTTPS| App
    App <-->|Cases, permissions, queues, and audit| DB[("PostgreSQL")]
    App <-->|Originals and generated PDFs| Volume[("Private evidence volume")]
    Worker["Background message and delivery worker"] <-->|Inbox and outbox| DB
    Worker -->|Replies and private links| Meta
    Worker <-->|Speech and claim understanding| Sarvam["Saaras v4, Sarvam-105B, and Bulbul v4 Flash"]
    App <-->|Voice desk and read-aloud| Sarvam
    App --> Local["Local FFmpeg, Poppler, Tesseract, and PDF renderer"]
    Worker --> Local
```

</details>

| Layer | Responsibility |
| --- | --- |
| Express and browser UI | Public app shell, private links, operator sessions, case tabs, guided camera, form entry and review |
| WhatsApp worker | Signature-checked webhook intake, queued processing, media download, message routing, and delivery receipts |
| Case engine | State transitions, insurer field rules, per-case consent, readbacks, evidence access, and document versions |
| PostgreSQL | Farmer profiles, case state and revisions, evidence metadata, tasks, document records, inbox and outbox, and audit history |
| Private file volume | Attachment originals and generated files with checksums, purpose classification, and scoped access |
| Local utilities | FFmpeg audio normalization, Poppler PDF text extraction, Tesseract OCR, and template-based PDF rendering |

## Voice and claim generation

<p align="center">
  <img src="docs/assets/voice-pipeline.png" width="100%" alt="BimaSathi voice pipeline from input and normalization through transcription, understanding, and response">
</p>

<details>
<summary><strong>View the detailed message sequence</strong></summary>

```mermaid
sequenceDiagram
    participant F as Farmer
    participant B as BimaSathi
    participant S as Sarvam
    participant C as Case record

    F->>B: Send a WhatsApp voice note
    B->>S: Normalize audio and transcribe with Saaras v4
    S-->>B: Transcript
    B->>S: Send transcript, current question, and available actions
    S-->>B: Sarvam-105B proposes an answer, action, or loss story
    B->>C: Validate the current step and save supported draft details
    B-->>F: Read back details or ask the next question
    F->>B: Attach evidence and confirm the review
    B->>C: Render the insurer template and save a document version
    B-->>F: Send the draft download link
```

</details>

The speech flow supports Hindi, English, Bengali, Gujarati, Kannada, Marathi, Punjabi, Tamil, Telugu, Malayalam, and Odia. The app remembers the selected reply language. Bulbul v4 Flash reads localized replies aloud. The voice model interprets each transcribed WhatsApp note with the current state, so a phrase can answer a field, choose a menu action, or start a multi-field loss account. Case validation preserves exact dates, decimal quantities, and units. The bot asks for clarification when a proposal lacks sufficient support.

The PDF renderer uses the existing SBI General and ICICI Lombard forms and field coordinates in `server/forms`. Form rules determine required and conditional answers, reusable profile details, and evidence gates. A fresh review accompanies changes to material details. Separate records represent candidate values, farmer-confirmed facts, prepared documents, and source-backed official events.

## Evidence, access, and continuity

- **Evidence.** The worker and browser attach originals to the case with a purpose and checksum. Photo quality and duplicate checks help the farmer and operator review submissions. Local document extraction provides source text for authorized policy and notice review. Identity proof uses restricted access.
- **Access.** Operator sessions, scoped farmer consent, expiring private links, and action previews control case access and changes. Farmers can inspect and revoke active grants. The audit history records case actions and approvals.
- **Continuity.** The database carries case state across channels. Inbox and outbox IDs, case versions, and upload IDs support retries and keep old interactions from applying to a new step. The service worker caches the public app shell while private case readbacks and files use authenticated requests.
- **Follow-up.** Cases can hold tasks, survey and payment records, grievance and document request drafts, and operator handover. Operators can record official references with their supporting evidence.

## Enable connected services

Copy [`.env.example`](.env.example) to `.env` and set the features you want. Compose also reads `.env.selfhost` when present. Keep credentials in those local files. Re-run the Compose command to apply changes.

| Integration | Configuration |
| --- | --- |
| Sarvam voice input | `SARVAM_API_KEY`, `VOICE_ENABLED=true` |
| Sarvam spoken replies | `SARVAM_API_KEY`, `SPEECH_OUTPUT_ENABLED=true` |
| Sarvam AI interpretation and localization | `SARVAM_API_KEY`, `AI_ENABLED=true`, `SARVAM_CHAT_MODEL=sarvam-105b` |
| WhatsApp Cloud API | `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_BUSINESS_NUMBER`, and `WHATSAPP_SEND_ENABLED=true` |
| Public HTTPS and private links | `PUBLIC_BASE_URL` set to your HTTPS origin |
| Operator administrator | `OPERATOR_PASSWORD` set to your deployment password |

Set Meta’s callback to `PUBLIC_BASE_URL` followed by `/webhook/whatsapp`. Subscribe the app to the `messages` field and the WhatsApp Business account. Open the registered business number in WhatsApp to start a conversation. For a hosted browser, use HTTPS for camera and microphone permissions.

- [WhatsApp and Meta setup](WHATSAPP_SETUP.md)
- [Voice and AI configuration](VOICE_AI_SETUP.md)

## Repository map

| Path | Contents |
| --- | --- |
| `docker-compose.yml`, `Dockerfile`, `.env.example` | One-command startup, application image, and optional configuration |
| `server/public/` | Operator UI, Voice desk, private browser surfaces, language assets, and camera |
| `server/service.js`, `server/worker.js`, `server/whatsapp-voice.js` | WhatsApp routing, delivery queue, and state-aware voice interpretation |
| `server/claim-form.js`, `server/forms/` | Insurer workflow, field validation, source templates, and PDF generation |
| `server/workspace.js`, `server/access.js`, `server/files.js` | Case actions, permissions, and evidence storage |
| `docs/assets/`, `docs/assets/source/` | README diagrams, monochrome silhouettes, and editable SVG sources |
| `scripts/render-readme-assets.js` | Rebuilds the README PNG assets from their SVG sources |

---

<p align="center"><strong>Speak. Confirm. Prepare. Follow through.</strong></p>
