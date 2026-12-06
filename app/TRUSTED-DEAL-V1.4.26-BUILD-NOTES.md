# Trusted Deal v1.4.26 — Build Notes

**Built:** 6 Dec 2026 ~12:35 PKT (after the user's "Done" on BOTH demos, ~17:23 PKT)
**Version:** versionCode **31**, versionName **1.4.26** (from v1.4.25 / code 30)
**APK:** `workspace/trusted-deal-apk/TrustedDeal-v1.4.26-release.apk`
- Size: **979,877 bytes**
- MD5: **c0185cd8d6280a9b9c49c1bce1382bbf**
- Package: `com.trusteddeal.app` — same Rozgar release keystore, same signer as v1.4.25 (apkcheck #9 confirms), installs over v1.4.25. `.idsig` (v4 signing) present.
- Profile screen shows version 1.4.26.

## What changed (all 6 demo-approved items)

1. **Language pill INTO the header** — the purple "اردو | English" pill moved down from the floating top-right corner into the purple header bar (title left, pill right, same row) on all 5 screens: Home (new purple `.app-head` bar with "Trusted Deal" title), My Deals + Profile (pill inside `.sub-head`), My Chats (`.chatlist-head` restyled as the same purple bar), Deal Chat (pill inside `.chat-topbar`). Login/Sign Up unchanged — they keep the floating `.lang-row` (only 2 `.lang-row` divs left in the app). Still 7 pill buttons total; the language switch works exactly as before.
2. **Seller name smaller** — in the Deal Chat, the name inside the light-purple SELLER box (`.chat-party .cp-name`) went from 1.6rem to **1.1rem** (still bold, ~2/3 of the old size).
3. **Grey box — single "Buyer confirmed"** — the grey box below "Payment sent from" now reads ONLY "**Buyer confirmed** — channel received. Admin will now release the payment to the seller." The upper bold "Buyer confirmed — Admin will release the payment" is removed. "Buyer confirmed" now appears exactly **once** on the whole deal-chat screen, on BOTH sides. Note: to make that true on the seller side too, the seller's yellow countdown box was reworded from "Buyer confirmed — your payment will be released within 1 hour." to "Your payment will be released within 1 hour." (same countdown, same meaning; the grey box right there already says Buyer confirmed). The My Deals / chat-list card sub-line ("Buyer confirmed — Admin will release the payment", via `dealSub`) is NOT the deal-chat screen and is unchanged.
4. **Escrow card — NO green pill** — in the buyer-confirmed state the green "Buyer confirmed" pill is removed from the Escrow Deal card entirely (hidden AND its text cleared, so nothing lingers in the DOM). The timer stays ALONE on its own line, centered (`esc-foot-center`). Amount Rs. 1,000 / Fee Rs. 50 / Total Rs. 1,050 unchanged. The Completed state's green "Completed" pill STAYS.
5. **Deal Chat header — smaller pill + smaller name** — in the Deal Chat purple header only: pill is smaller (`.chat-topbar .lang-pill`: .78rem, tighter padding), header name is smaller (`.chat-topname b`: 1.35rem → **1.05rem**, sub "Deal TD-…" .9rem → .82rem), avatar 56px → 44px, tighter padding/gaps — so back arrow + avatar + full name + "Deal TD-714110" + pill all fit cleanly and the pill hides/clips nothing.
6. **Chat LOCKS on completion** — when a deal becomes Completed, the deal chat locks on BOTH sides: the "Type a message..." input box AND the Send button are removed, replaced by a grey bar "🔒 Deal completed — chat is closed." The disclaimer line below stays. Server-side enforcement already existed and is now test-proven: `POST /api/dealmessage` rejects messages on done/cancelled/expired/refunded deals ("Deal khatam ho gayi — message nahi bhej sakte."). Scope is Completed only — cancelled/expired/disputed chats are NOT locked. The admin's own channel (`adminsenddealmessage`) still works on a done deal.

## Version bump

versionCode 30 → **31**, versionName 1.4.25 → **1.4.26** in all five places: app JS (`CURRENT_VERSION_CODE`/`CURRENT_VERSION_NAME`), `MainActivity.java` native constant, `AndroidManifest.xml`, and both `server.js` copies (root + `server/server.js` — byte-identical, verified by the guard). Profile version placeholder updated to 1.4.26.

## Tests — all passing, 0 failures

| Suite | Result |
|---|---|
| Server E2E (`td1426_servertest.js`) | **217 passed, 0 failed** — includes new section U (U0–U6: chat open while buyer-confirmed, both sides rejected on done, history still readable, admin channel unaffected) and N1 (serverVersion 31 / 1.4.26) |
| App + panel harness (`td1426_apptest.js`) | **275 passed, 0 failed** — includes new A41–A46 static checks and D13–D15 behavioral tests (single confirm, no green pill + centered timer, chat lock both sides, Completed pill stays) |
| Built-APK checks (`td1426_apkcheck.sh`) | **121 passed, 0 failed** — includes new checks 113–120 (pill in header, seller name, single confirm, no green pill, chat lock, server rejection, Profile 1.4.26) |
| Version guard (`td1426_version_guard.js`) | **5/5 passed** — native == manifest == JS == server (31 / 1.4.26), root/nested server.js identical; runs as a pre-build step in `build-v31/build.sh` |

Two failures were found and fixed during the build (not shipped): the first APK run showed A1 still expecting versionCode 30 (test updated to 31), and D13b/D13e showed "Buyer confirmed" twice in the DOM because the hidden escrow pill still carried its text — fixed by clearing the pill's text when it is hidden.

## Files changed

- `workspace/trusted-deal-apk/build-v31/assets/index.html` — all 6 scope items + version constants + I18N (373 entries; added "Deal completed — chat is closed." + "channel received. Admin will now release the payment to the seller." + "Your payment will be released within 1 hour."; removed the two old double-confirm keys)
- `workspace/trusted-deal-apk/build-v31/src/com/trusteddeal/app/MainActivity.java` — version 31 / 1.4.26
- `workspace/trusted-deal-apk/build-v31/AndroidManifest.xml` — versionCode 31 / versionName 1.4.26
- `workspace/trusted-deal/server.js` + `workspace/trusted-deal/server/server.js` — version constants only (31 / 1.4.26); no behavior change (dealmessage rejection already existed)
- `workspace/trusted-deal-apk/build-v31/build.sh` — guard + APK name updated
- Tests: `td1426_servertest.js`, `td1426_apptest.js`, `td1426_apkcheck.sh`, `td1426_version_guard.js` (all copied from the td1425 set and updated)

## Not done (parent's steps after this report)

- GitHub push (browser web-UI), Suga live verify, Drive APK upload (set PUBLIC), Drive version.json bump to code 31 / 1.4.26, APK sent in chat. No push / upload / send was done by this build.
