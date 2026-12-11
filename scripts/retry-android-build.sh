#!/usr/bin/env bash
set -euo pipefail

log=$(mktemp)
trap 'rm -f "$log"' EXIT

for attempt in 1 2 3; do
  if "$@" 2>&1 | tee "$log"; then
    exit 0
  fi
  if [[ "$attempt" == 3 ]] || ! grep -Eq 'Received status code (429|50[0234]) from server' "$log"; then
    exit 1
  fi
  echo "Android dependency server temporarily unavailable. Retrying in $((attempt * 15)) seconds."
  sleep "$((attempt * 15))"
done
