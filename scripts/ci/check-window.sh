#!/usr/bin/env bash
set -euo pipefail

# The production launcher uses 8795. Never attach the check to an existing user's Host.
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
"$sandbox/$folder/bin/bun" -e "import net from 'node:net'; const s=net.createServer(); s.listen(8795,'127.0.0.1',()=>s.close());"
export DECKWISE_NEXT_DATA_DIR="$sandbox/data"
export XDG_CONFIG_HOME="$sandbox/config"
export XDG_DATA_HOME="$sandbox/share"
"$sandbox/$folder/DeckWise Next.sh" &
launcher_pid=$!
timeout 60 xdotool search --sync --onlyvisible --name '^DeckWise Next$'
kill -0 "$launcher_pid"
curl --fail --silent --show-error http://127.0.0.1:8795/health
