#!/bin/bash
# Trusted Deal v1.4.26 — built-APK checks (local only).
# Recreated 5 Dec 2026 after a /tmp wipe; kept in the workspace so it survives.
export JAVA_HOME=/home/hatch/jdk17
export PATH=$JAVA_HOME/bin:/home/hatch/android-sdk/build-tools/34.0.0:$PATH
APK=~/workspace/trusted-deal-apk/TrustedDeal-v1.4.26-release.apk
OLD=~/workspace/trusted-deal-apk/TrustedDeal-v1.4.25-release.apk
BT=/home/hatch/android-sdk/build-tools/34.0.0
pass=0; fail=0
ck() { if [ "$2" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $1"; fi; }
[ -f "$APK" ] && [ "$(stat -c%s "$APK")" -gt 900000 ]; ck "1 APK exists, >900KB" "$?"
$BT/aapt2 dump badging "$APK" 2>/dev/null | grep -q "name='com.trusteddeal.app'"; ck "2 package com.trusteddeal.app" "$?"
$BT/aapt2 dump badging "$APK" 2>/dev/null | grep -q "versionCode='31'"; ck "3 versionCode 31" "$?"
$BT/aapt2 dump badging "$APK" 2>/dev/null | grep -q "versionName='1.4.26'"; ck "4 versionName 1.4.26" "$?"
$BT/aapt2 dump badging "$APK" 2>/dev/null | grep -q "sdkVersion:'24'"; ck "5 minSdk 24" "$?"
$BT/aapt2 dump badging "$APK" 2>/dev/null | grep -q "targetSdkVersion:'34'"; ck "6 targetSdk 34" "$?"
$BT/aapt2 dump badging "$APK" 2>/dev/null | grep -q "application-label:'Trusted Deal'"; ck "7 label Trusted Deal" "$?"
$BT/apksigner verify "$APK" >/dev/null 2>&1; ck "8 apksigner verify passes" "$?"
[ "$($BT/apksigner verify --print-certs "$APK" 2>/dev/null | grep 'SHA-256' | awk '{print $NF}')" = "$($BT/apksigner verify --print-certs "$OLD" 2>/dev/null | grep 'SHA-256' | awk '{print $NF}')" ]; ck "9 same signer as v1.4.25 (OLD APK)" "$?"
$BT/apksigner verify --print-certs "$APK" 2>/dev/null | grep -q "CN=Rozgar Pakistan"; ck "10 signer DN Rozgar Pakistan" "$?"
$BT/zipalign -c 4 "$APK" >/dev/null 2>&1; ck "11 zipalign verification passes" "$?"
[ -f "${APK}.idsig" ]; ck "12 .idsig (v4 signing) exists" "$?"
unzip -l "$APK" | grep -q "assets/index.html"; ck "13 assets/index.html in APK" "$?"
unzip -l "$APK" | grep -q "assets/offline.html"; ck "14 assets/offline.html in APK" "$?"
unzip -l "$APK" | grep -q "classes.dex"; ck "15 classes.dex in APK" "$?"
mkdir -p /tmp/td1426-apk && cd /tmp/td1426-apk && unzip -o -q "$APK" assets/index.html
grep -q "CURRENT_VERSION_CODE = 31" assets/index.html; ck "16 APK index.html versionCode 31" "$?"
grep -q "CURRENT_VERSION_NAME = '1.4.26'" assets/index.html; ck "17 APK index.html versionName 1.4.26" "$?"
[ "$(grep -c 'data-lang-btn' assets/index.html)" -ge 7 ]; ck "18 lang pills present on all 7 screens (>=7)" "$?"
grep -q "screen-editprofile" assets/index.html && grep -q "screen-changepassword" assets/index.html && grep -q "screen-forgotpassword" assets/index.html && grep -q "screen-helpsupport" assets/index.html; ck "19 all 4 new screens in APK" "$?"
! grep -q 'id="check-update-btn"' assets/index.html; ck "20 no Check for Update button in APK" "$?"
! grep -q 'id="help-btn"' assets/index.html && ! grep -q 'id="admin-chat-btn"' assets/index.html; ck "21 no Help/Admin-Chat buttons in APK" "$?"
! grep -qi "15-min\|15 minute" assets/index.html; ck "22 no 15-min text in APK" "$?"
grep -q '"Home": "ہوم"' assets/index.html && grep -q '"Chat": "چیٹ"' assets/index.html; ck "23 Home/Chat Urdu keys in APK" "$?"
grep -q "chat-confirm-btn" assets/index.html && grep -q "chat-cancel-btn" assets/index.html && grep -q "chat-return-btn" assets/index.html; ck "24 Confirm/Cancel/Return buttons in APK" "$?"
grep -q "/api/sellerreturn" assets/index.html && grep -q "/api/markdone" assets/index.html && grep -q "/api/canceldeal" assets/index.html; ck "25 sellerreturn/markdone/canceldeal endpoints in APK" "$?"
grep -q "/api/adminrelease" ~/workspace/trusted-deal/admin.html && grep -q "/api/adminrefund" ~/workspace/trusted-deal/admin.html; ck "25b adminrelease/adminrefund endpoints in panel" "$?"
grep -q "buyer-confirmed" assets/index.html && grep -q "cancel-requested" assets/index.html && grep -q "channel-returned" assets/index.html; ck "26 new deal statuses in APK" "$?"
! grep -qi "categor" assets/index.html; ck "27 NO categories in APK" "$?"
grep -q "Release to seller" ~/workspace/trusted-deal/admin.html; ck "28 Release to seller button in panel" "$?"
grep -q "Channel taken back" assets/index.html; ck "29 Channel taken back text in APK (v1.4.25 English)" "$?"
! grep -q 'id="check-update-btn"' assets/index.html; ck "30 no Check for Update button in APK (recheck)" "$?"
grep -q "Buyer confirmed" assets/index.html && grep -q "Cancel requested" assets/index.html; ck "31 new status labels in APK" "$?"
grep -q 'id="cd-cur-rs"' assets/index.html && grep -q 'id="cd-cur-usd"' assets/index.html && grep -q 'id="cd-methods"' assets/index.html && grep -q 'id="cd-pay-fields"' assets/index.html; ck "32 currency toggle + method + pay fields in APK" "$?"
grep -q 'value="Binance USDT"' assets/index.html && ! grep -q 'value="Payoneer"' assets/index.html && ! grep -q 'value="Perfect Money"' assets/index.html; ck "33 four methods only, Binance USDT label in APK" "$?"
! grep -qi "payoneer\|perfect money\|paypal" assets/index.html; ck "34 no banned method names in APK" "$?"
grep -q "filterPayMethods" assets/index.html && grep -q "chat-seller-wait" assets/index.html && grep -q "Send your item to the buyer in the chat (WhatsApp, Messenger or Instagram)" assets/index.html; ck "35 buyer method filter + seller waiting (ENGLISH) in APK" "$?"
grep -q "function buildSellerPayoutBox" ~/workspace/trusted-deal/admin.html && grep -q "payout-box" ~/workspace/trusted-deal/admin.html && grep -q "copy-btn" ~/workspace/trusted-deal/admin.html; ck "36 release payout box (structured, Copy buttons) in panel" "$?"
grep -q "Binance USDT" ~/workspace/trusted-deal/server/server.js && ! grep -qi "payoneer\|perfect money\|paypal" ~/workspace/trusted-deal/server/server.js; ck "37 server: four methods only, no banned names" "$?"
grep -q "allowedBuyerMethods" ~/workspace/trusted-deal/server/server.js && grep -q "validatePayDetails" ~/workspace/trusted-deal/server/server.js; ck "38 server: method filter + pay-details validation" "$?"
! grep -qi "categor" ~/workspace/trusted-deal/server/server.js && ! grep -qi "categor" ~/workspace/trusted-deal/admin.html; ck "39 no categories in server or panel" "$?"

# --- v1.4.17 additions (kept) ---
grep -q "cl-pill-completed { background: #dcf5e3; color: #067647; }" assets/index.html; ck "40 Completed pill GREEN in APK (#dcf5e3/#067647)" "$?"
grep -q "vd = vd.slice().sort(function (a, b)" assets/index.html; ck "41 chat-list sort: completed deals go to bottom" "$?"
grep -q "status === 'completed'" assets/index.html; ck "42 sort keys on completed status" "$?"
! grep -q 'id="problemsBox"' ~/workspace/trusted-deal/admin.html && ! grep -q "Problem hai" ~/workspace/trusted-deal/admin.html; ck "43 no red problem system in panel (no problemsBox / Problem hai)" "$?"
grep -q 'id="view-support"' ~/workspace/trusted-deal/admin.html && grep -q 'id="reportsList"' ~/workspace/trusted-deal/admin.html && ! grep -q 'id="helpSupportRow"' ~/workspace/trusted-deal/admin.html; ck "44 Help Support view + Reports list kept, NO Help Support row in Chats" "$?"
grep -q "approval-row" ~/workspace/trusted-deal/admin.html && grep -q 'id="approvalDetailBox"' ~/workspace/trusted-deal/admin.html && grep -q "function openApprovalDetail" ~/workspace/trusted-deal/admin.html; ck "45 Approval two-level: rows + detail card in panel" "$?"
grep -q "a-mobile" ~/workspace/trusted-deal/admin.html && grep -q "approvalRowMobile" ~/workspace/trusted-deal/admin.html; ck "46 approval rows show mobile below the name" "$?"
! grep -q "Reports (2)" ~/workspace/trusted-deal/admin.html; ck "47 NO Reports section in Approval (demo section not built)" "$?"
grep -q "Total deals done" ~/workspace/trusted-deal/admin.html && grep -q "dealStatusClass" ~/workspace/trusted-deal/admin.html && grep -q "st-done" ~/workspace/trusted-deal/admin.html; ck "48 Deals 3-cell summary + green Completed class in panel" "$?"
grep -q "user-card" ~/workspace/trusted-deal/admin.html && grep -q "doBlockUser" ~/workspace/trusted-deal/admin.html; ck "49 Users cards with Chat + Block in panel" "$?"
grep -q 'id="wipeDemosBtn"' ~/workspace/trusted-deal/admin.html && grep -q "/api/adminwipedemos" ~/workspace/trusted-deal/admin.html; ck "50 wipe button + endpoint in panel" "$?"
grep -q "'POST /api/adminwipedemos'" ~/workspace/trusted-deal/server/server.js && grep -q "SERVER_APP_VERSION_CODE = 31" ~/workspace/trusted-deal/server/server.js; ck "51 server: adminwipedemos endpoint + version 31" "$?"
grep -q "mobile: p.mobile" ~/workspace/trusted-deal/server/server.js; ck "52 server: adminUser returns mobile (owner-only)" "$?"
cmp -s ~/workspace/trusted-deal/server/server.js ~/workspace/trusted-deal/server.js; ck "53 root server.js identical to server/server.js" "$?"
grep -q "body.inner-open" ~/workspace/trusted-deal/admin.html && grep -q 'inner-open", name !== "main"' ~/workspace/trusted-deal/admin.html; ck "54 inner screens are full screens (inner-open)" "$?"

# --- v1.4.19 additions ---
! grep -q "buyerConfirmedList" ~/workspace/trusted-deal/admin.html && ! grep -q "cancelRequestsList" ~/workspace/trusted-deal/admin.html && ! grep -q "renderBuyerConfirmed" ~/workspace/trusted-deal/admin.html && ! grep -q "renderCancelRequests" ~/workspace/trusted-deal/admin.html; ck "55 Approval v2: release + cancel sections GONE from panel (no buyerConfirmedList/cancelRequestsList)" "$?"
grep -q "function renderApprovalDetail" ~/workspace/trusted-deal/admin.html && grep -q "function buildReleaseCard" ~/workspace/trusted-deal/admin.html && grep -q "function buildCancelCard" ~/workspace/trusted-deal/admin.html && grep -q "function buildOutcomeCard" ~/workspace/trusted-deal/admin.html; ck "56 Approval v2: detail dispatch (renderApprovalDetail + release/cancel/outcome cards) in panel" "$?"
grep -q "function approvalRowPill" ~/workspace/trusted-deal/admin.html && grep -q "Ready to release" ~/workspace/trusted-deal/admin.html && grep -q "Refund ready" ~/workspace/trusted-deal/admin.html && grep -q "a-pill" ~/workspace/trusted-deal/admin.html; ck "57 Approval v2: action-row pills (Ready to release / Refund ready) in panel" "$?"
grep -q "Waiting for buyer confirmation" ~/workspace/trusted-deal/admin.html && grep -q "btn-release-big" ~/workspace/trusted-deal/admin.html && grep -q "btn-refund-big" ~/workspace/trusted-deal/admin.html; ck "58 Release gated on buyer Confirm + Refund button inside detail (panel)" "$?"
grep -q 'id="rejectModal"' ~/workspace/trusted-deal/admin.html && grep -q "Payment mujhe receive nahi hua" ~/workspace/trusted-deal/admin.html && grep -q "Sender name/number match nahi karta" ~/workspace/trusted-deal/admin.html; ck "59 Reject modal with 3 reasons in panel" "$?"
grep -q "function refreshProfile" assets/index.html && grep -q "/api/whoami" assets/index.html; ck "60 pull-to-refresh: refreshProfile fetches /api/whoami in APK" "$?"
grep -q "screen-deals" assets/index.html && grep -q "syncServerDeals()" assets/index.html && grep -q "refreshProfile()" assets/index.html && grep -q "screen-chat'" assets/index.html; ck "61 pull-to-refresh routes Deals/Home/Profile/Chat in APK" "$?"
! grep -qi "Pull down to refresh" assets/index.html; ck "62 pull stays SILENT (no Pull down to refresh text) in APK" "$?"
grep -q "chat-card-main .cl-pill" assets/index.html && grep -q "max-width: 100%" assets/index.html; ck "63 My Chats pill fix: pill inside card main, max-width 100% in APK" "$?"
grep -q "function clearCreateSuccess" assets/index.html && grep -q "function setJoinFindBtn" assets/index.html; ck "64 stale-ID clear + join-button hide/show in APK" "$?"
grep -q "SERVER_APP_VERSION_CODE = 31" ~/workspace/trusted-deal/server/server.js; ck "65 server version 31" "$?"
# --- v1.4.19 additions ---
! grep -q 'id="chat-admin-btn"' assets/index.html && ! grep -q "getElementById('chat-admin-btn')" assets/index.html; ck "66 no Chat with Admin button in deal chat (APK)" "$?"
grep -q "function openAdminChat" assets/index.html && grep -q "getElementById('hs-admin-card')" assets/index.html; ck "67 openAdminChat KEPT + wired to Help & Support card (APK)" "$?"
grep -q '<h2>Inbox — Chats</h2>' ~/workspace/trusted-deal/admin.html && ! grep -q 'id="helpSupportRow"' ~/workspace/trusted-deal/admin.html && ! grep -q 'id="inboxSupportRow"' ~/workspace/trusted-deal/admin.html; ck "68 panel Chats header is Inbox — Chats, NO Help Support row/title" "$?"
grep -q "function renderInboxSections" ~/workspace/trusted-deal/admin.html && grep -q "function openDisputeChat" ~/workspace/trusted-deal/admin.html && grep -q "function openSellerChat" ~/workspace/trusted-deal/admin.html; ck "69 panel: two-section inbox + separate dispute + seller-chat screens" "$?"
! grep -q 'id="disputeSellerInput"' ~/workspace/trusted-deal/admin.html && ! grep -q 'id="disputeSellerSendBtn"' ~/workspace/trusted-deal/admin.html && ! grep -q 'postJson("/api/adminsellermessage"' ~/workspace/trusted-deal/admin.html; ck "70 NO Send to seller box/button/path in dispute screen (panel)" "$?"
grep -q "unread-badge" ~/workspace/trusted-deal/admin.html && grep -q "new-chat-pill" ~/workspace/trusted-deal/admin.html && grep -q "st-disputed" ~/workspace/trusted-deal/admin.html; ck "71 unread badge + New Chat pill + Dispute pill in panel" "$?"
grep -q "dealCode: d ? (d.dealCode || ensureDealCode(d).dealCode) : null" ~/workspace/trusted-deal/server/server.js && grep -q "dealCode" ~/workspace/trusted-deal/admin.html; ck "72 TD code in dispute payloads + shown in panel" "$?"
grep -q "function canCancelDeal" assets/index.html && grep -q "dealHasBuyer" assets/index.html && grep -q "Buyer join ke baad seller deal cancel nahi kar sakta" ~/workspace/trusted-deal/server/server.js; ck "73 seller-cancel rule: app gating + server rejection" "$?"
grep -q "SERVER_APP_VERSION_CODE = 31" ~/workspace/trusted-deal/server/server.js; ck "74 server version 31" "$?"
# --- v1.4.22 additions ---
grep -q 'id="boxSupport"' ~/workspace/trusted-deal/admin.html && grep -q 'id="boxDisputes"' ~/workspace/trusted-deal/admin.html && grep -q 'id="badgeApproval"' ~/workspace/trusted-deal/admin.html && grep -q 'id="badgeSupport"' ~/workspace/trusted-deal/admin.html && grep -q 'id="badgeDisputes"' ~/workspace/trusted-deal/admin.html; ck "75 panel: 6th-box ids + 3 badge spans (Approval / Help & Support / Disputes)" "$?"
python3 -c "p=open('/home/hatch/workspace/trusted-deal/admin.html').read(); assert p.index('id=\"boxDeals\"') < p.index('id=\"boxChats\"') < p.index('id=\"boxSupport\"') < p.index('id=\"boxDisputes\"')"; ck "76 panel: box order is Users, Approval, Deals, Chats, Help & Support, Disputes" "$?"
grep -q 'id="view-disputes"' ~/workspace/trusted-deal/admin.html && grep -q "function renderDisputesList" ~/workspace/trusted-deal/admin.html && grep -q "chat-opt" ~/workspace/trusted-deal/admin.html && grep -q 'openDisputeChat(x, "disputes")' ~/workspace/trusted-deal/admin.html; ck "77 panel: Disputes list screen reuses the dispute chat (Chat option per row)" "$?"
grep -q 'data-back="main" aria-label="Back">←</button><h2>Help &amp; Support</h2>' ~/workspace/trusted-deal/admin.html && grep -q 'showView("support")' ~/workspace/trusted-deal/admin.html; ck "78 panel: Help & Support box opens view-support (header Help & Support, back to main)" "$?"
grep -q "function setBoxBadge" ~/workspace/trusted-deal/admin.html && grep -q "function updateMainBadges" ~/workspace/trusted-deal/admin.html && grep -q "n > 0" ~/workspace/trusted-deal/admin.html; ck "79 panel: badges via setBoxBadge/updateMainBadges, shown only when count > 0" "$?"
grep -q 'data-back", fromView' ~/workspace/trusted-deal/admin.html && grep -q 'openDisputeChat(x, "chats")' ~/workspace/trusted-deal/admin.html; ck "80 panel: dispute chat back returns to its opener (disputes list or chats)" "$?"
grep -q 'id="chat-party-box"' assets/index.html && grep -q "chat-party-buyer" assets/index.html && grep -q "chat-party-seller" assets/index.html && grep -q "You are the Buyer" assets/index.html && grep -q "You are the Seller" assets/index.html; ck "81 APK: deal-chat party box (buyer purple SELLER / seller blue BUYER) + you-lines" "$?"
grep -q "SERVER_APP_VERSION_NAME = '1.4.26'" ~/workspace/trusted-deal/server/server.js && cmp -s ~/workspace/trusted-deal/server/server.js ~/workspace/trusted-deal/server.js; ck "82 server version NAME 1.4.26 + root/nested server.js identical" "$?"
# --- v1.4.22 additions ---
grep -q "flex-direction: column" assets/index.html && grep -q ".update-banner { display: none; position: fixed; inset: 0; z-index: 9999; background: rgba(20, 8, 40, 0.55); flex-direction: column; align-items: center; justify-content: center" assets/index.html; ck "83 update popup CENTRED: .update-banner is flex column + align/justify center in APK" "$?"
python3 -c "h=open('assets/index.html').read(); b=h.index('id=\"update-banner\"'); c=h.index('class=\"update-card\"', b); n=h.index('class=\"ub-outside-note\"', b); assert 0 < c < n"; ck "84 update popup markup: card BEFORE the outside note (note BELOW card, never beside it) in APK" "$?"
! grep -q 'update-later' assets/index.html && grep -q 'id="update-now-btn"' assets/index.html; ck "85 update popup: Update Now only, NO Later button in APK" "$?"
# --- v1.4.22 additions ---
node ~/workspace/trusted-deal-apk/td1426_version_guard.js >/dev/null 2>&1; ck "86 VERSION GUARD passes: native == manifest == JS == server (31 / 1.4.26), root server.js identical" "$?"
grep -q 'id="update-banner-status"' assets/index.html && grep -q 'class="ub-status"' assets/index.html; ck "87 Update Now feedback: in-banner status element under the button in APK" "$?"
grep -q "btn.textContent = t('Downloading…')" assets/index.html && grep -q '\.ub-update:disabled' assets/index.html && grep -q 'function resetUpdateBtn()' assets/index.html; ck "88 Update Now feedback: tap flips button to Downloading… + disabled, resetUpdateBtn restores it in APK" "$?"
grep -q "var bs = document.getElementById('update-banner-status')" assets/index.html && grep -q "if (bs) bs.textContent = text" assets/index.html; ck "89 Update Now feedback: setUpdateStatus mirrors the status INTO the banner card (visible above the overlay) in APK" "$?"
# --- v1.4.24 additions: owner payment details on the Pay screen ---
! grep -q '<h3 class="section-title">Payment Sent From</h3>' assets/index.html && ! grep -q 'id="jp-sender-name"' assets/index.html && ! grep -q 'id="jp-sender-account"' assets/index.html && ! grep -q 'function prefillPaymentSender' assets/index.html; ck "90 NO Payment Sent From section in APK (no heading, no sender name/account inputs, no prefill)" "$?"
grep -q 'id="jp-owner-box"' assets/index.html && grep -q 'id="jp-owner-note"' assets/index.html && grep -q 'function fetchOwnerPayDetails' assets/index.html && grep -q 'function renderOwnerBox' assets/index.html && grep -q '/api/ownerpaymentdetails' assets/index.html; ck "91 owner box present in APK (jp-owner-box/note, fetch + render from server endpoint)" "$?"
! grep -q '03100906375' assets/index.html && ! grep -q 'TRdKrKr86mszpieGmWvwogHrLwE5CQ11sR' assets/index.html; ck "92 owner number + TRC20 NOT hardcoded in APK index.html (server-served only)" "$?"
grep -q "if (method !== 'Binance USDT') { payload.senderAccount = sender.account" assets/index.html && grep -q 'function selectedPayMethod' assets/index.html; ck "93 payDeal: senderAccount auto-sent ONLY for non-Binance (Binance sends none)" "$?"
grep -q "'GET /api/ownerpaymentdetails'" ~/workspace/trusted-deal/server/server.js && grep -q 'const OWNER_PAYMENT_DETAILS' ~/workspace/trusted-deal/server/server.js && grep -q "method !== 'Binance USDT' && !senderAcc" ~/workspace/trusted-deal/server/server.js; ck "94 server: ownerpaymentdetails endpoint + OWNER_PAYMENT_DETAILS constant + Binance senderAccount exemption" "$?"
grep -q 'Easypaisa Account' assets/index.html && grep -q 'JazzCash Account' assets/index.html && grep -q 'Only send payment from the account your Trusted Deal app is registered with' assets/index.html && grep -q 'TRC20 Address' assets/index.html; ck "95 owner labels (Easypaisa/JazzCash Account) + same-name note + TRC20 row in APK" "$?"
grep -q 'class="owner-box' assets/index.html && grep -q 'class="owner-copy"' assets/index.html && grep -q 'Demo values — for testing only' assets/index.html; ck "96 owner box CSS + Copy buttons + DEMO tag in APK" "$?"
# --- v1.4.24 additions: NO Copy button on Name rows (user correction 6 Dec ~11:37 PKT) ---
grep -q "t('Name'), d.name, false" assets/index.html && grep -q "t('Bank Name'), b.bankName, false" assets/index.html && grep -q "t('Account Holder'), b.holderName, false" assets/index.html; ck "97 NO Copy on Name rows: Name / Bank Name / Account Holder pushed with copy=false" "$?"
grep -q "d.number, true" assets/index.html && grep -q "b.accountNumber, true" assets/index.html && grep -q "b.iban, true" assets/index.html && grep -q "bn.trc20, true" assets/index.html; ck "98 Copy stays on payable values: number / Account Number / IBAN / TRC20 pushed with copy=true" "$?"
grep -q "(r\[2\] ? '<button" assets/index.html; ck "99 row renderer gates the Copy button on the copy flag (r[2])" "$?"
# --- v1.4.25 additions: approval stays + payout box + * stars + timer + English + pill + PTR chat ---
grep -q "admin-approved" ~/workspace/trusted-deal/admin.html && grep -q "Approved — Waiting for Release" ~/workspace/trusted-deal/admin.html && grep -q "a-pill-admin-approved" ~/workspace/trusted-deal/admin.html; ck "100 panel: approval stays after approve (admin-approved status + pill)" "$?"
grep -q '"avatar a-avatar"' ~/workspace/trusted-deal/admin.html && grep -q "a-email" ~/workspace/trusted-deal/admin.html && grep -q "a-deal" ~/workspace/trusted-deal/admin.html; ck "101 panel: approval rows are profile boxes (avatar + email + deal line)" "$?"
grep -q "function buildSellerPayoutBox" ~/workspace/trusted-deal/admin.html && grep -q "Seller ko payment bhejein" ~/workspace/trusted-deal/admin.html && grep -q "function copyPanelText" ~/workspace/trusted-deal/admin.html; ck "102 panel: structured payout box with Copy (buildSellerPayoutBox)" "$?"
grep -q "payout-big" ~/workspace/trusted-deal/admin.html && grep -q "TRC20" ~/workspace/trusted-deal/admin.html && grep -q "copyBtnFor(value)" ~/workspace/trusted-deal/admin.html; ck "103 panel: Binance box big Binance USDT + big TRC20 own line, Copy copies the address value only" "$?"
grep -q "'admin-approved', 'buyer-confirmed'" ~/workspace/trusted-deal/server/server.js; ck "104 server: counts.approvals includes admin-approved" "$?"
grep -q "req-star" assets/index.html && grep -q "Account number (optional)', false" assets/index.html && grep -q "Name on the Binance account (optional)', false" assets/index.html; ck "105 app: Create Deal * stars + Bank account / Binance name optional" "$?"
grep -q "if (!pd.holderName || !pd.bankName || !pd.iban)" assets/index.html && grep -q "if (!pd.usdtAddress)" assets/index.html; ck "106 app: relaxed payout validation (Bank holder+bank+IBAN, Binance TRC20 only)" "$?"
grep -q "data-release-deadline" ~/workspace/trusted-deal/admin.html && grep -q "Release time over — release pending" ~/workspace/trusted-deal/admin.html && grep -q "function sellerReleaseWaitText" assets/index.html; ck "107 1h release timer: panel deadline + expired text + seller countdown in app" "$?"
grep -q "Send your item to the buyer in the chat (WhatsApp, Messenger or Instagram)" assets/index.html && ! grep -q "Channel/item buyer ko chat mein de dein" assets/index.html; ck "108 app: seller waiting message in ENGLISH (ITEM, any chat)" "$?"
[ "$(grep -c 'data-lang-btn' assets/index.html)" -ge 7 ]; ck "109 language pill present on all 7 screens (>=7 occurrences)" "$?"
grep -q "|| _id === 'screen-chat'" assets/index.html; ck "110 pull-to-refresh includes the Deal Chat (screen-chat in refreshAll)" "$?"
python3 -c "
import json, re
h = open('assets/index.html').read()
m = re.search(r'var I18N = (\{.*\});', h)
d = json.loads(m.group(1))
markers = 'karein|karega|karegi|hoga|hogi|hai|hain|nahi|nahin|aur|mein|se|ko|ka|ki|ke|apna|apni|aap|aapko|bhejein|bhej|dein|lein|liye|gaya|gayi|raha|rahe|rahi|karo|dabayein|dabaye|chahiye|zaroori|pehle|phir|jab|tab|yeh|ye|wo|woh|kya|kaise|kab|kahan|masla|waqt|ghanta|ghante|band|khula|batao|samajh|theek|galat|acha|bura|bohat|bahut|ziyada|kam|sab|kuch|koi|bhi|abhi|kabhi|hamesha|sirf|toh'
rx = re.compile(r'\b(' + markers + r')\b', re.I)
bad = [k for k in d if rx.search(k)]
assert len(d) >= 370 and not bad, (len(d), bad)
"; ck "111 English-mode audit: I18N map parses, 370+ entries, no Roman-Urdu keys" "$?"
grep -q "function validatePayDetails" ~/workspace/trusted-deal/server/server.js && grep -q "if (!need('holderName') || !need('bankName') || !need('iban'))" ~/workspace/trusted-deal/server/server.js && grep -q "if (!need('usdtAddress'))" ~/workspace/trusted-deal/server/server.js; ck "112 server: validatePayDetails relaxed (Bank w/o account no., Binance w/o holder name)" "$?"
# --- v1.4.26 additions: pill into header + smaller seller name + single confirm + no green pill + chat lock ---
grep -q '<div class="app-head"><h2 data-i18n="Trusted Deal">Trusted Deal</h2><button type="button" class="lang-pill" data-lang-btn' assets/index.html && grep -q '<div class="chatlist-head"><h2>My Chats</h2><button type="button" class="lang-pill" data-lang-btn' assets/index.html && grep -q '</span><button type="button" class="lang-pill" data-lang-btn' assets/index.html && grep -q '<h2>My Deals</h2><button type="button" class="lang-pill" data-lang-btn' assets/index.html && grep -q '<h2>Profile</h2><button type="button" class="lang-pill" data-lang-btn' assets/index.html; ck "113 pill INTO the header on all 5 screens (Home app-head, My Chats, Deal Chat topbar, My Deals, Profile)" "$?"
[ "$(grep -c '<div class="lang-row">' assets/index.html)" = "2" ]; ck "114 only signup+login keep the floating .lang-row (2 left)" "$?"
grep -q ".chat-party .cp-name { font-size: 1.1rem" assets/index.html && grep -q ".chat-topname b { display: block; font-size: 1.05rem" assets/index.html && grep -q ".chat-topbar .lang-pill { font-size: .78rem" assets/index.html; ck "115 seller name 1.1rem + header name 1.05rem + smaller topbar pill .78rem" "$?"
! grep -q "Buyer confirmed — Admin will release the payment') + '</b>'" assets/index.html && grep -q "channel received. Admin will now release the payment to the seller." assets/index.html; ck "116 grey box single confirm (old double-confirm construction gone)" "$?"
grep -q "var hidePill = d.status === 'buyer-confirmed';" assets/index.html && grep -q "pill.textContent = '';" assets/index.html && grep -q ".esc-foot-center { justify-content: center; }" assets/index.html && grep -q 'id="chat-esc-foot"' assets/index.html; ck "117 Escrow card: buyer-confirmed hides the green pill (+ clears its text) + timer centered alone" "$?"
grep -q 'id="chat-closed-note"' assets/index.html && grep -q ".chat-closed { margin-top: 16px;" assets/index.html && grep -q "var chatLocked = d.status === 'completed';" assets/index.html && grep -q "Deal completed — chat is closed." assets/index.html; ck "118 chat lock: closed notice + input row hidden on completed only" "$?"
grep -q "'POST /api/dealmessage'" ~/workspace/trusted-deal/server/server.js && grep -q "Deal khatam ho gayi — message nahi bhej sakte." ~/workspace/trusted-deal/server/server.js; ck "119 server rejects messages on done/cancelled/expired/refunded deals" "$?"
grep -q 'id="profile-version">1.4.26<' assets/index.html; ck "120 Profile screen shows version 1.4.26" "$?"
echo "==== APK CHECKS: $pass passed, $fail failed ===="
[ "$fail" = "0" ]
