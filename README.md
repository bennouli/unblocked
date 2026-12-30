# Unblocked

A blocker map for one goal at a time. Type a goal, answer "What's stopping you?"
until you reach steps you could do today, then do one while the rest is hidden.

```sh
pnpm install
pnpm dev     # http://localhost:3000, with the Worker for /api on port 8787
pnpm build   # the web app as static files, in out/
pnpm start   # the build on http://localhost:8787, with the Worker as deployed, except that sign-in codes go to the terminal
pnpm lint
pnpm format                   # Prettier; `pnpm format:check` only checks
pnpm test    # unit, server and integration tests
pnpm openapi # writes docs/openapi.json, after a change to shared/protocol.ts or shared/openapi.ts
```

- `lib/graph.ts`: the rules (what is blocked, ready, waiting)
- `lib/map-layout.ts`: where the boxes and arrows go
- `lib/goal-store.ts`: app state, undo and every action
- `lib/view.ts`: where the user is, and that they stay there when a goal changes on another device
- `lib/device.ts`, `lib/goal-entry.ts`: what this device has of an account, and what becomes of it when a goal is edited,
  sent or received
- `lib/goal-storage.ts`: saving that in this browser's localStorage
- `lib/sync-run.ts`, `lib/sync-schedule.ts`: one run of the sync, and when there is one
- `lib/address-bar.ts`: leaving for Apple and noticing that the user is back
- `lib/server.ts`, `lib/answers.ts`, `lib/account.ts`: requests to `/api`, reading the answers, signing in and out
- `app/manifest.ts`, `lib/service-worker.js`, `lib/startup-images.ts`: the installable app, see below
- `shared/`: what the server and the app both need for sync: goal checks, request shapes, limits, the merge. Only
  `protocol.ts` and `openapi.ts` use zod
- `docs/openapi.json`: the API for generating a client, written from `shared/`
- `worker/`: the server, a Cloudflare Worker that answers `/api`: sign-in, goals, cleanup. `wrangler.jsonc` configures it
- `migrations/`: the tables of its database (D1)
- `public/_headers`: the response headers of the static files
- `components/blocker-map/`: the screens
- `components/ui/`: shadcn/ui components, restyled

## Installable app

The app can be installed, and after the first visit it opens without a network. The service worker always asks the
network first and falls back to the page it stored, so an update shows on the next visit. It needs HTTPS or localhost,
and only runs in a production build: `pnpm build && pnpm start`. It leaves `/api` alone.

The icons in `app/` and `public/`, and the startup images in `public/startup/`, are all drawn from the logo in
`app/icon.svg`. Draw them again after a change to it:

```sh
node scripts/draw-icons.mjs   # needs the Chromium of the tests, see "Tests"
```

Android makes its own splash screen from the manifest. iOS shows a startup image instead, and only one of exactly the
size of its screen. `lib/startup-images.ts` lists the screens: when a new iPhone or iPad has another size, add it there
and draw again.

## Server

One Cloudflare Worker serves everything: the files in `out/`, and `/api` with the Hono app in `worker/`. The plan for
accounts and sync, what clients have to know, and what to set up before a deployment, is `docs/backend.md`.

Signing in with Apple is off until its settings are there. Locally it stays off: Apple accepts no localhost address.

`pnpm dev` starts `next dev` and `wrangler dev` together and stops both. `next dev` passes `/api` on to the Worker, so the
browser sees one origin.

`pnpm dev` and `pnpm start` first run `scripts/setup-worker.sh`. It copies `.dev.vars.example` to `.dev.vars`, the local
secrets, if there are none, and applies new migrations to the local database in `.wrangler/`. To sign in, ask for a code
with any email address: it is in the terminal. The limits on codes hold here too; delete `.wrangler/state` to start over.

```sh
pnpm wrangler           # Wrangler without its telemetry; use this instead of `pnpm exec wrangler`
pnpm types:worker       # writes worker/bindings.d.ts, after a change to wrangler.jsonc
pnpm typecheck:worker   # `pnpm build` checks the types of everything else
curl http://localhost:8787/cdn-cgi/local/scheduled   # runs the daily cleanup of a running `pnpm start`
```

A change to `worker/auth-options.ts` may need other tables. `scripts/auth-schema.ts` says how to write the migration, and
a server test fails without it.

## Storybook

Stories sit next to their component (`*.stories.tsx`).

```sh
pnpm storybook         # http://localhost:6006
pnpm build-storybook   # static build in storybook-static/
```

Stories never touch localStorage or the network, and never leave their page: `.storybook/preview.tsx` mocks
`lib/goal-storage.ts` and `lib/address-bar.ts`,
`components/blocker-map/story-goals.ts` resets the store before each story and seeds goals, and `story-server.ts` answers
the requests. Somebody is signed in unless a story says otherwise.

## Tests

`AGENTS.md` says which layer a test belongs in.

```sh
pnpm test:unit                # lib/ and shared/, in Node
pnpm test:integration         # the play functions of the stories, in Chromium
pnpm test:server              # worker/**/*.test.ts, in the Workers runtime
pnpm test:e2e                 # e2e/, against a build served by the local Worker on port 3107, with an empty database
pnpm test:visual              # screenshots of every story, in Docker
pnpm test:mutation            # do the unit tests notice changes to the code they cover?
pnpm test:mutation:server     # the same for the server tests and worker/
```

`pnpm test:mutation --mutate lib/graph.ts` checks one file. The report is `reports/mutation/mutation.html`. Stryker can't
run the integration tests; `AGENTS.md` has the method for code that they cover.

Integration and e2e tests need a browser once: `pnpm exec playwright install chromium`.

### Screenshot tests

Every story is compared with a PNG in `visual/__screenshots__`, at 320, 744, 1024 and 1440 px in the light theme and at
1024 px in the dark theme. There is no list to keep: a new story is a new test. A story with a play function is
captured in the state the function ends in.

```sh
pnpm test:visual -g ui-button          # only tests whose title matches; no -- before the arguments
pnpm test:visual:update -g ui-button   # rewrite their baselines after an intended change
```

- Both need Docker. They run Playwright in the Linux image that CI uses, because text renders differently on every
  other system. Never write baselines with a Playwright on the host.
- A story also fails when text or a control runs off the side of the screen, or when a date field is too narrow for its
  value, whatever its baseline shows. The map may be wider, because it scrolls.
- One moved pixel fails. Only a colour that is off by 1 of 255 passes, because processors round differently. Commit rewritten PNGs with the change that moved them.
- The clock stands at `NOW` in `components/blocker-map/fixtures.ts`, in UTC and British English.
- The image tag follows the exact `@playwright/test` version in `package.json`. Updating Playwright can move pixels:
  rewrite the baselines in the same change. Keep `playwright` at the same version.
- In CI, the `playwright-report` artifact of a failed `Story snapshots` check has the expected, actual and diff images.
