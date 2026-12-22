# Deployment preparation — December 22, 2026

No deployment is authorized yet. Changes are prepared on
`prepare-reach-inbox-deployment` for owner review. The existing Render service
tracks `main` with automatic deploys enabled, so `main` is left unchanged.
The old repository homepage has been cleared. Historical custom-domain URLs
were removed from environment examples; DNS and hosting resources were not deleted.

## Verified

- Full integration suite: 49 tests passed across seven files, 88.56% statement
  coverage. Containers provide actual PostgreSQL, Redis and SMTP capture.
- API → database → BullMQ → worker → Mailpit: one accepted message, matching
  recipient/subject, completed campaign, and no duplicate schedule on retry.
- API → database → queue → worker → local HTTPS provider: 429 followed by 200,
  two attempts with identical body/idempotency key, completed campaign.
- Real Resend transport: one explicitly approved account-owner verification
  email accepted; the provider dashboard showed Delivered. This test did not
  deploy the app or certify sending to arbitrary recipients.
- Backend and frontend type checks and production builds passed. Next.js is
  16.5.3; the frontend type-check command generates route types before tsc.
- Lint exits 0 with migration warnings. React Compiler performance/purity rules
  remain visible as warnings for the existing React 18 code. Next.js warns that
  React 18 support is deprecated. No React major migration is claimed.
- npm audit: zero high/critical findings, three moderate findings remaining in
  BullMQ, cron-parser and semver. A queue major upgrade was not forced.
- MIT license retained; generated Next types/build caches and secret env files
  excluded from Git. Real provider credentials are not committed.

## Before the owner-approved deployment

1. Approve merging/deploying the review branch and select the intended hosting URLs.
2. Verify a Resend sender domain for general recipients. The locally configured
   onboarding sender is limited to account-owner testing.
3. Configure the host with `MAIL_PROVIDER=resend`, `RESEND_API_KEY`,
   `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME`, PostgreSQL/Redis URLs and session secret.
   No Resend credentials have been synced to the old Render deployment.
4. Verify the existing Google OAuth credentials and register the approved API
   callback. Update backend frontend origin and frontend API URL together.
5. Check Google sign-in, schedule-to-provider delivery, saved states and links
   on the actual hosted application. Add a live badge and homepage only after
   those checks pass. Free hosts can sleep and delay scheduled sends.
