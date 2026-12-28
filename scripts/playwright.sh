#!/usr/bin/env sh
# Runs the screenshot tests in the Linux image that CI uses, so that text renders the same in both. Arguments go to
# `playwright test`. package.json has the calls:
#   pnpm test:visual -g ui-button          only the tests whose title matches
#   pnpm test:visual:update -g ui-button   rewrite their baselines
set -eu
cd "$(dirname "$0")/.."

# The image must hold the browsers of the installed @playwright/test, so its tag follows that version.
version=$(node -p "require('@playwright/test/package.json').version")

tty=""
[ -t 1 ] && tty="-t"
# The image has no pnpm, so this calls Playwright itself. No network: a story that needs one must fail.
# shellcheck disable=SC2086
exec docker run --rm --init --ipc=host --network none $tty \
  --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/work -w /work \
  "mcr.microsoft.com/playwright:v$version-noble" \
  node node_modules/@playwright/test/cli.js test -c playwright-storybook.config.ts "$@"
