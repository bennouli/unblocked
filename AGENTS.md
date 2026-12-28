# Unblocked

A blocker map for one goal at a time. See `README.md` for commands and where things live.

## Rules

- For every piece of work on this codebase, first check whether the Next.js MCP server (`next-devtools` in `.mcp.json`) has helpful information. `nextjs_docs` points to the docs for the installed version. `nextjs_index` finds running dev servers and lists their tools, such as errors and routes, and `nextjs_call` runs one of them. The last two need `pnpm dev` running.
- Name a module that holds a single component after that component, in PascalCase: `StepMap.tsx` exports `StepMap`. Modules with several components keep kebab-case names (`parts.tsx`, `doing-screen.tsx`). Exceptions: `components/ui/`, where the shadcn CLI expects its own names, and Next.js files such as `page.tsx`.
- Build UI from the shadcn/ui components in `components/ui/`. They are based on Base UI, not Radix, so read the component before assuming its props.
- The files in `components/ui/` are restyled by hand. Don't run `shadcn add --overwrite` on them.
- Take colours from the tokens in `app/globals.css`. Dark mode follows the system setting; there is no `.dark` class.
- Keep `lib/graph.ts` and `lib/map-layout.ts` free of React, storage and clock reads. Pass `now` in.
- Change goals only through the actions in `lib/goal-store.ts`, so that undo and saving keep working. Only `lib/goal-storage.ts` touches localStorage.
- The page can be closed after any single write to localStorage. `lib/device.ts` says in which order things are saved and why; `lib/sync.test.ts` tries it. Run it with `FC_RUNS=20000` after a change to the sync.
- `zod` stays out of the web app. From `shared/protocol.ts` the app imports only types; it reads answers with `lib/answers.ts`.
- Render times from the store's `now`, not `Date.now()`. The page is prerendered, so reading the clock during render breaks hydration.
- The web app is a static export: nothing in `app/` runs on a server. Server code goes in `worker/`, which has the types of the Workers runtime, not of a browser. After a change to `wrangler.jsonc`, run `pnpm types:worker`.
- `docs/backend.md` is the contract with the clients. Change it together with what the server answers. A new route or status goes into `shared/openapi.ts`, and `pnpm openapi` writes `docs/openapi.json` from it.
- `POST /api/auth/callback/apple` passes the origin check, so it only redirects. Work belongs in the `GET` after it, which checks the `state`.
- Every query on an account's data is limited to the user of the session, and every value in it is bound. Never log an email address, code, token, cookie or goal, or an error's own words from a deployed Worker.
- Never edit a migration that has been committed; add one. `scripts/auth-schema.ts` writes those for Better Auth's tables.
- `index.html` is the original prototype, kept as the reference for behaviour and look. Don't edit it.
- Use pnpm. Format with `pnpm format`. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck:worker`, `pnpm build`, `pnpm test`, `pnpm test:e2e` and `pnpm test:visual` before calling a change done.

## Testing

Write tests alongside every feature, at four layers:

- Unit: pure logic in isolation, no rendering, no I/O.
- Integration: several real units together (component + store/hooks), with persistence (`lib/goal-storage.ts`) and the network mocked.
- Server: the Worker's Hono app (`worker/`) inside the Workers runtime, with its real local bindings.
- e2e: the exported app in a browser, served by the local Worker (`wrangler dev`), with real localStorage, no mocks. Also the only test of `public/_headers` and of the service worker as deployed.

You decide which layer fits each behavior. Rules:

- Use the lowest layer that can catch the bug.
- e2e only for critical user flows; keep them few.
- Don't assert the same thing at multiple layers.
- Test observable behavior, not implementation: no assertions on styling, variants, class names, or which props are passed.
- Finish every implementation with mutation testing of everything you implemented. This applies to any implementer. See "Mutation testing" below.

Setup:

- Visual: the Playwright screenshot tests on Storybook stories. For any visual state (variants, disabled, error), add a story; never assert on classes or props. Write baselines only with `pnpm test:visual:update`, never with Playwright on the host, and look at the PNGs you rewrote.
- Integration: Storybook stories with a `play` function, using `storybook/test`. Mock persistence at the story level: start from `seedGoals` in `components/blocker-map/story-goals.ts`, where Ann is signed in, and override `loadEntries` or `saveEntry` with `mocked()` for failures. The server is `story-server.ts`: `setOnline(false)`, `serverSays(path, status, body)`. For a page that Apple sent the user back to: `seedBackFromApple`.
- Unit: Vitest, pure logic only, next to the module (`lib/graph.test.ts`).
- Server: Vitest with `@cloudflare/vitest-plugin`, next to the module (`worker/app.test.ts`), with `vitest.server.config.mts`. The files in `out/` are only there after a build: what depends on them is for e2e. `worker/test/server.ts` has the clients: a browser with cookies and a phone with a token. They check every answer against `docs/openapi.json`. Apple is `worker/test/apple.ts`: no test may reach the real one.
- e2e: Playwright against the running app, in `e2e/`, with `playwright-e2e.config.ts`, separate from the screenshot tests. `e2e/api.ts` signs in with the code from the Worker's output.

Mutation testing:

- Modules with unit tests: `pnpm test:mutation --mutate lib/graph.ts` (comma-separated files; without arguments it covers the files in `stryker.config.mjs`, so add new modules there). Stryker mutates a copy, never the source.
- The Worker: `pnpm test:mutation:server`, which covers all of `worker/`. It only empties SQL statements, so change their conditions by hand.
- Everything else, by hand: Stryker doesn't support Vitest's browser mode. Copy the repo to a temporary folder. There, change one condition, value or call at a time and run the layer that covers it. For a layout fix, undo the fix and check that `pnpm test:visual` fails.
- For each mutant that survives, add a test at the right layer if it shows missing observable behavior. Otherwise say why it's equivalent or not worth a test. Never write a test that only pins down implementation to raise the score.
- Never leave a mutant in the source: compare it with a copy at the end.

Check the installed Storybook version and follow its docs for the exact packages and config; don't assume APIs from memory. Stories use CSF 4 (`preview.meta`, `meta.story`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
