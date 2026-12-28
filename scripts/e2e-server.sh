#!/bin/sh
# Serves out/ with the local Worker on the port given, for the e2e tests. Its state is in a folder that goes when it
# stops, so every run starts empty. What the Worker writes goes to the file given: e2e/api.ts reads the sign-in codes there.
set -eu

port=$1
log=$2

state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT

mkdir -p "$(dirname "$log")"
pnpm wrangler d1 migrations apply DB --local --persist-to "$state" </dev/null

# The secrets of the example, not of the developer. Port 0 for the inspector: any that is free, next to a `pnpm dev`.
pnpm wrangler dev --port "$port" --inspector-port 0 --persist-to "$state" \
  --env-file .dev.vars.example --var LOCAL_SIGN_IN:yes >"$log" &
server=$!
trap 'kill "$server"' INT TERM
# A signal ends the first wait, the second is for the server to stop.
wait "$server" || wait "$server"
