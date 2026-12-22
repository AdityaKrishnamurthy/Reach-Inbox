# Deployment preparation — December 22, 2026

The owner approved deployment after reviewing `prepare-reach-inbox-deployment`.
All prepared changes are merged into `main`. The frontend is live at
https://reach-inbox-lilac-one.vercel.app/ and the API is
https://reach-inbox-v5kt.onrender.com. Historical custom-domain links were
removed from examples and Google configuration; unrelated DNS/resources were
not deleted. The repository homepage now points to the verified new frontend.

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

## Hosted deployment verification

- Implementation `46f744a`; [main CI passed](https://github.com/AdityaKrishnamurthy/Reach-Inbox/actions/runs/51108295179).
- Vercel frontend deployment `dpl_J95huKWeSTznUuGRUt27Mx8MHuLD` is Ready.
- Render deployment `dep-dcla97rtqb8s73dlva70` is live. Server-only Resend
  configuration is set, preserving existing Redis and Google credentials.
- The original Render build failed by including test files without dev packages.
  `tsconfig.build.json` now excludes tests from production output; CI retains full
  checks. `NPM_CONFIG_WORKSPACE=backend` selects the backend for the existing service.
- The original database endpoint returned ENOTFOUND. A fresh isolated Neon project
  `plain-band-89970096` now supplies `email_scheduler` in Singapore. Repository
  migrations succeeded over a direct TLS connection; application traffic uses
  a pooled TLS connection with certificate verification. No old database data
  could be migrated from the unavailable host.
- `/api/health`: HTTP 200, `db=connected`, `redis=connected`.
- Google callback and browser origin use the new Vercel hostname. Obsolete custom
  domains and the unused direct Render callback were removed from Google OAuth
  configuration. Existing client credentials were retained.
- Real Google sign-in reached the hosted dashboard and created the session/user.
  API requests are proxied through Next.js to preserve same-site cookies.
- One separately approved hosted verification email was composed and sent through
  the real UI. It moved to Sent, survived a page reload, and Resend reported Opened.
  This verifies the actual deployed database, queue, worker and provider path.

## Remaining limits

- Google OAuth is still in Testing mode with one configured test user. The
  console disables Publish app and requests completion of Branding configuration;
  public sign-in is not yet enabled. The home page and authorized domain are saved;
  privacy-policy and terms URLs remain unset. No policy statements were invented.
- Verify a Resend domain before sending to general recipients; the onboarding
  sender is restricted to the account-owner test address.
- Free Render can sleep and delay scheduled sends. Neon/Redis/provider quotas apply.
- Three moderate dependency advisories, React 18 deprecation and compiler lint
  migration warnings remain as recorded above. No high/critical audit findings remain.
