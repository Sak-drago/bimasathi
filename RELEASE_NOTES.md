# Current runnable release — 29 November 2026

The active app is `server/`. Docker runs the app, PostgreSQL and private evidence storage. No AWS service is used by this runtime. The earlier AWS application and generated dashboard bundles are not part of this release package.

## Conversation flow

- New WhatsApp users receive an introduction followed by native language choices. The dedicated bot number accepts a first message or voice note without requiring an exact starting keyword. `BIMASATHI` remains the direct entry shortcut.
- The selected language is stored in PostgreSQL. Returning users receive a welcome in their saved language and can change it from the menu. First messages and initial uploads are retained while language selection is completed.
- The website introduces BimaSathi, offers the same 11 languages by selection or voice, and remembers the browser preference. Farmer preferences synchronize with the authenticated account. Changing language preserves entered form values.
- Native WhatsApp lists/buttons cover intake, photos/proof, review, website access, language, human help, documents and other case actions. Stable action IDs are independent of translated labels.
- Speech uses Sarvam Saaras and Bulbul. Sarvam-105B handles language understanding, supported natural-language requests, source explanations and candidate extraction. Voice commands use the visible page controls; explicit commands take priority over dictation into a focused field. Unclear requests require clarification.
- Forms remain available. Extracted details remain candidates until accepted and reviewed. Dates, units, permissions and case versions are checked separately from model output.

## Evidence

Crop photographs and crop, land, policy, receipt and identity documents have separate purposes. Originals and hashes are retained. Unclassified uploads stay private until the farmer chooses their purpose. Identity proof needs separate access permission and is excluded from automatic AI reading and preparation reports. Uploading or human-reviewing a file does not authenticate it or establish eligibility.

Quality flags cover basic brightness, resolution, visible detail and identical-file detection. Local PDF extraction/OCR supports document explanations. Visual crop recognition, identity verification and reliable fraud detection are not implemented.

## Running the package

Install Docker Desktop, extract the ZIP into a private folder and run:

```powershell
node scripts/docker-selfhost.js up -d --build
```

Open http://localhost:3100. Docker uses `.env.selfhost`. The root `.env` is preserved by request but is not loaded by this runtime. Existing database and evidence volumes are preserved by an app rebuild. Database contents and farmer uploads are deliberately excluded from this source package.

For a new public tunnel/webhook address, use the steps in `WHATSAPP_SETUP.md`; temporary tunnel URLs depend on the running local computer. Copying the package to another computer does not copy the database, evidence volumes or existing tunnel.

## Deployment and review status

The final changes were deployed to the existing WhatsApp backend and website. The app and database containers started healthy, and the local and current public health endpoints returned HTTP 200. Functional testing was stopped at the user's request. The final onboarding and voice-routing edits have not undergone a further end-to-end test pass. Arbitrary speech, dialects, field noise, native-language wording and real-phone menu rendering still need the user's acceptance checks.

The ZIP includes the requested `.env` and `.env.selfhost`, which contain private configuration and credentials. Keep this archive private; do not publish it or commit it to a public repository.
