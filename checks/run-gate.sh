#!/usr/bin/env bash
# Release gate for the renderer: every check once, against the shipped plugin.js,
# in parallel (each check owns its fake I/O, browser and mkdtemp scratch dir); page-live is sharded.
# `tools/build.cjs --check` proves plugin.js is exactly what src/ builds, which
# replaces the old second run against a rebuilt bundle (run-bundle-parity.sh).
# Run it on a frozen commit (git worktree) so work can continue in the main tree.
#   bash checks/run-gate.sh [--jobs N] [--no-cache]
#   bash checks/run-gate.sh --list | --fresh-job JOB   (diagnostics only)
# Gate cache (checks/lib/gate-cache.cjs): a check whose key (plugin.js, every file under checks/, the backend
# and test files the checks read as listed in checks/lib/gate-inputs.json, Node, Chrome, the check name) has a
# recorded PASS in $TMPDIR/gate-cache is not run again and prints CACHED with the run that proved it; it counts
# as PASS. A FAIL is never cached. Checks that do run go longest first (last recorded duration).
# RELEASE RULE: before an install the owner runs `bash checks/run-gate.sh --no-cache` (every check runs).
# Default --jobs 8: measured (lane w8-gate, 133 checks, --no-cache, 32 cores) --jobs 6 959 s and
# --jobs 8 675 s, both 0 FAIL; 8 is the highest clean value measured.
set -u
set -o pipefail
jobs=8
use_cache=1
mode=gate
while [ $# -gt 0 ]; do
  case "$1" in
    --list) [ "$#" -eq 1 ] || exit 2; mode=list; shift ;;
    --fresh-job) [ "$#" -eq 2 ] || exit 2; mode=fresh; selected=$2; shift 2 ;;
    --jobs) jobs=$2; shift 2 ;;
    --no-cache) use_cache=0; shift ;;
    *) printf 'usage: bash checks/run-gate.sh [--jobs N] [--no-cache]\n' >&2; exit 2 ;;
  esac
done
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd) || exit 2
cd "$repo" || exit 2
gate_inventory() {
  local sections check
  # Seed already runs inside the R2A shard; literal want() calls also name loop-driven sections.
  sections=$(grep -o "want('[A-Za-z0-9]*')" checks/film-suite-page-live.cjs | sed "s/want('\(.*\)')/\1/" | LC_ALL=C sort -u | grep -vx Seed)
  [ -n "$sections" ] || { printf 'FAIL: no page-live sections found\n' >&2; return 1; }
  printf 'page-live:core\n'
  for check in $sections; do printf 'page-live:%s\n' "$check"; done
  for check in checks/*.cjs; do
    case "$check" in *film-suite-page-live*) ;; *) printf '%s\n' "$check" ;; esac
  done
}
if [ "$mode" = list ]; then gate_inventory; exit $?; fi
if [ "$mode" = fresh ]; then
  gate_inventory | grep -Fx -- "$selected" >/dev/null || { printf 'Unknown UI job: %s\n' "$selected" >&2; exit 2; }
fi
node_exe=${NODE_EXE:-node}
command -v "$node_exe" >/dev/null 2>&1 || { printf 'Node not found; set NODE_EXE.\n' >&2; exit 2; }
# Node packages: the one lookup of build, checks and installer (tools/node-packages.cjs: HERMES_NODE_MODULES, else the
# Hermes install's own folders). Resolved once here and handed to the build check and every check, so all agree.
node_modules=$("$node_exe" tools/node-packages.cjs --checks) || exit 2
export HERMES_NODE_MODULES="$node_modules" NODE_PATH="$node_modules"
scratch=${HERMES_SCRATCH_DIR:-${TMPDIR:-}}
[ -n "$scratch" ] || { printf 'Set HERMES_SCRATCH_DIR or TMPDIR (native absolute path).\n' >&2; exit 2; }
# git-bash started from a Windows process hands TMPDIR over as /c/...; Node needs the native form.
case "$scratch" in /*) command -v cygpath >/dev/null 2>&1 && scratch=$(cygpath -m "$scratch") ;; esac
export TMPDIR="$scratch"
# The Apple FCPXML 1.9 DTD cannot be committed (Apple, all rights reserved) and the network guard blocks its
# download, so the gate reads a sha-pinned copy in hermes/cache/reference (fcpxml-dtd.cjs still checks the sha).
# Never under hermes/film-suite: any non-cache leaf there makes state_root() see two state roots and refuse.
if [ -z "${FCPXML_DTD:-}" ] && [ -n "${LOCALAPPDATA:-}" ]; then
  dtd="${LOCALAPPDATA//\\//}/hermes/cache/reference/FCPXMLv1_9.dtd"
  [ -f "$dtd" ] && export FCPXML_DTD="$dtd"
fi
logs=$("$node_exe" -e 'process.stdout.write(require("path").resolve(process.argv[1], "gate-logs-" + Date.now()))' "$scratch") || exit 2
mkdir -p "$logs" || exit 2
export GATE_LOGS="$logs" GATE_NODE="$node_exe" CONTINUO_GATE_EVENTS=1
# Checks cannot drift with the machine: checks/lib/fixed-zone.cjs, preloaded, sets TZ inside Node for the check
# and every child it starts (git-bash drops an exported TZ before it starts a native program); pages get locale
# + timezoneId from the harness. checks/lib/net-guard.cjs: no Node socket beyond 127.0.0.1/localhost.
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
lib=$repo/checks/lib; command -v cygpath >/dev/null 2>&1 && lib=$(cygpath -m "$lib")
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=\"$lib/fixed-zone.cjs\" --require=\"$lib/net-guard.cjs\""
run_one() {
  local job=$1 name t0 rc
  t0=$(date +%s)
  case "$job" in
    page-live:*) name=page-live-${job#page-live:}
      "$GATE_NODE" checks/film-suite-page-live.cjs desktop/film-suite/plugin.js --only "${job#page-live:}" >"$GATE_LOGS/$name.log" 2>&1 ;;
    *) name=${job##*/}; name=${name%.cjs}
      "$GATE_NODE" "$job" desktop/film-suite/plugin.js >"$GATE_LOGS/$name.log" 2>&1 ;;
  esac
  rc=$?
  printf '%s %s %s\n' "$rc" "$(( $(date +%s) - t0 ))" "$name" >>"$GATE_LOGS/results.txt"
}
export -f run_one
if [ "$mode" = fresh ]; then
  # Same launcher and guards as the gate, no build check, cache lookup or cache write.
  run_one "$selected" || exit 2
  read -r rc _ name <"$logs/results.txt" || exit 2
  printf 'DIAGNOSTIC %s exit=%s\nLogs: %s\n' "$name" "$rc" "$logs"
  exit "$rc"
fi
start=$(date +%s)
printf 'Gate logs (live): %s\n' "$logs"
"$node_exe" tools/build.cjs --check >"$logs/build-check.log" 2>&1 || { printf 'FAIL build --check: plugin.js is not what src/ builds (%s)\n' "$logs/build-check.log"; exit 1; }
# page-live runs as shards, one browser each: `core` (walk-through + whole-run gates) plus every
# `want('<Section>')` in the file, read from the source so a new section can never be skipped.
# Listed shards first, then the other checks; the cache plan reorders what runs longest first.
# lane inv-look: checks/design-states.cjs (accent/pill/glow/gradient on states, one primary per surface) runs through the ls checks/*.cjs line below like every top-level check; RED on install94 by design until Etappe 9.
cache_dir="$scratch/gate-cache"
gate_inventory \
  | "$node_exe" checks/lib/gate-cache.cjs plan . "$cache_dir" "$use_cache" "$logs/plan.tsv" || { printf 'FAIL: gate cache plan\n'; exit 1; }
: >"$logs/results.txt"
while IFS=$'\t' read -r state job name key run; do
  [ "$state" = CACHED ] && printf 'CACHED %s (PASS in %s)\n' "$name" "$run"
done <"$logs/plan.tsv"
awk -F'\t' '$1=="RUN"{print $2}' "$logs/plan.tsv" | xargs -P "$jobs" -I{} bash -c 'run_one "$@"' _ {}
"$node_exe" checks/lib/gate-cache.cjs record "$cache_dir" "$logs" >"$logs/cache-record.log" 2>&1 || printf 'WARN: gate cache not recorded (%s)\n' "$logs/cache-record.log"
total=$(( $(date +%s) - start ))
cached=$(awk -F'\t' '$1=="CACHED"' "$logs/plan.tsv" | wc -l)
pass=$(( $(awk '$1==0' "$logs/results.txt" | wc -l) + cached )); fail=$(awk '$1!=0' "$logs/results.txt" | wc -l)
printf '\n%-36s %-6s %s\n' CHECK RESULT SECONDS
sort -k2 -n -r "$logs/results.txt" | while read -r rc secs name; do
  if [ "$rc" -eq 0 ]; then r=PASS; else r=FAIL; fi
  printf '%-36s %-6s %s\n' "$name" "$r" "$secs"
  [ "$rc" -eq 0 ] || printf '  Evidence: %s\n' "$logs/$name.log"
done
printf '\nPASS=%s FAIL=%s CACHED=%s total=%ss jobs=%s\nLogs: %s\n' "$pass" "$fail" "$cached" "$total" "$jobs" "$logs"
[ "$fail" -eq 0 ]
