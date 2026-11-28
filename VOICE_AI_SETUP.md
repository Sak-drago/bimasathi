# Sarvam speech and Sarvam-105B setup

The active runtime is `server/`, deployed through Docker with the project's own PostgreSQL and private file volume. No AWS resources are used by this runtime. Farmers need only WhatsApp or a browser. Browser speech recognition and browser speech synthesis are not used.

## Connections

| Purpose | Provider/model |
| --- | --- |
| Voice recognition | Sarvam `saaras:v4` |
| Spoken replies | Sarvam `bulbul:v4-flash` |
| Reasoning, narrative extraction, translation and spoken command interpretation | Sarvam `sarvam-105b` |
| Document text extraction | Local Poppler and Tesseract in Docker |

The same Sarvam key handles recognition, speech output and reasoning. No Google API is called by the active runtime. Requests use the official Sarvam chat endpoint with structured JSON output; invalid/partial results cannot become successful updates. The actual model used is retained with each AI suggestion.

## Sarvam account

1. Open [Sarvam's platform](https://indus.sarvam.ai/), sign in, and complete account verification.
2. Create an API key in the platform's API-key settings.
3. Put the key in the **local, ignored** `.env.selfhost` file as `SARVAM_API_KEY=...`. Do not put it in frontend files, Git, screenshots or chat.
4. Check credits and quotas in the platform. The same key is used for recognition, speech output and `sarvam-105b`; no additional model key or voice cloning is needed. This workspace's existing key passed a live Hindi extraction test.
5. Pay-as-you-go is sufficient for a small demonstration. Current published rates are ₹0.49/audio minute, ₹2/1,000 Bulbul v4 characters and introductory ₹10/million input tokens + ₹25/million output tokens for Sarvam-105B through the end of 2026, excluding GST. Verified signup credit is ₹100, shared across APIs. This is finite credit, not unlimited free service. Check the [current pricing](https://docs.sarvam.ai/api/getting-started/pricing) before topping up.

## Account data policy

In Sarvam, open **Settings → Workspace → Data policy** as the organization Owner. Set the Model APIs retention override to **No retention (0 days)** where available. Sarvam documents indefinite retention until an Owner sets a period, and changes are not retroactive. The app's API key does not give this workspace authenticated dashboard access, so this account setting must be checked by the account Owner. [Sarvam data-policy documentation](https://docs.sarvam.ai/api/platform/data-retention)

Private source documents remain in the local Docker evidence volume; the chat model receives extracted document text, relevant case context and the farmer's account. Local document parsing does not upload the raw PDF or image to an external vision API. Speech audio/text is sent to Sarvam's Model APIs. Avoid bank credentials and unnecessary identifiers.

No additional hosted database, agent platform, speech provider or farmer installation is required.

## Local configuration

The Sarvam key has already been supplied locally for this workspace. Keep the other existing settings, including Meta IDs, the App Secret, database password and public URL. Previous Gemini settings, if retained privately, are unused.

```dotenv
SARVAM_API_KEY=your_private_key
SARVAM_CHAT_MODEL=sarvam-105b
TESSERACT_PATH=tesseract
VOICE_ENABLED=true
SPEECH_OUTPUT_ENABLED=true
AI_ENABLED=true
```

Optional: `SARVAM_DICTIONARY_ID=p_1234abcd` for a pronunciation dictionary you create in Sarvam. Optional `SARVAM_SPEAKER_HI`, `SARVAM_SPEAKER_EN`, etc. override the configured v4 personas. Use persona IDs from the [v4 voice catalogue](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices), not v3 speaker names.

From the repository in PowerShell:

```powershell
# Presence/feature checks; never prints credentials.
npm.cmd run ai:check

# Enables configured providers in .env.selfhost.
npm.cmd run ai:enable

# Reloads only the app, preserving the database, evidence and tunnel.
node scripts/docker-selfhost.js up -d --no-deps --build app

# Model-only test, also usable on Windows without FFmpeg.
node scripts/ai-setup.js test-model

# Live synthetic greeting -> speech -> recognition, then structured Sarvam extraction.
# Uses a small amount of provider credit; sends no WhatsApp message.
node scripts/docker-selfhost.js exec -T app node scripts/ai-setup.js test
```

Use Docker for the live test: the image includes FFmpeg, while Windows may not. `ai:enable` changes flags; the separate test command verifies live connectivity.

## WhatsApp use

1. From another WhatsApp account, open [BimaSathi](https://wa.me/918882726993?text=BIMASATHI) and send `BIMASATHI`.
2. Send a voice note shorter than three minutes. The first note can auto-detect one of the offered languages; you can explicitly change language afterward.
3. Say/send `LANGUAGES` for choices, or `LANGUAGE Marathi`, `LANGUAGE Tamil`, etc. Hindi and English commands remain supported.
4. The bot sends visible text plus an audio reply inside the customer-service window. Voice failures retain a text response and do not change confirmed case facts.
5. AI-extracted fields are presented for review. `ACCEPT AI` saves **unconfirmed candidates**; `REJECT AI` discards them. `REVIEW` displays saved details. Complete missing facts and use `CONFIRM` only when correct. Acceptance is not confirmation or official reporting.
6. Send a readable policy/rejection image or PDF for AI-assisted reading. For an existing attachment, send `EVIDENCE`, then `READ DOC 1` using its displayed evidence number, or ask to explain the latest uploaded document. Local PDF extraction/OCR runs before Sarvam-105B reads the text. Compare quotations with the original. AI review accepts supported files up to 10 MB; larger originals may still be stored for human review.
7. Send `PORTAL` for the private farmer website, `CAPTURE` for safe photo capture, or `MENU` for existing workflows.

Speech output is an audio attachment; it need not have WhatsApp's native microphone-recording appearance. Text plus audio consumes two outgoing messages. Meta's current billing, service-window and template rules still apply. No proactive delivery outside an eligible service window is added by this integration.

## Website use

- Open `http://localhost:3100/`, or the current public HTTPS URL. For farmer cases, obtain the private link through WhatsApp `PORTAL`.
- Choose **Speak** and allow the browser's microphone permission. Select the offered language; record, then choose **Finish speaking**. Browser/OS permission prompts require the user's initial interaction.
- **Read page** speaks visible content, including form values but excluding passwords. **Stop audio** stops playback. **Repeat** replays the last spoken content.
- Focus a field, or say its label, then dictate. Say **Next field**, **Previous field**, **Clear field**, or **Submit form**. Dates and numbers need unambiguous values. A submission that requires review still opens the existing review dialog.
- Use commands such as **Go to evidence**, **Go to documents**, **Read page**, **Cancel**, and **Confirm action**. The model may select a visible control; it cannot invent a hidden final-confirmation control.
- Review dialogs keep the microphone available inside the modal. A final voice confirmation is recognized through an explicit local command, not a model-invented approval.
- Open **Talk to BimaSathi**, dictate/type an account or question, optionally select a case document, and submit. Listen to the answer, compare source quotations and accept/discard candidate fields.
- Camera and shared-document pages have the same voice controls, scoped to their expiring private links. Physical camera/microphone/file-picker permissions remain controlled by the browser and OS.

The website includes translated interface dictionaries for all 11 selected speech languages, an introductory language selector, saved preferences, spoken language selection and translated reading of generated content. Original evidence, quotations and entered values are preserved. Translation wording and dialect accuracy still require native-speaker review. The final welcome and command-routing edits were deployed without another functional test pass at the user's request; see RELEASE_NOTES.md.

## Coverage and limits

Offered languages: Hindi, Indian English, Bengali, Gujarati, Kannada, Marathi, Punjabi, Tamil, Telugu, Malayalam and Odia. No additional TTS provider is connected. Malayalam/Odia v4 output uses an available persona and needs native-speaker evaluation.

Long recordings are converted to mono 16 kHz PCM and divided into sub-30-second requests, preferring quiet boundaries. Every sample is retained. If a segment fails, a partial transcript does not become a successful case update. Recognition is still fallible: names, dates, numbers, local units and regional speech require readback.

Sarvam-105B can propose facts and explain supplied text sources. It cannot establish coverage, damage percentage, authenticity, official submission, acknowledgement or payment. Applicable rules need verified sources. An attachment's OCR quote is an unverified candidate until compared with the original.

Sarvam-105B is text-only. Local OCR is for readable printed documents and does not interpret crop photographs or reliably decipher handwriting. PDFs are read up to six pages/30,000 characters per request, with an explicit warning when incomplete. Crop photographs keep their existing quality checks and human-review workflow. The Docker image includes English and all ten offered Indian OCR language packs; document/voice accuracy still requires native-speaker evaluation.

Private AI suggestions are scoped to the requesting actor and current case version. Acceptance expires after 30 minutes and is rejected after a case change or permission revocation. Raw provider errors and credentials are not exposed. Generated WhatsApp audio is cached privately while pending delivery and removed locally after successful sending; Meta has its own media-retention policy.

## Verification

```powershell
npm.cmd test
node scripts/docker-selfhost.js exec -T -e RUN_DB_TESTS=1 -e RUN_AUDIO_TESTS=1 -e RUN_DOCUMENT_TESTS=1 app npm test
node scripts/verify-voice-browser.js
```

Database tests create disposable schemas and synthetic records, then remove only those schemas. Browser tests mock case/provider responses inside an isolated browser, including microphone capture, form dictation, review confirmation, mobile layout and scoped capture/document controls. They send no WhatsApp messages. Live synthetic provider checks separately verify real API access.

Before judging, test a real WhatsApp voice note from your phone and listen to the returned audio. Before claiming a regional language/dialect works reliably, test local speakers, background noise, crop/village names, numbers and dates. Automated checks are not a rural field evaluation.
