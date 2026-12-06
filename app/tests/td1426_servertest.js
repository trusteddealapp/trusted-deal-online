// Trusted Deal v1.4.26 — server E2E (local only, real HTTP against a
// throwaway DATA_DIR, ALLOW_TEST_OTP=1 so OTP codes come from the log).
// Sections: A health, B signup/login, C updateprofile, D change/forgot
// password, E support (user+admin+isolation), F deal flow + reject reason
// + manual release, G time travel (late code dead, payment auto-cancel
// at 1h), H buyer cancel -> seller return -> refund, I [object Object]
// name fix, J profit data, K no categories in v1.4.16,
// L currency + seller payment method + buyer method filter (v1.4.16, kept).
// M adminwipedemos (v1.4.19) + N server version 31 + adminUser mobile (v1.4.19).
// U v1.4.26: chat locks on completion — /api/dealmessage rejects buyer+seller on done deals, admin channel unaffected.
// T v1.4.25: relaxed payout validation (Bank w/o account no., Binance w/o
// holder name) + approval stays in counts.approvals + buyerConfirmedAt in
// mydeals (1h release timer source) + release pays the FULL amount.
// R v1.4.24: owner payment details endpoint + Binance senderAccount exemption.
// O Approval v2 list + release/refund gates (v1.4.19).
// Q v1.4.22: 6-box badge data (kept from v1.4.20) — adminproblems counts (supportOpen /
// approvals), adminsupportrequests openCount, admindisputes row carries
// buyer/seller names + disputeReason + price (Disputes list data).
// Recreated 5 Dec 2026 after a /tmp wipe; kept in the workspace so it survives.
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');

const PORT = 18784;
const DATA_DIR = '/tmp/td1426-data';
const SERVER = '/home/hatch/workspace/trusted-deal/server/server.js';
const PIN = 'test-pin';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond) {
  if (cond) pass++;
  else { fail++; failures.push(name); console.log('  FAIL: ' + name); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let logBuf = '';
let serverProc = null;
function startServer() {
  return new Promise((resolve) => {
    serverProc = spawn('node', [SERVER], {
      env: { ...process.env, PORT: String(PORT), DATA_DIR, ALLOW_TEST_OTP: '1', OWNER_PIN: PIN },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    serverProc.stdout.on('data', d => { logBuf += d.toString(); });
    serverProc.stderr.on('data', d => { logBuf += d.toString(); });
    const t0 = Date.now();
    const iv = setInterval(async () => {
      try { const h = await get('/api/health'); if (h.ok) { clearInterval(iv); resolve(true); } }
      catch (e) { if (Date.now() - t0 > 10000) { clearInterval(iv); resolve(false); } }
    }, 200);
  });
}
async function stopServer() {
  if (serverProc) { serverProc.kill('SIGTERM'); await sleep(600); serverProc = null; }
}
function req(method, path, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    if (token) headers['X-Token'] = token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path, method, headers }, (res) => {
      let out = '';
      res.on('data', c => out += c);
      res.on('end', () => { try { resolve(JSON.parse(out)); } catch (e) { resolve({ ok: false, _raw: out }); } });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const get = (p, token) => req('GET', p, null, token);
const post = (p, body) => req('POST', p, body);

function otpFromLog(email) {
  const re = new RegExp('\\[TEST OTP\\] ' + email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' -> (\\d{6})', 'g');
  let m, last = null;
  while ((m = re.exec(logBuf))) last = m[1];
  return last;
}
async function otpFor(email) {
  const before = logBuf.length;
  const r = await post('/api/sendotpcode', { email });
  if (!r.ok) return null;
  await sleep(100);
  const seg = logBuf.slice(before);
  const m = seg.match(/\[TEST OTP\] \S+ -> (\d{6})/);
  return m ? m[1] : null;
}
async function makeUser(name, mobile, email, pw) {
  const code = await otpFor(email);
  if (!code) throw new Error('no OTP for ' + email);
  const v = await post('/api/verifyotpcode', { email, code });
  if (!v.ok) throw new Error('verify failed for ' + email + ': ' + JSON.stringify(v));
  const s = await post('/api/signup', { fullName: name, mobile, email, password: pw, confirmPassword: pw });
  if (!s.ok) throw new Error('signup failed for ' + email + ': ' + JSON.stringify(s));
  return { ...s.user, token: s.token, password: pw };
}

async function main() {
  try { execSync('rm -rf ' + DATA_DIR); } catch (e) {}
  console.log('== starting server ==');
  const up = await startServer();
  check('A0 server starts + health ok', up);

  console.log('== A. Health ==');
  const h = await get('/api/health');
  check('A1 health ok + service name', h.ok === true && h.service === 'trusted-deal-online');
  check('A2 health starts empty', h.users === 0 && h.deals === 0);

  console.log('== B. Signup / login ==');
  const gate = await post('/api/signup', { fullName: 'No Otp', mobile: '03000000001', email: 'nootp@test.local', password: 'pw12345', confirmPassword: 'pw12345' });
  check('B1 signup blocked without OTP verify', gate.ok === false && /OTP/.test(gate.error || ''));
  const A = await makeUser('Seller One', '03001112222', 'a@test.local', 'passA123');
  const B = await makeUser('Buyer Two', '03003334444', 'b@test.local', 'passB123');
  check('B2 user A signed up (emailVerified)', A.emailVerified === 1 && A.token);
  check('B3 user B signed up', B.token);
  const badLogin = await post('/api/login', { email: 'a@test.local', password: 'wrong' });
  check('B4 wrong password rejected', badLogin.ok === false);
  const loginA = await post('/api/login', { email: 'a@test.local', password: 'passA123' });
  check('B5 login works', loginA.ok === true && loginA.token);
  const who = await get('/api/whoami', A.token);
  check('B6 whoami returns own profile', who.ok === true && who.user.email === 'a@test.local' && who.user.mobile === '03001112222');

  console.log('== C. Update profile ==');
  const up1 = await post('/api/updateprofile', { token: A.token, fullName: 'Seller One Renamed', mobile: '03001112222', email: 'a@test.local' });
  check('C1 name change works', up1.ok === true && up1.user.fullName === 'Seller One Renamed');
  const upMob = await post('/api/updateprofile', { token: A.token, fullName: 'Seller One Renamed', mobile: '03009998888', email: 'a@test.local' });
  check('C2 mobile change works', upMob.ok === true && upMob.user.mobile === '03009998888');
  const upDupMob = await post('/api/updateprofile', { token: A.token, fullName: 'Seller One Renamed', mobile: '03003334444', email: 'a@test.local' });
  check('C3 duplicate mobile rejected', upDupMob.ok === false && upDupMob.field === 'mobile');
  const upEmailNoOtp = await post('/api/updateprofile', { token: A.token, fullName: 'Seller One Renamed', mobile: '03009998888', email: 'a-new@test.local' });
  check('C4 email change blocked without OTP', upEmailNoOtp.ok === false && /OTP/.test(upEmailNoOtp.error || ''));
  const codeNew = await otpFor('a-new@test.local');
  check('C5 OTP sent to new email', !!codeNew);
  const vNew = await post('/api/verifyotpcode', { email: 'a-new@test.local', code: codeNew });
  check('C6 new email OTP verifies', vNew.ok === true);
  const upEmail = await post('/api/updateprofile', { token: A.token, fullName: 'Seller One Renamed', mobile: '03009998888', email: 'a-new@test.local' });
  check('C7 email change works after OTP', upEmail.ok === true && upEmail.user.email === 'a-new@test.local' && upEmail.user.emailVerified === 1);
  const upDupEmail = await post('/api/updateprofile', { token: A.token, fullName: 'Seller One Renamed', mobile: '03009998888', email: 'b@test.local' });
  check('C8 duplicate email rejected', upDupEmail.ok === false && upDupEmail.field === 'email');
  const loginA2 = await post('/api/login', { email: 'a-new@test.local', password: 'passA123' });
  check('C9 login works with new email', loginA2.ok === true);
  // name edit updates the stored name (sender matching uses CURRENT name)
  const who2 = await get('/api/whoami', A.token);
  check('C10 stored name is the edited name', who2.user.fullName === 'Seller One Renamed');

  console.log('== D. Change / forgot password ==');
  const cpWrong = await post('/api/changepassword', { token: A.token, currentPassword: 'nope', newPassword: 'x1', confirmPassword: 'x1' });
  check('D1 wrong current password rejected', cpWrong.ok === false && /Current Password/.test(cpWrong.error || ''));
  const cpMismatch = await post('/api/changepassword', { token: A.token, currentPassword: 'passA123', newPassword: 'x1', confirmPassword: 'x2' });
  check('D2 mismatch rejected', cpMismatch.ok === false);
  const cpOk = await post('/api/changepassword', { token: A.token, currentPassword: 'passA123', newPassword: 'passA456', confirmPassword: 'passA456' });
  check('D3 change password works', cpOk.ok === true);
  const loginOld = await post('/api/login', { email: 'a-new@test.local', password: 'passA123' });
  check('D4 old password no longer works', loginOld.ok === false);
  const loginNew = await post('/api/login', { email: 'a-new@test.local', password: 'passA456' });
  check('D5 new password works', loginNew.ok === true);
  A.password = 'passA456'; A.token = loginNew.token;
  // forgot password on a fresh user C (avoids the 60s OTP cooldown on A)
  const C = await makeUser('Forgot User', '03005556666', 'c@test.local', 'passC123');
  const fpNoOtp = await post('/api/forgotpassword', { email: 'c@test.local', newPassword: 'passC999', confirmPassword: 'passC999' });
  check('D6 forgot blocked without OTP', fpNoOtp.ok === false && /OTP/.test(fpNoOtp.error || ''));
  const codeC = await otpFor('c@test.local');
  const vC = await post('/api/verifyotpcode', { email: 'c@test.local', code: codeC });
  check('D7 forgot OTP verifies', vC.ok === true);
  const fpOk = await post('/api/forgotpassword', { email: 'c@test.local', newPassword: 'passC999', confirmPassword: 'passC999' });
  check('D8 forgot password works', fpOk.ok === true);
  const loginC = await post('/api/login', { email: 'c@test.local', password: 'passC999' });
  check('D9 login with reset password works', loginC.ok === true);
  const fpUnknown = await post('/api/forgotpassword', { email: 'nobody@test.local', newPassword: 'x', confirmPassword: 'x' });
  check('D10 forgot on unknown email rejected', fpUnknown.ok === false);

  console.log('== E. Help & Support ==');
  const supNoAuth = await post('/api/supportmessage', { text: 'hi' });
  check('E1 support needs login', supNoAuth.ok === false);
  const sup1 = await post('/api/supportmessage', { token: B.token, topic: 'Payment problem', text: 'Meri payment nahi mili' });
  check('E2 first message creates request (open)', sup1.ok === true && sup1.request && sup1.request.status === 'open' && sup1.request.topic === 'Payment problem');
  const reqId = sup1.request.id;
  const sup2 = await post('/api/supportmessage', { token: B.token, topic: 'Payment problem', text: 'Abhi tak nahi aayi' });
  check('E3 same topic reuses the open request', sup2.ok === true && sup2.request.id === reqId);
  const sup3 = await post('/api/supportmessage', { token: B.token, topic: 'Deal problem', text: 'Deal mein masla hai' });
  check('E4 different topic creates a new request', sup3.ok === true && sup3.request.id !== reqId && sup3.request.topic === 'Deal problem');
  const reqId2 = sup3.request.id;
  const myReqs = await get('/api/supportrequests', B.token);
  check('E5 user lists own requests (2)', myReqs.ok === true && myReqs.requests.length === 2);
  check('E6 request shows message count + last message', myReqs.requests.find(r => r.id === reqId).messagesCount === 2 && myReqs.requests.find(r => r.id === reqId).lastMessage.text === 'Abhi tak nahi aayi');
  const myReqsA = await get('/api/supportrequests', A.token);
  check('E7 isolation: user A sees 0 requests', myReqsA.ok === true && myReqsA.requests.length === 0);
  const threadOther = await get('/api/supportmessages?requestId=' + reqId, A.token);
  check('E8 isolation: user A cannot open B thread', threadOther.ok === false);
  const threadB = await get('/api/supportmessages?requestId=' + reqId, B.token);
  check('E9 owner reads own thread (2 messages)', threadB.ok === true && threadB.messages.length === 2 && threadB.messages[0].senderLabel === 'user');
  const adminWrong = await post('/api/adminsupportrequests', { ownerPin: '0000' });
  check('E10 admin list rejects wrong PIN', adminWrong.ok === false && /PIN/.test(adminWrong.error || ''));
  const adminList = await post('/api/adminsupportrequests', { ownerPin: PIN });
  check('E11 admin lists all requests with user', adminList.ok === true && adminList.requests.length === 2 && adminList.requests[0].user && adminList.requests[0].user.email === 'b@test.local');
  check('E12 openCount counts open only (2)', adminList.openCount === 2);
  const adminThread = await post('/api/adminsupportmessages', { ownerPin: PIN, requestId: reqId });
  check('E13 admin reads thread', adminThread.ok === true && adminThread.messages.length === 2);
  const adminSend = await post('/api/adminsendsupport', { ownerPin: PIN, requestId: reqId, text: 'Hum check kar rahe hain.' });
  check('E14 admin reply works', adminSend.ok === true && adminSend.message.senderLabel === 'admin');
  const threadAfter = await get('/api/supportmessages?requestId=' + reqId, B.token);
  check('E15 user sees admin reply (3 messages)', threadAfter.ok === true && threadAfter.messages.length === 3 && threadAfter.messages[2].senderLabel === 'admin' && threadAfter.messages[2].senderName.includes('Admin'));
  check('E16 request status flipped to replied', threadAfter.request.status === 'replied');
  const adminList2 = await post('/api/adminsupportrequests', { ownerPin: PIN });
  check('E17 openCount drops to 1 after reply', adminList2.openCount === 1);
  const resolve = await post('/api/adminresolvesupport', { ownerPin: PIN, requestId: reqId, resolved: true });
  check('E18 admin resolves request', resolve.ok === true && resolve.request.status === 'resolved');
  const adminList3 = await post('/api/adminsupportrequests', { ownerPin: PIN });
  check('E19 openCount 0 after resolve (other request still open? no: 1 open)', adminList3.openCount === 1);
  const reopen = await post('/api/adminresolvesupport', { ownerPin: PIN, requestId: reqId, resolved: false });
  check('E20 admin reopens request', reopen.ok === true && reopen.request.status === 'open');
  const supAfterResolve = await post('/api/supportmessage', { token: B.token, requestId: reqId, text: 'Phir se masla hai' });
  check('E21 user message on reopened thread reopens it', supAfterResolve.ok === true && supAfterResolve.request.status === 'open');
  const problems = await post('/api/adminproblems', { ownerPin: PIN });
  check('E22 adminproblems counts.supportOpen', problems.ok === true && problems.counts && typeof problems.counts.supportOpen === 'number' && problems.counts.supportOpen >= 2);
  const supEmpty = await post('/api/supportmessage', { token: B.token, topic: 'Payment problem', text: '   ' });
  check('E23 empty support message rejected', supEmpty.ok === false);

  console.log('== F. Deal flow + reject reason ==');
  const d1 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, channelName: 'Test Channel', payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  check('F1 seller creates deal (fee 5%, total 1050)', d1.ok === true && d1.deal && d1.deal.fee === 50 && d1.deal.total === 1050 && d1.deal.dealCode && /^TD-\d{6}$/.test(d1.deal.dealCode));
  check('F1b deal stores currency Rs. + seller Easypaisa method', d1.deal.currency === 'Rs.' && d1.deal.payMethod === 'Easypaisa');
  const code1 = d1.deal.dealCode;
  check('F2 code expiry is 1h from creation', Math.abs((d1.deal.codeExpiresAt - d1.deal.codeCreatedAt) - 3600000) < 5000);
  const join1 = await post('/api/joindeal', { token: B.token, dealCode: code1 });
  check('F3 buyer joins with code', join1.ok === true);
  const sellerCancel = await post('/api/canceldeal', { token: A.token, dealId: d1.deal.id, reason: 'change of mind' });
  check('F4 seller cancel REJECTED after buyer joins', sellerCancel.ok === false);
  const payNoAcc = await post('/api/reportpayment', { token: B.token, dealId: d1.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '' });
  check('F5 report blocked without sender account', payNoAcc.ok === false && /Sender account/.test(payNoAcc.error || ''));
  const payWrongName = await post('/api/reportpayment', { token: B.token, dealId: d1.deal.id, paymentMethod: 'Easypaisa', senderName: 'Koi Aur', senderAccount: '03003334444' });
  check('F6 report with wrong sender name SUCCEEDS but flags mismatch (admin must reject/return)', payWrongName.ok === true && payWrongName.deal.paymentSenderMismatch === true);
  const rejMismatch = await post('/api/rejectpayment', { ownerPin: PIN, dealId: d1.deal.id, reason: 'Sender name/number match nahi karta' });
  check('F6b mismatched payment rejected with reason', rejMismatch.ok === true && rejMismatch.deal.paymentRejectReason === 'Sender name/number match nahi karta');
  const payOk = await post('/api/reportpayment', { token: B.token, dealId: d1.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('F7 report payment works (screenshot only, no txn id needed)', payOk.ok === true && payOk.deal.status === 'pending-approval' && payOk.deal.paymentSenderMismatch === false);
  check('F8 approval window is 1h', Math.abs((payOk.deal.approvalExpiresAt - payOk.deal.paidAt) - 3600000) < 5000);
  const approvals = await post('/api/adminapprovals', { ownerPin: PIN });
  check('F9 admin approvals lists the pending deal', approvals.ok === true && approvals.approvals && approvals.approvals.some(x => x.id === d1.deal.id));
  const approve = await post('/api/approvepayment', { ownerPin: PIN, dealId: d1.deal.id });
  check('F10 admin approves -> secured', approve.ok === true && (approve.deal.status === 'admin-approved' || approve.deal.status === 'paid-held'));
  const confirm = await post('/api/markdone', { token: B.token, dealId: d1.deal.id });
  check('F11 buyer confirms (markdone) -> buyer-confirmed, NOT done (no auto-release)', confirm.ok === true && confirm.deal.status === 'buyer-confirmed');
  const myDealsB = await get('/api/mydeals', B.token);
  check('F12 deal shows buyer-confirmed for buyer (payment still held)', myDealsB.ok === true && myDealsB.deals.some(x => x.id === d1.deal.id && x.status === 'buyer-confirmed'));
  const relWrongPin = await post('/api/adminrelease', { ownerPin: '0000', dealId: d1.deal.id });
  check('F13 adminrelease rejects wrong PIN', relWrongPin.ok === false && /PIN/.test(relWrongPin.error || ''));
  const dNeg = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  const relEarly = await post('/api/adminrelease', { ownerPin: PIN, dealId: dNeg.deal.id });
  check('F14 adminrelease rejects a deal that is not buyer-confirmed', dNeg.ok === true && relEarly.ok === false);
  const rel = await post('/api/adminrelease', { ownerPin: PIN, dealId: d1.deal.id });
  check('F15 adminrelease -> done (manual release by admin)', rel.ok === true && rel.deal.status === 'done');
  const myDealsB2 = await get('/api/mydeals', B.token);
  check('F16 deal shows completed for buyer after release', myDealsB2.ok === true && myDealsB2.deals.some(x => x.id === d1.deal.id && x.status === 'done'));
  const relAgain = await post('/api/adminrelease', { ownerPin: PIN, dealId: d1.deal.id });
  check('F17 second adminrelease rejected (already done)', relAgain.ok === false);
  // reject-with-reason flow on a second deal
  const d2 = await post('/api/createdeal', { token: A.token, price: 5000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  const join2 = await post('/api/joindeal', { token: B.token, dealCode: d2.deal.dealCode });
  check('F13 second deal joined', join2.ok === true);
  const pay2 = await post('/api/reportpayment', { token: B.token, dealId: d2.deal.id, paymentMethod: 'JazzCash', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('F14 second deal payment reported', pay2.ok === true);
  const rejNoReason = await post('/api/rejectpayment', { ownerPin: PIN, dealId: d2.deal.id });
  check('F15 reject without reason succeeds with default reason (1)', rejNoReason.ok === true && rejNoReason.deal.paymentRejectReason === 'Payment mujhe receive nahi hua');
  const pay2b = await post('/api/reportpayment', { token: B.token, dealId: d2.deal.id, paymentMethod: 'JazzCash', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('F15b re-report after default reject works', pay2b.ok === true);
  const rej = await post('/api/rejectpayment', { ownerPin: PIN, dealId: d2.deal.id, reason: 'Payment screenshot clear nahi hai' });
  check('F16 reject with explicit reason works', rej.ok === true && rej.deal.paymentRejectReason === 'Payment screenshot clear nahi hai');
  const myDealsB3 = await get('/api/mydeals', B.token);
  const rejDealB = myDealsB3.deals.find(x => x.id === d2.deal.id);
  check('F17 buyer sees rejected + reason', rejDealB && rejDealB.paymentRejectReason === 'Payment screenshot clear nahi hai');
  const myDealsA2 = await get('/api/mydeals', A.token);
  const rejDealA = myDealsA2.deals.find(x => x.id === d2.deal.id);
  check('F18 seller side is back to negotiating (still waiting for payment); app gates the reject pill to buyers only (app harness I5)', rejDealA && rejDealA.status === 'negotiating');
  const payAgain = await post('/api/reportpayment', { token: B.token, dealId: d2.deal.id, paymentMethod: 'JazzCash', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('F19 buyer can send payment again after reject', payAgain.ok === true);
  const approve2 = await post('/api/approvepayment', { ownerPin: PIN, dealId: d2.deal.id });
  check('F20 re-reported payment approves', approve2.ok === true);
  console.log('== H. Buyer cancel -> seller return -> refund ==');
  const cancelBuyer = await post('/api/canceldeal', { token: B.token, dealId: d2.deal.id, reason: 'change of mind' });
  check('H1 buyer cancel after approval -> cancel-requested (not cancelled yet)', cancelBuyer.ok === true && cancelBuyer.deal.status === 'cancel-requested');
  check('H2 cancel records full refund (amount + fee)', cancelBuyer.deal.cancel && cancelBuyer.deal.cancel.refund === 5250 && cancelBuyer.deal.cancel.by === 'buyer');
  const refundEarly = await post('/api/adminrefund', { ownerPin: PIN, dealId: d2.deal.id });
  check('H3 adminrefund BEFORE seller return rejected', refundEarly.ok === false);
  const returnByBuyer = await post('/api/sellerreturn', { token: B.token, dealId: d2.deal.id });
  check('H4 sellerreturn by the BUYER rejected (seller only)', returnByBuyer.ok === false);
  const ret = await post('/api/sellerreturn', { token: A.token, dealId: d2.deal.id });
  check('H5 sellerreturn by seller -> channel-returned', ret.ok === true && ret.deal.status === 'channel-returned');
  const retAgain = await post('/api/sellerreturn', { token: A.token, dealId: d2.deal.id });
  check('H6 second sellerreturn rejected (already channel-returned)', retAgain.ok === false);
  const refund = await post('/api/adminrefund', { ownerPin: PIN, dealId: d2.deal.id });
  check('H7 adminrefund after seller return -> refunded', refund.ok === true && refund.deal.status === 'refunded');
  const myDealsB4 = await get('/api/mydeals', B.token);
  check('H8 buyer sees refunded', myDealsB4.ok === true && myDealsB4.deals.some(x => x.id === d2.deal.id && x.status === 'refunded'));
  const myDealsA3 = await get('/api/mydeals', A.token);
  check('H9 seller sees refunded', myDealsA3.ok === true && myDealsA3.deals.some(x => x.id === d2.deal.id && x.status === 'refunded'));
  const refundAgain = await post('/api/adminrefund', { ownerPin: PIN, dealId: d2.deal.id });
  check('H10 second adminrefund rejected', refundAgain.ok === false);
  const cancelAfterRefund = await post('/api/canceldeal', { token: B.token, dealId: d2.deal.id });
  check('H11 cancel on a refunded deal rejected', cancelAfterRefund.ok === false);
  const probsH = await post('/api/adminproblems', { ownerPin: PIN });
  check('H12 adminproblems counts.approvals is a number', probsH.ok === true && probsH.counts && typeof probsH.counts.approvals === 'number');

  // time-travel deals: create now, backdate after restart
  const dLate = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  const dPay = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  const joinPay = await post('/api/joindeal', { token: B.token, dealCode: dPay.deal.dealCode });
  check('F21 time-travel deals created + joined', dLate.ok === true && joinPay.ok === true);
  const ttIds = { late: dLate.deal.id, pay: dPay.deal.id, lateCode: dLate.deal.dealCode };

  console.log('== G. Time travel (restart with backdated db) ==');
  await stopServer();
  const dbPath = DATA_DIR + '/db.json';
  const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const past = Date.now() - 61 * 60 * 1000;
  const late = db.deals.find(d => d.id === ttIds.late);
  late.codeCreatedAt = past; late.codeExpiresAt = past + 3600000; late.createdAt = past;
  const pay = db.deals.find(d => d.id === ttIds.pay);
  pay.buyerJoinedAt = past; pay.paymentWindowExpiresAt = past + 3600000; pay.createdAt = past;
  fs.writeFileSync(dbPath, JSON.stringify(db));
  const up2 = await startServer();
  check('G0 server restarts on backdated db', up2);
  const joinLate = await post('/api/joindeal', { token: B.token, dealCode: ttIds.lateCode });
  check('G1 late code (61 min) join rejected', joinLate.ok === false && /expire/.test(joinLate.error || ''));
  const myDealsPay = await get('/api/mydeals', B.token);
  const payDeal = myDealsPay.deals.find(x => x.id === ttIds.pay);
  check('G2 unpaid deal auto-cancelled at 1h', payDeal && (payDeal.status === 'cancelled' || payDeal.status === 'expired'));
  const payAfter = await post('/api/reportpayment', { token: B.token, dealId: ttIds.pay, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('G3 report on auto-cancelled deal rejected', payAfter.ok === false);

  console.log('== I. [object Object] name fix ==');
  const adminListI = await post('/api/adminlist', { ownerPin: PIN });
  check('I1 adminlist ok', adminListI.ok === true && Array.isArray(adminListI.deals));
  const allNamesStrings = (adminListI.deals || []).every(x => (x.buyerName === null || typeof x.buyerName === 'string') && (x.sellerName === null || typeof x.sellerName === 'string'));
  check('I2 adminlist buyerName/sellerName are strings (never objects)', allNamesStrings);
  const cardText = JSON.stringify(adminListI.deals || []);
  check('I3 no [object Object] anywhere in adminlist payload', !/\[object Object\]/.test(cardText));
  const buyerNameShown = (adminListI.deals || []).some(x => x.buyerName === 'Buyer Two' || x.sellerName === 'Seller One Renamed');
  check('I4 real names present (Buyer Two / Seller One Renamed)', buyerNameShown);
  const apprList = await post('/api/adminapprovals', { ownerPin: PIN });
  check('I5 adminapprovals payload has no [object Object]', !/\[object Object\]/.test(JSON.stringify(apprList)));

  console.log('== J. Profit data (panel counts fee only on paid deals) ==');
  const dealsJ = adminListI.deals || [];
  const cancelledDeal = dealsJ.find(x => x.status === 'cancelled' || x.status === 'expired');
  check('J1 an auto-cancelled deal exists with fee + status', !!cancelledDeal && typeof cancelledDeal.fee === 'number' && cancelledDeal.fee === 50);
  const doneDeal = dealsJ.find(x => x.id === d1.deal.id);
  check('J2 done deal carries fee 50 (profit source)', !!doneDeal && doneDeal.fee === 50 && doneDeal.status === 'done');
  const refundedDeal = dealsJ.find(x => x.id === d2.deal.id);
  check('J3 refunded deal carries fee 250 + status refunded (panel excludes it from profit)', !!refundedDeal && refundedDeal.fee === 250 && refundedDeal.status === 'refunded');
  check('J4 every deal has numeric fee + status string', dealsJ.every(x => typeof x.fee === 'number' && typeof x.status === 'string'));

  console.log('== K. No categories in v1.4.16 ==');
  const dCat = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, category: 'Mobile Phone', payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  check('K1 createdeal accepts the deal even with a category in the body', dCat.ok === true);
  check('K2 server does NOT store a category on the deal', dCat.ok === true && !('category' in (dCat.deal || {})));
  const myDealsK = await get('/api/mydeals', A.token);
  const catDealK = (myDealsK.deals || []).find(x => x.id === (dCat.deal && dCat.deal.id));
  check('K3 mydeals deal has no category field', !!catDealK && !('category' in catDealK));
  check('K4 no [object Object] in the new deal payload', !/\[object Object\]/.test(JSON.stringify(dCat.deal || {})));

  console.log('== L. Currency + seller payment method + buyer method filter (v1.4.16) ==');
  const dUsd = await post('/api/createdeal', { token: A.token, price: 100, durationHours: 24, currency: 'USD', payMethod: 'Binance USDT', payDetails: { holderName: 'Seller One Renamed', usdtAddress: 'TAbC3dEfGhIjKlMnOpQrStUvWxYz9' } });
  check('L1 USD Binance deal created (fee USD 5, total USD 105)', dUsd.ok === true && dUsd.deal && dUsd.deal.currency === 'USD' && dUsd.deal.fee === 5 && dUsd.deal.total === 105 && dUsd.deal.payMethod === 'Binance USDT');
  const dNoMethod = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24 });
  check('L2 create without payment method rejected', dNoMethod.ok === false && /Payment method/.test(dNoMethod.error || ''));
  const dNoIban = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Bank Transfer', payDetails: { holderName: 'Seller One Renamed', bankName: 'HBL', accountNumber: '1234' } });
  check('L3 Bank deal without IBAN rejected', dNoIban.ok === false && /IBAN/.test(dNoIban.error || ''));
  const dMismatch = await post('/api/createdeal', { token: A.token, price: 100, durationHours: 24, currency: 'Rs.', payMethod: 'Binance USDT', payDetails: { holderName: 'Seller One Renamed', usdtAddress: 'TAbC' } });
  check('L4 Binance USDT with Rs. currency rejected', dMismatch.ok === false && /USD/.test(dMismatch.error || ''));
  const dLowRs = await post('/api/createdeal', { token: A.token, price: 999, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  check('L5 Rs. deal below 1000 rejected', dLowRs.ok === false && /1,000/.test(dLowRs.error || ''));
  const dLowUsd = await post('/api/createdeal', { token: A.token, price: 4, durationHours: 24, currency: 'USD', payMethod: 'Binance USDT', payDetails: { holderName: 'Seller One Renamed', usdtAddress: 'TAbC' } });
  check('L6 USD deal below 5 rejected', dLowUsd.ok === false && /USD 5/.test(dLowUsd.error || ''));
  const joinUsd = await post('/api/joindeal', { token: B.token, dealCode: dUsd.deal.dealCode });
  check('L7a buyer joins USD deal', joinUsd.ok === true);
  const payWrong = await post('/api/reportpayment', { token: B.token, dealId: dUsd.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('L7b buyer Easypaisa on Binance deal REJECTED', payWrong.ok === false && /Binance USDT/.test(payWrong.error || ''));
  const payBankWrong = await post('/api/reportpayment', { token: B.token, dealId: dUsd.deal.id, paymentMethod: 'Bank Transfer', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('L7c buyer Bank on Binance deal REJECTED', payBankWrong.ok === false);
  const payUsd = await post('/api/reportpayment', { token: B.token, dealId: dUsd.deal.id, paymentMethod: 'Binance USDT', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('L7d buyer Binance USDT on Binance deal works', payUsd.ok === true && payUsd.deal.status === 'pending-approval');
  const dBank = await post('/api/createdeal', { token: A.token, price: 2000, durationHours: 24, payMethod: 'Bank Transfer', payDetails: { holderName: 'Seller One Renamed', bankName: 'HBL', iban: 'PK36HABB0000001234567890', accountNumber: '1234567890' } });
  check('L8a Bank deal created (Rs.)', dBank.ok === true && dBank.deal.currency === 'Rs.');
  const joinBank = await post('/api/joindeal', { token: B.token, dealCode: dBank.deal.dealCode });
  check('L8b buyer joins Bank deal', joinBank.ok === true);
  const payJazz = await post('/api/reportpayment', { token: B.token, dealId: dBank.deal.id, paymentMethod: 'JazzCash', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('L8c buyer JazzCash on Bank deal works (Rs. side interchangeable)', payJazz.ok === true);
  const myDealsL = await get('/api/mydeals', B.token);
  const usdDealB = (myDealsL.deals || []).find(x => x.id === dUsd.deal.id);
  check('L9a buyer mydeals: currency USD, NO payDetails (seller account private)', !!usdDealB && usdDealB.currency === 'USD' && !('payDetails' in usdDealB) && usdDealB.payMethod === 'Binance USDT');
  const adminL = await post('/api/adminlist', { ownerPin: PIN });
  const usdDealAdmin = (adminL.deals || []).find(x => x.id === dUsd.deal.id);
  check('L9b admin sees seller TRC20 address on the deal', !!usdDealAdmin && usdDealAdmin.payDetails && usdDealAdmin.payDetails.usdtAddress === 'TAbC3dEfGhIjKlMnOpQrStUvWxYz9');
  const bankDealAdmin = (adminL.deals || []).find(x => x.id === dBank.deal.id);
  check('L9c admin sees seller Bank IBAN + account', !!bankDealAdmin && bankDealAdmin.payDetails && bankDealAdmin.payDetails.iban === 'PK36HABB0000001234567890' && bankDealAdmin.payDetails.accountNumber === '1234567890');
  const dLegacy = await post('/api/createdeal', { token: A.token, price: 100, durationHours: 24, currency: 'USD', payMethod: 'Binance', payDetails: { holderName: 'Seller One Renamed', usdtAddress: 'TAbC' } });
  check('L10 legacy Binance value stored as Binance USDT', dLegacy.ok === true && dLegacy.deal.payMethod === 'Binance USDT');
  const srcL = fs.readFileSync(SERVER, 'utf8');
  check('L11 server source has no banned method names', !/payoneer|perfect money|paypal/i.test(srcL));
  check('L12 server source has no categor references', !/categor/i.test(srcL));

  console.log('== O. Approval v2 list + release/refund gates (v1.4.19) ==');
  // The Approval screen shows ONLY the list: adminapprovals returns
  // pending-approval deals ONLY — approved / buyer-confirmed / cancel
  // deals never appear there; the panel renders their rows from
  // adminlist (cacheDeals) instead. Release stays gated on buyer
  // Confirm; refund stays gated on seller return (re-asserted here
  // for the v1.4.19 detail flow).
  const dO = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  const joinO = await post('/api/joindeal', { token: B.token, dealCode: dO.deal.dealCode });
  const payO = await post('/api/reportpayment', { token: B.token, dealId: dO.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('O1 fresh deal reported -> pending-approval', payO.ok === true && payO.deal.status === 'pending-approval');
  const apprO1 = await post('/api/adminapprovals', { ownerPin: PIN });
  check('O2 adminapprovals contains the pending deal', apprO1.ok === true && apprO1.approvals.some(x => x.id === dO.deal.id));
  const apprO2 = await post('/api/approvepayment', { ownerPin: PIN, dealId: dO.deal.id });
  check('O3 approve -> admin-approved', apprO2.ok === true && apprO2.deal.status === 'admin-approved');
  const apprO3 = await post('/api/adminapprovals', { ownerPin: PIN });
  check('O4 approved deal LEAVES the approvals list', apprO3.ok === true && !apprO3.approvals.some(x => x.id === dO.deal.id));
  const relOEarly = await post('/api/adminrelease', { ownerPin: PIN, dealId: dO.deal.id });
  check('O5 adminrelease BEFORE buyer confirm rejected (gate)', relOEarly.ok === false);
  const confO = await post('/api/markdone', { token: B.token, dealId: dO.deal.id });
  check('O6 buyer confirms -> buyer-confirmed', confO.ok === true && confO.deal.status === 'buyer-confirmed');
  const apprO4 = await post('/api/adminapprovals', { ownerPin: PIN });
  check('O7 buyer-confirmed deal is NOT in the approvals list', apprO4.ok === true && !apprO4.approvals.some(x => x.id === dO.deal.id));
  const adminO = await post('/api/adminlist', { ownerPin: PIN });
  const oInList = (adminO.deals || []).find(x => x.id === dO.deal.id);
  check('O8 adminlist DOES carry the buyer-confirmed deal (panel row source)', !!oInList && oInList.status === 'buyer-confirmed' && oInList.payDetails && oInList.payDetails.accountNumber === '03001112222');
  const probsO = await post('/api/adminproblems', { ownerPin: PIN });
  const expectedApprovals = (apprO4.approvals || []).length + (adminO.deals || []).filter(x => ['admin-approved', 'buyer-confirmed', 'cancel-requested', 'channel-returned'].includes(x.status)).length;
  check('O9 counts.approvals equals pending + release/refund rows (panel list)', probsO.ok === true && probsO.counts && probsO.counts.approvals === expectedApprovals);
  const relO = await post('/api/adminrelease', { ownerPin: PIN, dealId: dO.deal.id });
  check('O10 adminrelease after buyer confirm -> done', relO.ok === true && relO.deal.status === 'done');
  // Cancel path: the deal stays out of the approvals list; the panel
  // renders its refund row from adminlist.
  const dO2 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  await post('/api/joindeal', { token: B.token, dealCode: dO2.deal.dealCode });
  await post('/api/reportpayment', { token: B.token, dealId: dO2.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  await post('/api/approvepayment', { ownerPin: PIN, dealId: dO2.deal.id });
  const cancO = await post('/api/canceldeal', { token: B.token, dealId: dO2.deal.id, reason: 'change of mind' });
  check('O11 buyer cancel -> cancel-requested', cancO.ok === true && cancO.deal.status === 'cancel-requested');
  const apprO5 = await post('/api/adminapprovals', { ownerPin: PIN });
  check('O12 cancel-requested deal is NOT in the approvals list', apprO5.ok === true && !apprO5.approvals.some(x => x.id === dO2.deal.id));
  const adminO2 = await post('/api/adminlist', { ownerPin: PIN });
  const o2InList = (adminO2.deals || []).find(x => x.id === dO2.deal.id);
  check('O13 adminlist DOES carry the cancel-requested deal (panel refund-row source)', !!o2InList && o2InList.status === 'cancel-requested');
  const refOEarly = await post('/api/adminrefund', { ownerPin: PIN, dealId: dO2.deal.id });
  check('O14 adminrefund BEFORE seller return rejected (gate)', refOEarly.ok === false);
  const retO = await post('/api/sellerreturn', { token: A.token, dealId: dO2.deal.id });
  check('O15 seller return -> channel-returned', retO.ok === true && retO.deal.status === 'channel-returned');
  const refO = await post('/api/adminrefund', { ownerPin: PIN, dealId: dO2.deal.id });
  check('O16 adminrefund after seller return -> refunded', refO.ok === true && refO.deal.status === 'refunded');

  console.log('== N. Server version 31 + adminUser mobile (v1.4.26) ==');
  const probsN = await post('/api/adminproblems', { ownerPin: PIN });
  check('N1 adminproblems reports serverVersion 31 / 1.4.26', probsN.ok === true && probsN.serverVersion && probsN.serverVersion.code === 31 && probsN.serverVersion.name === '1.4.26');
  const adminN = await post('/api/adminlist', { ownerPin: PIN });
  const userA = (adminN.users || []).find(u => u.email === 'a-new@test.local');
  check('N2 adminUser carries mobile (owner-only)', !!userA && userA.mobile === '03009998888');
  const userB = (adminN.users || []).find(u => u.email === 'b@test.local');
  check('N3 adminUser mobile for buyer too', !!userB && userB.mobile === '03003334444');
  check('N4 adminUser still strips passwordHash/salt', !!userA && !('passwordHash' in userA) && !('salt' in userA));


  console.log('== P. v1.4.19: TD code in disputes + no duplicate admin message + unread badges + seller-cancel rule ==');
  // --- seller-cancel rule (user restated 5 Dec 2026 ~23:05 PKT): the
  // seller CAN cancel while the buyer has NOT joined yet; once the buyer
  // joins, the seller's Cancel is gone (server rejects it).
  const dP1 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  const scBefore = await post('/api/canceldeal', { token: A.token, dealId: dP1.deal.id, reason: 'buyer ne accept nahi kiya' });
  check('P1 seller cancel BEFORE buyer joins -> ok, deal cancelled', scBefore.ok === true && scBefore.deal.status === 'cancelled' && scBefore.deal.cancel && scBefore.deal.cancel.by === 'seller');
  const dP2 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  await post('/api/joindeal', { token: B.token, dealCode: dP2.deal.dealCode });
  const scAfter = await post('/api/canceldeal', { token: A.token, dealId: dP2.deal.id, reason: 'change of mind' });
  check('P2 seller cancel AFTER buyer joins -> REJECTED with the join message', scAfter.ok === false && /Buyer join ke baad seller deal cancel nahi kar sakta/.test(scAfter.error || ''));
  // --- buyer Cancel unchanged: before payment it cancels at once...
  const dP3 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  await post('/api/joindeal', { token: B.token, dealCode: dP3.deal.dealCode });
  const bcBefore = await post('/api/canceldeal', { token: B.token, dealId: dP3.deal.id, reason: 'change of mind' });
  check('P3 buyer cancel BEFORE payment -> ok, deal cancelled, no refund', bcBefore.ok === true && bcBefore.deal.status === 'cancelled' && bcBefore.deal.cancel && bcBefore.deal.cancel.refund === 0);
  // ...and after payment (approved) it goes to cancel-requested, NOT direct cancel
  const dP4 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  await post('/api/joindeal', { token: B.token, dealCode: dP4.deal.dealCode });
  await post('/api/reportpayment', { token: B.token, dealId: dP4.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  await post('/api/approvepayment', { ownerPin: PIN, dealId: dP4.deal.id });
  const bcAfter = await post('/api/canceldeal', { token: B.token, dealId: dP4.deal.id, reason: 'change of mind' });
  check('P4 buyer cancel AFTER approval -> cancel-requested (seller must return channel first)', bcAfter.ok === true && bcAfter.deal.status === 'cancel-requested');
  // --- dispute: TD code everywhere (fresh approved deal for the dispute) ---
  const dP5 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  await post('/api/joindeal', { token: B.token, dealCode: dP5.deal.dealCode });
  await post('/api/reportpayment', { token: B.token, dealId: dP5.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  await post('/api/approvepayment', { ownerPin: PIN, dealId: dP5.deal.id });
  const disp = await post('/api/opendispute', { token: B.token, dealId: dP5.deal.id, reason: 'Maine isko channel diya, is pe strike tha, is wajah se hua' });
  check('P5 buyer opens dispute on the approved deal', disp.ok === true && disp.deal.status === 'disputed');
  const codeP5 = dP5.deal.dealCode;
  const disputes = await post('/api/admindisputes', { ownerPin: PIN });
  const rowP = (disputes.disputes || []).find(x => x.dealId === dP5.deal.id);
  check('P6 admindisputes row carries TD dealCode (never hex id) + sellerId/buyerId + fee/total/currency', !!rowP && rowP.dealCode === codeP5 && /^TD-\d{6}$/.test(rowP.dealCode) && rowP.sellerId === A.id && rowP.buyerId === B.id && rowP.fee === 50 && rowP.total === 1050 && rowP.currency === 'Rs.');
  const dispMsgs = await post('/api/admindisputemessages', { ownerPin: PIN, dealId: dP5.deal.id });
  check('P7 admindisputemessages carries dealCode', dispMsgs.ok === true && dispMsgs.dealCode === codeP5);
  const adminListP = await post('/api/adminlist', { ownerPin: PIN });
  const listDisp = (adminListP.disputes || []).find(x => x.dealId === dP5.deal.id);
  check('P8 adminlist disputes array carries dealCode', !!listDisp && listDisp.dealCode === codeP5);
  // --- duplicate admin message fix (user screenshot 5 Dec 2026 ~22:40 PKT) ---
  const dispBefore = await post('/api/admindisputemessages', { ownerPin: PIN, dealId: dP5.deal.id });
  const nDispBefore = (dispBefore.messages || []).length;
  const sendD = await post('/api/adminsenddealmessage', { ownerPin: PIN, dealId: dP5.deal.id, text: 'Kya apko ap ka channel wapis mil gaya han ya na' });
  check('P9 adminsenddealmessage ok', sendD.ok === true);
  const dispAfter = await post('/api/admindisputemessages', { ownerPin: PIN, dealId: dP5.deal.id });
  const nDispAfter = (dispAfter.messages || []).length;
  check('P10 inbox send does NOT fan out into the dispute chat (count unchanged)', nDispAfter === nDispBefore);
  const thread = await post('/api/admindealthread', { ownerPin: PIN, dealId: dP5.deal.id });
  const copies = (thread.messages || []).filter(m => m.text === 'Kya apko ap ka channel wapis mil gaya han ya na');
  check('P11 the inbox message appears EXACTLY ONCE in the deal thread', copies.length === 1);
  // --- unread badges (Normal chat rows) ---
  const dm1 = await post('/api/senddirectmessage', { token: B.token, text: 'Assalam-o-Alaikum, meri deal ka masla hai' });
  check('P12 buyer sends a direct message', dm1.ok === true);
  const chats1 = await post('/api/admindirectchats', { ownerPin: PIN });
  const rowB1 = (chats1.chats || []).find(x => x.userId === B.id);
  check('P13 admindirectchats unreadCount = 1 for the buyer', !!rowB1 && rowB1.unreadCount === 1);
  const open1 = await post('/api/admindirectmessages', { ownerPin: PIN, userId: B.id });
  check('P14 admin opens the thread', open1.ok === true && (open1.messages || []).length === 1);
  const chats2 = await post('/api/admindirectchats', { ownerPin: PIN });
  const rowB2 = (chats2.chats || []).find(x => x.userId === B.id);
  check('P15 unreadCount clears to 0 after the admin opens the thread', !!rowB2 && rowB2.unreadCount === 0);
  await post('/api/senddirectmessage', { token: B.token, text: 'Dusra message' });
  await post('/api/senddirectmessage', { token: B.token, text: 'Teesra message' });
  const chats3 = await post('/api/admindirectchats', { ownerPin: PIN });
  const rowB3 = (chats3.chats || []).find(x => x.userId === B.id);
  check('P16 two more user messages -> unreadCount = 2', !!rowB3 && rowB3.unreadCount === 2);
  const reply = await post('/api/adminsenddirect', { ownerPin: PIN, userId: B.id, text: 'Walekum Assalam — bataiye kya masla hai?' });
  check('P17 admin replies via direct chat (seller-chat path)', reply.ok === true);
  const chats4 = await post('/api/admindirectchats', { ownerPin: PIN });
  const rowB4 = (chats4.chats || []).find(x => x.userId === B.id);
  check('P18 admin reply also marks the thread read (unreadCount 0)', !!rowB4 && rowB4.unreadCount === 0);

  console.log('== Q. v1.4.22: 6-box badge data (Help & Support + Disputes list inputs) ==');
  const probsQ = await post('/api/adminproblems', { ownerPin: PIN });
  check('Q1 adminproblems counts has supportOpen + approvals (badge inputs)', probsQ.ok === true && probsQ.counts && typeof probsQ.counts.supportOpen === 'number' && typeof probsQ.counts.approvals === 'number');
  check('Q2 adminproblems problems array present (Reports rows = Help & Support badge part)', probsQ.ok === true && Array.isArray(probsQ.problems));
  const supQ = await post('/api/adminsupportrequests', { ownerPin: PIN });
  const openReqsQ = (supQ.requests || []).filter(function (x) { return x.status === 'open'; }).length;
  check('Q3 adminsupportrequests openCount matches the open requests in the array', supQ.ok === true && typeof supQ.openCount === 'number' && supQ.openCount === openReqsQ);
  check('Q4 Help & Support badge total is computable: open requests + reports', supQ.ok === true && probsQ.ok === true && (supQ.openCount + probsQ.problems.length) >= 0);
  const dispQ = await post('/api/admindisputes', { ownerPin: PIN });
  const rowQ = (dispQ.disputes || []).find(x => x.dealId === dP5.deal.id);
  check('Q5 admindisputes row carries buyer + seller FULL NAMES (Disputes list rows)', !!rowQ && rowQ.buyer && typeof rowQ.buyer.fullName === 'string' && rowQ.buyer.fullName.length > 0 && rowQ.seller && typeof rowQ.seller.fullName === 'string' && rowQ.seller.fullName.length > 0);
  check('Q6 admindisputes row carries the ACTUAL disputeReason (user message, not sample text)', !!rowQ && rowQ.disputeReason === 'Maine isko channel diya, is pe strike tha, is wajah se hua');
  check('Q7 admindisputes row carries price + TD dealCode (list amount + code)', !!rowQ && rowQ.price === 1000 && /^TD-\d{6}$/.test(rowQ.dealCode));
  check('Q8 open disputes count = admindisputes rows (Disputes badge = list length)', dispQ.ok === true && Array.isArray(dispQ.disputes) && dispQ.disputes.length >= 1);


  console.log('== R. v1.4.24: owner payment details endpoint + Binance senderAccount exemption ==');
  const ownNoAuth = await get('/api/ownerpaymentdetails');
  check('R1 ownerpaymentdetails requires login', ownNoAuth.ok === false && /Login/.test(ownNoAuth.error || ''));
  const own = await get('/api/ownerpaymentdetails', B.token);
  check('R2 ownerpaymentdetails returns all four methods', own.ok === true && own.details && own.details.easypaisa && own.details.jazzcash && own.details.bank && own.details.binance);
  check('R3 Easypaisa/JazzCash labels are "... Account" (not "... Number"), same owner name + number', own.details.easypaisa.label === 'Easypaisa Account' && own.details.jazzcash.label === 'JazzCash Account' && own.details.easypaisa.name === 'Muhammad Ibrahim' && own.details.jazzcash.name === 'Muhammad Ibrahim' && own.details.easypaisa.number === own.details.jazzcash.number && /^03\d{9}$/.test(own.details.easypaisa.number));
  check('R4 Bank is UBL + DEMO values (demo flag, account + IBAN marked DEMO)', own.details.bank.bankName === 'UBL' && own.details.bank.holderName === 'Muhammad Ibrahim' && own.details.bank.demo === true && /^DEMO /.test(own.details.bank.accountNumber) && /^DEMO /.test(own.details.bank.iban));
  check('R5 Binance TRC20 is a 34-char T-address', typeof own.details.binance.trc20 === 'string' && own.details.binance.trc20.length === 34 && own.details.binance.trc20.startsWith('T'));
  const dBin = await post('/api/createdeal', { token: A.token, price: 100, durationHours: 24, currency: 'USD', payMethod: 'Binance USDT', payDetails: { holderName: 'Seller One Renamed', usdtAddress: 'TAbC3dEfGhIjKlMnOpQrStUvWxYz9' } });
  check('R6 Binance deal created for R', dBin.ok === true);
  const joinBin = await post('/api/joindeal', { token: B.token, dealCode: dBin.deal.dealCode });
  check('R7 buyer joins Binance deal', joinBin.ok === true);
  const payBinNoAcc = await post('/api/reportpayment', { token: B.token, dealId: dBin.deal.id, paymentMethod: 'Binance USDT', senderName: 'Buyer Two' });
  check('R8 Binance report WITHOUT senderAccount SUCCEEDS (TRC20 from any account)', payBinNoAcc.ok === true && payBinNoAcc.deal.status === 'pending-approval' && payBinNoAcc.deal.paymentSenderMismatch === false);
  const dRs = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  check('R9 Rs. deal created for R', dRs.ok === true);
  const joinRs = await post('/api/joindeal', { token: B.token, dealCode: dRs.deal.dealCode });
  check('R10 buyer joins Rs. deal', joinRs.ok === true);
  const payRsNoAcc = await post('/api/reportpayment', { token: B.token, dealId: dRs.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two' });
  check('R11 Rs. report WITHOUT senderAccount still REJECTED', payRsNoAcc.ok === false && /Sender account/.test(payRsNoAcc.error || ''));
  const payRs = await post('/api/reportpayment', { token: B.token, dealId: dRs.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  check('R12 Rs. report WITH senderAccount works', payRs.ok === true && payRs.deal.status === 'pending-approval');

  console.log('== T. v1.4.25: relaxed payout validation + approval stays + release timer + full-amount release ==');
  // T1/T2: the two OPTIONAL fields may now be left empty (Create Deal * stars).
  const dT1 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Bank Transfer', payDetails: { holderName: 'Seller One Renamed', bankName: 'UBL', iban: 'PK36UNIL0109000123456789' } });
  check('T1 Bank deal WITHOUT account number CREATES (account number optional in v1.4.25)', dT1.ok === true && !!dT1.deal && !!dT1.deal.dealCode);
  const admT1 = await post('/api/adminlist', { ownerPin: PIN });
  const storedT1 = (admT1.deals || []).find(x => x.id === dT1.deal.id);
  check('T1b stored Bank payDetails has holder+bank+IBAN and NO account number (admin sees it; dealPublic strips payDetails from the app)', !!storedT1 && storedT1.payDetails && storedT1.payDetails.iban === 'PK36UNIL0109000123456789' && !storedT1.payDetails.accountNumber);
  const dT2 = await post('/api/createdeal', { token: A.token, price: 100, durationHours: 24, currency: 'USD', payMethod: 'Binance USDT', payDetails: { usdtAddress: 'TAbC3dEfGhIjKlMnOpQrStUvWxYz9' } });
  check('T2 Binance deal WITHOUT holder name CREATES (Binance name optional in v1.4.25)', dT2.ok === true);
  // T3/T4: the REQUIRED ones still reject.
  const dT3 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Bank Transfer', payDetails: { holderName: 'Seller One Renamed', bankName: 'UBL' } });
  check('T3 Bank deal WITHOUT IBAN still REJECTED', dT3.ok === false && /IBAN/.test(dT3.error || ''));
  const dT4 = await post('/api/createdeal', { token: A.token, price: 100, durationHours: 24, currency: 'USD', payMethod: 'Binance USDT', payDetails: { holderName: 'Seller One Renamed' } });
  check('T4 Binance deal WITHOUT TRC20 address still REJECTED', dT4.ok === false);
  // T5/T6: approval stays — approve -> admin-approved still counted, not in the pending list.
  const dT5 = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  await post('/api/joindeal', { token: B.token, dealCode: dT5.deal.dealCode });
  await post('/api/reportpayment', { token: B.token, dealId: dT5.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  const probsBefore = await post('/api/adminproblems', { ownerPin: PIN });
  const apprBefore = probsBefore.counts.approvals;
  await post('/api/approvepayment', { ownerPin: PIN, dealId: dT5.deal.id });
  const probsAfterAppr = await post('/api/adminproblems', { ownerPin: PIN });
  check('T5 counts.approvals UNCHANGED after approve (admin-approved stays in the Approval list, v1.4.25)', probsAfterAppr.counts.approvals === apprBefore);
  const apprListV = await post('/api/adminapprovals', { ownerPin: PIN });
  const adminListT = await post('/api/adminlist', { ownerPin: PIN });
  check('T6 approved deal is NOT in adminapprovals (pending-only) but IS in adminlist as admin-approved', !apprListV.approvals.some(x => x.id === dT5.deal.id) && adminListT.deals.some(x => x.id === dT5.deal.id && x.status === 'admin-approved'));
  // T7/T8: buyer confirms -> buyerConfirmedAt stored (the 1h release-timer source).
  const confT = await post('/api/markdone', { token: B.token, dealId: dT5.deal.id });
  check('T7 buyer confirms -> buyer-confirmed + buyerConfirmedAt stored (recent timestamp)', confT.ok === true && confT.deal.status === 'buyer-confirmed' && typeof confT.deal.buyerConfirmedAt === 'number' && confT.deal.buyerConfirmedAt <= Date.now() && confT.deal.buyerConfirmedAt > Date.now() - 60000);
  const myT = await get('/api/mydeals', B.token);
  const tDeal = (myT.deals || []).find(x => x.id === dT5.deal.id);
  check('T8 mydeals carries buyerConfirmedAt (app + panel compute the 1h countdown from it)', !!tDeal && typeof tDeal.buyerConfirmedAt === 'number' && tDeal.buyerConfirmedAt + 3600000 > Date.now());
  // T9: release pays the FULL amount — no commission cut (fee was charged to the buyer on top).
  const relT = await post('/api/adminrelease', { ownerPin: PIN, dealId: dT5.deal.id });
  check('T9 release -> done, FULL amount kept (price 1000, fee 50, total 1050 — no deduction on release)', relT.ok === true && relT.deal.status === 'done' && relT.deal.price === 1000 && relT.deal.fee === 50 && relT.deal.total === 1050);

  console.log('== U. v1.4.26: chat locks on completion — server rejects messages on done deals ==');
  // U1: drive a fresh deal to buyer-confirmed; the chat is OPEN before completion.
  const dU = await post('/api/createdeal', { token: A.token, price: 1000, durationHours: 24, payMethod: 'Easypaisa', payDetails: { holderName: 'Seller One Renamed', accountNumber: '03001112222' } });
  check('U0 deal created for U', dU.ok === true && !!dU.deal && !!dU.deal.dealCode);
  await post('/api/joindeal', { token: B.token, dealCode: dU.deal.dealCode });
  await post('/api/reportpayment', { token: B.token, dealId: dU.deal.id, paymentMethod: 'Easypaisa', senderName: 'Buyer Two', senderAccount: '03003334444' });
  await post('/api/approvepayment', { ownerPin: PIN, dealId: dU.deal.id });
  await post('/api/markdone', { token: B.token, dealId: dU.deal.id });
  const msgOpen = await post('/api/dealmessage', { token: B.token, dealId: dU.deal.id, text: 'Channel mil gaya, shukriya!' });
  check('U1 buyer CAN send while buyer-confirmed (chat open before completion)', msgOpen.ok === true && !!msgOpen.message);
  // U2: admin releases -> done.
  const relU = await post('/api/adminrelease', { ownerPin: PIN, dealId: dU.deal.id });
  check('U2 adminrelease -> done', relU.ok === true && relU.deal.status === 'done');
  // U3/U4: BOTH sides rejected on the done deal.
  const msgBuyerDone = await post('/api/dealmessage', { token: B.token, dealId: dU.deal.id, text: 'Hello after completion' });
  check('U3 buyer message on DONE deal REJECTED (chat locked)', msgBuyerDone.ok === false && /Deal khatam ho gayi/.test(msgBuyerDone.error || ''));
  const msgSellerDone = await post('/api/dealmessage', { token: A.token, dealId: dU.deal.id, text: 'Hello from seller after completion' });
  check('U4 seller message on DONE deal REJECTED (chat locked, both sides)', msgSellerDone.ok === false && /Deal khatam ho gayi/.test(msgSellerDone.error || ''));
  // U5: the pre-completion message is still in the thread history.
  const threadU = await get('/api/dealmessages?dealId=' + dU.deal.id, B.token);
  check('U5 earlier message still readable in the thread after completion', threadU.ok === true && (threadU.messages || []).some(m => m.text === 'Channel mil gaya, shukriya!'));
  // U6: the admin channel stays open (owner can still write on a done deal).
  const adminU = await post('/api/adminsenddealmessage', { ownerPin: PIN, dealId: dU.deal.id, text: 'Deal complete — thank you both.' });
  check('U6 adminsenddealmessage on DONE deal still works (admin channel unaffected)', adminU.ok === true);

  console.log('== M. Wipe demo deals + chats (v1.4.19) ==');
  const healthBefore = await get('/api/health');
  check('M0 deals + chats exist before wipe', healthBefore.ok === true && healthBefore.deals >= 3 && healthBefore.users === 3);
  const wipeWrong = await post('/api/adminwipedemos', { ownerPin: '0000' });
  check('M1 wipe rejects wrong PIN', wipeWrong.ok === false && /PIN/.test(wipeWrong.error || ''));
  const healthStill = await get('/api/health');
  check('M2 wrong-PIN wipe changed nothing', healthStill.deals === healthBefore.deals);
  const wipe = await post('/api/adminwipedemos', { ownerPin: PIN });
  check('M3 wipe ok, counts deals removed + users kept', wipe.ok === true && wipe.dealsRemoved === healthBefore.deals && wipe.usersKept === 3);
  const healthAfter = await get('/api/health');
  check('M4 health after wipe: deals 0, chats 0, users 3 (sign-ups intact)', healthAfter.ok === true && healthAfter.deals === 0 && healthAfter.chats === 0 && healthAfter.users === 3);
  const myAfterB = await get('/api/mydeals', B.token);
  check('M5 buyer mydeals empty after wipe', myAfterB.ok === true && (myAfterB.deals || []).length === 0);
  const myAfterA = await get('/api/mydeals', A.token);
  check('M6 seller mydeals empty after wipe', myAfterA.ok === true && (myAfterA.deals || []).length === 0);
  const loginAfter = await post('/api/login', { email: 'a-new@test.local', password: 'passA456' });
  check('M7 seller can still log in after wipe (account NOT deleted)', loginAfter.ok === true && loginAfter.token);
  const loginAfterB = await post('/api/login', { email: 'b@test.local', password: 'passB123' });
  check('M8 buyer can still log in after wipe', loginAfterB.ok === true && loginAfterB.token);
  const supAfterWipe = await post('/api/adminsupportrequests', { ownerPin: PIN });
  check('M9 support requests wiped too', supAfterWipe.ok === true && (supAfterWipe.requests || []).length === 0);
  const adminAfter = await post('/api/adminlist', { ownerPin: PIN });
  check('M10 adminlist: 0 deals, users still listed with mobile', adminAfter.ok === true && (adminAfter.deals || []).length === 0 && (adminAfter.users || []).length === 3 && adminAfter.users.every(u => u.mobile));
  const wipe2 = await post('/api/adminwipedemos', { ownerPin: PIN });
  check('M11 second wipe is a no-op (0 removed, users kept)', wipe2.ok === true && wipe2.dealsRemoved === 0 && wipe2.usersKept === 3);
  const probsAfter = await post('/api/adminproblems', { ownerPin: PIN });
  check('M12 adminproblems still answers after wipe (version 31)', probsAfter.ok === true && probsAfter.serverVersion && probsAfter.serverVersion.code === 31);
  await stopServer();

  console.log('\n==== RESULT: ' + pass + ' passed, ' + fail + ' failed ====');
  if (failures.length) console.log('Failures:\n - ' + failures.join('\n - '));
  process.exit(fail ? 1 : 0);
}
main().catch(async (e) => { console.error('HARNESS ERROR:', e); try { await stopServer(); } catch (_) {} process.exit(2); });
