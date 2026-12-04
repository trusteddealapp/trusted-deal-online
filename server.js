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
const AUTO_RELEASE_AFTER_7_DAYS = process.env.AUTO_RELEASE_AFTER_7_DAYS === '1'; // default OFF — needs Mister Ibrahim's decision
const OWNER_PIN = process.env.OWNER_PIN || '';

function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (e) {
    return { users: [], listings: [], chats: [], messages: [], deals: [], otps: [], sessions: {},
      settings: { appName: 'Trusted Deal', appEmail: '', currency: 'PKR' } };
  }
}
let db = loadDb();
function saveDb() { fs.mkdirSync(path.dirname(DB_FILE), { recursive: true }); fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => Date.now();
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise((res, rej) => { let d = ''; req.on('data', c => { d += c; if (d.length > 25 * 1024 * 1024) req.destroy(); }); req.on('end', () => { try { res(d ? JSON.parse(d) : {}); } catch (e) { res({}); } }); req.on('error', rej); }); }
function auth(req, b) { const t = (b && b.token) || (req && req.headers && req.headers['x-token']); if (!t) return null; const s = db.sessions[t]; if (!s) return null; return db.users.find(p => p.id === s.userId) || null; }
function pubUser(p) { if (!p) return null; const { passwordHash, salt, mobile, ...rest } = p; return rest; }
// Mobile is shown only to the Owner, never to the other side of a chat.
function pubUserForChat(p) { const u = pubUser(p); return u; }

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
function dealPublic(d) {
  return { ...d,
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
    const salt = uid(); const id = uid();
    const p = { id, fullName: name, mobile, email, passwordHash: sha(salt + b.password), salt,
      emailVerified: 0, blocked: 0, createdAt: now(), lastSeen: 0 };
    db.users.push(p); saveDb();
    const token = uid(); db.sessions[token] = { userId: id, createdAt: now() }; saveDb();
    return { ok: true, token, user: pubUser(p), note: 'Ab apne email par aaya Code likh kar verify karein.' };
  },
  'POST /api/login': (b) => {
    const c = String(b.email || '').trim().toLowerCase();
    const p = db.users.find(x => x.email === c);
    if (!p || p.passwordHash !== sha(p.salt + (b.password || ''))) return { ok: false, error: 'Email ya password ghalat hai.' };
    if (p.blocked) return { ok: false, error: 'Ye account block hai. Trusted Deal se rabta karein.' };
    const token = uid(); db.sessions[token] = { userId: p.id, createdAt: now() }; saveDb();
    return { ok: true, token, user: pubUser(p) };
  },
  'GET /api/whoami': (b) => { const me = auth(null, b); return me ? { ok: true, user: pubUser(me) } : { ok: false, error: 'Not logged in.' }; },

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
    const p = db.users.find(x => x.email === email);
    if (p) { p.emailVerified = 1; saveDb(); }
    return { ok: true };
  },

  // ---------- listings (Home) ----------
  'POST /api/createlisting': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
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
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const l = db.listings.find(x => x.id === b.listingId); if (!l) return { ok: false, error: 'Listing nahi mili.' };
    if (l.sellerId === me.id) return { ok: false, error: 'Apni listing par chat nahi.' };
    let c = db.chats.find(x => x.listingId === l.id && x.buyerId === me.id);
    if (!c) { c = { id: uid(), buyerId: me.id, sellerId: l.sellerId, listingId: l.id, createdAt: now() }; db.chats.push(c); saveDb(); }
    return { ok: true, chat: c };
  },
  'GET /api/listchats': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const mine = db.chats.filter(c => c.buyerId === me.id || c.sellerId === me.id);
    return { ok: true, chats: mine.map(c => ({ ...c, other: pubUser(db.users.find(u => u.id === (c.buyerId === me.id ? c.sellerId : c.buyerId))),
      listing: db.listings.find(l => l.id === c.listingId) || null,
      lastMessage: db.messages.filter(m => m.chatId === c.id).slice(-1)[0] || null })) };
  },
  'POST /api/sendmessage': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const c = db.chats.find(x => x.id === b.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    const text = String(b.text || '').trim(); if (!text) return { ok: false, error: 'Message khali hai.' };
    const m = { id: uid(), chatId: c.id, senderId: me.id, text, type: b.type || 'text', createdAt: now() };
    db.messages.push(m); saveDb(); return { ok: true, message: m };
  },
  'GET /api/listmessages': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const c = db.chats.find(x => x.id === q.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    return { ok: true, messages: db.messages.filter(m => m.chatId === c.id) };
  },

  // ---------- deals: 7-day escrow ----------
  'POST /api/createdeal': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const c = db.chats.find(x => x.id === b.chatId); if (!c) return { ok: false, error: 'Chat nahi mili.' };
    if (c.buyerId !== me.id && c.sellerId !== me.id) return { ok: false, error: 'Ye chat aap ki nahi hai.' };
    const l = db.listings.find(x => x.id === c.listingId);
    if (db.deals.find(d => d.chatId === c.id && ['negotiating', 'paid-held', 'checking-7-day', 'disputed'].includes(d.status))) return { ok: false, error: 'Is chat ki deal pehle se chal rahi hai.' };
    const d = { id: uid(), chatId: c.id, listingId: c.listingId, buyerId: c.buyerId, sellerId: c.sellerId,
      channelName: l ? l.channelName : '', subscribers: l ? l.subscribers : 0,
      price: +b.price || (l ? l.price : 0), currency: 'PKR', status: 'negotiating',
      paymentMethod: 'manual', paymentHeld: false, paidAt: null, checkEndsAt: null,
      doneAt: null, doneBy: null, disputeReason: null, createdAt: now() };
    db.deals.push(d);
    if (l) l.status = 'in-deal';
    db.messages.push({ id: uid(), chatId: c.id, senderId: 'system', text: 'Deal tay ho gayi: ' + d.price + ' PKR — buyer pehle Trusted Deal ko payment karega.', type: 'deal', createdAt: now() });
    saveDb(); return { ok: true, deal: dealPublic(d) };
  },
  'GET /api/getdeal': (b, q) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const d = getDeal(q.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id && d.sellerId !== me.id) return { ok: false, error: 'Ye deal aap ki nahi hai.' };
    maybeAutoRelease(d); return { ok: true, deal: dealPublic(d) };
  },
  // Owner (Mister Ibrahim) confirms he received the buyer's payment -> 7-day check starts.
  'POST /api/confirmpayment': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'negotiating') return { ok: false, error: 'Deal is stage par nahi hai.' };
    d.status = 'checking-7-day'; d.paymentHeld = true; d.paidAt = now(); d.checkEndsAt = now() + SEVEN_DAYS_MS; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Payment Trusted Deal ke paas hold hai. Seller channel dega, buyer 7 din check karega.', type: 'payment', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Buyer taps Done after the 7-day check -> payment released to seller.
  'POST /api/markdone': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer Done daba sakta hai.' };
    if (d.status !== 'checking-7-day') return { ok: false, error: 'Deal 7-day check stage par nahi hai.' };
    if (d.checkEndsAt && now() < d.checkEndsAt) return { ok: false, error: '7 din poore nahi hue — Done 7 din ke baad dabayein.' };
    d.status = 'done'; d.doneAt = now(); d.doneBy = me.id; d.paymentHeld = false; saveDb();
    const l = db.listings.find(x => x.id === d.listingId); if (l) l.status = 'sold'; saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Buyer ne Done dabaa diya — payment seller ko release kar di gayi. 7 din ke baad app zimmedar nahi hoga.', type: 'system', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  'POST /api/opendispute': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.buyerId !== me.id) return { ok: false, error: 'Sirf buyer dispute khol sakta hai.' };
    if (d.status !== 'checking-7-day') return { ok: false, error: 'Dispute sirf 7-day check ke andar khul sakta hai.' };
    d.status = 'disputed'; d.disputeReason = String(b.reason || '').slice(0, 500); saveDb();
    db.messages.push({ id: uid(), chatId: d.chatId, senderId: 'system', text: 'Dispute khul gaya — payment freeze hai. Mister Ibrahim faisla karenge.', type: 'system', createdAt: now() }); saveDb();
    return { ok: true, deal: dealPublic(d) };
  },
  // Owner resolves a dispute: release to seller OR refund to buyer.
  'POST /api/ownerresolve': (b) => {
    const me = auth(null, b); if (!me) return { ok: false, error: 'Login karein.' };
    if (!OWNER_PIN || b.ownerPin !== OWNER_PIN) return { ok: false, error: 'Owner PIN ghalat hai.' };
    const d = getDeal(b.dealId); if (!d) return { ok: false, error: 'Deal nahi mili.' };
    if (d.status !== 'disputed') return { ok: false, error: 'Deal disputed stage par nahi hai.' };
    if (b.decision === 'release') { d.status = 'done'; d.doneAt = now(); d.doneBy = 'owner'; d.paymentHeld = false; }
    else if (b.decision === 'refund') { d.status = 'refunded'; d.paymentHeld = false; }
    else return { ok: false, error: "decision 'release' ya 'refund' honi chahiye." };
    saveDb(); return { ok: true, deal: dealPublic(d) };
  },
};

const server = http.createServer(async (req, res) => {
  try {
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
