#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${JAVA_HOME:-}" ]]; then PATH="$JAVA_HOME/bin:$PATH"; fi
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -n "$sdk" ]]; then PATH="$sdk/build-tools/${BUILD_TOOLS:-35.0.0}:$PATH"; fi
platform="${ANDROID_JAR:-$sdk/platforms/android-35/android.jar}"
resources="${RESOURCE_JAR:-$platform}"
if [[ ! -s "$platform" || ! -s "$resources" ]]; then echo '请指定 ANDROID_HOME 或 ANDROID_JAR' >&2; exit 1; fi
# 正式版只使用既有发布证书。密钥目录缺失时不能悄悄生成一个不能覆盖升级的同名 APK。
keydir="${PAW_KEY_DIR:-$HOME/.local/share/pawprint-p1}"
kind="${PAW_BUILD_KIND:-release}"
base=build/PawPrint-P1-v1.6.1
case "$kind" in
  release)
    if [[ ! -s "$keydir/app.p12" || ! -s "$keydir/key.pass" ]]; then
      echo '未配置原正式签名，请在本机指定 PAW_KEY_DIR；未创建替代密钥。' >&2; exit 1
    fi
    apk="$base.apk" ;;
  personal) apk="$base-personal.apk"; keydir="${PAW_KEY_DIR:-$HOME/.local/share/pawprint-p1-personal}" ;;
  unsigned) apk="$base-unsigned.apk" ;;
  *) echo 'PAW_BUILD_KIND 仅支持 release、personal、unsigned' >&2; exit 1 ;;
esac
python3 scripts/fetch-sdk.py
lib=app/libs/LPAPI-2026-10-21-R.jar
src=app/src/main
mkdir -p build
tmp="$(mktemp -d "$PWD/build/package.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/dex"
aapt2 compile --dir "$src/res" -o "$tmp/res.zip"
aapt2 link -I "$resources" --min-sdk-version 26 --target-sdk-version 35 \
  --manifest "$src/AndroidManifest.xml" -A "$src/assets" -o "$tmp/app.apk" "$tmp/res.zip"
javac -encoding UTF-8 --release 8 -classpath "$platform:$lib" -d "$tmp/classes" "$src"/java/net/pawprint/p1/*.java
jar cf "$tmp/app.jar" -C "$tmp/classes" .
dex=(d8)
if [[ -n "${R8_JAR:-}" ]]; then dex=(java -cp "$R8_JAR" com.android.tools.r8.D8); fi
"${dex[@]}" --release --min-api 26 --lib "$platform" --output "$tmp/dex" "$tmp/app.jar" "$lib"
zip -q -j "$tmp/app.apk" "$tmp"/dex/*.dex
zipalign -f 4 "$tmp/app.apk" "$tmp/aligned.apk"

if [[ "$kind" == unsigned ]]; then
  zipalign -c 4 "$tmp/aligned.apk"
  python3 tests/package.py "$tmp/aligned.apk"
  cp "$tmp/aligned.apk" "$apk"
  echo "仅供离线签名，不能直接安装：$apk"
  exit 0
fi
# A dedicated per-user key, never under the checkout or shared Android storage.
umask 077
if [[ "$kind" == personal && ! -e "$keydir/app.p12" && ! -e "$keydir/key.pass" ]]; then
  mkdir -p "$keydir"
  python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > "$keydir/key.pass"
  keytool -genkeypair -alias pawprint -dname 'CN=PawPrint P1' -keyalg RSA -keysize 3072 -validity 10000 \
    -keystore "$keydir/app.p12" -storetype PKCS12 -storepass:file "$keydir/key.pass" -noprompt
fi
apksigner sign --ks "$keydir/app.p12" --ks-key-alias pawprint --ks-pass "file:$keydir/key.pass" \
  --v4-signing-enabled false --out "$tmp/signed.apk" "$tmp/aligned.apk"
zipalign -c 4 "$tmp/signed.apk"
certs=$(apksigner verify --verbose --print-certs "$tmp/signed.apk")
if [[ "$kind" == release ]]; then
  # 自 1.6.0 起的正式证书；1.5.0 及以前使用另一证书，不能直接覆盖。
  expected=4422f694ee14ecfac7dc6c3c28a63ad462cf924c8ec058c5658d2096b1e4ef22
  actual=$(awk '/^Signer #[0-9]+ certificate SHA-256 digest: / {print $NF}' <<<"$certs")
  if [[ "$actual" != "$expected" ]]; then echo '签名与 1.6.0 起的正式证书不一致，取消输出。' >&2; exit 1; fi
fi
printf '%s\n' "$certs"
python3 tests/package.py "$tmp/signed.apk"
cp "$tmp/signed.apk" "$apk"
sha256sum "$apk"
python3 - "$apk" <<'PY'
import hashlib, pathlib, sys
p = pathlib.Path(sys.argv[1])
p.with_suffix('.apk.sha256').write_text(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.name+'\n')
PY
