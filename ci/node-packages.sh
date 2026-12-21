#!/usr/bin/env bash
# Install the Node packages that the build, the checks and the hermes tier load, from ci/node/package-lock.json, into
# the node_modules folder of a Hermes Agent checkout or a scratch directory (set HERMES_NODE_MODULES for the latter).
#
#   ci/node-packages.sh <existing target directory>
#
# No install scripts run. The committed bundle names each package by name@version (tools/bundle-paths.cjs), so the
# build check passes wherever this folder is; only the versions in ci/node/package-lock.json must match.
set -euo pipefail
target=${1:?usage: ci/node-packages.sh <existing target directory>}
[ -d "$target" ] || { echo "not a folder: $target" >&2; exit 2; }
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$repo/ci/node/package.json" "$repo/ci/node/package-lock.json" "$work/"
(cd "$work" && npm ci --ignore-scripts --no-audit --no-fund)
rm -rf "$target/node_modules"
mv "$work/node_modules" "$target/node_modules"
