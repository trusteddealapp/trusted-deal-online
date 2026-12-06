#!/bin/bash
# Trusted Deal APK v1.4.26 — manual aapt2/d8 build (same route as Rozgar v7-v16 / Owner v2).
# v1.4.7: user-side "Admin Panel Chat" screen (Admin labelled, full-screen, no call),
# Deal Chat Admin bubble + banner, Admin Chat button on Home + in Deal Chat.
set -e
cd ~/workspace/trusted-deal-apk/build-v31
export ANDROID_HOME=/home/hatch/android-sdk
export JAVA_HOME=/home/hatch/jdk17
export PATH=$JAVA_HOME/bin:$ANDROID_HOME/build-tools/34.0.0:$PATH
BT=$ANDROID_HOME/build-tools/34.0.0
ANDROID_JAR=$ANDROID_HOME/platforms/android-34/android.jar

echo "== version guard: native == manifest == JS == server (fails the build on drift) =="
node ../td1426_version_guard.js || exit 1

rm -rf compiled-res gen classes dex app-unsigned.apk app-aligned.apk
mkdir -p compiled-res gen classes dex

echo "== aapt2 compile res =="
$BT/aapt2 compile --dir res -o compiled-res/app.zip

echo "== aapt2 link =="
$BT/aapt2 link -o app-unsigned.apk -I $ANDROID_JAR --manifest AndroidManifest.xml -R compiled-res/app.zip --java gen -A assets --auto-add-overlay

echo "== javac R + MainActivity =="
find gen -name "*.java" > /tmp/td-sources.txt
javac -encoding UTF-8 -d classes -source 8 -target 8 -bootclasspath $ANDROID_JAR @/tmp/td-sources.txt src/com/trusteddeal/app/MainActivity.java

echo "== d8 dex =="
$BT/d8 --lib $ANDROID_JAR --min-api 24 --output dex $(find classes -name "*.class")
ls -la dex/

echo "== add dex at APK root =="
cd dex && $BT/aapt add ../app-unsigned.apk classes.dex && cd ..

echo "== zipalign + sign (Rozgar release keystore, same signer) =="
$BT/zipalign -f 4 app-unsigned.apk app-aligned.apk
export KS_PASS=$(cat ~/workspace/rozgar-pakistan-apk/release-key/keystore-password.txt)
$BT/apksigner sign --ks ~/workspace/rozgar-pakistan-apk/release-key/rozgar-release.keystore --ks-key-alias rozgar --ks-pass env:KS_PASS --key-pass env:KS_PASS --v4-signing-enabled --out ../TrustedDeal-v1.4.26-release.apk app-aligned.apk
unset KS_PASS
echo "== done =="
ls -la ../TrustedDeal-v1.4.26-release.apk
