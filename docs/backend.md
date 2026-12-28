# Backend and accounts

Status: step 1 of the order of work is built, the rest is design.

## Decided by Benno (2026-12-28)

- An account is required. Goals belong to it and are the same on every device.
- Editing works offline and syncs later, on the web and on iOS.
- Sign-in is by a six-digit email code or with Apple.
- One Cloudflare Worker serves the static Next.js build and answers `/api` with Hono. Data is in D1.
- An iOS app will use the same API.

Everything below follows from that, but is Claude's proposal. Building the iOS app itself is left out.

## Shape

| Part          | What it is                                                                               |
| ------------- | ---------------------------------------------------------------------------------------- |
| `app/`, etc.  | The web app, built with `output: "export"` into `out/`                                   |
| `worker/`     | Hono app: `/api/auth/*` (Better Auth) and `/api/v1/*` (goals). Everything else is a file |
| `shared/`     | Pure code both sides use: the goal schema, the request shapes, the limits, the merge     |
| `migrations/` | D1 tables, applied with wrangler                                                         |

- Static export doesn't support `cacheComponents` and `partialPrefetching`, so both go. The page is prerendered either way.
- `app/manifest.ts` needs `dynamic = "force-static"`.
- The service worker is served from `/_next/static/` with scope `/`. `next start` adds the `Service-Worker-Allowed: /` header it needs; on Cloudflare a `_headers` file (`public/_headers`) has to. It must never store or answer `/api` requests.
- A path that is a file never runs the Worker; every other path does. So `/api` needs no `run_worker_first`, but it does need the flag `assets_navigation_has_no_effect`: without it a browser that navigates to `/api`, as after signing in with Apple, gets the 404 page.
- `run_worker_first` for `/api/*`, as in gruv.app, would keep unknown paths from the Worker. But `_headers` also applies to 404 answers, so a browser could then keep the 404 page for a year in place of a hashed file that is missing during a deployment. The Worker answers those with `no-store`.
- There is no full Content-Security-Policy yet, only `frame-ancestors`. Next puts inline scripts in the page, whose hashes would have to be added after every build.
- In development, `next dev` passes `/api` on to `wrangler dev`, so the browser sees one origin.

## Accounts

Better Auth on D1, following gruv.app's `worker/`: code hashes instead of codes in the database, limits per email address, network address and day, answers that don't reveal whether an address has an account, no personal data in logs, codes written to the terminal only on a developer's machine.

- **Web:** an `HttpOnly` session cookie, same origin.
- **iOS:** the `bearer` plugin. The token comes in the `set-auth-token` response header and goes into the Keychain. The plugin sends that header with every sign-in, also to browsers, where page scripts could read it. So the Worker removes it unless the client asked for a token, and never sends it to a request with an `Origin` header. A request with a bearer token and no cookie needs no `Origin` header; a request with a cookie is still refused from other origins.
- **Apple on the web** is a redirect; Apple answers with a cross-site form post, which the origin check has to let through for that one route. Better Auth turns it into a redirect to itself, so its `SameSite=Lax` cookie is there when it's needed. **Apple on iOS** posts the identity token and nonce, with the app's bundle ID as audience.
- Apple is optional configuration. Without its keys the server offers email codes only, and `GET /api/v1/config` says so, so clients can hide the button.
- An Apple sign-in with a verified email that already has an account joins that account. Better Auth's defaults do this, and only when both sides have verified the address. "Hide My Email" gives another address and so another account.
- **Deleting the account** deletes everything in one step and needs a recent sign-in. The App Store requires it to be possible in the app, and requires Apple's tokens to be revoked with it.

## Goals

A goal is stored whole, as the JSON the app already uses (`Goal` in `lib/graph.ts`). The server checks every goal it is sent: known fields only, the root exists, links point to steps that exist, no loops, and limits on size, steps and text length.

Each account has a counter. Every accepted write raises it and gives the goal that number as its `version`.

### `GET /api/v1/goals?since=<cursor>`

What changed since the cursor, deletions included, in pages, with the next cursor. Without `since`: everything. A cursor older than the kept deletion marks (90 days) gets `410`, and the client starts over without losing its unsent changes.

### `POST /api/v1/goals/sync`

A list of changes, each answered on its own:

```jsonc
{
  "changes": [
    {
      "id": "<change id, made by the client>", // sending it twice has the effect of once
      "goalId": "…",
      "base": {}, // the goal as the client had it before this change; null for a new goal
      "goal": {}, // null deletes it
    },
  ],
}
```

Each answer holds the goal as it is now with its version, or why the change was refused.

A client has at most one change per goal on its way:

1. It sends `base` and `goal`, and keeps both until the answer arrives. Without an answer it sends the same change again, with the same `id`.
2. If the goal wasn't edited meanwhile, the client takes over the goal in the answer.
3. If it was, the client keeps showing its own goal and sends the next change with the goal it _sent_ last as `base`, not the one from the answer. So the server sees exactly what the user did since, and nothing is lost or counted twice.
4. A goal with an unsent or unanswered change ignores what `GET` says about it. The answer to the change brings the same news.

### Two devices change the same goal

The server merges, so that no client has to. If the stored goal equals `base`, the change is stored as it is. Otherwise a three-way merge of base, stored and sent goal, step by step and field by field:

- Changed on one side: that change is kept. Changed on both: the later request wins, for that field only.
- Blocker links merge as a set. A link that would close a loop is left out.
- A step deleted on one side and changed on the other stays.
- A goal deleted on one side and changed on the other stays.
- Counters (`stuck`) add up what each side added.

The result passes the same checks as any goal.

## On the device

- Goals, the cursor and unsent changes are stored per account. The app starts from them without waiting for the network.
- A change is saved on the device first, then sent. Status: "Saved", "Saved on this device" when it couldn't be sent, "Not saved" when the device couldn't store it.
- Sync runs at start, after a change, when the connection returns and when the app comes back into view. One run at a time across tabs.
- A goal that arrives from the server drops the undo steps of that goal, because undo puts a whole goal back and would undo the other device's work.
- An expired session keeps everything on the device and asks for sign-in again. Signing in as someone else never mixes two accounts' goals.
- Signing out removes the goals from the device, after a warning if some were never sent.
- Goals from before accounts (`unblocked:goal:*`) are uploaded into the first account that signs in on that browser, and removed only once the server has them.

## iOS

`docs/openapi.json` is generated from the same schemas the server checks with, so that the Swift client can be generated from it. CI fails when it is out of date. API changes within `/api/v1` only ever add.

## Tests

- **Unit:** `shared/` (checks, merge) and the client's sync steps, in Node, with Stryker.
- **Server:** the Hono app with a real local D1 inside the Workers runtime, as in gruv.app. A layer of its own.
- **Integration:** stories, with the network and the device storage mocked.
- **e2e:** the exported app served by `wrangler dev` with a local D1, nothing mocked. This is also the only test of `_headers` and the service worker as deployed. A test reads its sign-in code from the local Worker's terminal output, the only place a code goes there, so no test-only route exists that could be deployed by mistake.
- Apple can't be tested end to end locally, because it accepts no localhost addresses. Server tests replace the check of Apple's token; the real thing is a manual check after the first deploy.

## Order of work

1. Static export, the Worker serving it, e2e against `wrangler dev`.
2. `shared/`: goal schema, limits, merge.
3. Worker: email sign-in, goals API, account deletion, cleanup.
4. Web app: sign-in, sync, import of old goals.
5. Apple, `docs/openapi.json`.

Each step ends with every check passing and its own mutation testing.

## What only Benno can do

- Choose the domain and set up mail sending for it in Cloudflare.
- Create the D1 database, set the secrets, deploy.
- Apple Developer account: App ID, Services ID, key.
