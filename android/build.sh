#!/bin/sh
# Build the APK with Debian/Ubuntu packages: aapt2 dalvik-exchange zipalign apksigner, plus a JDK.
# Usage: ANDROID_JAR=/path/to/android-34/android.jar KEYSTORE=/path/vprint.keystore KEYPASS=... ./build.sh [out.apk]
set -eu
cd "$(dirname "$0")"
OUT="${1:-vprint-connect-v0.4.apk}"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir "$T/classes"
javac -nowarn -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$T/classes" $(find src -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$T/classes.dex" "$T/classes"
aapt2 link -o "$T/base.apk" -I "$ANDROID_JAR" --manifest AndroidManifest.xml \
  --min-sdk-version 26 --target-sdk-version 34 --version-code 4 --version-name 0.4
(cd "$T" && zip -q base.apk classes.dex)
zipalign -f 4 "$T/base.apk" "$T/aligned.apk"
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYPASS --v4-signing-enabled false --out "$OUT" "$T/aligned.apk"
apksigner verify "$OUT"
echo "Built $OUT"
