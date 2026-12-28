#!/usr/bin/env bash
# Trusted prerequisites: Node version in .nvmrc and npm 11.21.3 on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/toolchain.mjs provision
node scripts/toolchain.mjs verify
