#!/bin/sh
# Prepares the local Worker: its secrets and its database. Changes nothing that is there already. `pnpm dev` and
# `pnpm start` run it first. Arguments go to `wrangler d1 migrations apply`.
set -eu
cd "$(dirname "$0")/.."

[ -e .dev.vars ] || cp .dev.vars.example .dev.vars
# With no terminal to ask on, Wrangler applies the migrations without asking.
pnpm wrangler d1 migrations apply DB --local "$@" </dev/null
