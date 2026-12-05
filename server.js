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
const DEAL_CODE_EXPIRY_MS = 12 * 60 * 60 * 1000; // LOCKED 5 Dec 2026 (Mister Ibrahim, voice call): Deal Code / Deal ID expires 12 HOURS after the seller creates the deal — ONLY while the buyer has not yet joined/paid. Once the buyer joins and pays, the code timer no longer applies; the deal's own timer (1h-30d, seller-chosen) runs instead.
const AUTO_RELEASE_AFTER_7_DAYS = process.env.AUTO_RELEASE_AFTER_7_DAYS === '1'; // default OFF — needs Mister Ibrahim's decision
const OWNER_PIN = process.env.OWNER_PIN || '';

const DEFAULT_SETTINGS = { appName: 'Trusted Deal', appEmail: '', currency: 'PKR' };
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
    otps: arr(raw.otps),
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
function blockedCheck(me) { return me && me.blocked ? { ok: false, error: 'Ye account block hai. Trusted Deal se rabta karein.' } : null; }
function adminUser(p) { return { id: p.id, fullName: p.fullName, email: p.email, emailVerified: p.emailVerified, blocked: p.blocked, createdAt: p.createdAt }; }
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
  expireDealCode(d);
  const buyer = db.users.find(u => u.id === d.buyerId);
  const seller = db.users.find(u => u.id === d.sellerId);
  return { ...d, ...codeInfo(d),
    buyer: buyer ? { fullName: buyer.fullName, email: buyer.email } : null,
    seller: seller ? { fullName: seller.fullName, email: seller.email } : null };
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
// ---------- deal code expiry (12 hours, locked 5 Dec 2026) ----------
function newDealCode() { let c; do { c = 'TD-' + (100000 + Math.floor(Math.random() * 900000)); } while (db.deals.some(d => d.dealCode === c)); return c; }
function normalizeDealCode(v) { const t = String(v || '').trim().toUpperCase(); if (!t) return ''; if (/^TD-\d{6}$/.test(t)) return t; if (/^\d{6}$/.test(t)) return 'TD-' + t; return t; }
function codeExpiresAtOf(d) { return d.codeExpiresAt || (d.createdAt + DEAL_CODE_EXPIRY_MS); }
// Deals created before the code system get a code + a 12h window counted
// from their creation time, so old deals behave exactly the same.
function ensureDealCode(d) { if (!d.dealCode) { d.dealCode = newDealCode(); d.codeCreatedAt = d.createdAt; d.codeExpiresAt = codeExpiresAtOf(d); saveDb(); } return d; }
function isCodeExpired(d) { return d.status === 'negotiating' && now() >= codeExpiresAtOf(d); }
// Lazy expiry: ONLY 'negotiating' deals (buyer has not paid/reported yet)
// can expire. Paid / approved / checking / disputed / done deals are NEVER
// expired by the code timer.
function expireDealCode(d) {
  if (!d || !isCodeExpired(d)) return false;
  ensureDealCode(d);
  d.status = 'expired'; d.expiredAt = now(); saveDb();
  const l = db.listings.find(x => x.id === d.listingId); if (l && l.status === 'in-deal') { l.status = 'listed'; saveDb(); }
  db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Deal code expire ho gaya (12 ghante) — buyer ne join/payment nahi ki. Seller naya code bana sakta hai, deal dobara banane ki zaroorat nahi.', type: 'system', createdAt: now() }); saveDb();
  return true;
}
function codeInfo(d) {
  ensureDealCode(d);
  const exp = codeExpiresAtOf(d);
  return { dealCode: d.dealCode, codeExpiresAt: exp,
    codeExpiresInMs: d.status === 'negotiating' ? Math.max(0, exp - now()) : null,
    codeExpired: d.status === 'expired' || isCodeExpired(d) };
}
function dealPublic(d) {
  return { ...d, ...codeInfo(d),
    disclaimer7Days: '7 din ke baad app zimmedar nahi hoga.',
    disclaimerAfterDone: 'Deal mukammal hone ke baad agar baad mein koi masla aaye, ya seller channel wapas le le, to is ka zimmedar app nahi hoga.',
    checkEndsInMs: d.checkEndsAt ? Math.max(0, d.checkEndsAt - now()) : null };
}
function maybeAutoRelease(d) {
  if (!AUTO_RELEASE_AFTER_7_DAYS) return false;
  if (d.status === 'checking-7-day' && d.checkEndsAt && now() >= d.checkEndsAt) {
    d.status = 'done'; d.doneAt = now(); d.doneBy = 'auto-7-day'; saveDb(); return true;
  }
  return false;
}

const routes = {
  'GET /api/health': () => ({ ok: true, service: 'trusted-deal-online', time: new Date().toISOString(),
    users: db.users.length, listings: db.listings.length, chats: db.chats.length, deals: db.deals.length }),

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
    if (!email.includes('@')) return { ok: false, error: 'Sahi email likhein.' };
    const prev = db.otps.find(o => o.email === email);
    if (prev && now() - prev.sentAt < OTP_RESEND_SECONDS * 1000) return { ok: false, error: '60 second wait karein — phir dobara bhej sakte hain.' };
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.otps = db.otps.filter(o => o.email !== email);
    db.otps.push({ email, code: sha(code), expiresAt: now() + OTP_MINUTES * 60 * 1000, sentAt: now() }); saveDb();
    const sent = await sendEmailHttps(email, 'Trusted Deal verification code',
      'Aap ka Trusted Deal verification code: ' + code + '\nYe code 10 minute tak valid hai.');
    if (!sent) {
      if (ALLOW_TEST_OTP) { console.log('[TEST OTP] ' + email + ' -> ' + code + ' (sirf local test mode mein log mein; production mein kabhi client ko nahi bheja jata)'); return { ok: true, sent: false, note: 'Email provider set nahi — code server log mein hai (test mode).' }; }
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

  // ---------- listings (Home) ----------
  'POST /api/createlisting': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    if (!me.emailVerified) return { ok: false, error: 'Pehle apna email verify karein.' };
    const l = { id: uid(), sellerId: me.id, platform: b.platform || 'youtube',
      channelName: String(b.channelName || '').trim(), subscribers: +b.subscribers || 0,
      price: +b.price || 0, currency: b.currency || 'PKR', status: 'listed', createdAt: now() };
    if (!l.channelName || !l.price) return { ok: false, error: 'Channel name aur price zaroori hain.' };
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
    const c = db.chats.find(x => x.id === b.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    const l = db.listings.find(x => x.id === c.listingId);
    if (db.deals.find(d => d.chatId === c.id && ['negotiating', 'pending-approval', 'admin-approved', 'paid-held', 'checking-7-day', 'disputed'].includes(d.status))) return { ok: false, error: 'Is chat ki deal pehle se chal rahi hai.' };
    const price = +b.price || (l ? l.price : 0);
    if (!price || price < 1000) return { ok: false, error: 'Minimum deal Rs 1,000 hai.' };
    const fee = Math.round(price * 0.05);
    const durH = Math.min(Math.max(+b.durationHours || 168, 1), 720); // 1h – 30 days
    const d = { id: uid(), chatId: c.id, listingId: c.listingId, buyerId: c.buyerId, sellerId: c.sellerId,
      channelName: l ? l.channelName : '', subscribers: l ? l.subscribers : 0,
      price, fee, total: price + fee, dealDurationHours: durH,
      currency: 'PKR', status: 'negotiating',
      dealCode: newDealCode(), codeCreatedAt: now(), codeExpiresAt: now() + DEAL_CODE_EXPIRY_MS, buyerJoinedAt: null, expiredAt: null,
      paymentMethod: 'manual', paymentRef: null, paymentHeld: false, paidAt: null, approvedAt: null, checkEndsAt: null,
      doneAt: null, doneBy: null, disputeReason: null, disputeChatId: null, createdAt: now() };
    db.deals.push(d);
    if (l) l.status = 'in-deal';
    db.messages.push({ id: uid(), chatId: c.id, senderId: 'system', text: 'Deal tay ho gayi: ' + d.price + ' PKR — buyer pehle Trusted Deal ko payment karega. Deal code ' + d.dealCode + ' 12 ghante tak valid hai — is ke baad code expire ho jayega.', type: 'deal', createdAt: now() });
    saveDb(); return { ok: true, deal: dealPublic(d) };
  },
  'GET /api/getdeal': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(q.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    expireDealCode(d); maybeAutoRelease(d); return { ok: true, deal: dealPublic(d) };
  },
  // ---------- deal code: join by Deal ID + regenerate (12h expiry) ----------
  // Buyer enters the seller's Deal Code (TD-xxxxxx). Works only while the
  // code is still valid (12h from creation) and the deal is still
  // negotiating. An expired code is rejected — the seller must regenerate.
  'POST /api/joindeal': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const code = normalizeDealCode(b.dealCode || b.code || b.dealId || b.id);
    if (!code) return { ok: false, error: 'Deal code likhein.' };
    const d = db.deals.find(x => x.dealCode === code || x.id === code);
    if (!d) return { ok: false, error: 'Deal code nahi mila — seller se sahi Deal ID lein.' };
    if (expireDealCode(d)) return { ok: false, error: 'Deal code expire ho gaya hai (12 ghante). Seller se naya code lein.' };
    if (d.status === 'expired') return { ok: false, error: 'Deal code expire ho gaya hai (12 ghante). Seller se naya code lein.' };
    if (me.id === d.sellerId) return { ok: true, deal: dealPublic(d), joined: false, note: 'Ye aap ki apni deal hai.' };
    if (me.id !== d.buyerId) return { ok: false, error: 'Ye deal aap ke liye nahi hai — seller se sahi code lein.' };
    if (d.status !== 'negotiating') return { ok: true, deal: dealPublic(d), joined: true };
    if (!d.buyerJoinedAt) { d.buyerJoinedAt = now(); saveDb(); }
    return { ok: true, deal: dealPublic(d), joined: true };
  },
  // Seller regenerates the code for an expired (or still pending) deal:
  // one tap, new TD-xxxxxx, fresh 12 hours, SAME deal — no need to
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
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Seller ne naya Deal code banaya: ' + d.dealCode + ' — 12 ghante tak valid hai.', type: 'system', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // ---------- admin payment approval (approved flow, 5 Dec) ----------
  // Buyer paid manually (Easypaisa/JazzCash/bank to Mister Ibrahim) and says
  // so: deal stays Pending and an approval request appears in the Owner Panel.
  'POST /api/reportpayment': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer payment report kar sakta hai.' };
    if (expireDealCode(d)) return { ok: false, error: 'Deal code expire ho gaya hai (12 ghante). Seller se naya code lein.' };
    if (d.status === 'expired') return { ok: false, error: 'Deal code expire ho gaya hai (12 ghante). Seller se naya code lein.' };
    if (d.status !== 'negotiating') return { ok: false, error: 'Deal is stage par nahi hai.' };
    d.status = 'pending-approval'; d.paymentMethod = String(b.paymentMethod || 'manual');
    d.paymentRef = String(b.paymentRef || '').slice(0, 100); d.paidAt = now(); saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Buyer ne payment bhej di hai (' + d.paymentMethod + '). Admin approval ka intezar hai — tab tak seller channel na de.', type: 'payment', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Admin taps Approve Payment in the Owner Panel -> Pending becomes
  // Admin Approved and the deal STARTS; only now may the seller hand over
  // the channel + login. The check clock runs for the deal's own duration
  // (1h–30d), not a fixed 7 days.
  'POST /api/approvepayment': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'pending-approval') return { ok: false, error: 'Deal approval stage par nahi hai.' };
    d.status = 'admin-approved'; d.paymentHeld = true; d.approvedAt = now();
    d.checkEndsAt = now() + (Math.min(Math.max(+d.dealDurationHours || 168, 1), 720) * 3600 * 1000); saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Admin Approved — deal start ho gayi. Payment Trusted Deal ke paas hold hai. Seller channel + login dega, buyer check karega.', type: 'payment', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Admin rejects a payment-approval request (e.g. payment mili hi nahi):
  // deal goes back to negotiating so the buyer can pay again properly.
  'POST /api/rejectpayment': (b) => {
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'pending-approval') return { ok: false, error: 'Deal approval stage par nahi hai.' };
    d.status = 'negotiating'; d.paymentRef = null; d.paidAt = null; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Admin ne payment approve nahi ki — payment dobara sahi tareeqe se bhejein.', type: 'payment', createdAt: now() }); saveDb();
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
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Payment Trusted Deal ke paas hold hai. Seller channel dega, buyer 7 din check karega.', type: 'payment', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Buyer taps 'Channel Deal Confirm' (Done) -> payment released to seller.
  // Locked rule: deal time is only the MAXIMUM check time — early Confirm
  // releases immediately (no waiting for the full duration). Works for the
  // new admin-approved state and the legacy checking-7-day state.
  'POST /api/markdone': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' }; const bc = blockedCheck(me); if (bc) return bc;
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer Done daba sakta hai.' };
    if (!['admin-approved', 'checking-7-day'].includes(d.status)) return { ok: false, error: 'Deal check stage par nahi hai.' };
    d.status = 'done'; d.doneAt = now(); d.doneBy = me.id; d.paymentHeld = false; saveDb();
    const l = db.listings.find(x => x.id === d.listingId); if (l) l.status = 'sold'; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Buyer ne Channel Deal Confirm dabaa diya — payment seller ko release kar di gayi. Deal mukammal hone ke baad app zimmedar nahi hoga.', type: 'system', createdAt: now() }); saveDb();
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
    if (!['admin-approved', 'checking-7-day'].includes(d.status)) return { ok: false, error: 'Dispute sirf check stage ke andar khul sakta hai.' };
    d.status = 'disputed'; d.disputeReason = String(b.reason || '').slice(0, 500);
    let dc = db.chats.find(x => x.type === 'dispute' && x.dealId === d.id);
    if (!dc) { dc = { id: uid(), type: 'dispute', dealId: d.id, buyerId: d.buyerId, sellerId: d.sellerId, listingId: d.listingId, createdAt: now() }; db.chats.push(dc); }
    d.disputeChatId = dc.id; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Dispute khul gaya — payment freeze hai. Mister Ibrahim faisla karenge.', type: 'system', createdAt: now() });
    db.messages.push({ id: uid(), chatId: dc.id, senderId: 'system', text: 'Dispute chat — sirf buyer aur Admin. Admin poochhenge: kya masla hai? Buyer masla likhe aur screenshot/file proof bhej de.', type: 'system', createdAt: now() }); saveDb();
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

  // ---------- dispute chats with Admin (Owner Panel, OWNER_PIN only) ----------
  'POST /api/admindisputes': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const list = db.chats.filter(c => c.type === 'dispute').map(c => {
      const d = getDeal(c.dealId);
      const buyer = db.users.find(u => u.id === c.buyerId);
      const seller = db.users.find(u => u.id === c.sellerId);
      return { chatId: c.id, dealId: c.dealId, dealStatus: d ? d.status : null,
        price: d ? d.price : null, channelName: d ? d.channelName : '',
        disputeReason: d ? d.disputeReason : null,
        buyer: buyer ? { fullName: buyer.fullName, email: buyer.email } : null,
        seller: seller ? { fullName: seller.fullName, email: seller.email } : null,
        lastMessage: db.messages.filter(m => m.chatId === c.id).slice(-1)[0] || null,
        createdAt: c.createdAt };
    });
    return { ok: true, disputes: list };
  },
  'POST /api/admindisputemessages': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d || !d.disputeChatId) return { ok: false, error: 'Dispute chat nahi mili.' };
    return { ok: true, dealId: d.id, dealStatus: d.status, messages: db.messages.filter(m => m.chatId === d.disputeChatId).map(disputeMessagePublic) };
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
    return { ok: true, approvals: db.deals.filter(d => d.status === 'pending-approval').map(adminDeal) };
  },

  // ---------- direct admin<->user chats (Admin Panel inner "Chats" screen) ----------
  // One direct thread per user; the admin sees the user as Admin in the app.
  'POST /api/admindirectchats': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, chats: verifiedUsers().map(u => {
      const msgs = db.directMessages.filter(m => m.userId === u.id);
      return { userId: u.id, fullName: u.fullName, email: u.email, blocked: u.blocked,
        messagesCount: msgs.length, lastMessage: msgs.slice(-1)[0] ? directMessagePublic(msgs.slice(-1)[0]) : null };
    }) };
  },
  'POST /api/admindirectmessages': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const u = db.users.find(x => x.id === b.userId); if (!u) return { ok: false, error: 'User nahi mila.' };
    return { ok: true, user: adminUser(u), messages: db.directMessages.filter(m => m.userId === u.id).map(directMessagePublic) };
  },
  'POST /api/adminsenddirect': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const u = db.users.find(x => x.id === b.userId); if (!u) return { ok: false, error: 'User nahi mila.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), userId: u.id, senderId: 'admin', text, type: 'text', createdAt: now() };
    db.directMessages.push(m); saveDb(); return { ok: true, message: directMessagePublic(m) };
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
      if (deal) expireDealCode(deal);
      return { ...l, seller: seller ? { fullName: seller.fullName, email: seller.email } : null,
        deal: deal ? { id: deal.id, status: deal.status, price: deal.price, fee: deal.fee, total: deal.total,
          dealCode: deal.dealCode || null, codeExpiresAt: deal.codeExpiresAt || null, codeExpired: deal.status === 'expired',
          paymentMethod: deal.paymentMethod, paymentRef: deal.paymentRef, paidAt: deal.paidAt, approvedAt: deal.approvedAt } : null };
    }) };
  },

  // ---------- admin panel (link only, OWNER_PIN, no user token) ----------
  'POST /api/adminstats': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, users: verifiedUsers().length, totalUsers: db.users.length, listings: db.listings.length, chats: db.chats.length, deals: db.deals.length };
  },
  'POST /api/adminlist': (b) => {
    if (!ownerOk(b)) return { ok: false, error: 'Owner PIN ghalat hai.' };
    return { ok: true, users: verifiedUsers().map(adminUser), deals: db.deals.map(adminDeal),
      dealsByUser: dealsByUser(),
      pendingApprovals: db.deals.filter(d => d.status === 'pending-approval').map(adminDeal),
      disputes: db.chats.filter(c => c.type === 'dispute').map(c => ({ chatId: c.id, dealId: c.dealId,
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
