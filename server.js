// Trusted Deal — ONLINE server (deploy-ready, zero dependencies, Node >= 18)
// Escrow for buying/selling YouTube channels (later: TikTok/Instagram/Facebook).
// Adapted from Rozgar Pakistan's proven online-server/server.js pattern:
//  - one shared JSON file (data/db.json), token sessions, SHA-256 salted
//    password hashes, public profiles strip all secrets (pubProfile)
//  - OTP by email via Brevo HTTPS API (free hosts block SMTP ports)
//  - Owner actions guarded by OWNER_PIN (Mister Ibrahim, never in chat/code)
// Data model + deal flow + disclaimers: see ../server-design.md
// This server records deals and holds their STATE. It does NOT move real
// money: Phase 1 payment is manual — buyer pays Mister Ibrahim, he confirms
// receipt (confirmpayment), and on buyer Done he sends the money to the
// seller manually. No payment gateway is assumed anywhere here.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const ALLOW_TEST_OTP = process.env.ALLOW_TEST_OTP === '1';
const OTP_MINUTES = 10; // code valid 10 min; the 60-sec resend TIMER is client-side
const OTP_RESEND_SECONDS = 60; // server also refuses a resend inside 60 sec
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const DEAL_CODE_EXPIRY_MS = 1 * 60 * 60 * 1000; // v1.4.14: code 1 HOUR (user order 5 Dec ~17:44 PKT — the old longer wait was too long in a deal)
const APPROVAL_WINDOW_MS = 60 * 60 * 1000; // v1.4.13: 1 HOUR (user order 5 Dec ~17:15 PKT) — Admin has 1 hour to approve after buyer submits; early approve still starts the deal at once.
const PAYMENT_WINDOW_MS = 60 * 60 * 1000; // LOCKED 5 Dec 2026 (v1.4.9, buyer-timer demo): buyer has 1 HOUR from JOINING to send the payment and press 'I Sent the Payment — Confirm'. Window starts at join (buyerJoinedAt). v1.4.14: after expiry the deal AUTO-CANCELS (expirePaymentWindow) — no re-join refresh. // LOCKED 5 Dec 2026 (v1.4.9): approval window is 1 HOUR (v1.4.13), starting the moment the buyer clicks 'I Sent the Payment'. Approve any time inside it (5 sec / 10 sec / 1 min / 2 min) — deal starts immediately. If it expires unapproved, deal goes back to negotiating; never auto-approve, never auto-release.
const PAYMENT_METHODS = ['Easypaisa', 'JazzCash', 'Binance USDT', 'Bank Transfer']; // FOUR METHODS ONLY (user order, voice, 5 Dec 2026 ~20:30 PKT — SUPERSEDES the earlier list): Binance USDT, Bank, Easypaisa, JazzCash. Nothing else — the two extra methods from the earlier list were removed entirely, and the removed wallet service stays removed. Binance is labelled exactly 'Binance USDT'. // LOCKED 5 Dec 2026 (Mister Ibrahim, voice call; v1.4.14: 1 HOUR): Deal Code / Deal ID expires 1 HOUR after the seller creates the deal — ONLY while the buyer has not yet joined. Once the buyer joins, the code timer is gone; the 1-hour payment timer runs instead.
// v1.4.16 CURRENCY + SELLER PAYMENT METHOD (user Done 5 Dec 2026 ~20:26-20:27 PKT):
// Method drives currency — Binance USDT -> USD; Bank / Easypaisa / JazzCash -> Rs.
// Buyer method filtering (user order 5 Dec 2026 ~20:29 PKT): seller Binance USDT -> buyer sees ONLY Binance USDT;
// seller Rs. method (Bank/Easypaisa/JazzCash) -> buyer sees ALL THREE Rs. options (Rs. side is interchangeable).
const PAY_METHOD_CURRENCY = { 'Easypaisa': 'Rs.', 'JazzCash': 'Rs.', 'Bank Transfer': 'Rs.', 'Binance USDT': 'USD' };
const RS_METHODS = ['Easypaisa', 'JazzCash', 'Bank Transfer'];
function normPayMethod(m) { return m === 'Binance' ? 'Binance USDT' : String(m || ''); } // legacy 'Binance' deals -> 'Binance USDT'
function normCurrency(c) { return c === 'USD' ? 'USD' : 'Rs.'; } // legacy 'PKR' / anything else -> 'Rs.'
function methodCurrency(m) { return PAY_METHOD_CURRENCY[normPayMethod(m)] || null; }
function allowedBuyerMethods(payMethod) { // methods the buyer may use for THIS deal
  const pm = normPayMethod(payMethod);
  if (!pm) return PAYMENT_METHODS.slice(); // legacy deal without a seller method: all four
  if (RS_METHODS.includes(pm)) return RS_METHODS.slice();
  return [pm]; // Binance USDT: only Binance USDT
}
// v1.4.23 OWNER PAYMENT DETAILS (user order, voice, 6 Dec 2026
// ~10:28-10:47 PKT; demo Done 6 Dec ~11:23 PKT): the buyer Pay screen
// shows the OWNER's (Mister Ibrahim's) receiving details for the
// SELECTED method — read-only, Copy button per row, NO edit option.
// Served from the server (GET /api/ownerpaymentdetails) so the owner
// can change them WITHOUT a new APK build; the app never hardcodes
// them. Bank values are DEMO (user has no UBL account yet — testing
// only); real UBL values replace them here when he has the account.
const OWNER_PAYMENT_DETAILS = {
  easypaisa: { label: 'Easypaisa Account', name: 'Muhammad Ibrahim', number: '03100906375' },
  jazzcash: { label: 'JazzCash Account', name: 'Muhammad Ibrahim', number: '03100906375' },
  bank: { label: 'Bank Transfer', bankName: 'UBL', holderName: 'Muhammad Ibrahim', accountNumber: 'DEMO 1234 5678 9012', iban: 'DEMO PK00 UBL 0000 1234 5678 9012', demo: true },
  binance: { label: 'Binance USDT', trc20: 'TRdKrKr86mszpieGmWvwogHrLwE5CQ11sR' },
};
function validatePayDetails(method, pd) { // returns an error string, or null when OK. Required — deal cannot be created without them.
  const m = normPayMethod(method);
  if (!pd || typeof pd !== 'object') return 'Payment details zaroori hain — "Receive payment on" mein apni details bharein.';
  const need = (k) => String(pd[k] || '').trim();
  // v1.4.25 — required * markers (user order, demo Done 6 Dec ~16:09 PKT):
  // Bank needs holderName + bankName + IBAN; account number is OPTIONAL.
  // Binance USDT needs the TRC20 address only; holder name is OPTIONAL.
  if (m === 'Bank Transfer') {
    if (!need('holderName') || !need('bankName') || !need('iban')) return 'Bank details poori bharein — Account holder name, Bank name aur IBAN zaroori hain. Account number optional hai.';
  } else if (m === 'Easypaisa' || m === 'JazzCash') {
    if (!need('holderName') || !need('accountNumber')) return m + ' details poori bharein — Account holder name aur Account / Mobile number zaroori hain.';
  } else if (m === 'Binance USDT') {
    if (!need('usdtAddress')) return 'Binance USDT details poori bharein — Binance USDT (TRC20) address zaroori hai. Holder name optional hai.';
  } else return 'Payment method chunein: Easypaisa, JazzCash, Binance USDT ya Bank Transfer.';
  return null;
}
function cleanPayDetails(method, pd) { // store only the fields for this method, trimmed + length-capped
  const m = normPayMethod(method);
  const t = (k, n) => String((pd && pd[k]) || '').trim().slice(0, n);
  if (m === 'Bank Transfer') return { holderName: t('holderName', 100), bankName: t('bankName', 100), iban: t('iban', 60), accountNumber: t('accountNumber', 60) };
  if (m === 'Easypaisa' || m === 'JazzCash') return { holderName: t('holderName', 100), accountNumber: t('accountNumber', 60) };
  if (m === 'Binance USDT') return { holderName: t('holderName', 100), usdtAddress: t('usdtAddress', 100) };
  return {};
}
const AUTO_RELEASE_AFTER_7_DAYS = process.env.AUTO_RELEASE_AFTER_7_DAYS === '1'; // default OFF — needs Mister Ibrahim's decision
const OWNER_PIN = process.env.OWNER_PIN || '';
// App version the server expects (v1.4.9). The panel flags any account
// whose app reports an older versionCode via /api/mydeals.
const SERVER_APP_VERSION_CODE = 54; /* v1.4.49: matches app versionCode 54 */
const SERVER_APP_VERSION_NAME = '1.4.49';

const DEFAULT_SETTINGS = { appName: 'Trusted Deal', appEmail: '', currency: 'Rs.' };
// Normalises a partial/empty db.json (e.g. the repo's `{}` seed): every missing
// table defaults to its empty shape, so db.users etc. are never undefined.
// A well-formed db.json is returned unchanged (same values, same order).
function loadDb() {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (e) { raw = null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  return {
    users: arr(raw.users),
    listings: arr(raw.listings),
    chats: arr(raw.chats),
    messages: arr(raw.messages),
    deals: arr(raw.deals),
    directChats: arr(raw.directChats),
    directMessages: arr(raw.directMessages),
    dealMessages: arr(raw.dealMessages),
    otps: arr(raw.otps),
    issues: arr(raw.issues),
    supportRequests: arr(raw.supportRequests), // v1.4.15: Help & Support requests (user -> Admin)
    supportMessages: arr(raw.supportMessages), // v1.4.15: Help & Support messages
    sessions: (raw.sessions && typeof raw.sessions === 'object' && !Array.isArray(raw.sessions)) ? raw.sessions : {},
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}) },
  };
}
let db = loadDb();
function saveDb() { fs.mkdirSync(path.dirname(DB_FILE), { recursive: true }); fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => Date.now();
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Token' }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise((res, rej) => { let d = ''; req.on('data', c => { d += c; if (d.length > 25 * 1024 * 1024) req.destroy(); }); req.on('end', () => { try { res(d ? JSON.parse(d) : {}); } catch (e) { res({}); } }); req.on('error', rej); }); }
function auth(req, b) { const t = (b && b.token) || (req && req.headers && req.headers['x-token']); if (!t) return null; const s = db.sessions[t]; if (!s) return null; return db.users.find(p => p.id === s.userId) || null; }
function pubUser(p) { if (!p) return null; const { passwordHash, salt, mobile, ...rest } = p; return rest; }
// Self-profile only: same fields as pubUser PLUS the account owner's own
// mobile. Used ONLY for the caller's own profile (signup / login / whoami).
// Never used for other users (listings seller, chat other-person) — their
// mobile stays hidden.
function pubSelf(p) { if (!p) return null; const { passwordHash, salt, ...rest } = p; return rest; }
// Mobile is shown only to the Owner, never to the other side of a chat.
function pubUserForChat(p) { const u = pubUser(p); return u; }

// ---------- Admin (Owner) panel: OWNER_PIN only, no user token, no secrets ----------
// The admin panel opens from a link only (never in the public APK) and has no
// user account, so these endpoints are guarded by OWNER_PIN alone. They never
// return passwordHash, salt, or mobile numbers.
function ownerOk(b) { return Boolean(OWNER_PIN) && b && b.ownerPin === OWNER_PIN; }
// Blocked users: login already rejects them, but every mutating endpoint
// also refuses a blocked account (in case a session token predates the block).
// ---------- server-side issues feed (v1.4.9, Owner Panel live problems) ----------
// Anything wrong — OTP email failing, approval window expiring, a blocked
// user trying to act, an app reporting a sync failure or an old version —
// lands here so the Owner Panel shows it at the top without a reload.
// Same type + same deal + same message within 1 hour is one issue, not spam.
function recordIssue(type, message, dealCode, source) {
  const t = now();
  const dup = db.issues.find(i => !i.resolved && i.type === type && (i.dealCode || null) === (dealCode || null) && i.message === String(message || '').slice(0, 500) && t - i.createdAt < 3600 * 1000);
  if (dup) return dup;
  const iss = { id: uid(), type, message: String(message || '').slice(0, 500), dealCode: dealCode || null, source: source || 'server', createdAt: t, resolved: 0 };
  db.issues.push(iss); saveDb(); return iss;
}
// ---------- v1.4.15: Help & Support public shapes ----------
// One request per user+topic while it is not resolved; messages are the
// thread. Admin sees the same rows via /api/adminsupportrequests.
function supportRequestPublic(r) {
  const msgs = db.supportMessages.filter(m => m.requestId === r.id);
  const last = msgs.slice(-1)[0] || null;
  return { ...r, messagesCount: msgs.length, lastMessage: last ? { text: last.text, createdAt: last.createdAt, senderId: last.senderId } : null };
}
function supportMessagePublic(r, m) {
  const senderLabel = m.senderId === 'admin' ? 'admin' : 'user';
  const senderName = m.senderId === 'admin' ? 'Admin (Mister Ibrahim)' : ((db.users.find(u => u.id === m.senderId) || {}).fullName || 'You');
  return { ...m, senderLabel, senderName };
}
// One thread per deal: payment report -> admin check -> approve/reject,
// plus buyer/seller/admin deal-chat messages. Direct (Deal ID) deals have
// no chatId, so this table IS their thread; chat-path deals mirror into it.
function dealThreadMessage(d, senderId, text, type) {
  const m = { id: uid(), dealId: d.id, senderId, text, type: type || 'text', createdAt: now() };
  db.dealMessages.push(m); saveDb(); return m;
}
function dealThreadPublic(d, m) {
  let senderLabel = 'user'; let senderName = null;
  if (m.senderId === 'admin') { senderLabel = 'admin'; senderName = 'Admin (Mister Ibrahim)'; }
  else if (m.senderId === 'system') { senderLabel = 'system'; }
  else if (m.senderId === d.sellerId) { senderLabel = 'seller'; senderName = (db.users.find(u => u.id === m.senderId) || {}).fullName || null; }
  else if (m.senderId === d.buyerId) { senderLabel = 'buyer'; senderName = (db.users.find(u => u.id === m.senderId) || {}).fullName || null; }
  return { ...m, senderLabel, senderName };
}
// Blocked users: login already rejects them, but every mutating endpoint
// also refuses a blocked account (in case a session token predates the block).
// The attempt itself is logged as an issue so the panel shows it.
function blockedCheck(me) {
  if (me && me.blocked) {
    recordIssue('blocked-user-action', 'Blocked user ' + (me.fullName || me.email) + ' ne action karne ki koshish ki (deal/message).', null, 'server');
    return { ok: false, error: 'Ye account block hai. Trusted Deal se rabta karein.' };
  }
  return null;
}
// ---------- Payment sender = buyer's OWN account (v1.4.8, LOCKED 5 Dec 2026) ----------
// Payment must come from the buyer's own account (same NAME as the
// buyer on that deal; v1.4.12 name-only — the number can differ). A payment from any other person's account is NOT
// accepted, the deal is NOT started on it, and it must be RETURNED to the
// SAME account it came from. Only an own-account payment makes the deal.
function normNameMatch(s) { return String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function digitsLast10(s) { const d = String(s || '').replace(/\D/g, ''); return d.length > 10 ? d.slice(-10) : d; }
/* v1.4.12 NAME-ONLY matching: sender NAME must match the buyer's sign-up
   NIC name. The account/mobile number CAN differ (0310 Easypaisa vs 0311
   JazzCash) and is compulsory but never compared. */
function senderMatchesBuyer(buyer, sender) {
  if (!buyer || !sender) return false;
  const bn = normNameMatch(buyer.fullName), sn = normNameMatch(sender.name);
  if (!bn || !sn) return false;
  if (bn === sn) return true;
  const bt = bn.split(' '), st = sn.split(' ');
  return bt[0] === st[0] && bt[bt.length - 1] === st[st.length - 1];
}
function adminUser(p) { return { id: p.id, fullName: p.fullName, email: p.email, mobile: p.mobile, emailVerified: p.emailVerified, blocked: p.blocked, createdAt: p.createdAt }; }
// NOTE: adminUser is returned ONLY by OWNER_PIN-gated /api/adminlist — the
// mobile is shown to the Owner in the panel only, never to the other side
// of a chat and never in dealPublic / pubUser.
// CONFIRMED-USERS-ONLY RULE (Mister Ibrahim, 5 Dec 2026): the Admin Panel
// counts/lists ONLY users who signed up AND verified via email OTP. Demo /
// sample names are never shown; an unverified account appears nowhere in
// the panel (not in Chats, Users, Deals-per-person, or the Users count).
function verifiedUsers() { return db.users.filter(u => u.emailVerified); }
// Per-user deal summary for the Admin Panel Deals view.
function dealsByUser() {
  return verifiedUsers().map(u => {
    const mine = db.deals.filter(d => d.buyerId === u.id || d.sellerId === u.id);
    const asBuyer = mine.filter(d => d.buyerId === u.id);
    const asSeller = mine.filter(d => d.sellerId === u.id);
    return { userId: u.id, fullName: u.fullName, email: u.email, blocked: u.blocked,
      totalDeals: mine.length, asBuyer: asBuyer.length, asSeller: asSeller.length,
      totalAmount: mine.reduce((s, d) => s + (d.price || 0), 0),
      done: mine.filter(d => d.status === 'done').length,
      refunded: mine.filter(d => d.status === 'refunded').length,
      disputed: mine.filter(d => d.status === 'disputed').length,
      inProgress: mine.filter(d => ['negotiating', 'pending-approval', 'admin-approved', 'checking-7-day'].includes(d.status)).length };
  });
}
// Direct admin<->user chat message as the panel/app sees it.
function directMessagePublic(m) {
  const u = db.users.find(x => x.id === m.userId);
  return { ...m, senderLabel: m.senderId === 'admin' ? 'admin' : 'user',
    senderName: m.senderId === 'admin' ? 'Admin (Mister Ibrahim)' : (u ? u.fullName : null) };
}
function adminDeal(d) {
  expireDealCode(d); expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d);
  const buyer = db.users.find(u => u.id === d.buyerId);
  const seller = db.users.find(u => u.id === d.sellerId);
  return { ...d, ...codeInfo(d),
    /* v1.4.42: the item name the seller typed at Create Deal — always a
       string ('' for deals created before v1.4.42), max 100 chars, so
       the app/panel can render it without a null check. */
    itemName: String(d.itemName || '').slice(0, 100),
    approvalExpiresInMs: (d.status === 'pending-approval' && d.approvalExpiresAt) ? Math.max(0, d.approvalExpiresAt - now()) : null,
    paymentWindowExpiresAt: paymentWindowExpiresAtOf(d),
    paymentExpiresInMs: (d.status === 'negotiating' && d.buyerId) ? Math.max(0, (paymentWindowExpiresAtOf(d) || 0) - now()) : null,
    paymentWindowExpired: isPaymentWindowExpired(d),
    buyer: buyer ? { fullName: buyer.fullName, email: buyer.email } : null,
    /* v1.4.16 fix: the panel used to show "Buyer: [object Object]" —
       adminDeal returned buyer/seller as OBJECTS and the panel's
       pickText() stringified them. The panel now unwraps objects too,
       but the server also sends plain NAME strings (buyerName /
       sellerName) so every renderer gets a string. */
    buyerName: buyer ? buyer.fullName : null,
    seller: seller ? { fullName: seller.fullName, email: seller.email } : null,
    sellerName: seller ? seller.fullName : null };
}
// Dispute-chat message as the app/panel sees it: who sent it (admin /
// buyer / seller / system) without ever exposing a mobile number.
function disputeMessagePublic(m) {
  let senderLabel = 'system';
  let senderName = null;
  if (m.senderId === 'admin') { senderLabel = 'admin'; senderName = 'Admin (Mister Ibrahim)'; }
  else if (m.senderId && m.senderId !== 'system') {
    const c = db.chats.find(x => x.id === m.chatId);
    if (c && m.senderId === c.buyerId) senderLabel = 'buyer';
    else if (c && m.senderId === c.sellerId) senderLabel = 'seller';
    else senderLabel = 'user';
    const u = db.users.find(x => x.id === m.senderId);
    senderName = u ? u.fullName : null;
  }
  return { ...m, senderLabel, senderName };
}

async function sendEmailHttps(to, subject, text) {
  const key = process.env.BREVO_API_KEY;
  if (key) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST',
      headers: { 'api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: { name: 'Trusted Deal', email: db.settings.appEmail || 'trusteddeal.app@gmail.com' }, to: [{ email: to }], subject, textContent: text }) });
    return r.ok;
  }
  if (process.env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Trusted Deal <' + (db.settings.appEmail || 'trusteddeal.app@gmail.com') + '>', to: [to], subject, text }) });
    return r.ok;
  }
  return false;
}

function getDeal(id) { return db.deals.find(d => d.id === id); }
// ---------- deal code expiry (1 hour, locked 5 Dec 2026; v1.4.14) ----------
function newDealCode() { let c; do { c = 'TD-' + (100000 + Math.floor(Math.random() * 900000)); } while (db.deals.some(d => d.dealCode === c)); return c; }
function normalizeDealCode(v) { const t = String(v || '').trim().toUpperCase(); if (!t) return ''; if (/^TD-\d{6}$/.test(t)) return t; if (/^\d{6}$/.test(t)) return 'TD-' + t; return t; }
function codeExpiresAtOf(d) { return d.codeExpiresAt || (d.createdAt + DEAL_CODE_EXPIRY_MS); }
// Deals created before the code system get a code + a 1h window counted
// from their creation time, so old deals behave exactly the same.
function ensureDealCode(d) { if (!d.dealCode) { d.dealCode = newDealCode(); d.codeCreatedAt = d.createdAt; d.codeExpiresAt = codeExpiresAtOf(d); saveDb(); } return d; }
function isCodeExpired(d) { return d.status === 'negotiating' && !d.buyerId && now() >= codeExpiresAtOf(d); }
// Lazy expiry: ONLY 'negotiating' deals (buyer has not paid/reported yet)
// can expire. Paid / approved / checking / disputed / done deals are NEVER
// expired by the code timer.
function expireDealCode(d) {
  if (!d || !isCodeExpired(d)) return false;
  ensureDealCode(d);
  d.status = 'expired'; d.expiredAt = now(); saveDb();
  const l = db.listings.find(x => x.id === d.listingId); if (l && l.status === 'in-deal') { l.status = 'listed'; saveDb(); }
  db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Deal code expire ho gaya (1 ghante) — buyer ne join/payment nahi ki. Seller naya code bana sakta hai, deal dobara banane ki zaroorat nahi.', type: 'system', createdAt: now() }); saveDb();
  return true;
}
// ---------- approval window (1 hour, v1.4.13) ----------
// Lazy expiry: a pending-approval deal whose 1-hour window passed goes
// back to 'negotiating' so the buyer can report again. No auto-approve,
// no auto-release, no money moves.
function expireApproval(d) {
  if (!d || d.status !== 'pending-approval' || !d.approvalExpiresAt) return false;
  if (now() < d.approvalExpiresAt) return false;
  d.status = 'negotiating'; d.paidAt = null; d.approvalExpiresAt = null;
  // v1.4.14: approval timeout gives the buyer a FRESH 1-hour payment window
  // to report again — otherwise the (already over) payment window would
  // auto-cancel the deal at once and a buyer who DID pay could never re-report.
  d.buyerJoinedAt = now(); d.paymentWindowExpiresAt = now() + PAYMENT_WINDOW_MS; saveDb();
  recordIssue('approval-expired', 'Deal ' + (d.dealCode || d.id) + ': approval ka 1 ghante ka time khatam ho gaya — Admin ne approve nahi kiya, deal wapas negotiating par hai. Buyer dobara payment report kar sakta hai.', d.dealCode || null, 'server');
  if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Approval ka 1 ghante ka time khatam ho gaya — Admin ne approve nahi kiya. Buyer dobara payment report kar sakta hai.', type: 'system', createdAt: now() });
  saveDb(); return true;
}
// ---------- payment window auto-cancel (1 hour, v1.4.14; user order 5 Dec ~17:43 PKT) ----------
// Lazy auto-cancel: a joined deal whose buyer has NOT paid inside the 1-hour
// payment window is CANCELLED and ends — no re-join, no refresh, no refund
// (nothing was paid). Only unpaid negotiating deals cancel; a reported
// payment (pending-approval) is governed by the approval window instead.
// The buyer gets a fresh hour only when Admin rejects or the approval
// window expires unapproved (both reset buyerJoinedAt server-side).
function expirePaymentWindow(d) {
  if (!d || d.status !== 'negotiating' || !d.buyerId || !isPaymentWindowExpired(d)) return false;
  d.status = 'cancelled'; d.cancelledAt = now();
  d.cancel = { by: 'system', reason: 'Payment ka 1 ghante ka time khatam ho gaya — buyer ne payment nahi bheji.', refund: 0, at: now() };
  const l = db.listings.find(x => x.id === d.listingId); if (l && l.status === 'in-deal') { l.status = 'listed'; saveDb(); }
  recordIssue('payment-auto-cancelled', 'Deal ' + (d.dealCode || d.id) + ': buyer ne 1 ghante mein payment nahi bheji — deal auto-cancel ho gayi.', d.dealCode || null, 'server');
  if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Payment ka 1 ghante ka time khatam ho gaya — buyer ne payment nahi bheji. Deal auto-cancel ho gayi.', type: 'system', createdAt: now() });
  saveDb(); return true;
}
// ---------- check-timer expiry (v1.4.9) ----------
// An admin-approved deal whose check time (1h-30d, from approval) ends
// with no Confirm and no Dispute becomes 'expired' (status change, not
// just a 'time ended' label). Payment is NOT auto-released.
function expireCheckTimer(d) {
  if (!d || d.status !== 'admin-approved' || !d.checkEndsAt) return false;
  if (now() < d.checkEndsAt) return false;
  d.status = 'expired'; d.expiredAt = now(); d.paymentHeld = false; saveDb();
  // v1.4.41 item 3 (user order 7 Dec ~22:00 PKT — "expired wala msg bhi
  // hatam karo"): NO check-expired issue is recorded any more. The deal
  // still expires, the system message still goes to the deal chat, and
  // the deal still shows as Expired (red) in Deals history.
  if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Deal ka time khatam ho gaya — buyer ne Confirm ya Dispute nahi kiya. Deal expire ho gayi.', type: 'system', createdAt: now() });
  saveDb(); return true;
}
// Buyer payment window (1 hour from join, v1.4.13). v1.4.14: if the
// buyer does not pay inside it, the deal AUTO-CANCELS (expirePaymentWindow
// below) — no re-join refresh any more.
function paymentWindowExpiresAtOf(d) { return d.paymentWindowExpiresAt || (d.buyerJoinedAt ? d.buyerJoinedAt + PAYMENT_WINDOW_MS : null); }
function isPaymentWindowExpired(d) { const e = paymentWindowExpiresAtOf(d); return d.status === 'negotiating' && !!d.buyerId && !!e && now() >= e; }
function codeInfo(d) {
  ensureDealCode(d);
  const exp = codeExpiresAtOf(d);
  return { dealCode: d.dealCode, codeExpiresAt: exp,
    codeExpiresInMs: d.status === 'negotiating' ? Math.max(0, exp - now()) : null,
    codeExpired: d.status === 'expired' || isCodeExpired(d) };
}
function dealPublic(d) {
  return { ...d, ...codeInfo(d),
    /* v1.4.16: currency is always 'Rs.' or 'USD' (legacy 'PKR' -> 'Rs.');
       payMethod is the SELLER-selected method (buyer needs it for the
       method filter). payDetails (seller's account numbers) NEVER go to
       the app — only the Admin Panel (adminDeal) sees them. */
    currency: normCurrency(d.currency),
    /* v1.4.42: the item name the seller typed at Create Deal — always a
       string ('' for deals created before v1.4.42), max 100 chars, so
       the app/panel can render it without a null check. */
    itemName: String(d.itemName || '').slice(0, 100),
    payMethod: normPayMethod(d.payMethod) || null,
    payDetails: undefined,
    disclaimer7Days: '7 din ke baad app zimmedar nahi hoga.',
    disclaimerAfterDone: 'Deal mukammal hone ke baad agar baad mein koi masla aaye, ya seller item wapas le le, to is ka zimmedar app nahi hoga.',
    checkEndsInMs: d.checkEndsAt ? Math.max(0, d.checkEndsAt - now()) : null,
    approvalExpiresInMs: (d.status === 'pending-approval' && d.approvalExpiresAt) ? Math.max(0, d.approvalExpiresAt - now()) : null,
    paymentWindowExpiresAt: paymentWindowExpiresAtOf(d),
    paymentExpiresInMs: (d.status === 'negotiating' && d.buyerId) ? Math.max(0, (paymentWindowExpiresAtOf(d) || 0) - now()) : null,
    paymentWindowExpired: isPaymentWindowExpired(d) };
}
function maybeAutoRelease(d) {
  if (!AUTO_RELEASE_AFTER_7_DAYS) return false;
  if (d.status === 'checking-7-day' && d.checkEndsAt && now() >= d.checkEndsAt) {
    d.status = 'done'; d.doneAt = now(); d.doneBy = 'auto-7-day'; saveDb(); return true;
  }
  return false;
}

// v1.4.14 — the 3 preset reject reasons (exact panel wording). A custom
// reason typed by Admin wins over a preset when both are sent.
const REJECT_REASONS = ['Payment mujhe receive nahi hua', 'Payment screenshot clear nahi hai', 'Sender name/number match nahi karta'];
function resolveRejectReason(b) {
  const custom = String((b && b.customReason) || '').trim().slice(0, 200);
  if (custom) return custom;
  const r = String((b && b.reason) || '').trim().slice(0, 200);
  if (r && REJECT_REASONS.includes(r)) return r;
  if (r) return r;
  return 'Payment mujhe receive nahi hua';
}

// ---------- v1.4.47: email validation for OTP sends (user order 9 Dec ~05:51 PKT) ----------
// Same rules as the app (assets/index.html) — keep the two in sync.
// OTP must NEVER go to a wrong/typo email: Edit Profile had
// muhammadibrahimtoru@gmail.co (final 'm' of .com missing) and the code
// STILL went. Format + near-miss typo check run BEFORE any OTP is stored
// or any email is sent. Errors are machine codes — the app maps them to
// the current language.
const COMMON_EMAIL_DOMAINS = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'live.com', 'msn.com', 'protonmail.com', 'aol.com', 'zoho.com'];
function validEmailFormat(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '')); }
function emailDistance(a, b) { // Damerau-Levenshtein (optimal string alignment): a swap counts as 1, so gamil.com is distance 1 from gmail.com
  const m = a.length, n = b.length;
  const d = [];
  for (let i = 0; i <= m; i++) d[i] = [i];
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1);
      d[i][j] = v;
    }
  }
  return d[m][n];
}
function emailTypoSuggestion(email) { // full corrected email, or null when the domain is fine / not a near-miss of a common provider
  const at = String(email || '').indexOf('@');
  if (at < 1) return null;
  const local = String(email).slice(0, at);
  const domain = String(email).slice(at + 1).toLowerCase();
  if (!domain || domain.indexOf('.') < 0) return null;
  for (const d of COMMON_EMAIL_DOMAINS) {
    if (domain === d) return null;
    if (emailDistance(domain, d) <= 1) return local + '@' + d;
  }
  return null;
}

const routes = {
  'GET /api/health': () => ({ ok: true, service: 'trusted-deal-online', time: new Date().toISOString(),
    users: db.users.length, listings: db.listings.length, chats: db.chats.length, deals: db.deals.length }),

  // v1.4.23: owner receiving details for the buyer Pay screen.
  // Logged-in buyers only; the app fetches this (never hardcodes the
  // values) so the owner can change them without a new APK build.
  'GET /api/ownerpaymentdetails': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    return { ok: true, details: OWNER_PAYMENT_DETAILS };
  },

  // ---------- auth: locked sign-up order — Full Name, Mobile, Email, Code, Password, Confirm Password ----------
  'POST /api/signup': (b) => {
    const name = String(b.fullName || '').trim();
    const mobile = String(b.mobile || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    if (!name || !mobile || !email || !email.includes('@') || !b.password) return { ok: false, error: 'Full Name, Mobile, Email aur Password zaroori hain.' };
    if (b.password !== b.confirmPassword) return { ok: false, error: 'Password aur Confirm Password same nahi hain.' };
    if (db.users.find(p => p.email === email)) return { ok: false, error: 'Already Use', field: 'email' };
    if (db.users.find(p => p.mobile && p.mobile.replace(/\D/g, '') === mobile.replace(/\D/g, ''))) return { ok: false, error: 'Already Use', field: 'mobile' };
    // v1.4.4 SIGN-UP GATE: no account without a verified OTP for this email.
    // The code must have been verified via /api/verifyotpcode and still be
    // within its 10-minute validity. No test-OTP bypass: in test mode no code
    // is ever sent to the app, so verification (and signup) stay blocked.
    const otp = db.otps.find(o => o.email === email);
    if (!otp || !otp.verified || otp.expiresAt < now()) return { ok: false, error: 'Pehle email OTP verify karein.' };
    const salt = uid(); const id = uid();
    const p = { id, fullName: name, mobile, email, passwordHash: sha(salt + b.password), salt,
      emailVerified: 1, blocked: 0, createdAt: now(), lastSeen: 0 };
    db.users.push(p);
    db.otps = db.otps.filter(o => o.email !== email); // OTP used up by this signup
    saveDb();
    const token = uid(); db.sessions[token] = { userId: id, createdAt: now() }; saveDb();
    return { ok: true, token, user: pubSelf(p), note: 'Ab apne email par aaya Code likh kar verify karein.' };
  },
  'POST /api/login': (b) => {
    const c = String(b.email || '').trim().toLowerCase();
    const p = db.users.find(x => x.email === c);
    if (!p || p.passwordHash !== sha(p.salt + (b.password || ''))) return { ok: false, error: 'Email ya password ghalat hai.' };
    if (p.blocked) return { ok: false, error: 'Ye account block hai. Trusted Deal se rabta karein.' };
    const token = uid(); db.sessions[token] = { userId: p.id, createdAt: now() }; saveDb();
    return { ok: true, token, user: pubSelf(p) };
  },
  'GET /api/whoami': (b) => { const me = auth(null, b); return me ? { ok: true, user: pubSelf(me) } : { ok: false, error: 'Not logged in.' }; },

  // ---------- OTP: 6-digit code, valid 10 min; 60-sec resend cooldown ----------
  'POST /api/sendotpcode': async (b) => {
    const email = String(b.email || '').trim().toLowerCase();
    // v1.4.47 — validate BEFORE storing any OTP or sending any email:
    // wrong format or a near-miss typo (gmail.co, gamil.com) gets an error
    // code and NO code is sent. Duplicate-email early check, Sign Up only:
    // purpose 'signup' + already-registered email -> 'Already Use', NO code.
    // Verify / Edit-Profile / Forgot-Password never send the purpose flag,
    // so a logged-in user can still re-verify their own email.
    if (!validEmailFormat(email)) return { ok: false, error: 'invalid_email' };
    const typo = emailTypoSuggestion(email);
    if (typo) return { ok: false, error: 'email_typo', suggestion: typo };
    if (String(b.purpose || '') === 'signup' && db.users.find(p => p.email === email)) return { ok: false, error: 'email_already_used' };
    const prev = db.otps.find(o => o.email === email);
    if (prev && now() - prev.sentAt < OTP_RESEND_SECONDS * 1000) return { ok: false, error: '60 second wait karein — phir dobara bhej sakte hain.' };
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.otps = db.otps.filter(o => o.email !== email);
    db.otps.push({ email, code: sha(code), expiresAt: now() + OTP_MINUTES * 60 * 1000, sentAt: now() }); saveDb();
    const sent = await sendEmailHttps(email, 'Trusted Deal verification code',
      'Aap ka Trusted Deal verification code: ' + code + '\nYe code 10 minute tak valid hai.');
    if (!sent) {
      if (ALLOW_TEST_OTP) { console.log('[TEST OTP] ' + email + ' -> ' + code + ' (sirf local test mode mein log mein; production mein kabhi client ko nahi bheja jata)'); return { ok: true, sent: false, note: 'Email provider set nahi — code server log mein hai (test mode).' }; }
      recordIssue('otp-failed', 'OTP email nahi bheji ja saki: ' + email + ' — email provider (Brevo/Resend) key ya service masla.', null, 'server');
      return { ok: false, error: 'Email bhejne wala provider set nahi hai (Brevo/Resend API key). Owner se kahein ke wo key lagayein.' };
    }
    return { ok: true, sent: true };
  },
  'POST /api/verifyotpcode': (b) => {
    const email = String(b.email || '').trim().toLowerCase();
    const o = db.otps.find(x => x.email === email);
    if (!o || o.expiresAt < now()) return { ok: false, error: 'Code expire ho gaya — dobara bhejein.' };
    if (o.code !== sha(String(b.code || '').trim())) return { ok: false, error: 'Ghalat code — dobara likhein.' };
    // v1.4.4: remember that THIS email passed OTP — /api/signup requires it.
    // (For an existing user this also flips emailVerified, as before.)
    o.verified = true;
    const p = db.users.find(x => x.email === email);
    if (p) { p.emailVerified = 1; }
    saveDb();
    return { ok: true };
  },

  // ---------- v1.4.15: profile edit, change/forgot password, Help & Support ----------
  'POST /api/updateprofile': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const name = String(b.fullName || '').trim();
    const mobile = String(b.mobile || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    if (!name) return { ok: false, error: 'Full Name zaroori hai.' };
    if (!mobile) return { ok: false, error: 'Mobile Number zaroori hai.' };
    if (!email || !email.includes('@')) return { ok: false, error: 'Sahi email likhein.' };
    // v1.4.15: Sender Name = profile name — payment sender matching uses the
    // CURRENT stored name, so name edit is allowed (user-approved form).
    if (db.users.find(p => p.mobile && p.id !== me.id && p.mobile.replace(/\D/g, '') === mobile.replace(/\D/g, ''))) return { ok: false, error: 'Ye Mobile Number pehle se use ho raha hai.', field: 'mobile' };
    if (email !== me.email) {
      if (db.users.find(p => p.email === email)) return { ok: false, error: 'Ye email pehle se use ho raha hai.', field: 'email' };
      // New email must have passed OTP first (verified via /api/verifyotpcode
      // on the NEW email) — email is saved ONLY after Verify.
      const otp = db.otps.find(o => o.email === email);
      if (!otp || !otp.verified || otp.expiresAt < now()) return { ok: false, error: 'Pehle naye email ka OTP verify karein.' };
      db.otps = db.otps.filter(o => o.email !== email);
      me.email = email;
      me.emailVerified = 1;
    }
    me.fullName = name;
    me.mobile = mobile;
    saveDb();
    return { ok: true, user: pubSelf(me) };
  },
  'POST /api/changepassword': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    if (!b.currentPassword || me.passwordHash !== sha(me.salt + String(b.currentPassword))) return { ok: false, error: 'Current Password ghalat hai.' };
    if (!b.newPassword) return { ok: false, error: 'New Password likhein.' };
    if (b.newPassword !== b.confirmPassword) return { ok: false, error: 'New Password aur Confirm Password same nahi hain.' };
    const salt = uid(); me.salt = salt; me.passwordHash = sha(salt + String(b.newPassword)); saveDb();
    return { ok: true };
  },
  'POST /api/forgotpassword': (b) => {
    const email = String(b.email || '').trim().toLowerCase();
    const p = db.users.find(x => x.email === email);
    if (!p) return { ok: false, error: 'Is email par koi account nahi mila.' };
    if (p.blocked) return { ok: false, error: 'Ye account block hai. Trusted Deal se rabta karein.' };
    const otp = db.otps.find(o => o.email === email);
    if (!otp || !otp.verified || otp.expiresAt < now()) return { ok: false, error: 'Pehle email OTP verify karein.' };
    if (!b.newPassword) return { ok: false, error: 'New Password likhein.' };
    if (b.newPassword !== b.confirmPassword) return { ok: false, error: 'New Password aur Confirm Password same nahi hain.' };
    const salt = uid(); p.salt = salt; p.passwordHash = sha(salt + String(b.newPassword));
    db.otps = db.otps.filter(o => o.email !== email); saveDb();
    return { ok: true };
  },

  // ---------- v1.4.15: Help & Support (user -> Admin) ----------
  // v1.4.37 — MANUAL CLOSE (user order 7 Dec ~15:29 PKT, 24h auto-close
  // REJECTED): a CLOSED request never takes another message from either
  // side. User send into a closed request is rejected; the app then
  // re-sends as a fresh topic message, which creates a NEW request.
  'POST /api/supportmessage': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    let r = null;
    if (b.requestId) {
      r = db.supportRequests.find(x => x.id === b.requestId && x.userId === me.id);
      if (!r) return { ok: false, error: 'Request nahi mili.' };
      if (r.status === 'closed') return { ok: false, error: 'This chat is closed.' };
    } else {
      const topic = String(b.topic || 'General').trim().slice(0, 80) || 'General';
      // Same topic ka khula hua request ho to usi mein message jaye — naya
      // request sirf tab jab us topic par koi khula request na ho. A
      // CLOSED request never takes a message: it is excluded here, so a
      // send after a close creates a FRESH request (v1.4.37).
      r = db.supportRequests.find(x => x.userId === me.id && x.topic === topic && x.status !== 'resolved' && x.status !== 'closed');
      if (!r) {
        r = { id: uid(), userId: me.id, topic, status: 'open', closedAt: null, createdAt: now(), updatedAt: now() };
        db.supportRequests.push(r);
      }
    }
    const m = { id: uid(), requestId: r.id, senderId: me.id, text, createdAt: now() };
    db.supportMessages.push(m);
    r.status = 'open'; r.updatedAt = now();
    saveDb();
    return { ok: true, request: supportRequestPublic(r), message: supportMessagePublic(r, m) };
  },
  'GET /api/supportrequests': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const mine = db.supportRequests.filter(x => x.userId === me.id).sort((a, c) => c.updatedAt - a.updatedAt);
    return { ok: true, requests: mine.map(supportRequestPublic) };
  },
  'GET /api/supportmessages': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const r = db.supportRequests.find(x => x.id === q.requestId && x.userId === me.id);
    if (!r) return { ok: false, error: 'Request nahi mili.' };
    return { ok: true, request: supportRequestPublic(r), messages: db.supportMessages.filter(m => m.requestId === r.id).sort((a, c) => a.createdAt - c.createdAt).map(m => supportMessagePublic(r, m)) };
  },
  // ---------- v1.4.15: Help & Support — Admin Panel (OWNER_PIN) ----------
  'POST /api/adminsupportrequests': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const all = db.supportRequests.slice().sort((a, c) => c.updatedAt - a.updatedAt);
    return { ok: true, openCount: all.filter(x => x.status === 'open').length,
      requests: all.map(r => ({ ...supportRequestPublic(r), user: pubUser(db.users.find(u => u.id === r.userId)) })) };
  },
  'POST /api/adminsupportmessages': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const r = db.supportRequests.find(x => x.id === b.requestId);
    if (!r) return { ok: false, error: 'Request nahi mili.' };
    return { ok: true, request: { ...supportRequestPublic(r), user: pubUser(db.users.find(u => u.id === r.userId)) },
      messages: db.supportMessages.filter(m => m.requestId === r.id).sort((a, c) => a.createdAt - c.createdAt).map(m => supportMessagePublic(r, m)) };
  },
  'POST /api/adminsendsupport': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const r = db.supportRequests.find(x => x.id === b.requestId);
    if (!r) return { ok: false, error: 'Request nahi mili.' };
    if (r.status === 'closed') return { ok: false, error: 'This chat is closed.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), requestId: r.id, senderId: 'admin', text, createdAt: now() };
    db.supportMessages.push(m);
    r.status = 'replied'; r.updatedAt = now();
    saveDb();
    return { ok: true, message: supportMessagePublic(r, m) };
  },
  'POST /api/adminresolvesupport': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const r = db.supportRequests.find(x => x.id === b.requestId);
    if (!r) return { ok: false, error: 'Request nahi mili.' };
    r.status = b.resolved === false ? 'open' : 'resolved';
    r.updatedAt = now(); saveDb();
    return { ok: true, request: supportRequestPublic(r) };
  },
  // v1.4.37 — MANUAL CLOSE BY ADMIN (user order 7 Dec ~15:29 PKT; NO
  // 24h timer, 24h auto-close REJECTED): one tap, no confirm. The
  // request and ALL its messages are NEVER deleted — the closed thread
  // stays readable in the panel forever as proof/record. Idempotent:
  // closing an already-closed request keeps the first closedAt.
  'POST /api/adminclosesupport': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const r = db.supportRequests.find(x => x.id === b.requestId);
    if (!r) return { ok: false, error: 'Request nahi mili.' };
    if (r.status !== 'closed') { r.status = 'closed'; r.closedAt = now(); r.updatedAt = now(); saveDb(); }
    return { ok: true, request: supportRequestPublic(r) };
  },

  // ---------- listings (Home) ----------
  'POST /api/createlisting': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    if (!me.emailVerified) return { ok: false, error: 'Pehle apna email verify karein.' };
    const l = { id: uid(), sellerId: me.id, platform: b.platform || 'youtube',
      channelName: String(b.channelName || '').trim(), subscribers: +b.subscribers || 0,
      price: +b.price || 0, currency: b.currency || 'Rs.', status: 'listed', createdAt: now() };
    if (!l.channelName || !l.price) return { ok: false, error: 'Item name aur price zaroori hain.' };
    db.listings.push(l); saveDb(); return { ok: true, listing: l };
  },
  'GET /api/listlistings': () => ({ ok: true, listings: db.listings.filter(l => l.status === 'listed').map(l => ({ ...l, seller: pubUser(db.users.find(u => u.id === l.sellerId)) })) }),
  'GET /api/getlisting': (b, q) => { const l = db.listings.find(x => x.id === q.id); return { ok: true, listing: l ? { ...l, seller: pubUser(db.users.find(u => u.id === l.sellerId)) } : null }; },

  // ---------- chats: phone -> server -> other phone; no numbers shown ----------
  'POST /api/startchat': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const l = db.listings.find(x => x.id === b.listingId); if (!l) return { ok: false, error: 'Listing nahi mili.' };
    if (l.sellerId === me.id) return { ok: false, error: 'Apni listing par chat nahi.' };
    let c = db.chats.find(x => x.listingId === l.id && x.buyerId === me.id);
    if (!c) { c = { id: uid(), buyerId: me.id, sellerId: l.sellerId, listingId: l.id, createdAt: now() }; db.chats.push(c); saveDb(); }
    return { ok: true, chat: c };
  },
  'GET /api/listchats': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const mine = db.chats.filter(c => c.buyerId === me.id || c.sellerId === me.id);
    return { ok: true, chats: mine.map(c => ({ ...c, other: pubUser(db.users.find(u => u.id === (c.buyerId === me.id ? c.sellerId : c.buyerId))),
      listing: db.listings.find(l => l.id === c.listingId) || null,
      lastMessage: db.messages.filter(m => m.chatId === c.id).slice(-1)[0] || null })) };
  },
  'POST /api/sendmessage': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const c = db.chats.find(x => x.id === b.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), chatId: c.id, senderId: me.id, text, type: b.type || 'text', createdAt: now() };
    db.messages.push(m); saveDb(); return { ok: true, message: disputeMessagePublic(m) };
  },
  'GET /api/listmessages': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const c = db.chats.find(x => x.id === q.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    // Labelled so the app can show admin messages as "Admin (Mister Ibrahim)"
    // — the user must always see it is the Admin, not another user.
    return { ok: true, messages: db.messages.filter(m => m.chatId === c.id).map(disputeMessagePublic) };
  },

  // ---------- deals: escrow with admin payment approval ----------
  // Locked rules: minimum deal Rs 1,000; service fee 5% paid by the buyer on
  // top (seller gets the full price; Rs 1,000 -> fee Rs 50, total Rs 1,050);
  // deal duration chosen by the seller,
  // 1 hour – 30 days (stored as dealDurationHours; the check clock only
  // starts when the admin approves the payment).
  'POST /api/createdeal': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    // v1.4.9 DIRECT mode (Deal ID flow, no listing/chat yet): the app's
    // seller creates a deal with amount + duration only. The buyer is
    // unknown until someone joins with the Deal Code — buyerId stays
    // null until /api/joindeal claims it. Chat/listings path below is
    // kept exactly as before for anything that passes a chatId.
    if (!b.chatId) {
      const price = +b.price || 0;
      /* v1.4.16: currency + seller payment method are REQUIRED (user Done
         5 Dec 2026 ~20:26 PKT). Method drives currency — Binance USDT ->
         USD, Bank/Easypaisa/JazzCash -> Rs. Minimum: Rs. 1,000 / USD 5
         (USD minimum is a placeholder — the user only set Rs. 1,000). */
      const payMethod = normPayMethod(b.payMethod);
      if (!PAYMENT_METHODS.includes(payMethod)) return { ok: false, error: 'Payment method chunein: Easypaisa, JazzCash, Binance USDT ya Bank Transfer.' };
      const currency = b.currency ? normCurrency(b.currency) : methodCurrency(payMethod);
      if (methodCurrency(payMethod) !== currency) return { ok: false, error: payMethod + ' ke saath currency ' + methodCurrency(payMethod) + ' hoti hai.' };
      /* v1.4.42: the seller MUST write what the deal is for (user order,
         demo Done 7 Dec 2026 ~23:30 PKT) — the item name shows in
         Approval, My Deals, Deal Chat and Deals history, so the Admin
         always knows what the deal is about. */
      const itemName = String(b.itemName || '').trim().slice(0, 100);
      if (!itemName) return { ok: false, error: 'Please write the item name — what is this deal for.' };
      const pdErr = validatePayDetails(payMethod, b.payDetails);
      if (pdErr) return { ok: false, error: pdErr };
      if (!price || (currency === 'USD' ? price < 5 : price < 1000)) return { ok: false, error: currency === 'USD' ? 'Minimum deal amount USD 5 hai.' : 'Minimum deal amount Rs. 1,000 hai.' };
      const fee = Math.round(price * 0.05);
      const durH = Math.min(Math.max(+b.durationHours || 168, 1), 720); // 1h – 30 days
      const d = { id: uid(), chatId: null, listingId: null, buyerId: null, sellerId: me.id,
        channelName: String(b.channelName || '').slice(0, 200), subscribers: 0,
        itemName: itemName,
        price, fee, total: price + fee, dealDurationHours: durH,
        currency: currency, payMethod: payMethod, payDetails: cleanPayDetails(payMethod, b.payDetails), status: 'negotiating',
        dealCode: newDealCode(), codeCreatedAt: now(), codeExpiresAt: now() + DEAL_CODE_EXPIRY_MS, buyerJoinedAt: null, expiredAt: null,
        paymentMethod: 'manual', paymentRef: null, paymentProof: null, approvalExpiresAt: null,
        paymentHeld: false, paidAt: null, approvedAt: null, checkEndsAt: null,
        paymentSender: null, paymentSenderMismatch: false, paymentReturned: false, paymentReturnTo: null, paymentReturnAt: null,
        doneAt: null, doneBy: null, disputeReason: null, disputeChatId: null, createdAt: now(), paymentWindowExpiresAt: null, buyerJoinedAt: null };
      db.deals.push(d); saveDb(); return { ok: true, deal: dealPublic(d) };
    }
    const c = db.chats.find(x => x.id === b.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    const l = db.listings.find(x => x.id === c.listingId);
    /* v1.4.42: item name required here too — the listing's channel name
       is the item when the seller did not type one. */
    const itemName = String(b.itemName || (l ? l.channelName : '') || '').trim().slice(0, 100);
    if (!itemName) return { ok: false, error: 'Please write the item name — what is this deal for.' };
    if (db.deals.find(d => d.chatId === c.id && ['negotiating', 'pending-approval', 'admin-approved', 'paid-held', 'checking-7-day', 'disputed'].includes(d.status))) return { ok: false, error: 'Is chat ki deal pehle se chal rahi hai.' };
    const price = +b.price || (l ? l.price : 0);
    const payMethod = normPayMethod(b.payMethod);
    if (!PAYMENT_METHODS.includes(payMethod)) return { ok: false, error: 'Payment method chunein: Easypaisa, JazzCash, Binance USDT ya Bank Transfer.' };
    const currency = b.currency ? normCurrency(b.currency) : methodCurrency(payMethod);
    if (methodCurrency(payMethod) !== currency) return { ok: false, error: payMethod + ' ke saath currency ' + methodCurrency(payMethod) + ' hoti hai.' };
    const pdErr = validatePayDetails(payMethod, b.payDetails);
    if (pdErr) return { ok: false, error: pdErr };
    if (!price || (currency === 'USD' ? price < 5 : price < 1000)) return { ok: false, error: currency === 'USD' ? 'Minimum deal USD 5 hai.' : 'Minimum deal Rs 1,000 hai.' };
    const fee = Math.round(price * 0.05);
    const durH = Math.min(Math.max(+b.durationHours || 168, 1), 720); // 1h – 30 days
    const d = { id: uid(), chatId: c.id, listingId: c.listingId, buyerId: c.buyerId, sellerId: c.sellerId,
      channelName: l ? l.channelName : '', subscribers: l ? l.subscribers : 0,
      itemName: itemName,
      price, fee, total: price + fee, dealDurationHours: durH,
      currency: currency, payMethod: payMethod, payDetails: cleanPayDetails(payMethod, b.payDetails), status: 'negotiating',
      dealCode: newDealCode(), codeCreatedAt: now(), codeExpiresAt: now() + DEAL_CODE_EXPIRY_MS, buyerJoinedAt: null, expiredAt: null,
      paymentMethod: 'manual', paymentRef: null, paymentProof: null, approvalExpiresAt: null,
      paymentHeld: false, paidAt: null, approvedAt: null, checkEndsAt: null,
      paymentSender: null, paymentSenderMismatch: false, paymentReturned: false, paymentReturnTo: null, paymentReturnAt: null,
      doneAt: null, doneBy: null, disputeReason: null, disputeChatId: null, createdAt: now() };
    db.deals.push(d);
    if (l) l.status = 'in-deal';
    db.messages.push({ id: uid(), chatId: c.id, senderId: 'system', text: 'Deal tay ho gayi: ' + normCurrency(d.currency) + ' ' + d.price + ' — buyer pehle Trusted Deal ko payment karega. Deal code ' + d.dealCode + ' 1 ghante tak valid hai — is ke baad code expire ho jayega.', type: 'deal', createdAt: now() });
    saveDb(); return { ok: true, deal: dealPublic(d) };
  },
  // v1.4.9: my server deals (buyer or seller). The app syncs from here —
  // local deals are only a cache; the server is the source of truth.
  'GET /api/mydeals': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const vc = +(b.versionCode || 0);
    // v1.4.41 item 2 (user order 7 Dec ~21:53 PKT — "update ka msg hatam
    // karo"): NO version-mismatch issue is recorded any more, for ANY old
    // versionCode. Old apps keep working; the update banner (R7/R8) is
    // separate and stays. (vc is kept parsed; nothing else uses it here.)
    const mine = db.deals.filter(d => d.buyerId === me.id || d.sellerId === me.id);
    mine.forEach(d => { expireDealCode(d); expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d); maybeAutoRelease(d); });
    return { ok: true, deals: mine.slice().sort((a, c) => c.createdAt - a.createdAt).map(d => {
      const dp = dealPublic(d);
      const buyer = db.users.find(u => u.id === d.buyerId);
      const seller = db.users.find(u => u.id === d.sellerId);
      dp.buyerName = buyer ? buyer.fullName : null; dp.sellerName = seller ? seller.fullName : null;
      return dp;
    }) };
  },
  // v1.4.9: cancel a deal (negotiating / pending-approval / admin-approved).
  // Before payment: free, nothing cut. After payment but before handover:
  // full refund incl. 5% fee (manual, recorded here). After handover it is
  // a Dispute, not a cancel — the app must not call this for a done deal.
  // v1.4.13 SELLER CANCEL REMOVED AFTER BUYER JOINS (user order 5 Dec
  // ~17:24 PKT, TD-269518): seller sent the code, buyer entered it, deal
  // formed, only payment waiting. If the buyer pays and the seller
  // cancels in that window, a fight starts. So a seller may cancel ONLY
  // before the buyer joins (no buyerId / buyerJoinedAt). After join the
  // seller must ask Admin via Chat with Admin; Admin cancels from the
  // panel. Buyer cancel is unchanged.
  'POST /api/canceldeal': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    expirePaymentWindow(d);
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    if (me.id === d.sellerId && (d.buyerId || d.buyerJoinedAt)) return { ok: false, error: 'Buyer join ke baad seller deal cancel nahi kar sakta — Admin se rabta karein.' };
    if (!['negotiating', 'pending-approval', 'admin-approved'].includes(d.status)) return { ok: false, error: 'Is stage par deal cancel nahi ho sakti.' };
    // v1.4.16 (user order 5 Dec ~19:51 PKT): buyer Cancel AFTER admin
    // approval does NOT cancel at once — the seller must first take the
    // channel back IN THE APP (deal chat, "Channel wapas le liya"), then
    // Admin refunds the buyer from the Approval screen. NO WhatsApp
    // anywhere in this flow. Payment stays held until the refund.
    if (d.status === 'admin-approved' && me.id === d.buyerId) {
      d.status = 'cancel-requested';
      d.cancel = { by: 'buyer', reason: String(b.reason || '').slice(0, 300), refund: d.total || 0, at: now() };
      saveDb();
      if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Buyer ne Cancel dabba diya — seller deal chat mein "Item wapas le liya" dabaye, phir Admin buyer ko FULL refund dega (' + normCurrency(d.currency) + ' ' + (d.total || 0) + ', amount + 5% fee, 24 ghante mein).', type: 'system', createdAt: now() });
      dealThreadMessage(d, 'system', 'Buyer ne Cancel kiya — seller item wapas le, phir Admin refund karega.', 'system');
      saveDb(); return { ok: true, deal: dealPublic(d) };
    }
    const refund = (d.status === 'pending-approval' || d.status === 'admin-approved') ? (d.total || 0) : 0;
    d.status = 'cancelled'; d.paymentHeld = false; d.cancel = { by: me.id === d.sellerId ? 'seller' : 'buyer', reason: String(b.reason || '').slice(0, 300), refund, at: now() };
    const l = db.listings.find(x => x.id === d.listingId); if (l && l.status === 'in-deal') l.status = 'listed';
    saveDb();
    if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Deal cancel ho gayi.' + (refund > 0 ? ' Buyer ko FULL refund ' + normCurrency(d.currency) + ' ' + refund + ' (amount + 5% fee) 24 ghante mein milega.' : ''), type: 'system', createdAt: now() });
    saveDb(); return { ok: true, deal: dealPublic(d) };
  },
  'GET /api/getdeal': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(q.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    expireDealCode(d); expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d); maybeAutoRelease(d); return { ok: true, deal: dealPublic(d) };
  },
  // ---------- deal code: join by Deal ID + regenerate (1h expiry) ----------
  // Buyer enters the seller's Deal Code (TD-xxxxxx). Works only while the
  // code is still valid (1h from creation) and the deal is still
  // negotiating. An expired code is rejected — the seller must regenerate.
  'POST /api/joindeal': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const code = normalizeDealCode(b.dealCode || b.code || b.dealId || b.id);
    if (!code) return { ok: false, error: 'Deal code likhein.' };
    const d = db.deals.find(x => x.dealCode === code || x.id === code);
    if (!d) return { ok: false, error: 'Deal code nahi mila — seller se sahi Deal ID lein.' };
    if (expireDealCode(d)) return { ok: false, error: 'Deal code expire ho gaya hai (1 ghante). Seller se naya code lein.' };
    if (d.status === 'expired') return { ok: false, error: 'Deal code expire ho gaya hai (1 ghante). Seller se naya code lein.' };
    if (me.id === d.sellerId) return { ok: true, deal: dealPublic(d), joined: false, note: 'Ye aap ki apni deal hai.' };
    if (!d.buyerId) { d.buyerId = me.id; d.buyerJoinedAt = now(); d.paymentWindowExpiresAt = now() + PAYMENT_WINDOW_MS; saveDb(); return { ok: true, deal: dealPublic(d), joined: true }; }
    if (me.id !== d.buyerId) return { ok: false, error: 'Ye deal aap ke liye nahi hai — seller se sahi code lein.' };
    // v1.4.14 AUTO-CANCEL: an unpaid deal whose 1h payment window passed is
    // already cancelled — re-joining cannot revive it or refresh the window.
    if (expirePaymentWindow(d)) return { ok: false, error: 'Payment ka 1 ghante ka time khatam ho gaya — deal auto-cancel ho gayi hai.' };
    if (d.status === 'cancelled') return { ok: false, error: 'Deal cancel ho gayi hai.' };
    if (d.status !== 'negotiating') return { ok: true, deal: dealPublic(d), joined: true };
    // v1.4.14: NO re-join refresh — the 1h payment window is fixed from the
    // first join. Only Admin reject / approval-timeout reset it server-side.
    return { ok: true, deal: dealPublic(d), joined: true };
  },
  // Seller regenerates the code for an expired (or still pending) deal:
  // one tap, new TD-xxxxxx, fresh 1 hour, SAME deal — no need to
  // recreate it. Paid / approved / checking / disputed / done deals cannot
  // regenerate (their code no longer matters).
  'POST /api/regeneratedealcode': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.sellerId !== me.id) return { ok: false, error: 'Sirf seller naya code bana sakta hai.' };
    expireDealCode(d);
    if (!['negotiating', 'expired'].includes(d.status)) return { ok: false, error: 'Is deal ka code dobara nahi ban sakta — deal pehle se paid/start ho chuki hai.' };
    d.dealCode = newDealCode(); d.codeCreatedAt = now(); d.codeExpiresAt = now() + DEAL_CODE_EXPIRY_MS;
    d.status = 'negotiating'; d.expiredAt = null; d.buyerJoinedAt = null; saveDb();
    const l = db.listings.find(x => x.id === d.listingId); if (l) { l.status = 'in-deal'; saveDb(); }
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Seller ne naya Deal code banaya: ' + d.dealCode + ' — 1 ghante tak valid hai.', type: 'system', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // ---------- admin payment approval (approved flow, 5 Dec) ----------
  // Buyer paid manually (Easypaisa/JazzCash/bank to Mister Ibrahim) and says
  // so: deal stays Pending and an approval request appears in the Owner Panel.
  'POST /api/reportpayment': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer payment report kar sakta hai.' };
    if (expireDealCode(d)) return { ok: false, error: 'Deal code expire ho gaya hai (1 ghante). Seller se naya code lein.' };
    if (d.status === 'expired') return { ok: false, error: 'Deal code expire ho gaya hai (1 ghante). Seller se naya code lein.' };
    if (d.status !== 'negotiating') return { ok: false, error: 'Deal is stage par nahi hai.' };
    if (expirePaymentWindow(d)) return { ok: false, error: 'Payment ka 1 ghante ka time khatam ho gaya — deal auto-cancel ho gayi hai.' };
    if (d.status === 'cancelled') return { ok: false, error: 'Deal cancel ho gayi hai.' };
    const method = normPayMethod(String(b.paymentMethod || ''));
    if (!PAYMENT_METHODS.includes(method) && method !== 'manual') return { ok: false, error: 'Payment method chunein: Easypaisa, JazzCash, Binance USDT ya Bank Transfer.' };
    /* v1.4.16 BUYER METHOD FILTER (user order 5 Dec 2026 ~20:29 PKT, four
       methods only 20:30 PKT): seller Binance USDT -> buyer ONLY Binance
       USDT; seller Rs. method -> buyer any of the three Rs. options.
       The app hides the other methods; the server rejects them too. */
    const allowed = allowedBuyerMethods(d.payMethod);
    if (method !== 'manual' && d.payMethod && !allowed.includes(method)) return { ok: false, error: 'Seller ne ' + normPayMethod(d.payMethod) + ' select kiya hai — buyer sirf ' + allowed.join(' ya ') + ' se payment bhej sakta hai.' };
    // v1.4.12: NO typed Transaction ID any more — the screenshot is the only
    // proof. paymentRef is optional ('' when absent); the Transaction ID is
    // read from the screenshot by Admin.
    const ref = String(b.paymentRef || '').trim();
    // v1.4.12 LOCKED (user 17:12 PKT): sender account/mobile number is MUST —
    // changeable (0310 Easypaisa / 0311 JazzCash) but never empty.
    // v1.4.23: NO sender account for Binance USDT — TRC20 may come from
    // ANY account (user rule, 6 Dec ~11:21 PKT), so the app sends none
    // and the server must not require it. Rs. methods still require it;
    // the app auto-sends the buyer's registered mobile (no typing).
    const senderAcc = String(b.senderAccount || b.senderMobile || '').trim();
    if (method !== 'Binance USDT' && !senderAcc) return { ok: false, error: 'Sender account / mobile number likhna zaroori hai.' };
    // Payment screenshot proof (v1.4.9, demo-approved): the app sends a
    // downscaled JPEG data URL; the server stores it so the Admin Panel
    // can show the actual image LARGE in the approval card.
    let proof = null;
    if (b.paymentProof && typeof b.paymentProof === 'object') {
      const du = String(b.paymentProof.dataUrl || '');
      if (du && !du.startsWith('data:image/')) return { ok: false, error: 'Screenshot sahi image nahi hai.' };
      if (du.length > 800000) return { ok: false, error: 'Screenshot bohat bara hai — dobara chhoti image bhejein.' };
      proof = { name: String(b.paymentProof.name || 'payment-screenshot.jpg').slice(0, 200), dataUrl: du };
    }
    d.status = 'pending-approval'; d.paymentMethod = method || 'manual';
    d.paymentRef = ref.slice(0, 100); d.paymentProof = proof;
    d.paidAt = now(); d.approvalExpiresAt = now() + APPROVAL_WINDOW_MS; // 1-hour window STARTS here (v1.4.13)
    d.paymentRejectReason = null; d.paymentRejectedAt = null; // v1.4.14: fresh report supersedes any earlier rejection
    // v1.4.8 LOCKED: record WHO sent the payment. It must be the buyer's
    // own account; a mismatch is flagged for Admin and can never be
    // approved — Admin must Reject / Return it to the same account.
    const buyerU = db.users.find(u => u.id === d.buyerId);
    d.paymentSender = { name: String(b.senderName || '').slice(0, 100), account: String(b.senderAccount || b.senderMobile || '').slice(0, 100), mobile: String(b.senderMobile || b.senderAccount || '').slice(0, 100) };
    d.paymentSenderMismatch = !senderMatchesBuyer(buyerU, d.paymentSender);
    d.paymentReturned = false; d.paymentReturnTo = null; d.paymentReturnAt = null;
    saveDb();
    if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Buyer ne payment bhej di hai (' + d.paymentMethod + ')' + (d.paymentSenderMismatch ? ' — ⚠ sender buyer ke apne account se match nahi kar raha, Admin check karega.' : '') + ' Admin approval ka intezar hai (1 ghanta) — tab tak seller item na de.', type: 'payment', createdAt: now() });
    dealThreadMessage(d, 'system', 'Buyer ne payment report ki: ' + d.paymentMethod + (d.paymentRef ? ' • Txn ' + d.paymentRef : ' • Txn ID screenshot mein hai') + ' • Total ' + normCurrency(d.currency) + ' ' + d.total + ' (amount ' + normCurrency(d.currency) + ' ' + d.price + ' + fee ' + normCurrency(d.currency) + ' ' + d.fee + ') • Sender: ' + (d.paymentSender.name || '—') + ' (' + (d.paymentSender.account || d.paymentSender.mobile || '—') + ')' + (d.paymentSenderMismatch ? ' • ⚠ sender buyer ke apne account se match nahi kar raha' : ''), 'payment');
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Admin taps Approve Payment in the Owner Panel -> Pending becomes
  // Admin Approved and the deal STARTS; only now may the seller hand over
  // the channel + login. The check clock runs for the deal's own duration
  // (1h–30d), not a fixed 7 days.
  'POST /api/approvepayment': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (expireApproval(d)) return { ok: false, error: 'Approval ka 1 ghante ka time khatam ho gaya — deal wapas negotiating par hai. Buyer dobara payment report kar sakta hai.' };
    if (d.status !== 'pending-approval') return { ok: false, error: 'Deal approval stage par nahi hai.' };
    if (d.paymentSenderMismatch) return { ok: false, error: 'Sender mismatch — payment buyer ke apne account se nahi aayi. Approve nahi ho sakti. Reject / Return to sender karein.' };
    d.status = 'admin-approved'; d.paymentHeld = true; d.approvedAt = now(); d.approvalExpiresAt = null;
    d.checkEndsAt = now() + (Math.min(Math.max(+d.dealDurationHours || 168, 1), 720) * 3600 * 1000); saveDb();
    dealThreadMessage(d, 'admin', 'Maine approve kar diya — Payment mil gaya. Seller item + login de do, buyer check karega.', 'text');
    if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Admin Approved — deal start ho gayi. Payment Trusted Deal ke paas hold hai. Seller item + login dega, buyer check karega.', type: 'payment', createdAt: now() });
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Admin rejects a payment-approval request WITH A REASON (v1.4.14,
  // approved demos 5 Dec ~17:33-17:34 PKT): the panel sends one of the 3
  // preset reasons or a custom-written reason; the reason is stored on the
  // deal (dealPublic spreads it, so the buyer app shows it in the SAME
  // status pill place) and written into the deal thread + system message.
  // Deal goes back to negotiating so the buyer can pay again properly.
  // NO automatic rejection anywhere: rejection is always a manual Admin decision.
  'POST /api/rejectpayment': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'pending-approval') return { ok: false, error: 'Deal approval stage par nahi hai.' };
    const reason = resolveRejectReason(b);
    // v1.4.14: rejecting restarts the buyer's 1-hour payment window, so
    // "Send Payment Again" (re-join + re-report) actually works — Admin
    // waits the FULL hour before rejecting, so the old window is already
    // over by reject time. Buyer gets a fresh hour from the reject.
    d.paymentRejectReason = reason; d.paymentRejectedAt = now();
    d.paymentRejectedCount = (d.paymentRejectedCount || 0) + 1;
    d.buyerJoinedAt = now(); d.paymentWindowExpiresAt = now() + PAYMENT_WINDOW_MS;
    if (b.returnToSender) {
      // LOCKED v1.4.8: payment from someone else's account is NOT accepted,
      // the deal is NOT started, and the money goes back to the SAME account
      // it came from. Deal stays negotiating (not started).
      d.status = 'negotiating'; d.paymentReturned = true;
      d.paymentReturnTo = d.paymentSender || null; d.paymentReturnAt = now(); d.paidAt = null; d.approvalExpiresAt = null; saveDb();
      dealThreadMessage(d, 'admin', 'Maine payment approve nahi ki — Reason: ' + reason + ' Payment usi account mein wapas bhej di gayi hai jahan se aayi thi. Deal start nahi hui; buyer apne account se dobara payment bhej sakta hai.', 'text');
      db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Admin ne payment wapas kar di hai — Reason: ' + reason + ' Payment usi account mein wapas bhej di gayi hai jahan se aayi thi. Deal start nahi hui; buyer apne account se dobara payment bhej sakta hai.', type: 'payment', createdAt: now() }); saveDb();
      return { ok: true, deal: dealPublic(d), returned: true };
    }
    d.status = 'negotiating'; d.paymentRef = null; d.paidAt = null; d.approvalExpiresAt = null; saveDb();
    dealThreadMessage(d, 'admin', 'Maine payment approve nahi ki — Reason: ' + reason + ' Deal wapas negotiating par hai, payment dobara sahi tareeqe se bhejein.', 'text');
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Admin ne payment approve nahi ki — Reason: ' + reason + ' Deal wapas negotiating par hai, payment dobara sahi tareeqe se bhejein.', type: 'payment', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Owner (Mister Ibrahim) confirms he received the buyer's payment -> 7-day check starts.
  // Legacy path kept exactly as before (negotiating -> checking-7-day) for
  // anything already calling it. New deals use reportpayment/approvepayment.
  'POST /api/confirmpayment': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'negotiating') return { ok: false, error: 'Deal is stage par nahi hai.' };
    d.status = 'checking-7-day'; d.paymentHeld = true; d.paidAt = now(); d.checkEndsAt = now() + SEVEN_DAYS_MS; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Payment Trusted Deal ke paas hold hai. Seller item dega, buyer 7 din check karega.', type: 'payment', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Buyer taps 'Channel Deal Confirm' (Done) -> payment released to seller.
  // Locked rule: deal time is only the MAXIMUM check time — early Confirm
  // releases immediately (no waiting for the full duration). Works for the
  // new admin-approved state and the legacy checking-7-day state.
  // v1.4.16 MANUAL RELEASE (user order 5 Dec ~19:50 PKT): buyer Confirm
  // NO LONGER auto-releases the payment. The deal becomes
  // 'buyer-confirmed' and waits in the Admin Panel Approval screen
  // until Admin taps "Release to seller" (/api/adminrelease). The
  // payment stays held; nothing is marked done here.
  'POST /api/markdone': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer Done daba sakta hai.' };
    if (expireCheckTimer(d)) return { ok: false, error: 'Deal ka time khatam ho gaya — deal expire ho gayi.' };
    if (!['admin-approved', 'checking-7-day'].includes(d.status)) return { ok: false, error: 'Deal check stage par nahi hai.' };
    d.status = 'buyer-confirmed'; d.buyerConfirmedAt = now(); saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Buyer ne Confirm kar diya — item mil gaya. Admin ab payment seller ko release karega.', type: 'system', createdAt: now() }); saveDb();
    dealThreadMessage(d, 'system', 'Buyer ne Confirm kar diya — ' + (d.dealCode || d.id), 'system');
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // v1.4.16 — seller takes the channel back IN THE APP (user order 5 Dec
  // ~19:55 PKT, HARD RULE: NO WhatsApp anywhere in this flow). Only the
  // seller, only when the buyer cancelled after approval
  // ('cancel-requested'). The deal becomes 'channel-returned' and the
  // Admin Panel Approval screen then shows the red "Refund to buyer"
  // button. The seller taps "Channel wapas le liya" in the deal chat.
  'POST /api/sellerreturn': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.sellerId !== me.id) return { ok: false, error: 'Sirf seller item wapas le sakta hai.' };
    if (d.status !== 'cancel-requested') return { ok: false, error: 'Is deal mein item wapas lene ka step nahi hai.' };
    d.status = 'channel-returned'; d.sellerReturnedAt = now(); saveDb();
    if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Seller ne item wapas le liya. Admin ab buyer ko FULL refund dega (' + normCurrency(d.currency) + ' ' + ((d.cancel && d.cancel.refund) || d.total || 0) + ', amount + 5% fee, 24 ghante mein).', type: 'system', createdAt: now() }); saveDb();
    dealThreadMessage(d, 'system', 'Seller ne item wapas le liya — Admin refund karega.', 'system');
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // v1.4.33 — BUYER REFUND ACCOUNT (user order 7 Dec 2026 ~12:21 PKT,
  // LOCKED RULE + REFUND GATE): after the buyer cancels, he sends the
  // account number — the SAME account he paid from — on the Refund
  // Account form. Wrong account = 10% fine on the refund. TRC20
  // EXCEPTION: Binance USDT — ANY TRC20 address is fine, no fine even
  // if different — but the TRC20 option must still be offered. The
  // account lands in the Admin Panel Approval detail (refund card),
  // next to the Refund button — the admin is notified there (the deal
  // is already counted in counts.approvals as cancel-requested /
  // channel-returned). GATE: only the buyer, only AFTER the seller
  // confirmed taking the item back ('channel-returned') — the app hides
  // the button until then, and this endpoint rejects anything earlier.
  // Per-method validation (user order 7 Dec ~12:22 PKT): Easypaisa /
  // JazzCash need name + number; Bank Transfer needs ALL FOUR (bank
  // name + holder name + IBAN + account number); Binance USDT needs the
  // TRC20 address, holder name optional. Stored shape extends the
  // v1.4.32 {method, holderName, accountNumber} with bankName / iban /
  // trc20 where they apply.
  'POST /api/refundaccount': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer refund account bhej sakta hai.' };
    if (d.status !== 'channel-returned') return { ok: false, error: 'The seller has not taken the item back yet — you can send your refund account after the seller confirms.' };
    const method = String(b.method || '').trim();
    if (!['Easypaisa', 'JazzCash', 'Bank Transfer', 'Binance USDT'].includes(method)) return { ok: false, error: 'Please choose a payment method.' };
    const holderName = String(b.holderName || '').trim();
    const accountNumber = String(b.accountNumber || '').trim();
    if (method === 'Bank Transfer') {
      const bankName = String(b.bankName || '').trim();
      const iban = String(b.iban || '').trim();
      if (!bankName || !holderName || !iban || !accountNumber) return { ok: false, error: 'Please fill in all four Bank fields — Bank Name, Account Holder Name, IBAN and Account Number are required.' };
      d.refundAccount = { method, holderName, accountNumber, bankName, iban, at: now() };
    } else if (method === 'Binance USDT') {
      const trc20 = String(b.trc20 || accountNumber || '').trim();
      if (!trc20) return { ok: false, error: 'Please enter your TRC20 address.' };
      d.refundAccount = { method, holderName, accountNumber: trc20, trc20, at: now() };
    } else {
      if (!holderName || !accountNumber) return { ok: false, error: 'Please enter the account holder name and account number.' };
      d.refundAccount = { method, holderName, accountNumber, at: now() };
    }
    /* v1.4.34 — RE-SEND AFTER A WRONG-ACCOUNT MARK: the buyer sends the
       CORRECT account (the app button re-appears). The new account
       OVERWRITES the old one, but the wrongAccount flag + reduced
       refund amount STAY (the 10% fine is not undone), and
       refundAccountResent is set so the app hides the button again. */
    const isResend = !!d.wrongAccount;
    if (isResend) d.refundAccountResent = true;
    saveDb();
    if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: isResend ? 'Buyer ne sahi refund account dobara bhej diya (' + method + '). Admin refund karega.' : 'Buyer ne refund account bhej diya (' + method + '). Admin refund karega.', type: 'system', createdAt: now() });
    dealThreadMessage(d, 'system', isResend ? 'Buyer ne sahi refund account dobara bhej diya (' + method + ').' : 'Buyer ne refund account bhej diya (' + method + ').', 'system');
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Buyer taps Dispute -> payment FREEZES and a SEPARATE dispute chat opens
  // WITH ADMIN (not with the seller). The buyer writes the problem and
  // attaches file/screenshot proof there; the admin asks both sides and
  // decides release vs refund. Works from the new admin-approved state and
  // the legacy checking-7-day state.
  'POST /api/opendispute': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer dispute khol sakta hai.' };
    if (expireCheckTimer(d)) return { ok: false, error: 'Deal ka time khatam ho gaya — dispute nahi khul sakta.' };
    if (!['admin-approved', 'checking-7-day'].includes(d.status)) return { ok: false, error: 'Dispute sirf check stage ke andar khul sakta hai.' };
    d.status = 'disputed'; d.disputeReason = String(b.reason || '').slice(0, 500);
    let dc = db.chats.find(x => x.type === 'dispute' && x.dealId === d.id);
    if (!dc) { dc = { id: uid(), type: 'dispute', dealId: d.id, buyerId: d.buyerId, sellerId: d.sellerId, listingId: d.listingId, createdAt: now() }; db.chats.push(dc); }
    d.disputeChatId = dc.id; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Dispute khul gaya — payment freeze hai. Mister Ibrahim faisla karenge.', type: 'system', createdAt: now() });
    db.messages.push({ id: uid(), chatId: dc.id, senderId: 'system', text: 'Dispute chat — sirf buyer aur Admin. Admin poochhenge: kya masla hai? Buyer masla likhe aur screenshot/file proof bhej de.', type: 'system', createdAt: now() });
    /* v1.4.35 — the buyer's REPORT TEXT is a MESSAGE (user order 7 Dec
       2026 ~13:58 PKT): until now the reason lived ONLY as the
       d.disputeReason field (the panel showed it only as the "Problem:"
       line in the summary card). Now it is also written into the
       dispute-chat store as the buyer's own message, so the admin
       RECEIVES it in the dispute chat timeline. The app posts the
       reason ONLY via /api/opendispute (no separate message call), so
       this cannot duplicate. */
    if (d.disputeReason) db.messages.push({ id: uid(), chatId: dc.id, senderId: me.id, text: d.disputeReason, type: 'text', createdAt: now() });
    saveDb();
    return { ok: true, deal: dealPublic(d), disputeChatId: dc.id };
  },
  // Buyer/seller read the dispute chat (their own deal only).
  'GET /api/disputemessages': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(q.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    if (!d.disputeChatId) return { ok: false, error: 'Is deal ki dispute chat nahi hai.' };
    return { ok: true, messages: db.messages.filter(m => m.chatId === d.disputeChatId).map(disputeMessagePublic) };
  },
  // Buyer/seller send a message (optionally with proof attachment info) in
  // the dispute chat. Attachment itself is a file reference the app sends
  // (name/kind); the server only stores the reference, never the file.
  'POST /api/disputemessage': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    if (!d.disputeChatId) return { ok: false, error: 'Is deal ki dispute chat nahi hai.' };
    const text = String(b.text || '').trim();
    const att = b.attachment && typeof b.attachment === 'object' ? { name: String(b.attachment.name || '').slice(0, 200), kind: String(b.attachment.kind || 'file').slice(0, 50) } : null;
    if (!text && !att) return { ok: false, error: 'Message ya proof file zaroori hai.' };
    const m = { id: uid(), chatId: d.disputeChatId, senderId: me.id, text, type: att ? 'proof' : 'text', attachment: att, createdAt: now() };
    db.messages.push(m); saveDb(); return { ok: true, message: disputeMessagePublic(m) };
  },
  // v1.4.16 MANUAL RELEASE (user order 5 Dec ~19:50 PKT): Admin releases
  // the payment to the seller ONLY after the buyer confirmed receipt
  // ('buyer-confirmed'). This replaces the old auto-release on buyer
  // Confirm. Only the Owner PIN can call it.
  'POST /api/adminrelease': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'buyer-confirmed') return { ok: false, error: 'Deal buyer-confirmed stage par nahi hai — pehle buyer Confirm kare.' };
    d.status = 'done'; d.doneAt = now(); d.doneBy = 'owner'; d.paymentHeld = false; saveDb();
    const l = db.listings.find(x => x.id === d.listingId); if (l) l.status = 'sold'; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Admin ne payment seller ko release kar di. Deal mukammal hone ke baad app zimmedar nahi hoga.', type: 'system', createdAt: now() }); saveDb();
    dealThreadMessage(d, 'system', 'Admin ne payment seller ko release kar di — ' + (d.dealCode || d.id), 'system');
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // v1.4.16 — Admin refunds the buyer AFTER the seller took the channel
  // back in-chat ('channel-returned'). The money itself is returned
  // manually by Admin; the app records the refund. Refund button is
  // shown in the panel ONLY after the seller's in-chat confirmation.
  'POST /api/adminrefund': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'channel-returned') return { ok: false, error: 'Deal refund stage par nahi hai — pehle seller item wapas le.' };
    /* v1.4.32 (user order 7 Dec 2026 ~03:37 PKT — REVERSAL, supersedes
       the 03:08 deduction rule): on cancel after payment the buyer gets
       back EXACTLY what he paid — FULL refund (amount + 5% fee), no
       deduction, regardless of fault. There is ONE refund option only
       (Full Refund), so /api/adminrefund refunds in full only — no pick.
       The Confirm — Payment Sent tap is what calls this endpoint; it
       records the refunded amount + method + timestamp on d.cancel, and
       the system message below is the buyer's notification. */
    /* v1.4.34 (user order 7 Dec ~12:33 PKT): a deal marked WRONG
       ACCOUNT refunds the REDUCED amount (total × 0.9, e.g. Rs. 5,250 →
       Rs. 4,725) — the 10% fine for sending an account that does not
       match the payment screenshot. Otherwise the FULL refund stands. */
    const refund = (d.wrongAccount && d.refundAmount) ? d.refundAmount : ((d.cancel && d.cancel.refund) || d.total || 0);
    const refundMethod = (d.refundAccount && d.refundAccount.method) || d.paymentMethod || null;
    d.status = 'refunded'; d.paymentHeld = false;
    d.cancel = { ...(d.cancel || {}), by: 'buyer', refund, refundMethod, at: (d.cancel && d.cancel.at) || now(), refundedAt: now() };
    saveDb();
    const l = db.listings.find(x => x.id === d.listingId); if (l && l.status === 'in-deal') l.status = 'listed'; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: d.wrongAccount ? 'Admin ne buyer ko refund kar diya (' + normCurrency(d.currency) + ' ' + refund.toLocaleString('en-PK') + ', 10% fine ke baad — galat refund account bheja tha). Deal cancel ho gayi.' : 'Admin ne buyer ko FULL refund kar diya (' + normCurrency(d.currency) + ' ' + refund + ', amount + 5% fee). Deal cancel ho gayi.', type: 'system', createdAt: now() }); saveDb();
    dealThreadMessage(d, 'system', 'Admin ne buyer ko refund kar diya (' + normCurrency(d.currency) + ' ' + (d.wrongAccount ? refund.toLocaleString('en-PK') : refund) + (d.wrongAccount ? ' — 10% fine ke baad' : '') + ') — ' + (d.dealCode || d.id), 'system');
    saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // v1.4.34 — WRONG REFUND ACCOUNT, 10% FINE (user order 7 Dec 2026
  // ~12:33 PKT, demos admin-refund-screenshot-v1434.png +
  // admin-message-buyer-v1434.png): the admin compares the buyer's
  // refund account against the ORIGINAL payment screenshot in the panel
  // refund card. If they do not match, this marks the deal wrongAccount
  // and cuts the refund by 10% (refund = total × 0.9, e.g. Rs. 5,250 →
  // Rs. 4,725). The deal STAYS in Approval (channel-returned, not
  // terminal) until the buyer sends the correct account and the admin
  // refunds + confirms. TRC20 EXCEPTION: Binance USDT — ANY TRC20
  // address is fine, no fine — so this endpoint refuses a Binance refund.
  'POST /api/adminwrongaccount': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'channel-returned') return { ok: false, error: 'Deal refund stage par nahi hai — pehle seller item wapas le.' };
    if (!d.refundAccount || !(d.refundAccount.accountNumber || d.refundAccount.trc20)) return { ok: false, error: 'Buyer ne refund account abhi nahi bheja.' };
    if (d.refundAccount.method === 'Binance USDT') return { ok: false, error: 'Binance USDT (TRC20) par koi fine nahi — koi bhi TRC20 address theek hai.' };
    if (d.wrongAccount) return { ok: false, error: 'Is deal par 10% fine pehle se laga hua hai.' };
    const full = (d.cancel && d.cancel.refund) || d.total || 0;
    const reduced = Math.round(full * 0.9);
    d.wrongAccount = true; d.wrongAccountAt = now(); d.refundAmount = reduced; saveDb();
    const note = 'Admin ne check kiya — aapka refund account payment screenshot se match nahi kar raha. 10% fine kata gaya hai, refund ab ' + normCurrency(d.currency) + ' ' + reduced.toLocaleString('en-PK') + ' hai. Apna sahi account dobara bhejein.';
    if (d.chatId) db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: note, type: 'system', createdAt: now() });
    dealThreadMessage(d, 'system', note, 'system');
    saveDb();
    return { ok: true, deal: dealPublic(d), refundAmount: reduced };
  },
  // v1.4.17 — WIPE DEMO DEALS + CHATS (user order 5 Dec 2026 ~21:29 PKT):
  // clears ALL deals + all chat/message tables so the app looks fresh
  // like a new user. SIGN-UPS STAY — users, sessions, settings, otps
  // and listings are NEVER touched. Only the Owner PIN can call it,
  // from the panel's Deals screen (two confirms there). Live data lives
  // on the Suga volume (/app/data/db.json) — a GitHub push alone cannot
  // wipe it, which is why this endpoint exists.
  'POST /api/adminwipedemos': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const dealsRemoved = db.deals.length;
    const chatsRemoved = db.chats.length + db.directChats.length + db.supportRequests.length;
    db.deals = [];
    db.chats = [];
    db.messages = [];
    db.dealMessages = [];
    db.directChats = [];
    db.directMessages = [];
    db.supportRequests = [];
    db.supportMessages = [];
    db.issues = [];
    saveDb();
    return { ok: true, dealsRemoved, chatsRemoved, usersKept: db.users.length };
  },
  // Owner resolves a dispute: release to seller OR refund to buyer.
  // Owner-only call allowed: a valid OWNER_PIN alone is enough (admin panel has
  // no user account). The old token + PIN path still works exactly as before.
  'POST /api/ownerresolve': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'disputed') return { ok: false, error: 'Deal disputed stage par nahi hai.' };
    if (b.decision === 'release') { d.status = 'done'; d.doneAt = now(); d.doneBy = 'owner'; d.paymentHeld = false; const l = db.listings.find(x => x.id === d.listingId); if (l) l.status = 'sold'; }
    else if (b.decision === 'refund') { d.status = 'refunded'; d.paymentHeld = false; }
    else return { ok: false, error: "decision 'release' ya 'refund' honi chahiye." };
    saveDb();
    const verdict = b.decision === 'release' ? 'Admin ne faisla kiya: payment seller ko release kar di gayi.' : 'Admin ne faisla kiya: payment buyer ko refund kar di gayi.';
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: verdict, type: 'system', createdAt: now() });
    if (d.disputeChatId) db.messages.push({ id: uid(), chatId: d.disputeChatId, senderId: 'admin', text: verdict, type: 'system', createdAt: now() });
    saveDb(); return { ok: true, deal: dealPublic(d) };
  },

  // ---------- deal chat messages (v1.4.9, seller-pending lock — LOCKED) ----------
  // Seller after sending the Deal Code sees only "Pending — Waiting for
  // buyer payment". Deal Chat opens but the SELLER CANNOT send any message
  // until the buyer has sent the payment (deal status 'negotiating' =
  // payment not yet reported). Enforced SERVER-side, not just greyed UI:
  // a seller send while negotiating is rejected. Buyer may send once
  // joined; after payment is reported (pending-approval / admin-approved)
  // both sides may chat.
  'POST /api/dealmessage': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    if (me.id === d.sellerId && d.status === 'negotiating') return { ok: false, error: 'You cannot send messages until the buyer sends the payment.' };
    /* v1.4.27 — CHAT LOCK ON CANCEL: this guard already rejects messages on
       'cancelled' deals (same as 'done'/completed), so the v1.4.27 chat lock
       is enforced server-side for BOTH sides; the app only hides the input.
       History stays readable (GET /api/dealmessages has no such guard) and
       the admin channel (POST /api/adminsenddealmessage) is unaffected. */
    if (['cancelled', 'expired', 'done', 'refunded'].includes(d.status)) return { ok: false, error: 'Deal khatam ho gayi — message nahi bhej sakte.' };
    const m = { id: uid(), dealId: d.id, senderId: me.id, text, type: 'text', createdAt: now() };
    db.dealMessages.push(m); saveDb();
    const senderLabel = me.id === d.sellerId ? 'seller' : 'buyer';
    return { ok: true, message: { ...m, senderLabel, senderName: me.fullName } };
  },
  'GET /api/dealmessages': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(q.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    return { ok: true, messages: db.dealMessages.filter(m => m.dealId === d.id).map(m => dealThreadPublic(d, m)) };
  },

  // ---------- app reports its own sync failures (v1.4.9, Owner Panel feed) ----------
  // The app calls this when createdeal / joindeal / reportpayment / sync
  // fails to reach the server, so the panel shows the problem live.
  'POST /api/reportissue': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const type = String(b.type || 'sync-failure').slice(0, 60);
    const msg = String(b.message || '').trim().slice(0, 500);
    if (!msg) return { ok: false, error: 'Message zaroori hai.' };
    recordIssue(type, (me.fullName || me.email) + ': ' + msg, String(b.dealCode || '').slice(0, 20) || null, 'app');
    return { ok: true };
  },
  // ---------- Owner Panel: live problems + issues feed (v1.4.9) ----------
  // ONE call the panel polls every 10 seconds: server health + every live
  // problem (mismatch, expiring approval, expired check timer, open
  // dispute, open issues incl. OTP failures, blocked-user attempts,
  // version mismatch, app sync failures). Empty problems = sab theek hai.
  'POST /api/adminproblems': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    db.deals.forEach(d => { expireDealCode(d); expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d); });
    const problems = [];
    db.issues.filter(i => !i.resolved).forEach(i => problems.push({ severity: 'error', kind: i.type, message: i.message, dealCode: i.dealCode, at: i.createdAt, issueId: i.id }));
    db.deals.forEach(d => {
      if (d.status === 'pending-approval') {
        if (d.paymentSenderMismatch) problems.push({ severity: 'error', kind: 'sender-mismatch', message: 'Payment sender buyer ke apne account se match nahi kar raha — approve nahi ho sakti, Return to Sender karein.', dealCode: d.dealCode, at: d.paidAt });
        const left = d.approvalExpiresAt ? d.approvalExpiresAt - now() : null;
        if (left !== null && left > 0 && left < 120000) problems.push({ severity: 'warning', kind: 'approval-expiring', message: 'Approval ka 1 ghante ka time khatam hone wala hai (' + Math.ceil(left / 1000) + ' sec bache hain) — jaldi approve ya reject karein.', dealCode: d.dealCode, at: d.paidAt });
      }
      // v1.4.41 item 3 (user order 7 Dec ~22:00 PKT — "expired wala msg bhi
      // hatam karo"): the synthetic check-expired problem is GONE — an
      // expired deal no longer produces an inbox row or a badge count.
      // sender-mismatch, approval-expiring and dispute-open synthetics
      // below stay exactly as-is.
      if (d.status === 'disputed') problems.push({ severity: 'error', kind: 'dispute-open', message: 'Dispute khula hua hai — faisla pending hai (Release ya Refund).', dealCode: d.dealCode, at: d.createdAt });
    });
    return { ok: true, serverOk: true, serverVersion: { code: SERVER_APP_VERSION_CODE, name: SERVER_APP_VERSION_NAME },
      problems, issues: db.issues.filter(i => !i.resolved).sort((a, c) => c.createdAt - a.createdAt),
      counts: { users: verifiedUsers().length, deals: db.deals.length, pendingApprovals: db.deals.filter(d => d.status === 'pending-approval').length,
        /* v1.4.18: Approval box = everything needing Admin action in the
           Approval screen — pending payment approvals + admin-approved
           (v1.4.25: approved deals STAY in Approval until the deal is
           done — they used to vanish) + buyer-confirmed (release) +
           cancel-requested / channel-returned (refund). The Approval
           list shows exactly these rows (one row each).
           v1.4.32 — APPROVAL PERSISTENCE (user order 7 Dec ~03:52 PKT):
           a deal stays in Approval through EVERY non-terminal state,
           including rejected-awaiting-repayment (negotiating WITH a
           reject reason — the buyer can re-pay; a fresh report clears
           the reason). ONLY a terminal state (done / cancelled /
           refunded / expired) leaves Approval. A plain negotiating
           deal (never reported, no reason) is NOT counted. */
        approvals: db.deals.filter(d => ['pending-approval', 'admin-approved', 'buyer-confirmed', 'cancel-requested', 'channel-returned'].includes(d.status) || (d.status === 'negotiating' && d.paymentRejectReason)).length,
        supportOpen: db.supportRequests.filter(x => x.status === 'open').length } };
  },
  'POST /api/adminissues': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, issues: db.issues.filter(i => !i.resolved).sort((a, c) => c.createdAt - a.createdAt) };
  },
  'POST /api/adminresolveissue': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const i = db.issues.find(x => x.id === b.id); if (!i) return { ok: false, error: 'Issue nahi mili.' };
    i.resolved = 1; saveDb(); return { ok: true };
  },
  // ---------- Owner Panel INBOX (v1.4.9): one thread per paid deal ----------
  // Every approval is a thread: buyer/seller, sender + account/mobile,
  // method, screenshot (Transaction ID in screenshot), amount + fee + total, 1-hour
  // countdown — plus the full history (payment report -> admin check ->
  // approve/reject) and a SEND box for the admin, all in one place.
  'POST /api/admindealthreads': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    db.deals.forEach(d => { expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d); });
    const list = db.deals.filter(d => d.paidAt || d.paymentRef || d.approvedAt)
      .sort((a, c) => (c.paidAt || c.createdAt) - (a.paidAt || a.createdAt));
    return { ok: true, threads: list.map(d => {
      const ad = adminDeal(d);
      const msgs = db.dealMessages.filter(m => m.dealId === d.id);
      return { ...ad, threadCount: msgs.length, lastMessage: msgs.length ? dealThreadPublic(d, msgs[msgs.length - 1]) : null };
    }) };
  },
  'POST /api/admindealthread': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d);
    let msgs = db.dealMessages.filter(m => m.dealId === d.id).map(m => ({ ...dealThreadPublic(d, m), _src: 'thread' }));
    if (d.chatId) msgs = msgs.concat(db.messages.filter(m => m.chatId === d.chatId).map(m => ({ ...disputeMessagePublic(m), _src: 'chat' })));
    if (d.disputeChatId) msgs = msgs.concat(db.messages.filter(m => m.chatId === d.disputeChatId).map(m => ({ ...disputeMessagePublic(m), _src: 'dispute' })));
    msgs.sort((a, c) => a.createdAt - c.createdAt);
    /* v1.4.19 — DUPLICATE FIX (user screenshot 5 Dec 2026 ~22:40 PKT):
       one inbox send used to fan out into THREE stores, so the same
       admin text showed TWICE in the dispute chat and THREE times here.
       Collapse copies that share senderId + text + createdAt (within 2s)
       but live in DIFFERENT stores; two genuinely identical messages in
       the SAME store are kept. The dispute chat itself reads its own
       store directly, so it shows each message exactly once. */
    const seen = [];
    msgs = msgs.filter(m => {
      const dup = seen.find(s => s._src !== m._src && s.senderId === m.senderId && s.text === m.text && Math.abs(s.createdAt - m.createdAt) <= 2000);
      if (dup) return false;
      seen.push(m); return true;
    }).map(m => { const { _src, ...rest } = m; return rest; });
    return { ok: true, deal: adminDeal(d), messages: msgs };
  },
  'POST /api/adminsenddealmessage': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    /* v1.4.19 — DUPLICATE FIX: this used to fan out ONE send into THREE
       stores (dealMessages + deal chat + dispute chat), so the admin's
       message appeared TWICE in the dispute chat. Now it is written
       ONCE, to the thread store (dealMessages) — the app deal chat reads
       exactly that store, so buyer/seller still see it. */
    const m = dealThreadMessage(d, 'admin', text, 'text');
    return { ok: true, message: dealThreadPublic(d, m) };
  },

  // ---------- dispute chats with Admin (Owner Panel, OWNER_PIN only) ----------
  'POST /api/admindisputes': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    /* v1.4.35 — OPEN disputes only (user order 7 Dec 2026 ~13:11 PKT):
       a resolved dispute (Release to seller / Refund to buyer) leaves
       this list — its deal + chat + messages stay in the Deals history
       as evidence (ownerresolve deletes NOTHING). Only a deal whose
       status is STILL 'disputed' is an open dispute. */
    const list = db.chats.filter(c => c.type === 'dispute').map(c => {
      const d = getDeal(c.dealId);
      const buyer = db.users.find(u => u.id === c.buyerId);
      const seller = db.users.find(u => u.id === c.sellerId);
      /* v1.4.19 — TD CODE EVERYWHERE: the panel showed "Deal
         c66a91ea…" (hex id) because this payload carried NO dealCode
         at all. dealCode + sellerId/buyerId + amounts now travel with
         every dispute row, so the panel never falls back to the hex id. */
      return { chatId: c.id, dealId: c.dealId, dealCode: d ? (d.dealCode || ensureDealCode(d).dealCode) : null,
        dealStatus: d ? d.status : null,
        price: d ? d.price : null, fee: d ? d.fee : null, total: d ? d.total : null, currency: d ? (d.currency || 'Rs.') : 'Rs.',
        channelName: d ? d.channelName : '',
        itemName: d ? (d.itemName || '') : '',
        /* v1.4.36 — DISPUTE ACCOUNT DATA (user order 7 Dec ~14:53 PKT):
           the panel's dispute Release needs the SELLER's payout account
           and the dispute Refund needs the BUYER's refund account
           (falling back to the payment-from account). Stored shapes:
           payDetails — at Create Deal via cleanPayDetails:
             Easypaisa/JazzCash {holderName, accountNumber};
             Bank Transfer {holderName, bankName, iban, accountNumber};
             Binance USDT {holderName, usdtAddress}.
           refundAccount — by /api/refundaccount (buyer only, status
             MUST be channel-returned — so on a genuinely disputed deal
             it is null and the panel MUST use paymentSender):
             Easypaisa/JazzCash {method, holderName, accountNumber, at};
             Bank Transfer {method, holderName, accountNumber, bankName, iban, at};
             Binance USDT {method, holderName, accountNumber (= trc20), trc20, at}.
           paymentSender — at payment report:
             {name, account, mobile} (account = senderAccount).
           paymentMethod — the reported method string (e.g. 'Easypaisa')
           or 'manual' if never reported. */
        payDetails: d ? (d.payDetails || null) : null,
        refundAccount: d ? (d.refundAccount || null) : null,
        paymentSender: d ? (d.paymentSender || null) : null,
        paymentMethod: d ? (d.paymentMethod || null) : null,
        disputeReason: d ? d.disputeReason : null,
        buyerId: c.buyerId, sellerId: c.sellerId,
        buyer: buyer ? { fullName: buyer.fullName, email: buyer.email } : null,
        seller: seller ? { fullName: seller.fullName, email: seller.email } : null,
        lastMessage: db.messages.filter(m => m.chatId === c.id).slice(-1)[0] || null,
        createdAt: c.createdAt };
    }).filter(x => x.dealStatus === 'disputed');
    return { ok: true, disputes: list };
  },
  'POST /api/admindisputemessages': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d || !d.disputeChatId) return { ok: false, error: 'Dispute chat nahi mili.' };
    /* v1.4.35 — ONE TIMELINE (user order 7 Dec 2026 ~13:56 PKT): the
       dispute screen used to read ONLY the dispute-chat store, so the
       buyer/seller deal-chat messages (dealMessages — e.g. the seller's
       "Me is ka ye account check kardiya is pe strik hai") never
       appeared and the screen showed only the System box. Now the deal
       thread is merged in, sorted by time, with the same cross-store
       dedup as /api/admindealthread (a copy in a different store with
       the same sender + text + time within 2s is shown once). The
       buyer's report text is in the dispute store itself (opendispute
       writes it as a message since v1.4.35). The admin's reply box
       still writes to the dispute chat only. */
    let msgs = db.messages.filter(m => m.chatId === d.disputeChatId).map(m => ({ ...disputeMessagePublic(m), _src: 'dispute' }));
    msgs = msgs.concat(db.dealMessages.filter(m => m.dealId === d.id).map(m => ({ ...dealThreadPublic(d, m), _src: 'thread' })));
    msgs.sort((a, c) => a.createdAt - c.createdAt);
    const seen = [];
    msgs = msgs.filter(m => {
      const dup = seen.find(s => s._src !== m._src && s.senderId === m.senderId && s.text === m.text && Math.abs(s.createdAt - m.createdAt) <= 2000);
      if (dup) return false;
      seen.push(m); return true;
    }).map(m => { const { _src, ...rest } = m; return rest; });
    return { ok: true, dealId: d.id, dealCode: d.dealCode || ensureDealCode(d).dealCode, dealStatus: d.status, messages: msgs };
  },
  // Admin replies inside the dispute chat (from the Owner Panel).
  'POST /api/adminsendmessage': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d || !d.disputeChatId) return { ok: false, error: 'Dispute chat nahi mili.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), chatId: d.disputeChatId, senderId: 'admin', text, type: 'text', createdAt: now() };
    db.messages.push(m); saveDb(); return { ok: true, message: disputeMessagePublic(m) };
  },
  // Admin messages the seller inside the deal chat (from the Owner Panel),
  // e.g. in a dispute: tell the seller to take the channel back from the
  // buyer and recover the account before the payment is refunded.
  'POST /api/adminsellermessage': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (!d.chatId) return { ok: false, error: 'Deal chat nahi mili.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), chatId: d.chatId, senderId: 'admin', text, type: 'text', createdAt: now() };
    db.messages.push(m); saveDb(); return { ok: true, message: disputeMessagePublic(m) };
  },
  // Payment-approval requests waiting for the admin.
  'POST /api/adminapprovals': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    db.deals.forEach(d => { expireApproval(d); expirePaymentWindow(d); expireCheckTimer(d); });
    return { ok: true, approvals: db.deals.filter(d => d.status === 'pending-approval').map(adminDeal) };
  },

  // ---------- direct admin<->user chats (Admin Panel inner "Chats" screen) ----------
  // One direct thread per user; the admin sees the user as Admin in the app.
  'POST /api/admindirectchats': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, chats: verifiedUsers().map(u => {
      const msgs = db.directMessages.filter(m => m.userId === u.id);
      /* v1.4.19 — UNREAD BADGE (Normal chat rows): messages the user sent
         since the admin last opened that thread (directReadAt). The
         panel shows "N message(s)" only where this is > 0. */
      const unreadCount = msgs.filter(m => m.senderId === u.id && m.createdAt > (u.directReadAt || 0)).length;
      return { userId: u.id, fullName: u.fullName, email: u.email, blocked: u.blocked,
        messagesCount: msgs.length, unreadCount: unreadCount,
        lastMessage: msgs.slice(-1)[0] ? directMessagePublic(msgs.slice(-1)[0]) : null };
    }) };
  },
  'POST /api/admindirectmessages': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const u = db.users.find(x => x.id === b.userId); if (!u) return { ok: false, error: 'User nahi mila.' };
    u.directReadAt = now(); saveDb(); // admin opened the thread — unread badge clears
    return { ok: true, user: adminUser(u), messages: db.directMessages.filter(m => m.userId === u.id).map(directMessagePublic) };
  },
  'POST /api/adminsenddirect': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const u = db.users.find(x => x.id === b.userId); if (!u) return { ok: false, error: 'User nahi mila.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), userId: u.id, senderId: 'admin', text, type: 'text', createdAt: now() };
    db.directMessages.push(m); u.directReadAt = now(); saveDb(); return { ok: true, message: directMessagePublic(m) };
  },
  // User side of the direct admin chat (app): read + send, seen as Admin.
  'GET /api/directmessages': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    return { ok: true, messages: db.directMessages.filter(m => m.userId === me.id).map(directMessagePublic) };
  },
  'POST /api/senddirectmessage': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const bc = blockedCheck(me); if (bc) return bc;
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), userId: me.id, senderId: me.id, text, type: 'text', createdAt: now() };
    db.directMessages.push(m); saveDb(); return { ok: true, message: directMessagePublic(m) };
  },
  // ---------- block / unblock a user (Admin Panel inner "Users" screen) ----------
  // Blocked user cannot log in, create deals/listings, or send messages.
  'POST /api/adminblockuser': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const u = db.users.find(x => x.id === b.userId); if (!u) return { ok: false, error: 'User nahi mila.' };
    u.blocked = b.blocked ? 1 : 0; saveDb();
    return { ok: true, user: adminUser(u) };
  },
  // ---------- listings with payment-approval info (Admin Panel inner "Listings") ----------
  'POST /api/adminlistings': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, listings: db.listings.map(l => {
      const seller = db.users.find(u => u.id === l.sellerId);
      const deal = db.deals.find(d => d.listingId === l.id);
      if (deal) { expireDealCode(deal); expirePaymentWindow(deal); }
      return { ...l, seller: seller ? { fullName: seller.fullName, email: seller.email } : null,
        deal: deal ? { id: deal.id, status: deal.status, price: deal.price, fee: deal.fee, total: deal.total,
          dealCode: deal.dealCode || null, codeExpiresAt: deal.codeExpiresAt || null, codeExpired: deal.status === 'expired',
          paymentMethod: deal.paymentMethod, paymentRef: deal.paymentRef, paymentProof: deal.paymentProof || null, approvalExpiresAt: deal.approvalExpiresAt || null, paidAt: deal.paidAt, approvedAt: deal.approvedAt,
          paymentSender: deal.paymentSender || null, paymentSenderMismatch: !!deal.paymentSenderMismatch,
          paymentReturned: !!deal.paymentReturned, paymentReturnTo: deal.paymentReturnTo || null } : null };
    }) };
  },

  // ---------- admin panel (link only, OWNER_PIN, no user token) ----------
  'POST /api/adminstats': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    /* v1.4.36 — CHATS BOX = DIRECT THREADS ONLY (user order 7 Dec ~14:53
       PKT): the Chats box number used to be db.chats.length (deal +
       dispute chats), so it said 1 for TD-508534's deal chat while the
       inbox lists direct admin<->user threads. Now it counts distinct
       users with at least one direct message. Guardrail (user 7 Dec
       ~14:57 PKT): DISPUTES ARE SEPARATE (Disputes box only) and deal
       chats stay in the deal chat — neither ever counts toward Chats.
       /api/health's `chats` is UNCHANGED (monitoring). */
    return { ok: true, users: verifiedUsers().length, totalUsers: db.users.length, listings: db.listings.length, chats: new Set(db.directMessages.map(m => m.userId)).size, deals: db.deals.length };
  },
  'POST /api/adminlist': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, users: verifiedUsers().map(adminUser), deals: db.deals.map(adminDeal),
      dealsByUser: dealsByUser(),
      pendingApprovals: db.deals.filter(d => d.status === 'pending-approval').map(adminDeal),
      disputes: db.chats.filter(c => c.type === 'dispute').map(c => ({ chatId: c.id, dealId: c.dealId,
        dealCode: (getDeal(c.dealId) || {}).dealCode || null, // v1.4.19 — TD code, never hex id
        dealStatus: (getDeal(c.dealId) || {}).status || null,
        lastMessage: db.messages.filter(m => m.chatId === c.id).slice(-1)[0] || null })) };
  },
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') { send(res, 200, { ok: true }); return; } // CORS preflight for browser pages (web app + link-only Admin Panel)
    const url = new URL(req.url, 'http://localhost');
    const key = req.method + ' ' + url.pathname;
    const fn = routes[key];
    if (!fn) { send(res, 404, { ok: false, error: 'Not found: ' + key }); return; }
    const b = req.method === 'GET' ? Object.fromEntries(url.searchParams.entries()) : await body(req);
    if (req.headers['x-token'] && !b.token) b.token = req.headers['x-token']; // header token works for every route, even GET
    const out = await fn(b, Object.fromEntries(url.searchParams.entries()));
    send(res, 200, out);
  } catch (e) { console.error(e); send(res, 500, { ok: false, error: 'Server error.' }); }
});
server.listen(PORT, () => console.log('Trusted Deal server on port ' + PORT + ' (auto-release-7-day=' + (AUTO_RELEASE_AFTER_7_DAYS ? 'ON' : 'OFF') + ')'));
