#!/bin/bash
# Sign a disposable app using an isolated, short-lived Keychain identity.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
temp="$(mktemp -d -t capillary-signing)"
chain="$temp/signing.keychain-db"
cleanup() {
    security delete-keychain "$chain" >/dev/null 2>&1 || true
    rm -rf "$temp"
}
trap cleanup EXIT
password="$(/usr/bin/openssl rand -hex 20)"
security create-keychain -p "$password" "$chain"
security unlock-keychain -p "$password" "$chain"
cat >"$temp/certificate.cnf" <<'EOF'
[req]
distinguished_name = subject
prompt = no
x509_extensions = extensions
[subject]
CN = Capillary Local Signing Test
[extensions]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF
/usr/bin/openssl req -new -newkey rsa:2048 -nodes -x509 -days 1 -config "$temp/certificate.cnf" \
    -keyout "$temp/key.pem" -out "$temp/cert.pem"
/usr/bin/openssl pkcs12 -export -inkey "$temp/key.pem" -in "$temp/cert.pem" \
    -out "$temp/test.p12" -passout "pass:$password"
security import "$temp/test.p12" -k "$chain" -P "$password" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$chain" >/dev/null
identity="$(/usr/bin/openssl x509 -in "$temp/cert.pem" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d :)"
app="$temp/Test Sign"
./capillary new "$app" --id dev.capillary.test.sign
./capillary package "$app" --sign "$identity" --keychain "$chain" --no-timestamp
release="$app/.capillary/release"
ditto -x -k "$release"/*.zip "$temp/unpacked"
bundle="$temp/unpacked/Test Sign.app"
./capillary verify-signature "$bundle"
codesign -dv --verbose=4 "$bundle" 2>&1 | grep -F '(runtime)'
codesign --verify --strict "-R=certificate leaf = H\"$identity\"" "$bundle"
"$bundle/Contents/MacOS/Test Sign" --capillary-describe >/dev/null
echo 'modified' >> "$bundle/Contents/Resources/web/index.html"
if ./capillary verify-signature "$bundle"; then
    echo 'Accepted modified resources' >&2
    exit 1
fi
codesign --force --sign - "$bundle"
if ./capillary verify-signature "$bundle"; then
    echo 'Accepted ad hoc signature' >&2
    exit 1
fi
echo 'Mac signing and tamper checks passed.'
if [[ "${1:-}" == --updates ]]; then
    python3 tests/macos-updates.py "$app" "$identity" "$chain"
fi
