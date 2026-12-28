#!/bin/sh
# Serves out/ with the local Worker on the port given, for the e2e tests. Its state is in a folder that goes when it
# stops, so every run starts empty.
set -eu

state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT

# Port 0 for the inspector: any that is free, next to a `pnpm dev`.
pnpm wrangler dev --port "$1" --inspector-port 0 --persist-to "$state" &
server=$!
trap 'kill "$server"' INT TERM
# A signal ends the first wait, the second is for the server to stop.
wait "$server" || wait "$server"
