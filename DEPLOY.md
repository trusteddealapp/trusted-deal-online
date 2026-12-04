# Trusted Deal — Suga deploy (FREE, no card)

Status: code ready in this folder (`server/`). Nothing is live yet — Suga
needs an account in the OWNER's own name, same as Rozgar Pakistan.
No account was created by the assistant, no card entered.

## 0. Before this — GitHub repo (needed for Suga import)

Suga deploys from GitHub. Create a repo (Mister Ibrahim, in his own GitHub
account — Rozgar uses `rozgerpakistan/rozgar-pakistan-online`):
repo name suggestion: `trusted-deal-online`, branch `main`, public.
Push the contents of `workspace/trusted-deal/server/` into it
(`server.js`, `package.json`, `Dockerfile`, `data/db.json` — the empty seed).
Do NOT push any key, password, PIN or `google-services.json`.

## 1. What Mister Ibrahim does himself (about 5 minutes)

1. Open https://dashboard.suga.app and sign up — with Google (his Gmail)
   or with email + a password he chooses himself. Email verification may be
   asked. No credit card is asked on the Free plan.
2. Click "New project" → "Import from a GitHub repository" → "Connect GitHub"
   (installs the Suga GitHub App once) → pick repo `trusted-deal-online`,
   branch `main`. Build method: auto-detect (or point at the Dockerfile in
   this folder). Project name: `trusted-deal-online`. Click "Create project".
3. On the canvas, click the service → set environment variables:
   - `ALLOW_TEST_OTP` = `0`
   - `OWNER_PIN` = his own Owner PIN (never share it in chat)
   - `BREVO_API_KEY` = his Brevo API key (only when Brevo phone verification
     is done and the key is created — see §2; without it, OTP email cannot send)
   - `AUTO_RELEASE_AFTER_7_DAYS` = `0` (default OFF — only change to `1` if
     he decides a silent buyer should auto-release the payment after 7 days)
4. Expose the service (make it public) and click Deploy.
   Result: a public HTTPS URL, e.g.
   `https://trusted-deal-online.<something>.suga.app`
   Open it in ANY browser → `GET /api/health` shows
   `{"ok":true,"service":"trusted-deal-online",...}`.

## 2. OTP — honest status (same blocker as Rozgar)

- On Suga, Gmail SMTP is NOT used by this server; OTP goes via Brevo/Resend
  HTTPS API only when `BREVO_API_KEY` / `RESEND_API_KEY` is set.
- Brevo: Rozgar's Brevo account exists (1 Dec 2026, 300 free emails/day) but
  its API key was never created — Brevo asks for phone verification.
- Until an email provider is unlocked, new users CANNOT receive OTP codes by
  email from the hosted server. Do NOT set `ALLOW_TEST_OTP=1` in production
  — that only writes codes to the server log, which users cannot see.
- Workaround for the first test only: the Owner can read a code from the
  Suga dashboard logs while `ALLOW_TEST_OTP=1` is temporarily on, then turn
  it off again. Not a real fix.

## 3. Free tier (Suga pricing page, checked for Rozgar 1 Dec 2026)

- $0/month, NO credit card: 1 project, 1 environment, 0.1 vCPU, 256 MiB RAM,
  1 GB storage, zero-downtime deploys, HTTPS + global CDN, 1 day log retention.
- Always-on containers: NO sleep (unlike Render Free, which sleeps after 15 min).
- Data: accounts/chats/deals live in `data/db.json` INSIDE the container.
  Without a mounted volume that file can be lost on a redeploy/restart —
  attach a volume to the service in the dashboard if Suga offers one on the
  Free plan, and treat this as TEST use only until a real database is added.

## 4. After the URL exists

- That URL goes into APK v1.3 (the app calls the API instead of the offline
  file): Sign Up / Login / OTP, Home listings, Chat, Deal card, Done.
- Test on 2 phones: sign-up → OTP → login → list a channel → chat A→B →
  deal → Owner confirms payment → 7-day check → Done → released.
- Add a daily Drive backup of `db.json` before real money moves (same pattern
  as Rozgar's auto-backup).

## 5. Firebase project (FCM push only — NOT needed for this deploy)

Only for push notifications later. Mister Ibrahim, in his browser:
`console.firebase.google.com` → sign in → create project "Trusted Deal" →
Analytics OFF, Gemini OFF → register Android app `com.trusteddeal.app` →
download `google-services.json` into the APK build. The data server above
does NOT need Firebase to work.
