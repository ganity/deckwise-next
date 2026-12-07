#!/usr/bin/env bash
set -euo pipefail

# Read the address printed by this isolated launcher.
sandbox=$(mktemp -d)
launcher_pid=''
cleanup() {
  if [[ -n "$launcher_pid" ]]; then
    kill "$launcher_pid" 2>/dev/null || true
    wait "$launcher_pid" || true
  fi
  rm -rf "$sandbox"
}
trap cleanup EXIT
archives=(release/*-linux-x86_64.tar.gz)
[[ ${#archives[@]} -eq 1 && -f "${archives[0]}" ]]
tar -xzf "${archives[0]}" -C "$sandbox"
folder=$(basename "${archives[0]}" -linux-x86_64.tar.gz)-linux-x64
export DECKWISE_NEXT_DATA_DIR="$sandbox/data"
export XDG_CONFIG_HOME="$sandbox/config"
export XDG_DATA_HOME="$sandbox/share"
"$sandbox/$folder/DeckWise Next.sh" >"$sandbox/launcher.log" 2>&1 &
launcher_pid=$!
timeout 60 xdotool search --sync --onlyvisible --name '^DeckWise Next$'
kill -0 "$launcher_pid"
host_url=$(sed -nE 's/^DeckWise Host ready at (http:\/\/127\.0\.0\.1:[0-9]+)$/\1/p' "$sandbox/launcher.log")
curl --fail --silent --show-error "$host_url/health"
