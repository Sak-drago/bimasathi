# BimaSathi master-document implementation

This describes the active `server/` runtime. The earlier AWS application and React dashboard remain untouched historical source and are not deployed. Both active interfaces use the same PostgreSQL case records and private Docker file volume.

The user approved Sarvam Saaras v4 for input, Bulbul v4 Flash for output and Sarvam-105B for AI assistance. Both interfaces now include speech and source-linked AI suggestions. Acceptance saves unconfirmed candidates; material confirmation and official proof remain separate. See [VOICE_AI_SETUP.md](VOICE_AI_SETUP.md) for setup and tested limits. Browser/OS permission prompts require initial user interaction; rural dialect accuracy needs field evaluation.

## WhatsApp

Send `BIMASATHI` or `LOSS` to **+91 8882726993**, then `MENU`. Native menu actions and transcribed voice use the same case handlers. `CANCEL` exits an active appeal interview; `STOP` pauses the bot while preserving the case.

| ID | Working implementation | Deferred dependency / practical boundary |
| --- | --- | --- |
| W01 | Introduction and remembered language, native menus, guided text/voice intake, regional units and confirmations, repeat and simpler explanations, voice-failure recovery | Sarvam voice notes and spoken replies connected; 11 offered languages; dialect accuracy not asserted |
| W02 | Unknown-policy drafts; crop/village/date/area intake; season, sowing, state, cause, stage and parcel entries; authorized-record recovery guidance | Official enrolment lookup requires an authorized external connection |
| W03 | Original account preserved; interview notes and source-tagged manual candidate fields across both channels | Sarvam-105B proposes source-linked fields for explicit acceptance and later farmer confirmation; no inferred local-unit conversion |
| W04 | Candidate/confirmed fields, source passages and attribution, readback, farmer-only confirmation, date/unit/chronology/area checks; unconfirmed fields omitted from formal drafts | Applicability of an insurer's exact official form/version still requires review |
| W05 | Case selection, status, repeat, explicit corrections, reversible undo, photo references, preview/confirmation for consequential actions | Sarvam-105B routes supported natural-language requests; ambiguous input requires clarification and consequential actions retain their confirmation gates |
| W06 | Original document storage, PDF text-layer extraction, human source-passage review, policy mismatch flags, exactly matching verified-rule registry | Local PDF extraction/OCR feeds Sarvam-105B text for source explanations; AI quotations and fields require original-source review; no eligibility prediction |
| W07 | Multiple persistent cases; separate season/parcel/policy fields; seasonal retention consent and renewal tasks | No unsolicited renewal without consent and delivery eligibility |
| W08 | Verified-rule applicability checks, conservative date-based deadline/uncertainty, sourced intimation tasks, urgency queue; early official-reporting guidance | No rules are invented or seeded as universally applicable; exact event time and official scope require confirmation |
| W09 | Expiring, case-scoped mobile camera link; permission-based capture, three-view guidance, preview and alternative upload; command dispatcher | Scoped website spoken camera controls and read-aloud connected. Native WhatsApp camera preview is inaccessible; no realtime visual damage assessment |
| W10 | Image decode/type validation, size/resolution/brightness/detail flags, identical-file detection, retake/manual-review alternatives | No semantic crop identification, damage severity, authenticity, fraud or entitlement judgement |
| W11 | Referenced-photo annotations, original hashes/files, attributed notes, withdrawn copies, source/capture/upload distinctions and review history | Client/farmer-supplied capture assertions remain unverified; device metadata is not proof |
| W12 | Consented, source-linked human weather/satellite/location observations with uncertainty; evidence context in reports | No automatic weather/satellite service or AI corroboration is connected |
| W13 | Durable tasks, opt-in, India-time quiet hours, done/cancel/snooze, notification suppression, deduplication and reviewed batches | Proactive messages outside the reply window wait for approved Meta templates; no false delivery claim |
| W14 | Credible event registry; region-matched opt-in weather-check-in batch preview/approval; no auto-created claims | Event feeds are manual/source-backed; no external weather ingestion |
| W15 | Versioned PDFs: preparation pack, intimation, evidence inventory, survey request, checklist and handover; farmer wording/sharing approval | Generated layout is a BimaSathi preparation document, not an unverified official insurer form; spoken read-aloud connected |
| W16 | Human-reviewed query/policy/rejection passages, legibility, held-document classification, missing-item matching, sourced recovery tasks and request drafts | Sarvam-105B source reading and candidate extraction connected; human classification, requirements and official verification remain reviewable |
| W17 | Named-recipient sharing approval, sourced transmission/acknowledgement desk, separate internal and official references, proof-gated supervisor verification | No direct insurer/government submission integration is connected |
| W18 | Shared current status, last source/date, stale/unknown labels, next action, saved versus submitted versus acknowledged; message delivery receipts | No fabricated live official tracking; spoken readback connected |
| W19 | Survey requests, availability/observations, appointments, missed-visit records, proof/source distinction and follow-up tasks | Appointments become official-source records only after human proof review; no official scheduling API |
| W20 | Sourced decision/payment/issue records, actual amounts, discrepancy notes, tasks and grievance links | No predicted payout, bank login, OTP collection or live bank-status integration |
| W21 | Two-step grievance interview, actual notice/reason and requested resolution, chronology/attachments, versioned factual appeal PDFs and farmer approval | AI notice analysis, translation and spoken readback connected; actual appeal route/deadline must be verified |
| W22 | Verified operator directory, scoped farmer approval, handover summaries, receiving-operator consent and task ownership | No access before approval; an institution's authority is not established merely by creating a project account |
| W23 | Helper request by case ID; owner-only approve/deny/revoke from WhatsApp/private portal; scopes and expiry | Possession of a helper phone or voiceprint does not approve access |
| W24 | Shared case access for approved helpers; scoped candidate/evidence/task/document updates with actor attribution; owner-only material/sharing approval | Revoked/expired scopes are rechecked, including private capture links |
| W25 | Durable inbound/outbound queues, deduplication/retry, saved cases, explicit unsent messages; opt-in local camera queue/retry and deletion | Local storage is not server receipt; expired upload links need renewal. IVR/callback remains an optional external service |
| W26 | Authenticated scoped access, masked list identifiers, private expiring links, quiet/discreet preferences, cloud-voice/scam explanation, retention consent | Private case files are kept until an explicit retention/deletion policy is executed; this build does not silently erase evidence |
| W27 | Independent incident associations with community opt-in; anonymous aggregate counts; farmer views suppress clusters below three cases | Aggregate correlation does not prove coverage or loss; no neighbour identities are exposed |
| W28 | Explicit farmer closure or source-backed institutional outcome, cancel open tasks, feedback, authorized reopening, retained immutable history and seasonal consent | Reopening assistance does not claim to reopen an official insurer decision |

## Website

Open **http://localhost:3100/operator.html**. The project administrator signs in with a blank email and the existing `OPERATOR_PASSWORD` from ignored `.env.selfhost`. Named staff sign in with their email/password after project-administrator verification. That verification is an application access decision, not government accreditation.

All staff roles, including administrators, need active case-specific farmer consent to open a case. To approve the local administrator: send `HUMAN` in the farmer's WhatsApp conversation, select `REQUEST OPERATOR local-administrator`, review the described permissions, then send `APPROVE PERMISSION` followed by the returned permission ID. `PERMISSIONS` lists/revokes permissions. No consent is fabricated during deployment or tests.

Farmers send `PORTAL` to obtain their own expiring private case link. `CAPTURE` opens only a scoped evidence task. Links use random server-stored token hashes, expire, and are rechecked against current permissions. Do not forward them.

| ID | Working website behavior |
| --- | --- |
| O01 | Named operator requests/accounts; administrator verification; supervisor/operator/read-only roles; case-specific consent and expiry for every staff role |
| O02 | Global typed/spoken command bar, field dictation, read-aloud and review confirmation; case search/ambiguity selection; navigation, filtering, reviewed edits and document actions |
| O03 | Original narrative/interview source entry, attributed notes and manual candidate intake; shared WhatsApp case rather than name-based record merging |
| O04 | Structured fields, candidate/confirmed/source table, validation, explicit review and owner confirmation; confirmed-only PDF population |
| O05 | Case-context navigation, explicit case-sensitive edit previews, undo and visible action receipts; Ctrl+K and keyboard/manual controls |
| O06 | Farmer registration using exact international phone identity, duplicate-case detection and pending permission request |
| O07 | Original farmer wording preserved alongside formal drafts; 11-language farmer/operator interface, spoken language selection and remembered preferences; original values and identifiers retained. Generated readback uses Sarvam-105B with identifier/number preservation checks; native-speaker wording review remains necessary |
| O08 | Search and triage by verified-rule urgency, missing details, submission preparation, survey, payment, rejection, stalling and closure |
| O09 | Evidence grid, original download, quality indicators, annotations, precise human review and sourced contextual observations |
| O10 | Expiring mobile capture task and desktop evidence-note/review controls; consent rechecked at upload |
| O11 | PDF text-layer reader, cited human document review, missing-item tasks, source mismatch flags and versioned document generation |
| O12 | Sharing approval, sourced transmission/acknowledgement desk, supervisor proof gate, actual reference/date/channel and stale/unknown reporting |
| O13 | Per-recipient follow-up preview with exact wording, eligibility exclusions and explicit approval; consent, quiet time, completion and service window rechecked |
| O14 | Sourced survey/event records, appointment/availability distinction, missed visits, assigned tasks and consented handover |
| O15 | Actual rejection/query reasons, original evidence, chronology, factual appeal drafts, versions and farmer approval |
| O16 | Stalled-case filtering, payment/decision/issue records, follow-up tasks and escalation drafts without guessed causes or amounts |
| O17 | Verified receiving staff, required farmer consent, attributed handover summary, assignment and next-action history |
| O18 | Preserved originals and revisions, SHA256 evidence hashes, actor/source/consent audit, linked-record integrity check and human uncertainty flags |
| O19 | Scoped totals, source-verified submissions/payments, unverified counts, tasks, acknowledgement lag, workload and status distribution; no invented performance metrics |
| O20 | Source-backed regional events, opt-in independent case association, privacy-threshold counts and reviewed regional check-ins |
| O21 | Attributed case notes, pending-action/shift handover PDF, tasks, source-backed/explicit closure, feedback and reopening |

## Verification and dependencies

- `npm.cmd test`: unit and HTTP tests; database/audio checks skip on a host without their test flags.
- `node scripts/docker-selfhost.js exec -T -e RUN_DB_TESTS=1 -e RUN_AUDIO_TESTS=1 app npm test`: real PostgreSQL, FFmpeg, image decode, PDF generation and complete WhatsApp/website integration paths. Each database test uses a disposable schema and synthetic data. No external messages or inference requests are sent.
- `node scripts/verify-workspace-browser.js`: isolated headless local Chrome; real administrator login/navigation and browser-only synthetic case fixtures. It does not insert sample farmer records or approve consent in the live database. Screenshots remain in ignored `.tools/browser-check`.
- Active source: `server/workspace.js`, `workspace-api.js`, `chat-workflows.js`, `followups.js`, `files.js`, `reports.js`, `access.js`, `sessions.js`, and `server/public/`.

Remaining external connections are institution-authorized submission/status, approved proactive WhatsApp templates, external weather/satellite feeds and optional IVR. Speech/AI connections are described in VOICE_AI_SETUP.md. The manual workflows, source review and persistent state are implemented; unavailable integrations do not report fabricated success.
