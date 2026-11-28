# Dedicated WhatsApp number setup

Your personal WhatsApp Messenger account, its chats and groups stay untouched. Nothing in this setup deletes, migrates or deregisters that account. Phone address-book contacts are separate from the API number.

## Number and Meta account

1. Obtain a separate SIM/eSIM or an eligible business number you own and can receive SMS/calls on. Do not register it in WhatsApp Messenger first. A dual-SIM phone is fine. Keep the number active and under your control after verification.
2. Open the existing **BimaSathi Bot** app at https://developers.facebook.com/apps/1502610505345671/ . This session verified its existing system-user token. There is no need to recreate the app merely because the previous Phone Number ID was inaccessible.
3. Open the WhatsApp use case, then API Setup/Configuration. Select or create your real business WhatsApp/Messaging account. Meta's account labels can vary by dashboard version.
4. Add the NEW number, provide a truthful display name/business profile, and verify ownership by SMS or call. Enter the code only in Meta. If a screen asks you to delete your personal WhatsApp account, stop: you selected the wrong number or flow.
5. Copy the new **Phone Number ID** and **Messaging account / WABA ID**. These numeric IDs are not the phone number, app ID or business portfolio ID.
6. Assign the WhatsApp/Messaging assets to the existing system user. If the existing token lacks asset access, generate a replacement system-user token with the required WhatsApp permissions. Store it locally, not in chat. Add the required billing method in Meta; a messaging tier is not free usage credit.

Official instructions: [Get started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started), [phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers), [tokens](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens).

## Local service

7. Run `npm.cmd run setup` once, then edit **.env.selfhost** locally. The setup script imports only existing Meta/Wispr secrets, generates new local passwords, and deliberately leaves the inaccessible old phone ID out. Set:

```dotenv
META_PHONE_NUMBER_ID=<NEW_PHONE_NUMBER_ID>
META_WABA_ID=<MESSAGING_ACCOUNT_ID>
META_BUSINESS_NUMBER=<COUNTRY_CODE_AND_NEW_NUMBER_WITHOUT_PLUS>
WISPR_API_KEY=<YOUR_WISPR_KEY>
```

`PROTECTED_PERSONAL_NUMBER` must remain your personal number; registration tooling refuses to act on it. Do not share tokens, PINs or passwords. The app never reads the historical cloud configuration.

8. New numbers require Cloud API registration after ownership verification. Run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/register-new-number.ps1
npm.cmd run whatsapp:check
```

The helper reads a new six-digit two-step PIN with a hidden prompt. It verifies the number's actual identity, checks that it differs from the protected personal number, and refuses a coexistence number. This PIN is different from the SMS ownership code. It makes no deletion or migration calls. Do not retry registration repeatedly: Meta limits registration attempts.

[Official registration reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration).

9. Start Docker: `npm.cmd run docker:up`. The database is private to Docker's internal network. The application binds only to localhost port 3100. Open http://localhost:3100 and sign in using `OPERATOR_PASSWORD` from `.env.selfhost`. The setup page shows the verification token and readiness without revealing the Meta access token or app secret.

## HTTPS webhook and public access

10. Deploy the same Docker stack on a non-AWS server with HTTPS, or use the optional **temporary development tunnel**:

```powershell
node scripts/docker-selfhost.js --profile tunnel up -d tunnel
node scripts/docker-selfhost.js logs --tail=40 tunnel
```

Find the returned `https://...trycloudflare.com` URL, set `PUBLIC_BASE_URL` to it in `.env.selfhost`, and run `npm.cmd run docker:up` again. Its hostname may change on restart; a named tunnel/domain is preferable for reliable judging. The laptop must stay on and connected. The temporary tunnel has no uptime guarantee.

11. Configure app webhooks:

```powershell
node scripts/whatsapp-setup.js configure-webhook
npm.cmd run whatsapp:subscribe
node scripts/whatsapp-setup.js subscriptions
```

Alternatively, in Meta's WhatsApp Configuration, set callback URL `<PUBLIC_BASE_URL>/webhook/whatsapp`, copy `META_VERIFY_TOKEN` locally into the Verify Token field, choose Verify and Save, and subscribe to `messages`. The account-level app subscription is required as well. This service validates signatures even in local deployment. It returns 503 if it cannot persist an event, allowing Meta to retry.

[Webhook guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview), [account subscription](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks).

12. Complete the app's publishing checklist and Go Live/Publish flow for public use. Provide accurate privacy, terms and deletion information and meet any account-specific requirements. Direct developers operating their own business assets generally do not need Advanced Access/App Review solely for that use. This is distinct from business/display-name review or account restrictions.

[App review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review).

13. Set `WHATSAPP_SEND_ENABLED=true` only after the connection check shows the intended number. Run `npm.cmd run docker:up` to reload it. From an unrelated phone, send **BIMASATHI** to the NEW number. No tester list or sandbox join code should be involved. Continue the guided draft, send `STATUS`, and confirm its appearance on the setup page. A new phone completing this flow is the public-access acceptance test.

Share `https://wa.me/<NEW_NUMBER_WITH_COUNTRY_CODE>?text=BIMASATHI` or its QR code. Both judges and farmers use the same entry route.

The 250 starting tier concerns unique recipients contacted outside customer-service windows in a rolling 24 hours, not total chat messages. This foundation sends only replies within the service window and has no proactive reminder sender. [Limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits), [pricing/window rules](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing).

## Verified session status — 28 November 2026

- Local app: http://localhost:3100 ; Node.js and PostgreSQL containers are healthy.
- Temporary public setup page: https://annie-css-mix-tyler.trycloudflare.com . The laptop and tunnel must stay running.
- Meta accepted the app-level callback `https://annie-css-mix-tyler.trycloudflare.com/webhook/whatsapp`; readback confirmed the `messages` subscription on the existing BimaSathi Bot app.
- External health, verification challenge, authenticated setup and 13 automated tests (including PostgreSQL and onboarding safeguards) passed.
- The active dependency lock and running container have no AWS packages/configuration. Prior source is excluded from the new runtime.
- The new number is connected and live replies are enabled. A real incoming BIMASATHI message was processed, one draft was created, and Meta confirmed the reply delivered. The user confirmed receiving it. No personal WhatsApp account was modified.

## Current outstanding items

- Number onboarding is complete for +91 8882726993. App ID: 1502610505345671; Phone Number ID: 1399415136597462; Messaging account ID: 1703584187802958.
- A stable HTTPS domain/tunnel for judging and confirmation of any remaining Meta publishing/billing requirements. App callback and account subscription are both verified; the real message reply was delivered.
- The Wispr key in `.env.selfhost`, followed by a live voice-note test. Access was reported by the user but a key was not available in the project configuration.
- The all-Wispr spoken-output capability still needs confirmation. No alternate speech provider is used.
- The complete master-document website/features are future implementation, not represented as complete by this setup page.

## Minimum remaining work for the selected number

Open the existing Meta app, add +91 8882726993 under WhatsApp API Setup, and complete SMS/call verification in Meta. Obtain the displayed Phone Number ID and Messaging/WABA ID. If the account ID is already visible before adding the number, it can be provided first to attempt the API-assisted addition. The existing token currently lists no assigned WhatsApp accounts.

Once the real IDs are available in private configuration, run `npm.cmd run whatsapp:finish-setup` on the host. This handles the reviewed dedicated-number registration, a privately saved generated two-step PIN, account subscription/readback, and enabling/reloading replies. It refuses the protected personal number and any unverified or mismatched number. It does not bypass Meta billing, publishing, eligibility or asset-permission requirements.

For an expired temporary address, `npm.cmd run whatsapp:refresh-webhook` replaces only the tunnel and updates the app callback after a successful public verification challenge. Current callback readback and public health were verified after repair on 28 November 2026.

## Live activation verified ? 28 November 2026

The new app token and App Secret were validated without exposing their values. Meta reports the selected phone CONNECTED and VERIFIED. App and account webhook subscriptions are confirmed. Live replies are enabled. The database recorded one processed incoming message, one delivered outgoing reply, and one draft case. The user confirmed the reply.

Start: https://wa.me/918882726993?text=BIMASATHI . Current temporary setup page: https://annie-css-mix-tyler.trycloudflare.com . Keep the machine/Docker running; a stable public deployment remains necessary for reliable judging. Wispr input still requires the API key; no other voice provider is used.
