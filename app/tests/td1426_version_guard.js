// Trusted Deal v1.4.26 — BUILD-TIME VERSION GUARD (local only, node, no deps).
// The v1.4.21 stuck-popup bug was version drift: MainActivity still said
// CURRENT_VERSION_CODE = 17 / "1.4.12" while the manifest, the JS app and the
// server all said 26 / 1.4.21 — so the native update check (latest > 17) fired
// on EVERY launch even after installing 1.4.21. This guard asserts all four
// places agree, and FAILS (exit 1) if they differ, so a drifted build can
// never ship again. It runs as a pre-build step in build-v31/build.sh AND as
// a check inside td1426_apkcheck.sh.
const fs = require('fs');

const WS = '/home/hatch/workspace';
const FILES = {
  native: WS + '/trusted-deal-apk/build-v31/src/com/trusteddeal/app/MainActivity.java',
  manifest: WS + '/trusted-deal-apk/build-v31/AndroidManifest.xml',
  js: WS + '/trusted-deal-apk/build-v31/assets/index.html',
  serverNested: WS + '/trusted-deal/server/server.js',
  serverRoot: WS + '/trusted-deal/server.js',
};

function extract(file, codeRe, nameRe) {
  const src = fs.readFileSync(file, 'utf8');
  const code = src.match(codeRe);
  const name = src.match(nameRe);
  if (!code || !name) throw new Error('version constants not found in ' + file);
  return { code: Number(code[1]), name: name[1] };
}

let fail = 0;
function check(label, cond, detail) {
  console.log((cond ? '  PASS: ' : '  FAIL: ') + label + (detail ? ' — ' + detail : ''));
  if (!cond) fail++;
}

const got = {};
try {
  got.native = extract(FILES.native, /CURRENT_VERSION_CODE\s*=\s*(\d+)/, /CURRENT_VERSION_NAME\s*=\s*"([^"]+)"/);
  got.manifest = extract(FILES.manifest, /android:versionCode="(\d+)"/, /android:versionName="([^"]+)"/);
  got.js = extract(FILES.js, /var CURRENT_VERSION_CODE\s*=\s*(\d+)/, /var CURRENT_VERSION_NAME\s*=\s*'([^']+)'/);
  got.serverNested = extract(FILES.serverNested, /SERVER_APP_VERSION_CODE\s*=\s*(\d+)/, /SERVER_APP_VERSION_NAME\s*=\s*'([^']+)'/);
  got.serverRoot = extract(FILES.serverRoot, /SERVER_APP_VERSION_CODE\s*=\s*(\d+)/, /SERVER_APP_VERSION_NAME\s*=\s*'([^']+)'/);
} catch (e) {
  console.error('GUARD ERROR: ' + e.message);
  process.exit(1);
}

console.log('== Version guard (v1.4.26): native == manifest == JS == server ==');
for (const k of Object.keys(got)) console.log('  ' + k.padEnd(13) + ' code=' + got[k].code + ' name=' + got[k].name);

const codes = Object.values(got).map(v => v.code);
const names = Object.values(got).map(v => v.name);
check('all five versionCodes are equal', new Set(codes).size === 1, 'codes: ' + codes.join(', '));
check('all five versionNames are equal', new Set(names).size === 1, 'names: ' + names.join(', '));
check('versionCode is 31', got.native.code === 31, 'native code=' + got.native.code);
check('versionName is 1.4.26', got.native.name === '1.4.26', 'native name=' + got.native.name);
check('root server.js byte-identical to server/server.js',
  fs.readFileSync(FILES.serverRoot, 'utf8') === fs.readFileSync(FILES.serverNested, 'utf8'));

if (fail) {
  console.log('VERSION GUARD FAILED: ' + fail + ' mismatch(es) — fix the drift, do NOT build.');
  process.exit(1);
}
console.log('VERSION GUARD PASSED: all version constants are 31 / 1.4.26.');
