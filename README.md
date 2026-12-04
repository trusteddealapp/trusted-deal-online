# Trusted Deal — online server

Zero-dependency Node server (Node ≥ 18). Shared data for all phones:
sign-up / login / email OTP, channel listings, in-app chat, and the 7-day
escrow deal flow. Same proven pattern as Rozgar Pakistan's online server.

- Full design: `../server-design.md`
- Deploy (Suga, free): `DEPLOY.md`
- Run locally: `node server.js` (port 3000, or `PORT=3101 node server.js`)
- Env vars: `ALLOW_TEST_OTP` (0 in production), `OWNER_PIN` (Mister Ibrahim's
  PIN, never in chat/code), `BREVO_API_KEY` (OTP email), `AUTO_RELEASE_AFTER_7_DAYS`
  (0 = OFF by default — needs his decision), `DATA_DIR` (default `data/`).

**Not live yet.** Deploy needs Mister Ibrahim's own Suga account + GitHub
repo (see DEPLOY.md), and OTP email needs a Brevo API key (phone
verification pending — same blocker as Rozgar).
