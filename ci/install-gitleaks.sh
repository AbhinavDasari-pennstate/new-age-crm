#!/usr/bin/env bash
# Installs a pinned gitleaks into $RUNNER_TEMP/bin and puts it on PATH for later steps.
# The sha256 is the digest GitHub publishes for the release asset.
set -euo pipefail

VERSION="8.30.1"
SHA256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"
FILE="gitleaks_${VERSION}_linux_x64.tar.gz"

mkdir -p "$RUNNER_TEMP/bin"
cd "$RUNNER_TEMP"
curl -sSfL -o "$FILE" "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${FILE}"
echo "${SHA256}  ${FILE}" | sha256sum -c -
tar -xzf "$FILE" -C "$RUNNER_TEMP/bin" gitleaks
echo "$RUNNER_TEMP/bin" >> "$GITHUB_PATH"
