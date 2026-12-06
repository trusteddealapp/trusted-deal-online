// Trusted Deal v1.4.26 — app + panel harness (local only, jsdom).
// Panel: loads the REAL admin.html in jsdom with a stubbed fetch that
// answers like the live server (PIN testpin123), then drives the UI the
// way Mister Ibrahim does: box tap -> inner screen -> row tap -> detail.
// App: static checks on the index.html extracted from the BUILT APK +
// the shipped chat-list sort comparator executed against sample deals.
// Behavioral app tests: boot the REAL app (build-v31) in jsdom with a
// stubbed fetch — pull-to-refresh on Deals/Home/Profile, My Chats pill
// fix, stale Deal ID clear, Join button hide/show.
// New in v1.4.26: PILL INTO THE HEADER (5 screens) + SMALLER SELLER NAME +
// + 1-HOUR RELEASE TIMER + SELLER MESSAGE IN ENGLISH + LANGUAGE PILL ON
// CHAT/DEALS/PROFILE + PULL-TO-REFRESH ON CHAT + ENGLISH-MODE AUDIT (see
// sections V / A34-A40 / A41-A46 / B29 / D11-D15 below)..
// Kept from v1.4.24: OWNER PAYMENT DETAILS on the buyer Pay screen — the
// "Pay to Trusted Deal Owner" box (server-served, Copy per row, no edit),
// same-name note under Rs. boxes, and the whole "Payment Sent From"
// section REMOVED (sender identity now comes from the logged-in account;
// Rs. methods auto-send the registered mobile, Binance sends none).
// Kept from v1.4.22: STUCK-POPUP FIX — native MainActivity version is
// 31/1.4.26 everywhere, guarded by td1426_version_guard.js. Plus Update
// Now feedback: button flips to Downloading… + disabled, status line
// visible INSIDE the banner card.
// Kept from v1.4.21: update popup CENTRED (flex column: card on top, note below).
// Kept from v1.4.20: 6-box main screen (Deals <-> Chats swapped; Help &
// Support box = 5th, Disputes box = 6th), live count badges (shown only
// when > 0), Disputes list screen reusing the v1.4.19 dispute chat.
// New in v1.4.19: Approval v2 — list ONLY (no release/cancel sections);
// detail by status (approval card / release card gated on buyer
// Confirm / refund card gated on seller return / outcome); Reject
// flow (3 reasons + own reason, buyer re-pays -> fresh row); Refund
// flow (cancel -> channel-returned -> Refund inside the detail).
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('./test-tools/node_modules/jsdom');

const WS = '/home/hatch/workspace';
const PANEL = WS + '/trusted-deal/admin.html';
const APK = WS + '/trusted-deal-apk/TrustedDeal-v1.4.26-release.apk';
const APK_DIR = '/tmp/td1426-apk';
const APP_SRC = WS + '/trusted-deal-apk/build-v31/assets/index.html';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond) {
  if (cond) pass++;
  else { fail++; failures.push(name); console.log('  FAIL: ' + name); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const $ = (sel, doc) => doc.querySelector(sel);
const $$ = (sel, doc) => Array.from(doc.querySelectorAll(sel));
const txt = (el) => (el ? el.textContent : '');
async function waitFor(cond, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 5000)) {
    try { if (cond()) return true; } catch (e) {}
    await sleep(100);
  }
  try { return !!cond(); } catch (e) { return false; }
}

// ---------- canned server data (mirrors the live demo data) ----------
const U1 = { id: 'u-seller', fullName: 'Muhammad Ibrahim', email: 'staribrahimtoru@gmail.com', mobile: '03100906375', emailVerified: 1, blocked: 0, createdAt: Date.now() - 3 * 86400000 };
const U2 = { id: 'u-buyer', fullName: 'Muhammad Fawad', email: 'fawad@test.local', mobile: '03111222333', emailVerified: 1, blocked: 0, createdAt: Date.now() - 3 * 86400000 };
function pendingDeal(id, code, buyerName, buyerMobile) {
  return {
    id: id, dealCode: code, status: 'pending-approval',
    price: 1000, fee: 50, total: 1050, currency: 'Rs.', paymentMethod: 'Easypaisa', payMethod: 'Easypaisa',
    buyerName: buyerName, buyer: { fullName: buyerName, email: buyerName.split(' ')[0].toLowerCase() + '@test.local' },
    sellerName: 'Muhammad Ibrahim', seller: { fullName: 'Muhammad Ibrahim', email: 'staribrahimtoru@gmail.com' },
    paymentSender: { name: buyerName, account: buyerMobile, mobile: buyerMobile },
    paymentProof: { name: 'easypaisa-receipt.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    payDetails: { holderName: 'Muhammad Ibrahim', accountNumber: '03100906375' },
    approvalExpiresAt: Date.now() + 3600000, paidAt: Date.now() - 60000,
    createdAt: Date.now() - 60000,
  };
}
const PENDING_A = pendingDeal('d-penda', 'TD-771234', 'Muhammad Fawad', '03111222333');
const PENDING_B = pendingDeal('d-pendb', 'TD-771235', 'Ali Khan', '03223334444');
const PENDING_C = pendingDeal('d-pendc', 'TD-771236', 'Ahmed Raza', '03334445555');
const DONE = {
  id: 'd-done', dealCode: 'TD-654668', status: 'done',
  price: 1000, fee: 50, total: 1050, currency: 'Rs.', paymentMethod: 'Easypaisa', payMethod: 'Easypaisa',
  buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim', createdAt: Date.now() - 86400000,
  doneAt: Date.now() - 3600000, payDetails: { holderName: 'Muhammad Ibrahim', accountNumber: '03100906375' },
};
const CANCELLED = {
  id: 'd-canc', dealCode: 'TD-269518', status: 'cancelled',
  price: 1000, fee: 50, total: 1050, currency: 'Rs.', paymentMethod: 'Easypaisa',
  buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim', createdAt: Date.now() - 2 * 86400000,
};
const EXPIRED = {
  id: 'd-exp', dealCode: 'TD-225086', status: 'expired',
  price: 1000, fee: 50, total: 1050, currency: 'Rs.', paymentMethod: 'Easypaisa',
  buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim', createdAt: Date.now() - 3 * 86400000,
  expiredAt: Date.now() - 3600000, checkEndsAt: Date.now() - 3600000,
};
const CONFIRMED = {
  id: 'd-conf', dealCode: 'TD-881122', status: 'buyer-confirmed',
  price: 1000, fee: 50, total: 1050, currency: 'Rs.', paymentMethod: 'Easypaisa', payMethod: 'Easypaisa',
  buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim', buyerConfirmedAt: Date.now() - 60000,
  paymentSender: { name: 'Muhammad Fawad', account: '03111222333', mobile: '03111222333' },
  payDetails: { holderName: 'Muhammad Ibrahim', accountNumber: '03100906375' },
  createdAt: Date.now() - 10000,
};
const CHANRET = {
  id: 'd-chanret', dealCode: 'TD-992233', status: 'channel-returned',
  price: 1000, fee: 50, total: 1050, currency: 'Rs.', paymentMethod: 'Easypaisa', payMethod: 'Easypaisa',
  buyerName: 'Bilal Ahmed', sellerName: 'Muhammad Ibrahim',
  paymentSender: { name: 'Bilal Ahmed', account: '03445556666', mobile: '03445556666' },
  payDetails: { holderName: 'Muhammad Ibrahim', accountNumber: '03100906375' },
  createdAt: Date.now() - 5000,
};
const ALL_DEALS = [PENDING_A, PENDING_B, PENDING_C, DONE, CANCELLED, EXPIRED, CONFIRMED, CHANRET];
function findDeal(id) { return ALL_DEALS.find(function (d) { return d.id === id; }); }
// v1.4.19 — Chats redesign stubs: Normal chat rows (demo names; badges
// ONLY on Hammad "2 messages" and Shoaib "1 message", Afnan/Umar none)
// + one disputed deal (TD-905238, buyer Muhammad Ibrahim, seller
// Muhammad Fawad). DISPUTE_MSGS / DIRECT_MSGS are mutable so tests can
// flip the empty state and send messages.
const DISPUTE_ROW = { chatId: 'c-disp905238', dealId: 'd-905238', dealCode: 'TD-905238', dealStatus: 'disputed', price: 1000, fee: 50, total: 1050, currency: 'Rs.', channelName: 'Test Channel', disputeReason: 'Maine isko channel diya, is pe strike tha, is wajah se hua', buyerId: 'u-seller', sellerId: 'u-buyer', buyer: { fullName: 'Muhammad Ibrahim', email: 'staribrahimtoru@gmail.com' }, seller: { fullName: 'Muhammad Fawad', email: 'fawad@test.local' }, lastMessage: { text: 'Maine isko channel diya, is pe strike tha' }, createdAt: Date.now() - 3600000 };
let DISPUTE_MSGS = [
  { senderLabel: 'admin', senderName: 'Admin', text: 'Aapka deal kyun cancel hua?' },
  { senderLabel: 'buyer', senderName: 'Muhammad Ibrahim', text: 'Maine isko channel diya, is pe strike tha, is wajah se hua' },
];
const DIRECT_CHATS = [
  { userId: 'u-hammad', fullName: 'Muhammad Hammad', email: 'hammad@test.local', blocked: 0, messagesCount: 2, unreadCount: 2, lastMessage: { text: 'Meri deal ka masla hai' } },
  { userId: 'u-shoaib', fullName: 'Muhammad Shoaib', email: 'shoaib@test.local', blocked: 0, messagesCount: 1, unreadCount: 1, lastMessage: { text: 'Payment kab milegi?' } },
  { userId: 'u-afnan', fullName: 'Muhammad Afnan', email: 'afnan@test.local', blocked: 0, messagesCount: 0, unreadCount: 0, lastMessage: null },
  { userId: 'u-umar', fullName: 'Muhammad Umar', email: 'umar@test.local', blocked: 0, messagesCount: 0, unreadCount: 0, lastMessage: null },
];
let DIRECT_MSGS = {
  'u-hammad': [
    { senderLabel: 'user', senderName: 'Muhammad Hammad', text: 'Assalam-o-Alaikum' },
    { senderLabel: 'user', senderName: 'Muhammad Hammad', text: 'Meri deal ka masla hai' },
  ],
  'u-shoaib': [{ senderLabel: 'user', senderName: 'Muhammad Shoaib', text: 'Payment kab milegi?' }],
  'u-afnan': [],
  'u-umar': [],
  'u-buyer': [],
};
function approvalsCount() {
  // v1.4.25: mirrors the SERVER counts.approvals (server.js) — an approved
  // deal STAYS counted until the deal is fully done.
  return ALL_DEALS.filter(function (d) {
    return d.status === 'pending-approval' || d.status === 'admin-approved' || d.status === 'buyer-confirmed' || d.status === 'cancel-requested' || d.status === 'channel-returned';
  }).length;
}
const THREAD_CHANRET = {
  id: 'd-chanret', dealCode: 'TD-992233', status: 'channel-returned', price: 1000, fee: 50, total: 1050,
  currency: 'Rs.', buyerName: 'Bilal Ahmed', sellerName: 'Muhammad Ibrahim',
  updatedAt: Date.now() - 1000, createdAt: Date.now() - 5000,
  lastMessage: { senderLabel: 'user', senderName: 'Bilal Ahmed', text: 'Channel wapas le liya' },
};
const THREAD_CONF = {
  id: 'd-conf', dealCode: 'TD-881122', status: 'buyer-confirmed', price: 1000, fee: 50, total: 1050,
  currency: 'Rs.', buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim',
  updatedAt: Date.now() - 2000, createdAt: Date.now() - 10000,
  lastMessage: { senderLabel: 'user', senderName: 'Muhammad Fawad', text: 'Received' },
};
const THREAD_ACTIVE = {
  id: 'd-act', dealCode: 'TD-777001', status: 'admin-approved', price: 2000, fee: 100, total: 2100,
  currency: 'Rs.', buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim',
  updatedAt: Date.now() - 3000, createdAt: Date.now() - 7200000,
  lastMessage: { senderLabel: 'user', senderName: 'Muhammad Fawad', text: 'Channel mil gaya, check kar raha hoon' },
};
const THREAD_DONE = {
  id: 'd-done', dealCode: 'TD-654668', status: 'done', price: 1000, fee: 50, total: 1050,
  currency: 'Rs.', buyerName: 'Muhammad Fawad', sellerName: 'Muhammad Ibrahim',
  updatedAt: Date.now() - 500, createdAt: Date.now() - 86400000,
  lastMessage: { senderLabel: 'admin', senderName: 'Admin', text: 'Payment release kar di' },
};

let stubAdminListCalls = 0; // counts /api/adminlist fetches (panel cache refresh signal)
function stubFetch(url, opts) {
  const u = String(url);
  const ok = (data, status) => Promise.resolve({
    status: status || 200, ok: (status || 200) >= 200 && (status || 200) < 300,
    text: () => Promise.resolve(JSON.stringify(data)),
    json: () => Promise.resolve(data),
  });
  const bodyOf = () => { try { return opts && opts.body ? JSON.parse(opts.body) : {}; } catch (e) { return {}; } };
  if (u.endsWith('/api/health')) return ok({ ok: true, service: 'trusted-deal-online', users: 4, listings: 0, chats: 0, deals: 8 });
  if (u.endsWith('/api/adminstats')) return ok({ ok: true, data: { counts: { users: 2, approvals: approvalsCount(), chats: 4, deals: 8 } } });
  if (u.endsWith('/api/adminlist')) { stubAdminListCalls++; return ok({ ok: true, data: { users: [U1, U2], deals: ALL_DEALS, dealsByUser: [{ userId: 'u-seller', totalDeals: 4, done: 1, refunded: 0 }, { userId: 'u-buyer', totalDeals: 4, done: 1, refunded: 0 }] } }); }
  if (u.endsWith('/api/adminapprovals')) return ok({ ok: true, approvals: ALL_DEALS.filter(function (d) { return d.status === 'pending-approval'; }) });
  if (u.endsWith('/api/admindisputes')) return ok({ ok: true, disputes: [DISPUTE_ROW] });
  if (u.endsWith('/api/admindirectchats')) return ok({ ok: true, chats: DIRECT_CHATS });
  if (u.endsWith('/api/adminproblems')) return ok({
    ok: true, serverOk: true, serverVersion: { code: 31, name: '1.4.26' },
    problems: [{ severity: 'error', kind: 'check-expired', message: 'Deal ka time khatam ho gaya — buyer ne na Confirm kiya na Dispute. Payment hold hai, auto-release nahi hui.', dealCode: 'TD-225086', at: Date.now() - 3600000 }],
    counts: { users: 2, deals: 8, approvals: approvalsCount(), supportOpen: 1 },
  });
  if (u.endsWith('/api/admindirectmessages')) { const uid = bodyOf().userId; return ok({ ok: true, user: { id: uid }, messages: DIRECT_MSGS[uid] || [] }); }
  if (u.endsWith('/api/adminsenddirect')) { const b = bodyOf(); (DIRECT_MSGS[b.userId] = DIRECT_MSGS[b.userId] || []).push({ senderLabel: 'admin', senderName: 'Admin', text: b.text }); return ok({ ok: true, message: { senderLabel: 'admin', text: b.text } }); }
  if (u.endsWith('/api/admindisputemessages')) return ok({ ok: true, dealId: 'd-905238', dealCode: 'TD-905238', dealStatus: 'disputed', messages: DISPUTE_MSGS });
  if (u.endsWith('/api/adminsendmessage')) { DISPUTE_MSGS.push({ senderLabel: 'admin', senderName: 'Admin', text: bodyOf().text }); return ok({ ok: true, message: { senderLabel: 'admin', text: bodyOf().text } }); }
  if (u.endsWith('/api/adminsupportrequests')) return ok({ ok: true, requests: [{ id: 'sup-1', topic: 'Payment problem', status: 'open', user: { fullName: 'Muhammad Fawad', email: 'fawad@test.local' }, createdAt: Date.now() - 3600000, updatedAt: Date.now() - 3600000, lastMessage: { text: 'Meri payment nahi mili' } }], openCount: 1 });
  if (u.endsWith('/api/adminsupportmessages')) return ok({ ok: true, request: { user: { fullName: 'Muhammad Fawad' }, topic: 'Payment problem', status: 'open' }, messages: [{ senderLabel: 'user', senderName: 'Muhammad Fawad', text: 'Meri payment nahi mili' }] });
  if (u.endsWith('/api/approvepayment')) {
    const d = findDeal(bodyOf().dealId);
    if (!d || d.status !== 'pending-approval') return ok({ ok: false, error: 'not pending' });
    d.status = 'admin-approved'; return ok({ ok: true, deal: d });
  }
  if (u.endsWith('/api/rejectpayment')) {
    const b = bodyOf(); const d = findDeal(b.dealId);
    if (!d || d.status !== 'pending-approval') return ok({ ok: false, error: 'not pending' });
    d.status = 'negotiating'; d.paymentRejectReason = b.reason || b.customReason || 'Payment mujhe receive nahi hua';
    return ok({ ok: true, deal: d });
  }
  if (u.endsWith('/api/reportpayment')) {
    const b = bodyOf(); const d = findDeal(b.dealId);
    if (!d) return ok({ ok: false, error: 'not found' });
    d.status = 'pending-approval'; delete d.paymentRejectReason;
    d.paymentSender = { name: b.senderName || 'Muhammad Fawad', account: b.senderAccount || '03111222333' };
    return ok({ ok: true, deal: d });
  }
  if (u.endsWith('/api/adminrelease')) {
    const d = findDeal(bodyOf().dealId);
    if (!d || d.status !== 'buyer-confirmed') return ok({ ok: false, error: 'not confirmed' });
    d.status = 'done'; d.doneAt = Date.now(); return ok({ ok: true, deal: d });
  }
  if (u.endsWith('/api/adminrefund')) {
    const d = findDeal(bodyOf().dealId);
    if (!d || d.status !== 'channel-returned') return ok({ ok: false, error: 'not returned' });
    d.status = 'refunded'; return ok({ ok: true, deal: d });
  }
  if (u.endsWith('/api/admindealthread')) {
    const d = findDeal(bodyOf().dealId);
    return ok({ ok: true, deal: d || null, messages: [] });
  }
  return ok({ ok: false, error: 'stub: unknown ' + u }, 404);
}

async function panelTests() {
  console.log('== P. Panel (jsdom, stubbed server) ==');
  const html = fs.readFileSync(PANEL, 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://trusteddealapp.github.io/trusted-deal-online/admin.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = stubFetch;
      window.confirm = () => true;
      window.scrollTo = () => {};
      window.Element.prototype.scrollIntoView = function () {};
    },
  });
  const { window } = dom;
  const doc = window.document;
  const approvalRows = () => $$('#approvalsList .approval-row', doc);
  const rowByMobile = (m) => approvalRows().find(function (r) { return txt(r.querySelector('.a-mobile')).includes(m); });
  const submitPin = () => { $('#pinForm', doc).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); };
  await sleep(100);
  // PIN submit -> loadPanel (stubbed)
  $('#pinInput', doc) && ($('#pinInput', doc).value = 'testpin123');
  submitPin();
  for (let i = 0; i < 50; i++) { await sleep(100); if ($('#dashboard', doc).classList.contains('show')) break; }
  check('P1 dashboard opens after PIN', $('#dashboard', doc).classList.contains('show'));
  check('P2 PIN form hidden after success (pin-done)', doc.body.classList.contains('pin-done'));
  check('P3 NO problemsBox element anywhere', !doc.getElementById('problemsBox'));
  check('P4 NO "Problem hai" text anywhere on the page', !doc.body.textContent.includes('Problem hai'));
  check('P5 main screen shows 6 boxes in the approved order (Users, Approval, Deals / Chats, Help & Support, Disputes)', $$('#view-main .count-box', doc).length === 6 && $$('#view-main .count-box .lbl', doc).map(e => e.textContent.trim()).join('|') === 'Verified Users|Approval|Deals|Chats|Help & Support|Disputes');
  check('P6 no tab buttons row on main', !doc.querySelector('.tabs .tab-btn'));
  check('P7 no "Connected" text on main', !doc.body.textContent.includes('Connected. Showing'));

  // --- Users inner ---
  $('#boxUsers', doc).click();
  await sleep(50);
  check('P8 Users box opens FULL inner screen (view-users shown, main hidden, body.inner-open)', $('#view-users', doc).classList.contains('show') && !$('#view-main', doc).classList.contains('show') && doc.body.classList.contains('inner-open'));
  check('P9 users count note says 2 verified users', txt($('#usersCountNote', doc)).startsWith('2 verified users'));
  const userCards = $$('#usersViewList .user-card', doc);
  check('P10 two user cards', userCards.length === 2);
  check('P11 each user card has Chat + Block buttons in front', userCards.every(c => c.querySelector('.u-actions .btn-confirm') && c.querySelector('.u-actions .btn-block, .u-actions .btn-unblock')));
  check('P12 user card shows name + Joined date', userCards.every(c => /Muhammad/.test(txt(c)) && /Joined/.test(txt(c))));
  userCards[0].querySelector('.u-main').click();
  await sleep(50);
  check('P13 tap user -> detail opens with Mobile (owner-only)', $('#userDetailBox', doc).style.display !== 'none' && txt($('#userDetailBox', doc)).includes('03100906375'));
  check('P14 detail has Chat with user + Block user', txt($('#userDetailBox', doc)).includes('Chat with user') && txt($('#userDetailBox', doc)).includes('Block user'));
  $('#view-users [data-back="main"]', doc).click();
  await sleep(50);
  check('P15 back returns to main, inner-open removed', $('#view-main', doc).classList.contains('show') && !doc.body.classList.contains('inner-open'));

  // --- Approval v2 inner: list ONLY ---
  $('#boxApproval', doc).click();
  await sleep(50);
  check('P16 Approval box opens inner screen', $('#view-approval', doc).classList.contains('show'));
  check('P17 NO Reports section inside Approval', !txt($('#approvalListWrap', doc)).includes('Reports'));
  check('P18 NO release section on Approval screen (no buyerConfirmedList, no "ready to release" section)', !doc.getElementById('buyerConfirmedList') && !txt($('#view-approval', doc)).includes('Buyer confirmed — ready to release'));
  check('P19 NO cancel section on Approval screen (no cancelRequestsList, no "Buyer ne Cancel kiya" section)', !doc.getElementById('cancelRequestsList') && !txt($('#view-approval', doc)).includes('Buyer ne Cancel kiya'));
  const rows0 = approvalRows();
  check('P20 list shows 5 rows (3 pending + buyer-confirmed + channel-returned), NO big cards in list', rows0.length === 5 && $$('#approvalsList .deal-card', doc).length === 0);
  check('P21 pending row shows NAME on top', txt(rows0[0].querySelector('.a-name')).includes('Muhammad Fawad'));
  check('P22 pending row shows MOBILE NUMBER below the name', txt(rows0[0].querySelector('.a-mobile')).includes('03111222333'));
  check('P23 pending row has Approve + Reject in front (right side)', !!rows0[0].querySelector('.a-actions .btn-approve') && !!rows0[0].querySelector('.a-actions .btn-reject'));
  const confRow = rows0.find(function (r) { return txt(r).includes('Ready to release'); });
  check('P24 buyer-confirmed row has "Ready to release" pill, NO Approve/Reject buttons', !!confRow && !confRow.querySelector('.btn-approve') && !confRow.querySelector('.btn-reject'));
  const chanRow = rows0.find(function (r) { return txt(r).includes('Refund ready'); });
  check('P25 channel-returned row has "Refund ready" pill', !!chanRow);
  check('P26 Approval box count = 5 (pending + release + refund rows)', txt($('#countApproval', doc)) === '5');
  // tap PENDING_A row -> detail
  rows0[0].click();
  await sleep(50);
  check('P27 tap row -> full detail card opens, list hidden', $('#approvalDetailBox', doc).style.display !== 'none' && $('#approvalListWrap', doc).style.display === 'none');
  const detail0 = txt($('#approvalDetailContent', doc));
  check('P28 detail card has Deal Code + amount + fee + total + method + sender', detail0.includes('TD-771234') && detail0.includes('1,000') && detail0.includes('50') && detail0.includes('1,050') && detail0.includes('Easypaisa') && detail0.includes('Muhammad Fawad'));
  check('P29 detail card has screenshot + Approve/Reject/Return-to-Sender', !!$('#approvalDetailContent .approval-shot img', doc) && detail0.includes('Approve') && detail0.includes('Reject') && detail0.includes('Return to Sender'));
  $('#approvalDetailBox [data-back="approval-list"]', doc).click();
  await sleep(50);
  check('P30 detail back returns to the row list', $('#approvalListWrap', doc).style.display !== 'none' && $('#approvalDetailBox', doc).style.display === 'none');
  // --- REJECT flow (approved demo ~22:12 PKT) ---
  const rowC = rowByMobile('03334445555');
  check('P31 reject test row is PENDING_C (Ahmed Raza)', !!rowC && txt(rowC.querySelector('.a-name')).includes('Ahmed Raza'));
  rowC.querySelector('.a-actions .btn-reject').click();
  await sleep(50);
  check('P32 Reject opens "Choose reject reason" modal', $('#rejectModal', doc).classList.contains('show'));
  const rejectRadios = $$('input[name="reject-reason"]', doc);
  check('P33 modal has 3 reasons + own-reason box', rejectRadios.length === 3 && !!$('#rejectCustom', doc) && txt($('#rejectModal', doc)).includes('Payment mujhe receive nahi hua') && txt($('#rejectModal', doc)).includes('Payment screenshot clear nahi hai') && txt($('#rejectModal', doc)).includes('Sender name/number match nahi karta'));
  check('P34 Confirm Reject disabled until a reason is picked', $('#rejectConfirmBtn', doc).disabled === true);
  rejectRadios[0].checked = true;
  rejectRadios[0].dispatchEvent(new window.Event('change', { bubbles: true }));
  await sleep(50);
  check('P35 picking a reason enables Confirm Reject', $('#rejectConfirmBtn', doc).disabled === false);
  $('#rejectConfirmBtn', doc).click();
  const rejectedGone = await waitFor(function () { return approvalRows().length === 4; });
  check('P36 Confirm Reject -> row gone from the list (4 rows left)', rejectedGone);
  check('P37 rejected deal is back to negotiating in the stub', PENDING_C.status === 'negotiating' && PENDING_C.paymentRejectReason === 'Payment mujhe receive nahi hua');
  // buyer pays again -> fresh approval row
  await window.fetch('/api/reportpayment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'x', dealId: 'd-pendc', paymentMethod: 'Easypaisa', senderName: 'Ahmed Raza', senderAccount: '03334445555' }) });
  submitPin();
  const freshBack = await waitFor(function () { return approvalRows().length === 5; });
  check('P38 buyer pays again -> fresh approval row appears (5 rows)', freshBack);
  check('P39 re-report clears the reject reason', !PENDING_C.paymentRejectReason);

  // --- RELEASE flow (approved demo ~22:07 PKT): approve in detail -> release card gated ---
  const rowA = approvalRows()[0];
  rowA.click();
  await sleep(50);
  check('P40 tap PENDING_A row -> detail opens', $('#approvalDetailBox', doc).style.display !== 'none');
  $('#approvalDetailContent .btn-approve', doc).click();
  const relCardShown = await waitFor(function () {
    const d = txt($('#approvalDetailContent', doc));
    return d.includes('Release to seller') && d.includes('Waiting for buyer confirmation');
  });
  check('P41 Approve in detail -> release card appears, Release GATED ("Waiting for buyer confirmation")', relCardShown);
  const relBtn0 = $('#approvalDetailContent .btn-release-big', doc);
  check('P42 Release button is DISABLED before buyer confirms', !!relBtn0 && relBtn0.disabled === true);
  check('P43 seller account written BELOW the Release button (Easypaisa 03100906375)', txt($('#approvalDetailContent', doc)).includes('03100906375') && txt($('#approvalDetailContent', doc)).includes('Easypaisa'));
  // simulate buyer confirms receipt -> Release enables
  PENDING_A.status = 'buyer-confirmed'; PENDING_A.buyerConfirmedAt = Date.now();
  submitPin();
  const relEnabled = await waitFor(function () {
    const b = $('#approvalDetailContent .btn-release-big', doc);
    return !!b && b.disabled === false;
  });
  check('P44 after buyer confirms -> Release button ENABLED', relEnabled);
  $('#approvalDetailContent .btn-release-big', doc).click();
  const relDone = await waitFor(function () {
    const d = txt($('#approvalDetailContent', doc));
    return d.includes('Completed') && !!$('#approvalDetailContent .deal-status.st-done', doc);
  });
  check('P45 Release -> Done outcome in the SAME detail (Completed, green pill)', relDone);
  $('#approvalDetailBox [data-back="approval-list"]', doc).click();
  await sleep(50);

  // --- REFUND flow (approved demo ~22:12 PKT): cancel -> channel-returned -> Refund in detail ---
  const rowB = rowByMobile('03223334444');
  rowB.click();
  await sleep(50);
  $('#approvalDetailContent .btn-approve', doc).click();
  const relGatedB = await waitFor(function () { return txt($('#approvalDetailContent', doc)).includes('Release to seller'); });
  check('P46 approve PENDING_B -> release card gated (as expected)', relGatedB);
  PENDING_B.status = 'cancel-requested';
  submitPin();
  const cancShown = await waitFor(function () {
    const d = txt($('#approvalDetailContent', doc));
    return d.includes('Buyer ne Cancel kiya') && d.includes('Seller channel wapas le');
  });
  check('P47 buyer cancels -> detail shows cancel checklist, NO Refund button yet', cancShown && !$('#approvalDetailContent .btn-refund-big', doc));
  check('P48 cancel-requested detail shows the waiting note', txt($('#approvalDetailContent', doc)).includes('Refund button sirf tab dikhega'));
  PENDING_B.status = 'channel-returned';
  submitPin();
  const refundShown = await waitFor(function () { return !!$('#approvalDetailContent .btn-refund-big', doc); });
  check('P49 seller returns channel -> "Refund to buyer" button appears INSIDE the detail', refundShown);
  check('P50 refund card shows full refund (amount 1,000 + fee 50 = total 1,050)', txt($('#approvalDetailContent', doc)).includes('1,050'));
  $('#approvalDetailContent .btn-refund-big', doc).click();
  const refundDone = await waitFor(function () {
    const d = txt($('#approvalDetailContent', doc));
    return d.includes('Cancelled / Refunded') && !!$('#approvalDetailContent .deal-status.st-cancelled', doc);
  });
  check('P51 Refund -> Cancelled / Refunded outcome in the SAME detail (grey pill)', refundDone);
  $('#approvalDetailBox [data-back="approval-list"]', doc).click();
  await sleep(50);
  check('P52 list now has 3 rows (PENDING_C + CONFIRMED + CHANRET) and count = 3', approvalRows().length === 3 && txt($('#countApproval', doc)) === '3');
  // --- V. v1.4.25: approval STAYS after approve + payout box + 1h release timer ---
  // (mutates stub state, then restores it before the Chats/Q sections —
  // Q1 uses live approvalsCount(), so counts must be back to 3 at the end.)
  // Clipboard stub (defensive: jsdom navigator may be read-only).
  try { Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }, configurable: true }); }
  catch (e) { try { window.navigator.clipboard = { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }; } catch (e2) {} }
  check('V1 approval list has 3 rows before approving (v1.4.25 baseline)', approvalRows().length === 3);
  const rowP = rowByMobile('03334445555');
  rowP.click();
  await sleep(50);
  check('V0 tap PENDING_C row -> detail opens', $('#approvalDetailBox', doc).style.display !== 'none');
  $('#approvalDetailContent .btn-approve', doc).click();
  const relCardShownV = await waitFor(function () { return txt($('#approvalDetailContent', doc)).includes('Release to seller'); });
  check('V1b Approve in detail -> release card appears (gated, waiting for buyer)', relCardShownV);
  $('#approvalDetailBox [data-back="approval-list"]', doc).click();
  await sleep(50);
  check('V2 APPROVAL STAYS: approved deal is STILL in the Approval list (not vanished)', approvalRows().length === 3 && !!rowByMobile('03334445555'));
  const badge3 = await waitFor(function () { return txt($('#countApproval', doc)) === '3'; });
  check('V2b badge count stays 3 after approve (admin-approved still counted)', badge3);
  const rowP2 = rowByMobile('03334445555');
  check('V3 APPROVED row pill says "Approved — Waiting for Release"', !!rowP2 && txt(rowP2).includes('Approved — Waiting for Release'));
  check('V4 approved row is a profile box: avatar + name + mobile + email + deal line', !!rowP2 && !!rowP2.querySelector('.a-avatar') && txt(rowP2).includes('Ahmed Raza') && txt(rowP2).includes('ahmed@test.local') && !!rowP2.querySelector('.a-deal') && txt(rowP2).includes('TD-771236') && txt(rowP2).includes('Rs. 1,000'));
  rowP2.click();
  await sleep(50);
  const pb = $('#approvalDetailContent .payout-box', doc);
  check('V5 payout box: header "Seller ko payment bhejein" + method Easypaisa + holder + number + Copy', !!pb && txt(pb).includes('Seller ko payment bhejein') && txt(pb).includes('Easypaisa') && txt(pb).includes('Muhammad Ibrahim') && txt(pb).includes('03100906375') && !!pb.querySelector('.copy-btn'));
  window.__copied = null;
  pb.querySelector('.copy-btn').click();
  await new Promise(r => setTimeout(r, 30));
  check('V6 Copy copies the EXACT account number only', window.__copied === '03100906375');
  check('V7 Release button is INSIDE the payout box (approved two-step demo)', !!pb.querySelector('.btn-release-big'));
  // V8 Binance: mutate CONFIRMED -> Binance USDT, no holder name.
  // NOTE: postJson() parses res.text(), so the panel caches are COPIES —
  // a stub mutation is invisible until submitPin() re-fetches (loadPanel).
  const CONF = ALL_DEALS.find(d => d.dealCode === 'TD-881122');
  CONF.payMethod = 'Binance USDT'; CONF.payDetails = { usdtAddress: 'TTestTrc20Address1234567890ABCDEF', holderName: '' };
  const listCallsBefore = stubAdminListCalls;
  submitPin();
  // The panel script is an IIFE, so its caches are not on window — watch the
  // stub instead: loadPanel re-fetches /api/adminlist, and the render lands
  // in microtasks before waitFor's next poll, so the detail is fresh after.
  const binCache = await waitFor(function () { return stubAdminListCalls > listCallsBefore; });
  check('V8a panel cache re-fetched with the Binance mutation', binCache);
  $('#approvalDetailBox [data-back="approval-list"]', doc).click();
  await sleep(50);
  const rowConf = rowByMobile('03111222333');
  rowConf.click();
  await sleep(50);
  const pbB = $('#approvalDetailContent .payout-box', doc);
  check('V8 Binance box: big "Binance USDT" + big "TRC20" on its own line + bare address + Copy', !!pbB && txt(pbB).includes('Binance USDT') && txt(pbB).includes('TRC20') && txt(pbB).includes('TTestTrc20Address1234567890ABCDEF') && !!pbB.querySelector('.copy-btn'));
  check('V9 Binance name is OPTIONAL: any name line is marked "(optional)" (falls back to the seller account name)', !!pbB && (!txt(pbB).includes('Name:') || txt(pbB).includes('(optional)')));
  window.__copied = null;
  pbB.querySelector('.copy-btn').click();
  await new Promise(r => setTimeout(r, 30));
  check('V10 TRC20 COPY-SAFETY: Copy copies ONLY the bare address, never the word "TRC20"', window.__copied === 'TTestTrc20Address1234567890ABCDEF' && !/TRC20/.test(window.__copied || ''));
  // V11 Bank: mutate CONFIRMED -> Bank Transfer with IBAN + account number.
  CONF.payMethod = 'Bank Transfer'; CONF.payDetails = { bankName: 'UBL', holderName: 'Test Owner', iban: 'PK00TESTIBAN1234567890', accountNumber: '1234567890' };
  submitPin();
  const bankShown = await waitFor(function () { return txt($('#approvalDetailContent', doc)).includes('PK00TESTIBAN1234567890'); });
  check('V11a Bank detail re-rendered after submitPin', bankShown);
  const pbK = $('#approvalDetailContent .payout-box', doc);
  check('V11 Bank box: bank name + holder + IBAN + Copy + account number + Copy', !!pbK && txt(pbK).includes('UBL') && txt(pbK).includes('Test Owner') && txt(pbK).includes('PK00TESTIBAN1234567890') && txt(pbK).includes('1234567890') && pbK.querySelectorAll('.copy-btn').length >= 2);
  window.__copied = null;
  pbK.querySelectorAll('.copy-btn')[0].click();
  await new Promise(r => setTimeout(r, 30));
  check('V12 IBAN Copy copies the IBAN exactly', window.__copied === 'PK00TESTIBAN1234567890');
  // V13 1-hour release timer: CONFIRMED confirmed 1 minute ago -> ticking countdown.
  CONF.payMethod = 'Easypaisa'; CONF.payDetails = { holderName: 'Muhammad Fawad', accountNumber: '03100906376' };
  CONF.buyerConfirmedAt = Date.now() - 60000;
  submitPin();
  const timerFresh = await waitFor(function () { var t = $('#approvalDetailContent [data-release-deadline]', doc); return !!t && t.getAttribute('data-release-deadline') === String(CONF.buyerConfirmedAt + 3600000); });
  check('V13a timer re-rendered from the fresh buyerConfirmedAt', timerFresh);
  const timerEl = $('#approvalDetailContent [data-release-deadline]', doc);
  check('V13 READY TO RELEASE shows the 1h countdown ticking (58-59 min left)', !!timerEl && /^⏱ Release within 5[89]:\d\d$/.test(txt(timerEl)));
  check('V14 NO auto-release: Release button still present + enabled while timer runs', !!$('#approvalDetailContent .btn-release-big', doc) && !$('#approvalDetailContent .btn-release-big', doc).disabled);
  CONF.buyerConfirmedAt = Date.now() - 3700000; // 61m40s ago -> past zero
  submitPin();
  const expiredShown = await waitFor(function () { var t = $('#approvalDetailContent [data-release-deadline]', doc); return t && txt(t).includes('Release time over'); });
  check('V15 timer at zero shows "Release time over — release pending" (no auto-release)', expiredShown);
  check('V16 Release button STILL available after the timer expires', !!$('#approvalDetailContent .btn-release-big', doc) && !$('#approvalDetailContent .btn-release-big', doc).disabled);
  // Restore stub state so the Chats/Q sections see the original counts.
  PENDING_C.status = 'pending-approval';
  CONF.payMethod = 'Easypaisa'; CONF.payDetails = { holderName: 'Muhammad Fawad', accountNumber: '03100906376' };
  CONF.buyerConfirmedAt = Date.now() - 60000;
  $('#approvalDetailBox [data-back="approval-list"]', doc).click();
  await sleep(50);
  check('V17 stub restored: approval list back to 3 rows, counts intact', approvalRows().length === 3 && approvalsCount() === 3);
  $('#view-approval [data-back="main"]', doc).click();
  await sleep(50);

  // --- Chats inner (v1.4.19 redesign): tap Chats -> Inbox DIRECTLY,
  // two sections (Normal chat, then Dispute chat below). NO "Help &
  // Support" anywhere on this screen (user order 5 Dec 2026 ~23:04 PKT).
  // --- 
  $('#boxChats', doc).click();
  await sleep(100);
  check('P53 Chats box opens inner screen', $('#view-chats', doc).classList.contains('show'));
  check('P54 header is "Inbox — Chats" and NO "Help & Support" anywhere on the Chats screen', txt($('#view-chats h2', doc)).includes('Inbox — Chats') && !txt($('#view-chats', doc)).includes('Help & Support'));
  const normalRows = $$('#normalChatsList .direct-item', doc);
  check('P55 Normal chat renders 4 user rows (Hammad, Shoaib, Afnan, Umar)', normalRows.length === 4 && ['Muhammad Hammad', 'Muhammad Shoaib', 'Muhammad Afnan', 'Muhammad Umar'].every(n => txt($('#normalChatsList', doc)).includes(n)));
  check('P56 every Normal row has a ">" arrow', normalRows.every(r => txt(r).includes('›')));
  const hammadRow = normalRows.find(r => txt(r).includes('Muhammad Hammad'));
  const shoaibRow = normalRows.find(r => txt(r).includes('Muhammad Shoaib'));
  const afnanRow = normalRows.find(r => txt(r).includes('Muhammad Afnan'));
  const umarRow = normalRows.find(r => txt(r).includes('Muhammad Umar'));
  check('P57 unread badges: Hammad "2 messages", Shoaib "1 message", Afnan + Umar NO badge', txt(hammadRow).includes('2 messages') && txt(shoaibRow).includes('1 message') && !txt(afnanRow).includes('message') && !txt(umarRow).includes('message'));
  const dispRows = $$('#inboxDisputesList .direct-item', doc);
  check('P58 Dispute chat section: disputed user with red Dispute pill + Deal TD-905238 (TD code, never hex id)', dispRows.length === 1 && txt(dispRows[0]).includes('Dispute') && txt(dispRows[0]).includes('Muhammad Ibrahim') && txt(dispRows[0]).includes('Deal TD-905238') && !/Deal [0-9a-f]{20,}/.test(txt(dispRows[0])));
  check('P59 NO Complete deal / Cancel deal row labels in the Chats screen', !txt($('#view-chats', doc)).includes('Complete deal') && !txt($('#view-chats', doc)).includes('Cancel deal'));
  // tap a Normal row -> direct chat in a NEW FULL screen
  hammadRow.click();
  await sleep(100);
  check('P60 Normal row opens its chat in a NEW FULL screen (view-direct-chat, Chats hidden)', $('#view-direct-chat', doc).classList.contains('show') && !$('#view-chats', doc).classList.contains('show'));
  check('P61 direct chat header shows the user name (fallback to direct-chat list) + message box present', txt($('#directChatTitle', doc)).includes('Muhammad Hammad') && !!$('#directReplyInput', doc) && !!$('#directSendBtn', doc));
  $('#view-direct-chat [data-back="chats"]', doc).click();
  await sleep(50);
  check('P62 direct chat back returns to the Chats screen', $('#view-chats', doc).classList.contains('show'));
  // tap the Dispute row -> dispute chat in a NEW FULL screen
  $$('#inboxDisputesList .direct-item', doc)[0].click();
  await sleep(100);
  check('P63 Dispute row opens a NEW FULL dispute screen (header "Dispute — TD-905238")', $('#view-dispute-chat', doc).classList.contains('show') && !$('#view-chats', doc).classList.contains('show') && txt($('#disputeChatTitle', doc)).includes('Dispute — TD-905238'));
  const dispTxt = txt($('#view-dispute-chat', doc));
  check('P64 dispute screen: summary (Amount/Fee/Total) + ONE reply box + Release/Refund + "Chat with seller" entry, NO "Send to seller"', dispTxt.includes('Amount:') && dispTxt.includes('Fee 5%:') && dispTxt.includes('Total:') && !!$('#disputeReplyInput', doc) && !!$('#disputeReleaseBtn', doc) && !!$('#disputeRefundBtn', doc) && !!$('#disputeSellerChatBtn', doc) && !dispTxt.includes('Send to seller') && !$('#disputeSellerInput', doc) && !$('#disputeSellerSendBtn', doc));
  // seller chat from the dispute screen
  $('#disputeSellerChatBtn', doc).click();
  await sleep(100);
  check('P65 "Chat with seller" opens the seller chat in its OWN NEW FULL screen (seller name + TD code, own message box)', $('#view-seller-chat', doc).classList.contains('show') && !$('#view-dispute-chat', doc).classList.contains('show') && txt($('#sellerChatTitle', doc)).includes('Muhammad Fawad') && txt($('#sellerChatSub', doc)).includes('Deal TD-905238') && !!$('#sellerReplyInput', doc) && !!$('#sellerSendBtn', doc));
  $('#view-seller-chat [data-back="dispute-chat"]', doc).click();
  await sleep(50);
  check('P65b seller chat back returns to the dispute screen', $('#view-dispute-chat', doc).classList.contains('show'));
  $('#view-dispute-chat [data-back="chats"]', doc).click();
  await sleep(50);
  // New Chat empty state: stub returns no messages for the dispute now
  DISPUTE_MSGS = [];
  $$('#inboxDisputesList .direct-item', doc)[0].click();
  await sleep(100);
  check('P65c dispute with no messages shows the "New Chat" label', txt($('#disputeMessages', doc)).includes('New Chat'));
  $('#view-dispute-chat [data-back="chats"]', doc).click();
  await sleep(50);
  // direct send: admin replies to Hammad, message appears
  $$('#normalChatsList .direct-item', doc).find(r => txt(r).includes('Muhammad Hammad')).click();
  await sleep(100);
  $('#directReplyInput', doc).value = 'Walekum Assalam — bataiye kya masla hai?';
  $('#directSendBtn', doc).click();
  const sentShown = await waitFor(function () { return txt($('#directMessages', doc)).includes('Walekum Assalam — bataiye kya masla hai?'); });
  check('P65d admin reply in a Normal chat sends + shows in the thread', sentShown);
  $('#view-direct-chat [data-back="chats"]', doc).click();
  await sleep(50);
  $('#view-chats [data-back="main"]', doc).click();
  await sleep(50);

  // --- v1.4.20: 6-box badges + Help & Support box + Disputes box ---
  // Badge values come from the live stub data: Approval = approvalsCount()
  // (pending + buyer-confirmed + cancel-requested + channel-returned, as
  // mutated by the Approval tests above); Help & Support = 1 open request
  // + 1 report; Disputes = 1 open dispute.
  const badgeVisible = (id) => { const el = doc.getElementById(id); return !!el && el.style.display !== 'none' && el.textContent !== ''; };
  check('Q1 Approval badge visible, count = live approval count', badgeVisible('badgeApproval') && txt($('#badgeApproval', doc)) === String(approvalsCount()) && txt($('#countApproval', doc)) === String(approvalsCount()));
  check('Q2 Help & Support badge visible, count = 2 (1 open request + 1 report)', badgeVisible('badgeSupport') && txt($('#badgeSupport', doc)) === '2' && txt($('#countSupport', doc)) === '2');
  check('Q3 Disputes badge visible, count = 1 (one open dispute)', badgeVisible('badgeDisputes') && txt($('#badgeDisputes', doc)) === '1' && txt($('#countDisputes', doc)) === '1');
  check('Q4 boxes WITHOUT badges (Users / Deals / Chats) have no badge element', !$('#badgeUsers', doc) && !$('#badgeDeals', doc) && !$('#badgeChats', doc));
  // Help & Support box -> the existing view-support screen
  $('#boxSupport', doc).click();
  await sleep(100);
  check('Q5 Help & Support box opens view-support (header "Help & Support", 1 open request, Reports row)', $('#view-support', doc).classList.contains('show') && !$('#view-main', doc).classList.contains('show') && txt($('#view-support h2', doc)).includes('Help & Support') && txt($('#supportOpenCount', doc)).includes('1 open request') && txt($('#reportsList', doc)).includes('Deal ka time khatam ho gaya'));
  $('#view-support [data-back="main"]', doc).click();
  await sleep(50);
  check('Q6 Help & Support back returns to the main screen', $('#view-main', doc).classList.contains('show'));
  // Disputes box -> the new list screen
  $('#boxDisputes', doc).click();
  await sleep(100);
  check('Q7 Disputes box opens view-disputes (header "Disputes")', $('#view-disputes', doc).classList.contains('show') && !$('#view-main', doc).classList.contains('show') && txt($('#view-disputes h2', doc)).includes('Disputes'));
  const dispListRows = $$('#disputesList .direct-item', doc);
  check('Q8 disputes header count comes from the SAME list (1 open dispute = 1 row)', txt($('#disputesCountNote', doc)).includes('1 open dispute') && dispListRows.length === 1);
  check('Q9 dispute row: Deal TD-905238 + buyer + seller + Rs. 1,000 + red Disputed pill + "Chat" option, NO hex id', dispListRows.length === 1 && txt(dispListRows[0]).includes('Deal TD-905238') && txt(dispListRows[0]).includes('Muhammad Ibrahim') && txt(dispListRows[0]).includes('Muhammad Fawad') && txt(dispListRows[0]).includes('Rs. 1,000') && txt(dispListRows[0]).includes('Disputed') && txt(dispListRows[0]).includes('Chat') && !/Deal [0-9a-f]{20,}/.test(txt(dispListRows[0])));
  check('Q10 dispute row shows the ACTUAL buyer problem text from the server (not sample English)', txt(dispListRows[0]).includes('Maine isko channel diya, is pe strike tha, is wajah se hua'));
  // tap the row -> the EXISTING dispute chat screen (reused)
  dispListRows[0].click();
  await sleep(100);
  check('Q11 dispute-list row opens the EXISTING dispute chat (header "Dispute — TD-905238", summary + one reply box + Release/Refund)', $('#view-dispute-chat', doc).classList.contains('show') && !$('#view-disputes', doc).classList.contains('show') && txt($('#disputeChatTitle', doc)).includes('Dispute — TD-905238') && txt($('#disputeDealSummary', doc)).includes('Amount:') && txt($('#disputeDealSummary', doc)).includes('Fee 5%:') && txt($('#disputeDealSummary', doc)).includes('Total:') && !!$('#disputeReplyInput', doc) && !!$('#disputeReleaseBtn', doc) && !!$('#disputeRefundBtn', doc));
  check('Q12 dispute summary shows the ACTUAL problem text (user message, not sample text)', txt($('#disputeDealSummary', doc)).includes('Maine isko channel diya, is pe strike tha, is wajah se hua'));
  check('Q13 dispute chat back returns to the DISPUTES list (where it came from)', !!$('#view-dispute-chat [data-back="disputes"]', doc));
  $('#view-dispute-chat [data-back="disputes"]', doc).click();
  await sleep(50);
  check('Q14 back lands on the Disputes list (not Chats)', $('#view-disputes', doc).classList.contains('show'));
  $('#view-disputes [data-back="main"]', doc).click();
  await sleep(50);
  // Chats -> Inbox Dispute section still works alongside the new box
  $('#boxChats', doc).click();
  await sleep(100);
  const dispRows2 = $$('#inboxDisputesList .direct-item', doc);
  check('Q15 Chats -> Inbox Dispute section STILL works (1 disputed row, TD-905238)', dispRows2.length === 1 && txt(dispRows2[0]).includes('Deal TD-905238'));
  $('#view-chats [data-back="main"]', doc).click();
  await sleep(50);

  // --- Deals inner: 3-cell summary + green Completed ---
  $('#boxDeals', doc).click();
  await sleep(50);
  check('P66 Deals box opens inner screen', $('#view-deals', doc).classList.contains('show'));
  const cells = $$('#dealsSummary .pg-cell', doc);
  check('P67 summary has exactly THREE cells', cells.length === 3);
  check('P68 cell 1: Total deals done = 8', txt(cells[0]).includes('8') && txt(cells[0]).includes('Total deals done'));
  check('P69 cell 2: Cancelled = 2 (expired NOT counted)', txt(cells[1]).includes('2') && txt(cells[1]).includes('Cancelled'));
  check('P70 cell 3: Profit (5%) = Rs. 150 (done 50 + done 50 + buyer-confirmed 50)', txt(cells[2]).includes('Rs. 150') && txt(cells[2]).includes('Profit'));
  const dealCards = $$('#dealsViewList .deal-card', doc);
  check('P71 eight history rows, NO action buttons on any card', dealCards.length === 8 && dealCards.every(c => !c.querySelector('button')));
  const doneBadge = Array.from(dealCards).find(c => txt(c).includes('TD-654668')).querySelector('.deal-status');
  check('P72 Completed badge is GREEN (st-done class)', doneBadge.className.includes('st-done'));
  const cancBadge = Array.from(dealCards).find(c => txt(c).includes('TD-269518')).querySelector('.deal-status');
  check('P73 Cancelled badge is grey (st-cancelled)', cancBadge.className.includes('st-cancelled'));
  const expBadge = Array.from(dealCards).find(c => txt(c).includes('TD-225086')).querySelector('.deal-status');
  check('P74 Expired badge is red (st-expired)', expBadge.className.includes('st-expired'));
  check('P75 wipe button present on Deals screen (accounts stay)', !!$('#wipeDemosBtn', doc) && txt($('#wipeDemosBtn', doc)).includes('accounts stay'));
  window.close();
}

async function panelZeroBadgeTests() {
  console.log('== Z. Panel badges hidden at count 0 (second boot, empty stubs) ==');
  function stubZero(url, opts) {
    const u = String(url);
    if (u.endsWith('/api/admindisputes')) return Promise.resolve({ status: 200, ok: true, text: () => Promise.resolve(JSON.stringify({ ok: true, disputes: [] })), json: () => Promise.resolve({ ok: true, disputes: [] }) });
    if (u.endsWith('/api/adminproblems')) return Promise.resolve({ status: 200, ok: true, text: () => Promise.resolve(JSON.stringify({ ok: true, serverOk: true, serverVersion: { code: 31, name: '1.4.26' }, problems: [], counts: { users: 2, deals: 8, approvals: approvalsCount(), supportOpen: 0 } })), json: () => Promise.resolve({ ok: true, serverOk: true, serverVersion: { code: 31, name: '1.4.26' }, problems: [], counts: { users: 2, deals: 8, approvals: approvalsCount(), supportOpen: 0 } }) });
    if (u.endsWith('/api/adminsupportrequests')) return Promise.resolve({ status: 200, ok: true, text: () => Promise.resolve(JSON.stringify({ ok: true, requests: [], openCount: 0 })), json: () => Promise.resolve({ ok: true, requests: [], openCount: 0 }) });
    return stubFetch(url, opts);
  }
  const html = fs.readFileSync(PANEL, 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://trusteddealapp.github.io/trusted-deal-online/admin.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = stubZero;
      window.confirm = () => true;
      window.scrollTo = () => {};
      window.Element.prototype.scrollIntoView = function () {};
    },
  });
  const { window } = dom;
  const doc = window.document;
  $('#pinInput', doc) && ($('#pinInput', doc).value = 'testpin123');
  $('#pinForm', doc).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  for (let i = 0; i < 50; i++) { await sleep(100); if ($('#dashboard', doc).classList.contains('show')) break; }
  await sleep(200);
  const badgeHidden = (id) => { const el = doc.getElementById(id); return !!el && el.style.display === 'none'; };
  check('Z1 Help & Support badge HIDDEN when 0 open requests + 0 reports', badgeHidden('badgeSupport') && txt($('#countSupport', doc)) === '0');
  check('Z2 Disputes badge HIDDEN when 0 open disputes', badgeHidden('badgeDisputes') && txt($('#countDisputes', doc)) === '0');
  check('Z3 Approval badge still VISIBLE when approvals exist (only zero counts hide)', !badgeHidden('badgeApproval') && txt($('#badgeApproval', doc)) === String(approvalsCount()));
  $('#boxDisputes', doc).click();
  await sleep(100);
  check('Z4 empty Disputes list: "No open disputes right now." + 0 count note, no rows', txt($('#disputesList', doc)).includes('No open disputes right now.') && txt($('#disputesCountNote', doc)).includes('Koi open dispute nahi hai.') && $$('#disputesList .direct-item', doc).length === 0);
  window.close();
}

async function appTests() {
  console.log('== A. App (built APK index.html) ==');
  const { execSync } = require('child_process');
  try { execSync('rm -rf ' + APK_DIR + ' && mkdir -p ' + APK_DIR); } catch (e) {}
  execSync('unzip -o -q "' + APK + '" assets/index.html -d ' + APK_DIR, { stdio: 'ignore' });
  const appHtml = fs.readFileSync(APK_DIR + '/assets/index.html', 'utf8');
  check('A1 APK index.html versionCode 31', appHtml.includes('CURRENT_VERSION_CODE = 31'));
  check('A2 APK index.html versionName 1.4.26', appHtml.includes("CURRENT_VERSION_NAME = '1.4.26'"));
  check('A3 Completed pill is GREEN in app CSS', /\.cl-pill-completed\s*\{\s*background:\s*#dcf5e3;\s*color:\s*#067647;/.test(appHtml));
  check('A4 Cancelled pill stays grey, Expired stays red', /\.cl-pill-cancelled\s*\{[^}]*#e5e7eb/.test(appHtml) && /\.cl-pill-expired\s*\{[^}]*#fef1f0/.test(appHtml));
  check('A5 chat-list sort code present (completed -> bottom)', appHtml.includes("vd = vd.slice().sort(function (a, b)"));
  const m = appHtml.match(/vd = vd\.slice\(\)\.sort\(function \(a, b\) \{([\s\S]*?)\n          \}\);/);
  check('A6 sort block extractable from shipped file', !!m);
  if (m) {
    const cmp = new Function('a', 'b', m[1]);
    const sample = [
      { id: 'TD-654668', status: 'completed', createdAt: 3000 },
      { id: 'TD-777001', status: 'admin-approved', createdAt: 1000 },
      { id: 'TD-269518', status: 'cancelled', createdAt: 2000 },
      { id: 'TD-881122', status: 'buyer-confirmed', createdAt: 4000 },
    ];
    const sorted = sample.slice().sort(cmp).map(d => d.id);
    check('A7 shipped sort: completed LAST, active newest-first', JSON.stringify(sorted) === JSON.stringify(['TD-881122', 'TD-269518', 'TD-777001', 'TD-654668']));
  }
  check('A8 v1.4.16 kept: no categories', !/categor/i.test(appHtml));
  check('A9 v1.4.16 kept: no Payoneer / Perfect Money / PayPal', !/payoneer|perfect money|paypal/i.test(appHtml));
  check('A10 v1.4.16 kept: no ₹ anywhere', !/₹/.test(appHtml));
  check('A11 v1.4.16 kept: Binance USDT label + currency toggle', appHtml.includes('value="Binance USDT"') && appHtml.includes('id="cd-cur-rs"') && appHtml.includes('id="cd-cur-usd"'));
  check('A12 v1.4.16 kept: buyer method filter + seller waiting in app, manual release in panel', appHtml.includes('filterPayMethods') && appHtml.includes('Send your item to the buyer in the chat (WhatsApp, Messenger or Instagram)') && fs.readFileSync(PANEL, 'utf8').includes('/api/adminrelease'));
  check('A13 v1.4.16 kept: Confirm/Cancel buttons + seller return', appHtml.includes('chat-confirm-btn') && appHtml.includes('chat-cancel-btn') && appHtml.includes('Channel taken back'));
  check('A14 pull-to-refresh routes per screen: refreshAll calls syncServerDeals (deals/home) + refreshProfile (profile)', /function refreshAll\(\)[\s\S]*?syncServerDeals\(\)[\s\S]*?refreshProfile\(\)/.test(appHtml) && appHtml.includes("if (_id === 'screen-deals'"));
  check('A15 refreshProfile fetches /api/whoami + saveSession + renderProfile', /function refreshProfile\(\)[\s\S]*?\/api\/whoami[\s\S]*?saveSession\(authToken, data\.user\)[\s\S]*?renderProfile\(\)/.test(appHtml));
  check('A16 reject flow in app: buyer-only "Payment rejected" + reason + "Send Payment Again"', appHtml.includes('isPaymentRejected') && appHtml.includes('Payment rejected') && appHtml.includes('Send Payment Again') && appHtml.includes('paymentRejectReason'));
  check('A17 pull stays SILENT: no "Pull down to refresh" text, no spinner', !/Pull down to refresh/i.test(appHtml) && !/ptr-spinner|pull-spinner/i.test(appHtml));
  check('A18 pill fix: pill markup is INSIDE .chat-card-main (own line below amount)', /chat-card-main[\s\S]{0,400}cl-pill/.test(appHtml) && appHtml.includes("'<span class=\"cl-pill ' + pill[1] + '\">' + pill[0] + '</span></span></button>'"));
  check('A19 pill fix CSS: .chat-card-main .cl-pill max-width 100% + wrapping (no 118px cap inside the card)', /\.chat-card-main \.cl-pill\s*\{[^}]*max-width:\s*100%[^}]*white-space:\s*normal/.test(appHtml));
  check('A20 stale-ID fix: clearCreateSuccess hides #cd-created + clears #cd-new-id/#cd-msg, wired to create-new-btn + doCreateDeal start', appHtml.includes('function clearCreateSuccess()') && appHtml.includes("clearCreateSuccess(); show('create')") && /function doCreateDeal\(amount\) \{\s*clearCreateSuccess\(\);/.test(appHtml));
  check('A21 join-button fix: setJoinFindBtn hides #jp-find-btn on details, shows it on fresh open + error paths', appHtml.includes('function setJoinFindBtn(show)') && appHtml.includes('setJoinFindBtn(false)') && appHtml.includes('setJoinFindBtn(true)'));
  check('A22 v1.4.19: "Chat with Admin" button GONE from the deal chat (both sides — one shared screen)', !appHtml.includes('id="chat-admin-btn"') && !appHtml.includes("getElementById('chat-admin-btn')"));
  check('A23 v1.4.19: openAdminChat KEPT + still wired to the Profile Help & Support card', appHtml.includes('function openAdminChat()') && appHtml.includes("getElementById('hs-admin-card')") && /getElementById\('hs-admin-card'\)\.addEventListener\('click', function \(\) \{ openAdminChat\(\); \}\)/.test(appHtml));
  check('A24 v1.4.20: deal-chat party box HTML + CSS (buyer purple / seller blue)', appHtml.includes('id="chat-party-box"') && appHtml.includes('id="chat-party-lbl"') && appHtml.includes('id="chat-party-name"') && appHtml.includes('id="chat-party-you"') && appHtml.includes('.chat-party-buyer { background: #e9d5ff') && appHtml.includes('.chat-party-seller { background: #bfdbfe'));
  check('A25 v1.4.20: renderChat fills the party box by role with REAL names (no hardcoded demo names)', appHtml.includes("partyBox.className = 'chat-party chat-party-buyer'") && appHtml.includes("partyBox.className = 'chat-party chat-party-seller'") && appHtml.includes("'You are the Buyer — ' + bName") && appHtml.includes("'You are the Seller — ' + sName") && !/chat-party-name'\)\.textContent = 'Muhammad/.test(appHtml));
  check('A26 v1.4.22: update popup CENTRED — .update-banner is flex COLUMN (card on top, note below), centred both ways', /\.update-banner\s*\{[^}]*flex-direction:\s*column[^}]*align-items:\s*center[^}]*justify-content:\s*center/.test(appHtml));
  check('A27 v1.4.22: banner markup — .update-card FIRST, .ub-outside-note SECOND (note BELOW the card), Update Now only, no Later', (function () { var b = appHtml.indexOf('id="update-banner"'); var c = appHtml.indexOf('class="update-card"', b); var n = appHtml.indexOf('class="ub-outside-note"', b); var slice = appHtml.slice(b, b + 2500); return b > -1 && c > b && n > c && slice.includes('id="update-now-btn"') && !slice.includes('update-later') && !/>Later</.test(slice); })());
  const mainAct = fs.readFileSync(WS + '/trusted-deal-apk/build-v31/src/com/trusteddeal/app/MainActivity.java', 'utf8');
  check('A28 v1.4.26 version constants: native MainActivity CURRENT_VERSION_CODE = 31 / 1.4.26 (was 17 / 1.4.12, stale since v1.4.12)', mainAct.includes('CURRENT_VERSION_CODE = 31') && mainAct.includes('CURRENT_VERSION_NAME = "1.4.26"') && !mainAct.includes('CURRENT_VERSION_CODE = 17') && !mainAct.includes('"1.4.12"'));
  check('A30 v1.4.24 owner box: NO Payment Sent From section (no heading, no jp-sender inputs, no prefill) + owner box + server fetch + render present', !appHtml.includes('<h3 class="section-title">Payment Sent From</h3>') && !appHtml.includes('id="jp-sender-name"') && !appHtml.includes('id="jp-sender-account"') && !appHtml.includes('function prefillPaymentSender') && appHtml.includes('id="jp-owner-box"') && appHtml.includes('id="jp-owner-note"') && appHtml.includes('function fetchOwnerPayDetails') && appHtml.includes('function renderOwnerBox') && appHtml.includes('/api/ownerpaymentdetails'));
  check('A31 v1.4.24 owner values NOT hardcoded in the app (no owner number / TRC20 in index.html) + labels + same-name note + Copy', !appHtml.includes('03100906375') && !appHtml.includes('TRdKrKr86mszpieGmWvwogHrLwE5CQ11sR') && appHtml.includes('Easypaisa Account') && appHtml.includes('JazzCash Account') && appHtml.includes('Only send payment from the account your Trusted Deal app is registered with') && appHtml.includes('TRC20 Address') && appHtml.includes('class="owner-copy"'));
  check('A33 v1.4.24 NO Copy on Name rows: renderOwnerBox pushes Name/Bank Name/Account Holder with copy=false, number/Account Number/IBAN/TRC20 with copy=true, and the row renderer only adds the Copy button when the flag is true', appHtml.includes("[t('Name'), d.name, false]") && appHtml.includes("[t('Bank Name'), b.bankName, false]") && appHtml.includes("[t('Account Holder'), b.holderName, false]") && appHtml.includes("d.number, true]") && appHtml.includes("b.accountNumber, true]") && appHtml.includes("b.iban, true]") && appHtml.includes("bn.trc20, true]") && appHtml.includes("(r[2] ? '<button type=\"button\" class=\"owner-copy\""));
  check('A32 v1.4.24 payDeal: senderAccount auto-sent ONLY for non-Binance; readPaymentSender reads the logged-in account only', appHtml.includes("if (method !== 'Binance USDT') { payload.senderAccount = sender.account") && /function readPaymentSender\(\) \{ var b = buyerAccount\(\); return \{ name: \(b\.name \|\| ''\)\.trim\(\), account: \(b\.mobile/.test(appHtml) && !appHtml.includes("getElementById('jp-sender-account')"));
  // --- v1.4.25 static checks ---
  check('A34 Create Deal * stars: red-star CSS + required flag on Holder/Bank/IBAN/USDT/Account, optional (false) on Bank account + Binance name', appHtml.includes('.req-star { color: #d92d20') && appHtml.includes("label + (req ? ' <span class=\"req-star\">*</span>' : '')") && appHtml.includes("f('cd-pd-holder', 'Account holder name', 'Name on the bank account', true)") && appHtml.includes("f('cd-pd-bank', 'Bank name', 'e.g. HBL, Meezan, UBL', true)") && appHtml.includes("f('cd-pd-iban', 'IBAN', 'PK36...', true)") && appHtml.includes("f('cd-pd-account', 'Account number', 'Account number (optional)', false)") && appHtml.includes("f('cd-pd-holder', 'Account holder name', 'Name on the Binance account (optional)', false)") && appHtml.includes("f('cd-pd-usdt', 'Binance USDT address (TRC20)', 'T...', true)") && appHtml.includes("f('cd-pd-holder', 'Account holder name', 'Name on the account', true)") && appHtml.includes("f('cd-pd-account', 'Account / Mobile number', '03XX-XXXXXXX', true)"));
  check('A35 relaxed validation: Bank requires holder+bank+IBAN only, Binance requires TRC20 address only (no account-number / holder-name requirement)', appHtml.includes("if (!pd.holderName || !pd.bankName || !pd.iban)") && appHtml.includes("if (!pd.usdtAddress)") && !appHtml.includes("if (!pd.holderName || !pd.bankName || !pd.iban || !pd.accountNumber)"));
  check('A36 language pill on all 7 screens (signup, login, home, chatlist, chat, deals, profile)', (appHtml.match(/<button type="button" class="lang-pill" data-lang-btn/g) || []).length === 7 && ['screen-signup', 'screen-login', 'screen-home', 'screen-chatlist', 'screen-chat', 'screen-deals', 'screen-profile'].every(function (s) { var i = appHtml.indexOf('id="' + s + '"'); return i >= 0 && appHtml.slice(i, i + 1500).includes('data-lang-btn'); }));
  var i18nMatch = appHtml.match(/var I18N = (\{.*\});/);
  var i18nMap = i18nMatch ? JSON.parse(i18nMatch[1]) : {};
  var romanMarkers = ['karein', 'karega', 'karegi', 'hoga', 'hogi', 'hai', 'hain', 'nahi', 'nahin', 'aur', 'mein', 'se', 'ko', 'ka', 'ki', 'ke', 'apna', 'apni', 'aap', 'aapko', 'bhejein', 'bhej', 'dein', 'lein', 'liye', 'gaya', 'gayi', 'raha', 'rahe', 'rahi', 'karo', 'dabayein', 'dabaye', 'chahiye', 'zaroori', 'pehle', 'phir', 'jab', 'tab', 'yeh', 'ye', 'wo', 'woh', 'kya', 'kaise', 'kab', 'kahan', 'masla', 'waqt', 'ghanta', 'ghante', 'band', 'khula', 'batao', 'samajh', 'theek', 'galat', 'acha', 'bura', 'bohat', 'bahut', 'ziyada', 'kam', 'sab', 'kuch', 'koi', 'bhi', 'abhi', 'kabhi', 'hamesha', 'sirf', 'toh'];
  var romanRe = new RegExp('\\b(' + romanMarkers.join('|') + ')\\b', 'i');
  var badKeys = Object.keys(i18nMap).filter(function (k) { return romanRe.test(k); });
  check('A37 ENGLISH-MODE AUDIT: I18N map parses (' + Object.keys(i18nMap).length + ' entries) and NO English key contains Roman-Urdu' + (badKeys.length ? ' — bad keys: ' + JSON.stringify(badKeys) : ''), Object.keys(i18nMap).length >= 370 && badKeys.length === 0);
  check('A38 seller waiting message is the new ENGLISH text; old Roman-Urdu strings gone from the app', appHtml.includes('Send your item to the buyer in the chat (WhatsApp, Messenger or Instagram). Once the buyer confirms, the Admin will release your payment within 1 hour.') && !appHtml.includes('Channel/item buyer ko chat mein de dein') && !appHtml.includes('Buyer ne Confirm kar diya') && !appHtml.includes('Channel wapas le liya'));
  check('A39 seller 1h countdown: sellerReleaseWaitText uses buyerConfirmedAt + 3600000, renderChat shows it for buyer-confirmed seller, 1s interval re-ticks it', appHtml.includes('function sellerReleaseWaitText') && appHtml.includes('buyerConfirmedAt + 3600000') && appHtml.includes("d.status === 'buyer-confirmed' && isSellerOf(d)") && appHtml.includes('sw2.textContent = sellerReleaseWaitText(d)'));
  check('A40 pull-to-refresh on Deal Chat: refreshAll includes screen-chat in the syncServerDeals branch', appHtml.includes("|| _id === 'screen-chat'"));
  // --- v1.4.26 static checks ---
  check('A41 pill INTO the header on all 5 screens: only signup+login keep the floating .lang-row; Home app-head, My Chats chatlist-head, Deal Chat topbar, My Deals + Profile sub-heads each contain the pill', (appHtml.match(/<div class="lang-row">/g) || []).length === 2 && appHtml.includes('<div class="app-head"><h2 data-i18n="Trusted Deal">Trusted Deal</h2><button type="button" class="lang-pill" data-lang-btn') && appHtml.includes('<div class="chatlist-head"><h2>My Chats</h2><button type="button" class="lang-pill" data-lang-btn') && appHtml.includes('</span><button type="button" class="lang-pill" data-lang-btn') && appHtml.includes('<h2>My Deals</h2><button type="button" class="lang-pill" data-lang-btn') && appHtml.includes('<h2>Profile</h2><button type="button" class="lang-pill" data-lang-btn'));
  check('A42 seller name smaller (cp-name 1.1rem, was 1.6rem) + chat header name 1.05rem + smaller topbar pill .78rem', /\.chat-party \.cp-name\s*\{\s*font-size:\s*1\.1rem/.test(appHtml) && /\.chat-topname b\s*\{[^}]*font-size:\s*1\.05rem/.test(appHtml) && /\.chat-topbar \.lang-pill\s*\{[^}]*font-size:\s*\.78rem/.test(appHtml));
  check('A43 grey box single confirm: cnote uses the single "Buyer confirmed" + "channel received..." string; the old double-confirm construction is gone', appHtml.includes("cnote.innerHTML = '<b>' + t('Buyer confirmed') + '</b> — ' + t('channel received. Admin will now release the payment to the seller.');") && !appHtml.includes("t('Buyer confirmed — Admin will release the payment') + '</b>'"));
  check('A44 Escrow card: buyer-confirmed hides the pill + clears its text + centers the timer (esc-foot-center), Completed pill untouched', appHtml.includes("var hidePill = d.status === 'buyer-confirmed';") && appHtml.includes("if (hidePill) { pill.style.display = 'none'; pill.textContent = ''; } else { pill.style.display = ''; }") && appHtml.includes("escFoot.classList.toggle('esc-foot-center', hidePill)") && appHtml.includes('.esc-foot-center { justify-content: center; }') && appHtml.includes('id="chat-esc-foot"'));
  check('A45 chat lock: closed-note div + .chat-closed CSS + renderChat hides the input row and shows the notice on completed only', appHtml.includes('id="chat-closed-note"') && appHtml.includes('.chat-closed { margin-top: 16px;') && appHtml.includes("var chatLocked = d.status === 'completed';") && appHtml.includes("inputRow.style.display = chatLocked ? 'none' : '';") && appHtml.includes("t('Deal completed — chat is closed.')"));
  check('A46 I18N: chat-closed + reworded seller countdown keys exist, old double-confirm keys gone', appHtml.includes('"Deal completed — chat is closed."') && appHtml.includes('"Your payment will be released within 1 hour."') && !appHtml.includes('"Buyer confirmed — channel received. Admin will now release the payment to the seller."') && !appHtml.includes('"Buyer confirmed — your payment will be released within 1 hour."'));
  check('A29 v1.4.22 Update Now feedback: in-banner status element under the button + disabled-button CSS + click flips button to Downloading… + setUpdateStatus mirrors into the banner', appHtml.includes('id="update-banner-status"') && /\.update-banner \.ub-update:disabled\s*\{[^}]*opacity:\s*\.55/.test(appHtml) && appHtml.includes("btn.textContent = t('Downloading…')") && appHtml.includes("var bs = document.getElementById('update-banner-status')") && appHtml.includes('function resetUpdateBtn()'));
}

async function appBehaviorTests() {
  console.log('== B. App behavioral (jsdom boot, stubbed fetch) ==');
  // NOTE: server-shaped deals — the app merges them via
  // localDealFromServer (id = dealCode, amount = price, emails are
  // dropped, visibility matches by sellerId/buyerId vs the user id).
  const appDeals = [
    { id: 'd-205772', dealCode: 'TD-205772', status: 'refunded', price: 100000, fee: 5000, total: 105000, currency: 'Rs.', payMethod: 'Easypaisa', paymentMethod: 'Easypaisa', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', buyerId: 'u-buyer', buyerName: 'Muhammad Fawad', createdAt: Date.now() - 86400000 },
    { id: 'd-750723', dealCode: 'TD-750723', status: 'done', price: 10000, fee: 500, total: 10500, currency: 'Rs.', payMethod: 'Easypaisa', paymentMethod: 'Easypaisa', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', buyerId: 'u-buyer', buyerName: 'Muhammad Fawad', createdAt: Date.now() - 3600000, doneAt: Date.now() - 1800000 },
  ];
  const appUser = { id: 'u-seller', fullName: 'Muhammad Ibrahim', email: 'ibrahim@test.local', mobile: '03100906375', emailVerified: 1 };
  const JOIN_DEAL = { id: 'd-905238', dealCode: 'TD-905238', status: 'created', price: 1000, fee: 50, total: 1050, currency: 'Rs.', payMethod: 'Easypaisa', paymentMethod: 'Easypaisa', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', buyerId: 'u-buyer', buyerName: 'Muhammad Fawad', createdAt: Date.now(), codeCreatedAt: Date.now(), codeExpiresAt: Date.now() + 3600000, paymentWindowExpiresAt: Date.now() + 3600000, buyerJoined: true, buyerJoinedAt: Date.now() };
  const JOIN_DEAL_USD = { id: 'd-905239', dealCode: 'TD-905239', status: 'created', price: 100, fee: 5, total: 105, currency: 'USD', payMethod: 'Binance USDT', paymentMethod: 'Binance USDT', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', buyerId: 'u-buyer', buyerName: 'Muhammad Fawad', createdAt: Date.now(), codeCreatedAt: Date.now(), codeExpiresAt: Date.now() + 3600000, paymentWindowExpiresAt: Date.now() + 3600000, buyerJoined: true, buyerJoinedAt: Date.now() };
  let mydealsCalls = 0, whoamiCalls = 0;
  function appFetch(url, opts) {
    const u = String(url);
    const p = u.split('?')[0];
    const ok = (data) => Promise.resolve({ status: 200, ok: true, text: () => Promise.resolve(JSON.stringify(data)), json: () => Promise.resolve(data) });
    const bodyOf = () => { try { return opts && opts.body ? JSON.parse(opts.body) : {}; } catch (e) { return {}; } };
    if (p.includes('/api/mydeals')) { mydealsCalls++; return ok({ ok: true, deals: appDeals }); }
    if (p.includes('/api/whoami')) { whoamiCalls++; return ok({ ok: true, user: appUser }); }
    if (p.includes('/api/createdeal')) return ok({ ok: true, deal: { id: 'd-333333', dealCode: 'TD-333333', status: 'created', price: 1000, fee: 50, total: 1050, currency: 'Rs.', payMethod: 'Easypaisa', paymentMethod: 'Easypaisa', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', createdAt: Date.now(), codeCreatedAt: Date.now(), codeExpiresAt: Date.now() + 3600000 } });
    if (p.includes('/api/joindeal')) {
      if (bodyOf().dealCode === 'TD-905238') return ok({ ok: true, joined: true, deal: JOIN_DEAL });
      if (bodyOf().dealCode === 'TD-905239') return ok({ ok: true, joined: true, deal: JOIN_DEAL_USD });
      return ok({ ok: false, error: 'Deal not found' });
    }
    if (p.includes('/api/ownerpaymentdetails')) return ok({ ok: true, details: { easypaisa: { label: 'Easypaisa Account', name: 'Test Owner', number: '03001112222' }, jazzcash: { label: 'JazzCash Account', name: 'Test Owner', number: '03003334444' }, bank: { label: 'Bank Transfer', bankName: 'UBL', holderName: 'Test Owner', accountNumber: 'DEMO 1111 2222 3333', iban: 'DEMO PK00 TEST 1111 2222 3333', demo: true }, binance: { label: 'Binance USDT', trc20: 'TTestTrc20Address1234567890ABCDEF' } } });
    if (p.includes('/api/health')) return ok({ ok: true, service: 'trusted-deal-online', users: 4, deals: 2 });
    if (p.includes('/api/listlistings')) return ok({ ok: true, listings: [] });
    return ok({ ok: true, code: 31, name: '1.4.26' });
  }
  const appHtml = fs.readFileSync(APP_SRC, 'utf8');
  const dom = new JSDOM(appHtml, {
    url: 'https://trusteddeal.app/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = appFetch;
      window.confirm = () => true;
      window.scrollTo = () => {};
      window.Element.prototype.scrollIntoView = function () {};
      window.localStorage.setItem('td_token', 'tok-test');
      window.localStorage.setItem('td_user', JSON.stringify(appUser));
    },
  });
  const { window } = dom;
  const doc = window.document;
  const pull = (startY, endY) => {
    const mk = (type, y) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); ev.touches = [{ clientY: y }]; return ev; };
    window.dispatchEvent(mk('touchstart', startY));
    window.dispatchEvent(mk('touchmove', endY));
    window.dispatchEvent(mk('touchend', endY));
  };
  await sleep(600);
  const activeId = () => { const a = doc.querySelector('.screen.active'); return a ? a.id : 'none'; };
  check('B1 app boots logged-in (login screen NOT active)', activeId() !== 'screen-login' && activeId() !== 'none');
  // --- pull-to-refresh on Deals ---
  window.__showScreen('deals');
  const dealsReady = await waitFor(function () { return txt($('#all-deals', doc)).includes('TD-205772'); });
  check('B2 Deals list renders seeded deals', dealsReady);
  await sleep(300); // let the screen-switch sync settle (_syncing) before the pull, or the pull's fetch is dropped as a duplicate
  const mdBefore = mydealsCalls;
  appDeals.push({ id: 'd-222222', dealCode: 'TD-222222', status: 'created', price: 5000, fee: 250, total: 5250, currency: 'Rs.', payMethod: 'Easypaisa', paymentMethod: 'Easypaisa', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', buyerId: 'u-buyer', buyerName: 'Muhammad Fawad', createdAt: Date.now(), codeCreatedAt: Date.now(), codeExpiresAt: Date.now() + 3600000 });
  pull(100, 200);
  const pulledDeals = await waitFor(function () { return txt($('#all-deals', doc)).includes('TD-222222'); });
  check('B3 pull on Deals re-fetches /api/mydeals AND re-renders the list (new deal appears)', pulledDeals && mydealsCalls > mdBefore);
  const mdBefore2 = mydealsCalls;
  pull(100, 150); // 50px — below the 70px threshold
  await sleep(400);
  check('B4 small pull (<70px) does NOT refresh', mydealsCalls === mdBefore2);
  // --- pull-to-refresh on Profile ---
  window.__showScreen('profile');
  const profReady = await waitFor(function () { return txt($('#profile-name', doc)).includes('Muhammad Ibrahim'); });
  check('B5 Profile renders the seeded name', profReady);
  appUser.fullName = 'Muhammad Ibrahim Updated';
  const whoBefore = whoamiCalls;
  pull(100, 200);
  const pulledProf = await waitFor(function () { return txt($('#profile-name', doc)).includes('Muhammad Ibrahim Updated'); });
  check('B6 pull on Profile re-fetches /api/whoami AND re-renders the name', pulledProf && whoamiCalls > whoBefore);
  // --- pull on Login does nothing ---
  window.__showScreen('login');
  const mdBefore3 = mydealsCalls;
  pull(100, 200);
  await sleep(400);
  check('B7 pull on the Login screen does NOT refresh (outside the app)', mydealsCalls === mdBefore3);
  // --- pill fix: longest pill inside the card ---
  window.__showScreen('chatlist');
  const chatsReady = await waitFor(function () { return txt($('#chat-list', doc)).includes('TD-205772'); });
  check('B8 My Chats renders the refunded deal card', chatsReady);
  const refundCard = $$('#chat-list .chat-card', doc).find(function (c) { return txt(c).includes('TD-205772'); });
  const refundPill = refundCard && refundCard.querySelector('.cl-pill');
  check('B9 longest pill "Cancelled — refunded" keeps its FULL wording (grey)', !!refundPill && txt(refundPill) === 'Cancelled — refunded' && refundPill.className.includes('cl-pill-cancelled'));
  check('B10 pill is INSIDE .chat-card-main on its own line (not a flex item beside the name)', !!refundPill && refundPill.parentElement.className.includes('chat-card-main') && !Array.from(refundCard.children).some(function (ch) { return ch.classList && ch.classList.contains('cl-pill'); }));
  const doneCard = $$('#chat-list .chat-card', doc).find(function (c) { return txt(c).includes('TD-750723'); });
  const donePill = doneCard && doneCard.querySelector('.cl-pill');
  check('B11 Completed green pill is also inside the card main (all pills, same layout)', !!donePill && txt(donePill) === 'Completed' && donePill.parentElement.className.includes('chat-card-main'));
  // --- stale Deal ID fix ---
  window.__showScreen('seller');
  $('#create-new-btn', doc).click();
  await sleep(100);
  check('B12 opening Create Deal fresh: success panel hidden, ID + message cleared', $('#cd-created', doc).classList.contains('hidden') && txt($('#cd-new-id', doc)) === '' && txt($('#cd-msg', doc)) === '');
  $('#cd-amount', doc).value = '1000';
  $('#cd-pd-holder', doc).value = 'Muhammad Ibrahim';
  $('#cd-pd-account', doc).value = '03100906375';
  $('#cd-create-btn', doc).click();
  const created = await waitFor(function () { return txt($('#cd-new-id', doc)) === 'TD-333333' && !$('#cd-created', doc).classList.contains('hidden'); });
  check('B13 creating a deal shows the NEW deal ID (TD-333333) in the success panel', created);
  $('#cd-back-btn', doc).click();
  await sleep(100);
  $('#create-new-btn', doc).click();
  await sleep(100);
  check('B14 reopening Create Deal: OLD ID is gone (panel hidden, ID + message empty)', $('#cd-created', doc).classList.contains('hidden') && txt($('#cd-new-id', doc)) === '' && txt($('#cd-msg', doc)) === '');
  $('#cd-new-id', doc).textContent = 'TD-205772';
  $('#cd-created', doc).classList.remove('hidden');
  $('#cd-msg', doc).textContent = 'Deal ID copied: TD-205772';
  $('#cd-amount', doc).value = '';
  $('#cd-create-btn', doc).click();
  await sleep(100);
  check('B15 tapping Create Deal hides the old card even before validation (start-of-doCreateDeal clear)', $('#cd-created', doc).classList.contains('hidden') && txt($('#cd-new-id', doc)) === '');
  // --- join button fix ---
  window.__showScreen('buyer');
  $('#goto-join-btn', doc).click();
  await sleep(100);
  check('B16 opening Join fresh: Join button VISIBLE, details hidden', !$('#jp-find-btn', doc).classList.contains('hidden') && $('#jp-details', doc).classList.contains('hidden'));
  $('#jp-id', doc).value = 'TD-905238';
  $('#jp-find-btn', doc).click();
  const joined = await waitFor(function () { return !$('#jp-details', doc).classList.contains('hidden'); });
  check('B17 valid ID -> details shown', joined);
  check('B18 after joining: Join Deal button is GONE (hidden), timer visible', $('#jp-find-btn', doc).classList.contains('hidden') && !$('#jp-pay-timer', doc).classList.contains('hidden'));
  $('#screen-join [data-back="buyer"]', doc).click();
  await sleep(100);
  $('#goto-join-btn', doc).click();
  await sleep(100);
  check('B19 reopening Join fresh: button is back', !$('#jp-find-btn', doc).classList.contains('hidden'));
  $('#jp-id', doc).value = 'TD-000000';
  $('#jp-find-btn', doc).click();
  const wrongId = await waitFor(function () { return txt($('#jp-msg', doc)).toLowerCase().includes('not found'); });
  check('B20 wrong ID -> error shown, details hidden, button VISIBLE again', wrongId && $('#jp-details', doc).classList.contains('hidden') && !$('#jp-find-btn', doc).classList.contains('hidden'));
  // --- v1.4.24 owner payment details box ---
  const ownerBoxReady = await waitFor(function () { return !$('#jp-owner-box', doc).classList.contains('hidden') && txt($('#jp-owner-box', doc)).includes('Pay to Trusted Deal Owner'); });
  check('B21 owner box shows after join: Pay to Trusted Deal Owner + Easypaisa Account + server number + exactly 1 Copy button (number row only)', ownerBoxReady && txt($('#jp-owner-box', doc)).includes('Easypaisa Account') && txt($('#jp-owner-box', doc)).includes('03001112222') && $$('#jp-owner-box .owner-copy', doc).length === 1);
  const easRows = $$('#jp-owner-box .owner-row', doc);
  check('B21b v1.4.24 NO Copy on the Name row (name shown only, read-only) — first row has no Copy button, second row (number) has it', easRows.length === 2 && !easRows[0].querySelector('.owner-copy') && txt(easRows[0]).includes('Test Owner') && !!easRows[1].querySelector('.owner-copy') && txt(easRows[1]).includes('03001112222'));
  check('B22 same-name note visible under Rs. box', !$('#jp-owner-note', doc).classList.contains('hidden') && txt($('#jp-owner-note', doc)).includes('Only send payment from the account your Trusted Deal app is registered with'));
  const copyBtn = $('#jp-owner-box .owner-copy', doc);
  if (copyBtn) copyBtn.click();
  check('B23 Copy button flips to Copied on tap', !!copyBtn && txt(copyBtn) === 'Copied');
  const bankRadio = doc.querySelector('input[name="pay-method"][value="Bank Transfer"]');
  bankRadio.click();
  const bankBox = await waitFor(function () { return txt($('#jp-owner-box', doc)).includes('UBL') && txt($('#jp-owner-box', doc)).includes('Account Number'); });
  check('B24 switching to Bank Transfer re-renders the box: UBL + Account Number + DEMO values + demo tag, note still shown, exactly 2 Copy buttons', bankBox && txt($('#jp-owner-box', doc)).includes('DEMO 1111 2222 3333') && txt($('#jp-owner-box', doc)).includes('Demo values') && !$('#jp-owner-note', doc).classList.contains('hidden') && $$('#jp-owner-box .owner-copy', doc).length === 2);
  const bankRows = $$('#jp-owner-box .owner-row', doc);
  check('B24b v1.4.24 NO Copy on Bank Name + Account Holder rows (text only), Copy stays on Account Number + IBAN', bankRows.length === 4 && !bankRows[0].querySelector('.owner-copy') && txt(bankRows[0]).includes('UBL') && !bankRows[1].querySelector('.owner-copy') && txt(bankRows[1]).includes('Test Owner') && !!bankRows[2].querySelector('.owner-copy') && !!bankRows[3].querySelector('.owner-copy'));
  const jazzRadio = doc.querySelector('input[name="pay-method"][value="JazzCash"]');
  jazzRadio.click();
  const jazzBox = await waitFor(function () { return txt($('#jp-owner-box', doc)).includes('JazzCash Account') && txt($('#jp-owner-box', doc)).includes('03003334444'); });
  check('B25 switching to JazzCash re-renders the box: JazzCash Account + its number', jazzBox);
  // Binance deal: only Binance visible, TRC20 + Copy beside it, NO same-name note
  $('#screen-join [data-back="buyer"]', doc).click();
  await sleep(100);
  $('#goto-join-btn', doc).click();
  await sleep(100);
  $('#jp-id', doc).value = 'TD-905239';
  $('#jp-find-btn', doc).click();
  const joinedUsd = await waitFor(function () { return !$('#jp-details', doc).classList.contains('hidden'); });
  check('B26 Binance deal joins (details shown)', joinedUsd);
  const binBox = await waitFor(function () { return txt($('#jp-owner-box', doc)).includes('TRC20 Address') && txt($('#jp-owner-box', doc)).includes('TTestTrc20Address1234567890ABCDEF'); });
  check('B27 Binance owner box: TRC20 Address + exactly 1 Copy button, NO same-name note (TRC20 from any account)', binBox && $$('#jp-owner-box .owner-copy', doc).length === 1 && $('#jp-owner-note', doc).classList.contains('hidden'));
  const visMethods = $$('input[name="pay-method"]', doc).filter(function (r) { return r.closest('label').style.display !== 'none'; }).map(function (r) { return r.value; });
  check('B28 Binance deal: buyer sees ONLY Binance USDT method', JSON.stringify(visMethods) === JSON.stringify(['Binance USDT']));
  // --- v1.4.25: pull-to-refresh on the Deal Chat ---
  window.__showScreen('chatlist');
  const chatListReady2 = await waitFor(function () { return txt($('#chat-list', doc)).includes('TD-750723'); });
  const doneChatCard = $$('#chat-list .chat-card', doc).find(function (c) { return txt(c).includes('TD-750723'); });
  doneChatCard.click();
  const chatOpened = await waitFor(function () { return doc.querySelector('#screen-chat.active') !== null; });
  check('B29a Deal Chat opens from the chatlist (done deal TD-750723)', chatListReady2 && !!doneChatCard && chatOpened);
  await sleep(300); // let the open-chat sync settle (_syncing) before the pull
  const mdBefore4 = mydealsCalls;
  pull(100, 200);
  const pulledChat = await waitFor(function () { return mydealsCalls > mdBefore4; });
  check('B29 pull on the Deal Chat re-fetches /api/mydeals AND keeps the chat rendered', pulledChat && doc.querySelector('#screen-chat.active') !== null && txt($('#chat-deal-id', doc)).includes('TD-750723'));
  window.close();
}

async function appDealChatPartyTests() {
  console.log('== D. Deal-chat party labelling (jsdom boot, buyer + seller) ==');
  const SECURED_DEAL = { id: 'd-905238', dealCode: 'TD-905238', status: 'admin-approved', /* server value -> local 'secured' */ price: 1000, fee: 50, total: 1050, currency: 'Rs.', payMethod: 'Easypaisa', paymentMethod: 'Easypaisa', sellerId: 'u-seller', sellerName: 'Muhammad Ibrahim', buyerId: 'u-buyer', buyerName: 'Muhammad Fawad', createdAt: Date.now() - 3600000, checkEndsAt: Date.now() + 3300000, buyerJoined: true, buyerJoinedAt: Date.now() - 3600000, approvedAt: Date.now() - 3000000, messages: [{ senderLabel: 'seller', senderId: 'u-seller', text: 'Channel details sent, please check', createdAt: Date.now() - 600000 }, { senderLabel: 'buyer', senderId: 'u-buyer', text: 'Received, checking now', createdAt: Date.now() - 500000 }] };
  const SELLER = { id: 'u-seller', fullName: 'Muhammad Ibrahim', email: 'ibrahim@test.local', mobile: '03100906375', emailVerified: 1 };
  const BUYER = { id: 'u-buyer', fullName: 'Muhammad Fawad', email: 'fawad@test.local', mobile: '03111222333', emailVerified: 1 };
  const CONFIRMED_DEAL = Object.assign({}, SECURED_DEAL, { status: 'buyer-confirmed', buyerConfirmedAt: Date.now() - 1800000 }); // confirmed 30 min ago
  function partyFetch(user, deal) {
    return function (url, opts) {
      const u = String(url);
      const p = u.split('?')[0];
      const ok = (data) => Promise.resolve({ status: 200, ok: true, text: () => Promise.resolve(JSON.stringify(data)), json: () => Promise.resolve(data) });
      if (p.includes('/api/mydeals')) return ok({ ok: true, deals: [deal || SECURED_DEAL] });
      if (p.includes('/api/whoami')) return ok({ ok: true, user: user });
      if (p.includes('/api/health')) return ok({ ok: true, service: 'trusted-deal-online', users: 4, deals: 1 });
      if (p.includes('/api/listlistings')) return ok({ ok: true, listings: [] });
      return ok({ ok: true, code: 31, name: '1.4.26' });
    };
  }
  async function bootAs(user, deal) {
    const appHtml = fs.readFileSync(APP_SRC, 'utf8');
    const dom = new JSDOM(appHtml, {
      url: 'https://trusteddeal.app/',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.fetch = partyFetch(user, deal || SECURED_DEAL);
        window.confirm = () => true;
        window.scrollTo = () => {};
        window.Element.prototype.scrollIntoView = function () {};
        window.localStorage.setItem('td_token', 'tok-test');
        window.localStorage.setItem('td_user', JSON.stringify(user));
      },
    });
    const doc = dom.window.document;
    await sleep(600);
    dom.window.__showScreen('chatlist');
    const ready = await waitFor(function () { return txt($('#chat-list', doc)).includes('TD-905238'); });
    if (!ready) return { dom: dom, doc: doc, opened: false };
    $$('#chat-list .chat-card', doc).find(function (c) { return txt(c).includes('TD-905238'); }).click();
    const opened = await waitFor(function () { return doc.querySelector('#screen-chat.active') !== null; });
    return { dom: dom, doc: doc, opened: opened };
  }
  // --- buyer view (approved buyer demo) ---
  const b = await bootAs(BUYER);
  check('D1 buyer opens the deal chat (secured TD-905238)', b.opened);
  if (b.opened) {
    const box = b.doc.getElementById('chat-party-box');
    check('D2 buyer screen: light-purple SELLER box with the SELLER name (Muhammad Ibrahim)', !!box && !box.classList.contains('hidden') && box.className.includes('chat-party-buyer') && txt(b.doc.getElementById('chat-party-lbl')) === 'SELLER' && txt(b.doc.getElementById('chat-party-name')) === 'Muhammad Ibrahim');
    check('D3 buyer screen: "You are the Buyer — Muhammad Fawad" line', txt(b.doc.getElementById('chat-party-you')) === 'You are the Buyer — Muhammad Fawad');
    check('D4 buyer screen: Confirm Received + Report a Problem VISIBLE', b.doc.getElementById('chat-confirm-btn').style.display !== 'none' && b.doc.getElementById('chat-report-btn').style.display !== 'none');
    check('D5 buyer screen: deal card Amount Rs. 1,000 / Total Rs. 1,050 present', txt(b.doc.getElementById('chat-amount')) === 'Rs. 1,000' && txt(b.doc.getElementById('chat-total')) === 'Rs. 1,050');
  }
  b.dom.window.close();
  // --- seller view (approved seller demo) ---
  const s = await bootAs(SELLER);
  check('D6 seller opens the deal chat (secured TD-905238)', s.opened);
  if (s.opened) {
    const box = s.doc.getElementById('chat-party-box');
    check('D7 seller screen: light-blue BUYER box with the BUYER name (Muhammad Fawad)', !!box && !box.classList.contains('hidden') && box.className.includes('chat-party-seller') && txt(s.doc.getElementById('chat-party-lbl')) === 'BUYER' && txt(s.doc.getElementById('chat-party-name')) === 'Muhammad Fawad');
    check('D8 seller screen: "You are the Seller — Muhammad Ibrahim" line', txt(s.doc.getElementById('chat-party-you')) === 'You are the Seller — Muhammad Ibrahim');
    check('D9 seller screen: Confirm + Report HIDDEN (buyer-only buttons)', s.doc.getElementById('chat-confirm-btn').style.display === 'none' && s.doc.getElementById('chat-report-btn').style.display === 'none');
    check('D10 seller screen: ENGLISH waiting message (ITEM, any chat) visible', !s.doc.getElementById('chat-seller-wait').classList.contains('hidden') && txt(s.doc.getElementById('chat-seller-wait')).includes('Send your item to the buyer in the chat (WhatsApp, Messenger or Instagram)') && txt(s.doc.getElementById('chat-seller-wait')).includes('the Admin will release your payment within 1 hour'));
    // --- v1.4.25: 1-hour release countdown, seller side (buyer confirmed 30 min ago) ---
    const s2 = await bootAs(SELLER, CONFIRMED_DEAL);
    check('D11a seller opens the buyer-confirmed deal chat', s2.opened);
    const sw2 = s2.doc.getElementById('chat-seller-wait');
    check('D11 seller buyer-confirmed view: same yellow box shows "will be released within 1 hour" + ticking ⏱ countdown (00:29-00:30 left)', !sw2.classList.contains('hidden') && txt(sw2).includes('will be released within 1 hour') && txt(sw2).includes('⏱') && /00:(29|30):\d\d/.test(txt(sw2)));
    await sleep(1200); // the 1s interval must re-tick the countdown
    check('D11b countdown keeps ticking (still 00:29-00:30 after 1s)', /00:(29|30):\d\d/.test(txt(s2.doc.getElementById('chat-seller-wait'))));
    s2.dom.window.close();
    // --- buyer side of the same confirmed deal ---
    const b2 = await bootAs(BUYER, CONFIRMED_DEAL);
    check('D12a buyer opens the buyer-confirmed deal chat', b2.opened);
    check('D12 buyer view: seller-wait box hidden (seller-only) + confirmed note shown + Confirm button gone', b2.doc.getElementById('chat-seller-wait').classList.contains('hidden') && txt(b2.doc.getElementById('screen-chat')).includes('Buyer confirmed — channel received') && b2.doc.getElementById('chat-confirm-btn').style.display === 'none');
    b2.dom.window.close();
    // --- v1.4.26: single "Buyer confirmed" + NO green pill + timer centered alone ---
    const b3 = await bootAs(BUYER, CONFIRMED_DEAL);
    check('D13a buyer opens the buyer-confirmed deal chat', b3.opened);
    if (b3.opened) {
      check('D13 buyer view: grey box reads the single confirm ONLY (no upper bold confirm)', txt(b3.doc.getElementById('chat-cancel-note')) === 'Buyer confirmed — channel received. Admin will now release the payment to the seller.');
      check('D13b buyer view: "Buyer confirmed" appears exactly ONCE on the whole deal-chat screen', (txt(b3.doc.getElementById('screen-chat')).match(/Buyer confirmed/g) || []).length === 1);
      check('D13c buyer view: NO green pill in the Escrow card (hidden) + timer centered alone (esc-foot-center) + timer visible', b3.doc.getElementById('chat-status-pill').style.display === 'none' && b3.doc.getElementById('chat-esc-foot').classList.contains('esc-foot-center') && !b3.doc.getElementById('chat-timer').classList.contains('hidden') && txt(b3.doc.getElementById('chat-timer')).includes('Time left'));
    }
    b3.dom.window.close();
    const s3 = await bootAs(SELLER, CONFIRMED_DEAL);
    check('D13d seller opens the buyer-confirmed deal chat', s3.opened);
    if (s3.opened) {
      check('D13e seller view: "Buyer confirmed" appears exactly ONCE (grey box only — yellow countdown no longer repeats it)', (txt(s3.doc.getElementById('screen-chat')).match(/Buyer confirmed/g) || []).length === 1);
      check('D13f seller view: NO green pill in the Escrow card + timer centered alone', s3.doc.getElementById('chat-status-pill').style.display === 'none' && s3.doc.getElementById('chat-esc-foot').classList.contains('esc-foot-center'));
    }
    s3.dom.window.close();
    // --- v1.4.26: chat LOCKS on completion (both sides) ---
    const COMPLETED_DEAL = Object.assign({}, SECURED_DEAL, { status: 'done', doneAt: Date.now() - 1800000 }); // server 'done' -> local 'completed'
    const b4 = await bootAs(BUYER, COMPLETED_DEAL);
    check('D14a buyer opens the completed deal chat', b4.opened);
    if (b4.opened) {
      check('D14 buyer view: input row + Send GONE, closed notice shown ("Deal completed — chat is closed.")', b4.doc.getElementById('chat-input-row').style.display === 'none' && !b4.doc.getElementById('chat-closed-note').classList.contains('hidden') && txt(b4.doc.getElementById('chat-closed-note')).includes('Deal completed — chat is closed.'));
      check('D14b buyer view: Completed pill STAYS visible + disclaimer stays', txt(b4.doc.getElementById('chat-status-pill')) === 'Completed' && b4.doc.getElementById('chat-status-pill').style.display !== 'none' && txt(b4.doc.getElementById('screen-chat')).includes('Trusted Deal is not responsible'));
    }
    b4.dom.window.close();
    const s4 = await bootAs(SELLER, COMPLETED_DEAL);
    check('D15a seller opens the completed deal chat', s4.opened);
    if (s4.opened) {
      check('D15 seller view: input row + Send GONE, closed notice shown', s4.doc.getElementById('chat-input-row').style.display === 'none' && !s4.doc.getElementById('chat-closed-note').classList.contains('hidden') && txt(s4.doc.getElementById('chat-closed-note')).includes('Deal completed — chat is closed.'));
    }
    s4.dom.window.close();
  }
  s.dom.window.close();
}

async function updatePopupTests() {
  console.log('== R. Update popup v1.4.26: no stuck banner + Update Now feedback (jsdom boot) ==');
  const appHtml = fs.readFileSync(APP_SRC, 'utf8');
  const dom = new JSDOM(appHtml, {
    url: 'https://trusteddeal.app/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      // Controllable version.json payload: __checkForUpdate fetches it through
      // this stub, so R7/R8 drive the REAL exposed update path (fetch ->
      // handleVersionData) with latest 31 (no banner) and 32 (banner).
      window.__tdVersionPayload = null;
      window.fetch = () => Promise.resolve({ status: 200, ok: true, text: () => Promise.resolve(JSON.stringify(window.__tdVersionPayload || {})), json: () => Promise.resolve(window.__tdVersionPayload || { ok: true }) });
      window.confirm = () => true;
      window.scrollTo = () => {};
      window.Element.prototype.scrollIntoView = function () {};
      window.localStorage.setItem('td_token', 'tok-test');
      window.localStorage.setItem('td_user', JSON.stringify({ id: 'u-seller', fullName: 'Muhammad Ibrahim', email: 'ibrahim@test.local', mobile: '03100906375', emailVerified: 1 }));
    },
  });
  const { window } = dom;
  const doc = window.document;
  await sleep(600);
  const banner = doc.getElementById('update-banner');
  const btn = doc.getElementById('update-now-btn');
  const bannerStatus = doc.getElementById('update-banner-status');
  check('R0 update banner + card + note + in-banner status exist in shipped app', !!banner && !!doc.querySelector('#update-banner .update-card') && !!doc.querySelector('#update-banner .ub-outside-note') && !!bannerStatus);
  check('R0b __checkForUpdate exposed (the real update entry point)', typeof window.__checkForUpdate === 'function');
  window.__showUpdateBanner('1.4.26', 'https://example.test/TrustedDeal-v1.4.26-release.apk', 'TrustedDeal-v1.4.26-release.apk', 'Update popup fixed - it will not appear again once this version is installed.');
  const cs = window.getComputedStyle(banner);
  check('R1 banner shows (class show, display flex) after __showUpdateBanner', banner.classList.contains('show') && cs.display === 'flex');
  check('R2 banner flex-direction is column (card stacks ABOVE the note, never beside it)', cs.flexDirection === 'column');
  check('R3 banner centres the card: align-items + justify-content are center', cs.alignItems === 'center' && cs.justifyContent === 'center');
  check('R4 DOM order: .update-card is the FIRST child, .ub-outside-note the SECOND (note BELOW the card)', banner.children[0] && banner.children[0].classList.contains('update-card') && banner.children[1] && banner.children[1].classList.contains('ub-outside-note'));
  check('R5 version line says Version 1.4.26 + whats-new lists the popup fix', txt(doc.getElementById('update-version')).includes('1.4.26') && txt(doc.getElementById('update-whatsnew')).includes('will not appear again'));
  check('R6 Update Now button present, NO Later button in the banner', !!btn && !doc.getElementById('update-later-btn') && !/Later/.test(banner.textContent));
  // v1.4.22 stuck-popup bug: the banner must NOT show when latest == installed (31).
  // Driven through the REAL path (__checkForUpdate -> fetch -> handleVersionData);
  // the payload is swapped via the stub so the boot's own 1200ms check (payload
  // null by then) can never re-show it mid-test.
  banner.classList.remove('show');
  window.__tdVersionPayload = { latestVersionCode: 31, latestVersionName: '1.4.26', apkUrl: 'https://example.test/x.apk', apkName: 'x.apk', updateMessage: 'x' };
  window.__checkForUpdate(false);
  await sleep(300);
  check('R7 STUCK-POPUP FIX: latestVersionCode 31 (== installed 31) does NOT show the banner', !banner.classList.contains('show'));
  window.__tdVersionPayload = { latestVersionCode: 32, latestVersionName: '1.4.27', apkUrl: 'https://example.test/TrustedDeal-v1.4.27-release.apk', apkName: 'TrustedDeal-v1.4.27-release.apk', updateMessage: 'New version 1.4.27 is available - Test.' };
  window.__checkForUpdate(false);
  await sleep(300);
  window.__tdVersionPayload = null;
  check('R8 latestVersionCode 32 (> installed 31) DOES show the banner with the new version', banner.classList.contains('show') && txt(doc.getElementById('update-version')).includes('1.4.27'));
  // v1.4.22 Update Now feedback: stub the native bridge, then tap.
  window.TrustedDealUpdate = { downloadApk: function (url, name) { window.__tdDownloadCalled = { url: url, name: name }; } };
  btn.click();
  check('R9 Update Now tap: button flips to Downloading… + disabled, native downloadApk called with the banner APK', btn.disabled === true && txt(btn) === 'Downloading…' && window.__tdDownloadCalled && window.__tdDownloadCalled.name === 'TrustedDeal-v1.4.27-release.apk');
  check('R10 Update Now tap: in-banner status (UNDER the button, visible above the overlay) shows Downloading…', txt(bannerStatus).includes('Downloading update') && txt(doc.getElementById('update-status')).includes('Downloading update'));
  window.__updateStatus('The download did not return the APK file. Please tap \'Open APK folder on Drive\' below and download it from there.');
  check('R11 failed-download status restores the button (Update Now, enabled) so the user can retry', btn.disabled === false && txt(btn) === 'Update Now' && txt(bannerStatus).includes('did not return the APK'));
  window.__showUpdateBanner('1.4.26', 'https://example.test/TrustedDeal-v1.4.26-release.apk', 'TrustedDeal-v1.4.26-release.apk', 'New version 1.4.26 is available - Test.');
  check('R12 a fresh banner show resets the button to Update Now + enabled', btn.disabled === false && txt(btn) === 'Update Now');
  dom.window.close();
}

async function sellerCancelTests() {
  console.log('== C. Seller Cancel rule (app logic, evaluated from shipped source) ==');
  const appHtml = fs.readFileSync(APP_SRC, 'utf8');
  const m = appHtml.match(/<script>([\s\S]*?)<\/script>/);
  const src = m ? m[1] : '';
  function extractFn(name) {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return null;
    const open = src.indexOf('{', i);
    let depth = 0;
    for (let j = open; j < src.length; j++) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
    }
    return null;
  }
  const fns = ['dealSellerMatches', 'dealBuyerMatches', 'dealHasBuyer', 'isSellerOf', 'isBuyerOf', 'canCancelDeal'];
  const parts = fns.map(extractFn);
  check('C0 canCancelDeal + helpers extractable from shipped app', parts.every(Boolean));
  if (parts.every(Boolean)) {
    const run = new Function('currentUser', 'd', parts.join('\n') + '\nreturn canCancelDeal(d);');
    const seller = { id: 'u-seller', email: 'ibrahim@test.local' };
    const buyer = { id: 'u-buyer', email: 'fawad@test.local' };
    check('C1 seller, deal created, buyer NOT joined yet -> Cancel AVAILABLE', run(seller, { status: 'created', sellerId: 'u-seller' }) === true);
    check('C2 seller, deal created, buyer JOINED -> Cancel GONE', run(seller, { status: 'created', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === false);
    check('C3 seller, deal secured (approved), buyer joined -> Cancel GONE', run(seller, { status: 'secured', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === false);
    check('C4 seller, deal pending-approval, buyer joined -> Cancel GONE', run(seller, { status: 'pending-approval', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === false);
    check('C5 buyer, deal created (joined, before payment) -> Cancel AVAILABLE', run(buyer, { status: 'created', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === true);
    check('C6 buyer, deal secured (approved, before handover) -> Cancel AVAILABLE', run(buyer, { status: 'secured', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === true);
    check('C7 buyer, deal done -> Cancel GONE', run(buyer, { status: 'done', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === false);
    check('C8 seller, deal done -> Cancel GONE', run(seller, { status: 'done', sellerId: 'u-seller', buyerId: 'u-buyer', buyerJoined: true }) === false);
  }
  check('C9 deal-card Cancel button gated by canCancelDeal', /if \(canCancelDeal\(d\)\) row \+= '<button[^>]*dr-cancel/.test(appHtml));
  check('C10 deal-chat Cancel button display gated by canCancelDeal', /var canCancel = canCancelDeal\(d\);\s*\n\s*document\.getElementById\('chat-cancel-btn'\)\.style\.display = canCancel/.test(appHtml));
  const srv = fs.readFileSync(WS + '/trusted-deal/server/server.js', 'utf8');
  check('C11 server rejects seller cancel after join with the join message', srv.includes('Buyer join ke baad seller deal cancel nahi kar sakta'));
}

async function panelStatic() {
  console.log('== S. Panel source checks ==');
  const p = fs.readFileSync(PANEL, 'utf8');
  check('S1 no "Problem hai" / problemsBox / .problems-box in panel source', !p.includes('Problem hai') && !p.includes('problemsBox') && !p.includes('problems-box'));
  check('S2 view-support exists with reportsList', p.includes('id="view-support"') && p.includes('id="reportsList"'));
  check('S3 approval rows + detail box + open/close functions', p.includes('approval-row') && p.includes('id="approvalDetailBox"') && p.includes('function openApprovalDetail') && p.includes('function closeApprovalDetail'));
  check('S4 NO Reports section inside Approval list wrap', !/approvalListWrap[\s\S]{0,400}Reports/.test(p) && !p.includes('Reports (2)'));
  check('S5 v1.4.19: NO helpSupportRow / inboxSupportRow; Chats header is Inbox — Chats; wipe button + adminwipedemos kept', !p.includes('id="helpSupportRow"') && !p.includes('id="inboxSupportRow"') && p.includes('<h2>Inbox — Chats</h2>') && p.includes('id="wipeDemosBtn"') && p.includes('/api/adminwipedemos'));
  check('S6 dealStatusClass + green st-done CSS', p.includes('function dealStatusClass') && p.includes('.deal-status.st-done { background: #dcfce7'));
  check('S7 v1.4.19: renderInboxSections + openDisputeChat + openSellerChat present; NO inbox-thread code left', p.includes('function renderInboxSections') && p.includes('function openDisputeChat') && p.includes('function openSellerChat') && !p.includes('function renderInboxThreads') && !p.includes('function openInboxThread') && !p.includes('function loadInboxThreads'));
  check('S8 inner-open hides title/PIN on inner screens', p.includes('body.inner-open .card > .shield') && p.includes('body.pin-done #pinForm'));
  check('S9 no categories / no banned methods in panel', !/categor/i.test(p) && !/payoneer|perfect money|paypal/i.test(p));
  check('S10 no ₹ in panel', !/₹/.test(p));
  const srv = fs.readFileSync(WS + '/trusted-deal/server/server.js', 'utf8');
  check('S11 server has adminwipedemos endpoint + version 30', srv.includes("'POST /api/adminwipedemos'") && srv.includes('SERVER_APP_VERSION_CODE = 31'));
  check('S12 server adminUser returns mobile', /function adminUser\(p\) \{ return \{[^}]*mobile: p\.mobile/.test(srv));
  check('S13 root server.js identical to server/server.js', fs.readFileSync(WS + '/trusted-deal/server.js', 'utf8') === srv);
  check('S14 v1.4.19: NO buyerConfirmedList / cancelRequestsList / renderBuyerConfirmed / renderCancelRequests left in panel', !p.includes('buyerConfirmedList') && !p.includes('cancelRequestsList') && !p.includes('renderBuyerConfirmed') && !p.includes('renderCancelRequests'));
  check('S15 v1.4.19: buildReleaseCard / buildCancelCard / renderApprovalDetail present + gated release note', p.includes('function buildReleaseCard') && p.includes('function buildCancelCard') && p.includes('function renderApprovalDetail') && p.includes('Waiting for buyer confirmation'));
  check('S16 v1.4.19: approvalRowPill + a-pill CSS for action rows', p.includes('function approvalRowPill') && p.includes('.approval-row .a-pill'));
  check('S17 v1.4.19: dispute screen has Release/Refund + "Chat with seller" (adminsenddirect), NO "Send to seller" path', p.includes('id="disputeSellerChatBtn"') && p.includes('function openSellerChat') && p.includes('postJson("/api/adminsenddirect"') && !p.includes('id="disputeSellerInput"') && !p.includes('id="disputeSellerSendBtn"') && !p.includes('postJson("/api/adminsellermessage"'));
  check('S18 v1.4.19: unread badge + New Chat pill + st-disputed CSS in panel', p.includes('unread-badge') && p.includes('new-chat-pill') && p.includes('.deal-status.st-disputed'));
  check('S19 v1.4.19: TD code in dispute payloads (server) + dealCode shown in panel', srv.includes('dealCode: d ? (d.dealCode || ensureDealCode(d).dealCode) : null') && p.includes('dealCode') && p.includes('Dispute — '));
  check('S20 v1.4.19: adminsenddealmessage writes ONCE (no fan-out pushes left)', !/adminsenddealmessage[\s\S]{0,600}db\.messages\.push/.test(srv));
  check('S21 v1.4.20: 6 boxes in the approved order + badge spans (Approval / Help & Support / Disputes)', p.includes('id="boxSupport"') && p.includes('id="boxDisputes"') && p.includes('id="badgeApproval"') && p.includes('id="badgeSupport"') && p.includes('id="badgeDisputes"') && p.indexOf('id="boxDeals"') < p.indexOf('id="boxChats"') && p.indexOf('id="boxChats"') < p.indexOf('id="boxSupport"') && p.indexOf('id="boxSupport"') < p.indexOf('id="boxDisputes"'));
  check('S22 v1.4.20: view-disputes + renderDisputesList + box handlers; support back goes to main; badges hidden at 0', p.includes('id="view-disputes"') && p.includes('function renderDisputesList') && p.includes('showView("support")') && p.includes('showView("disputes")') && p.includes('function setBoxBadge') && p.includes('function updateMainBadges') && p.includes('n > 0') && p.includes('data-back="main" aria-label="Back">←</button><h2>Help &amp; Support</h2>'));
  check('S23 v1.4.20: dispute chat back returns to its opener (disputes list or chats)', p.includes('data-back", fromView') && p.includes('openDisputeChat(x, "disputes")') && p.includes('openDisputeChat(x, "chats")'));
  check('S24 v1.4.20: no Buyer/Seller party-box labelling in the panel dispute screens (app-only, pending demo)', !p.includes('party-box') && !p.includes('party-row'));
}

(async () => {
  try {
    await panelTests();
    await panelZeroBadgeTests();
    await appTests();
    await appBehaviorTests();
    await appDealChatPartyTests();
    await updatePopupTests();
    await sellerCancelTests();
    await panelStatic();
  } catch (e) { console.error('HARNESS ERROR:', e); fail++; failures.push('harness error: ' + e.message); }
  console.log('\n==== RESULT: ' + pass + ' passed, ' + fail + ' failed ====');
  if (failures.length) console.log('Failures:\n - ' + failures.join('\n - '));
  process.exit(fail ? 1 : 0);
})();
