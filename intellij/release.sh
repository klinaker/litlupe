#!/bin/bash
# Keep the release key out of the build and sign only an already reviewed archive.
set -euo pipefail
umask 077

usage() {
    echo "Usage: $0 sign <unsigned.zip> <sha256> | verify <signed.zip>" >&2
    exit 2
}

case ${1:-} in
    sign) [[ $# == 3 && $2 == *.zip && $2 != *-signed.zip ]] || usage ;;
    verify) [[ $# == 2 ]] || usage ;;
    *) usage ;;
esac

identity="$HOME/Library/Application Support/LitLupe/signing"
tmp=$(mktemp -d)
trap 'rm -f "$tmp"/{chain.crt,signer.jar,input.zip,signed.zip}; rmdir "$tmp"' EXIT
cp "$2" "$tmp/input.zip"
cp "${LITLUPE_CERTIFICATE:-$identity/chain.crt}" "$tmp/chain.crt"

check_hash() {
    local actual
    actual=$(shasum -a 256 "$1")
    if [[ ${actual%% *} != "$2" ]]; then
        echo "Unexpected SHA-256 for $1" >&2
        exit 1
    fi
}

echo "Checking the LitLupe certificate and JetBrains ZIP Signer"
check_hash "$tmp/chain.crt" f3c75d6c6ca9f131c741232ee80bdc3ef1b73e193f5ba9c6aeadefb358af6cea
openssl verify -CAfile "$tmp/chain.crt" "$tmp/chain.crt"
if [[ -n ${LITLUPE_ZIP_SIGNER:-} ]]; then
    cp "$LITLUPE_ZIP_SIGNER" "$tmp/signer.jar"
else
    curl --fail --show-error --progress-bar --output "$tmp/signer.jar" \
        https://repo.maven.apache.org/maven2/org/jetbrains/marketplace-zip-signer/0.1.45/marketplace-zip-signer-0.1.45-cli.jar
fi
check_hash "$tmp/signer.jar" fc48b8a4165907e8164fc2a1256ed0d0fe6f7b25acb33ac48660ab13e7f64bb8
signer=("${JAVA_HOME:?Set JAVA_HOME to JDK 25}/bin/java" -jar "$tmp/signer.jar")

archive="$tmp/input.zip"
if [[ $1 == sign ]]; then
    check_hash "$archive" "$3"
    output="${2%.zip}-signed.zip"
    if [[ -e $output || -L $output ]]; then
        echo "Refusing to overwrite $output" >&2
        exit 1
    fi
    echo "Signing $2"
    # Only OpenSSL reads the password. The signer reads the key from a pipe.
    /usr/bin/security find-generic-password -s io.github.litlupe.intellij.signing -a release -w |
        openssl pkey -in "$identity/private.pem" -passin stdin |
        "${signer[@]}" sign -in "$archive" -out "$tmp/signed.zip" -cert-file "$tmp/chain.crt" -key-file /dev/stdin
    archive="$tmp/signed.zip"
fi

echo "Verifying the signed plugin"
"${signer[@]}" verify -in "$archive" -cert "$tmp/chain.crt"
if [[ $1 == sign ]]; then
    cp -n "$archive" "$output"
    cmp "$archive" "$output"
    shasum -a 256 "$output"
else
    cmp "$archive" "$2"
    shasum -a 256 "$2"
fi
