#!/usr/bin/env bash
# One pass against plugin.js. The independent build check proves it matches src/.
set -euo pipefail
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo"
# Git Bash can supply POSIX temp paths that native Python cannot use as absolute paths.
if command -v cygpath >/dev/null 2>&1; then
  case ${HERMES_SCRATCH_DIR:-${TMPDIR:-}} in
    /*) export HERMES_SCRATCH_DIR=$(cygpath -am "${HERMES_SCRATCH_DIR:-$TMPDIR}") ;;
  esac
fi
exec "${PYTHON:-python}" checks/run-bundle-parity.py "$@"
