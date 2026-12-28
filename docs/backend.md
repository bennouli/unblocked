# Backend and accounts

Status: steps 1 to 4 of the order of work are built, the rest is design.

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
| `migrations/` | D1 tables, applied with wrangler. Better Auth's are written by its generator             |

- Static export doesn't support `cacheComponents` and `partialPrefetching`, so both go. The page is prerendered either way.
- `app/manifest.ts` needs `dynamic = "force-static"`.
- The service worker is served from `/_next/static/` with scope `/`. `next start` adds the `Service-Worker-Allowed: /` header it needs; on Cloudflare a `_headers` file (`public/_headers`) has to. It must never store or answer `/api` requests.
- A path that is a file never runs the Worker; every other path does. So `/api` needs no `run_worker_first`, but it does need the flag `assets_navigation_has_no_effect`: without it a browser that navigates to `/api`, as after signing in with Apple, gets the 404 page.
- `run_worker_first` for `/api/*`, as in gruv.app, would keep unknown paths from the Worker. But `_headers` also applies to 404 answers, so a browser could then keep the 404 page for a year in place of a hashed file that is missing during a deployment. The Worker answers those with `no-store`.
- There is no full Content-Security-Policy yet, only `frame-ancestors`. Next puts inline scripts in the page, whose hashes would have to be added after every build.
- In development, `next dev` passes `/api` on to `wrangler dev`, so the browser sees one origin.

## Accounts

Better Auth on D1. The Worker has accounts only when everything they need is there: the database, a way to send mail, a
secret, its own address and a sender address. Otherwise, and under any other address than its own, such as that of a
preview, it answers `unavailable` where an account is needed, and the app can't be used without one.

`GET /api/v1/config` needs no session and says how one can sign in: `{ "signIn": { "email": true, "apple": false } }`.
Both are `false` where there are no accounts.

| Route                                            | Body                                  | For                                                |
| ------------------------------------------------ | ------------------------------------- | -------------------------------------------------- |
| `POST /api/auth/email-otp/send-verification-otp` | `{ "email": "…", "type": "sign-in" }` | anyone: sends a code                               |
| `POST /api/auth/sign-in/email-otp`               | `{ "email": "…", "otp": "123456" }`   | anyone: starts a session, and an account if needed |
| `GET /api/auth/get-session`                      |                                       | anyone: `{ "session": …, "user": … }`, or `null`   |
| `POST /api/auth/sign-out`                        | `{}`                                  | anyone: ends the session                           |
| `POST /api/auth/delete-user`                     | `{}`                                  | a session that began in the last 24 hours          |

No other route of Better Auth can be reached. Their bodies are at most 4 KB.

- **Codes** have six digits, are valid for 5 minutes and void after 3 wrong guesses. A new one replaces the last. The
  answer is the same whether or not the address has an account.
- **Limits on codes** (`worker/code-limits.ts`): 5 an hour and 20 a day for an email address; 5 in 10 minutes and 20 a
  day for a network address, which may enter codes as often as ask for them; 100 a day altogether. A refused request
  leaves the last code valid.
- **Sessions** last 90 days from their last use. A use extends them at most once a day.
- **In the database** are only keyed hashes of codes and, in the record of sent codes, of network addresses. Better
  Auth's own counter has the network address itself, for a day after its last request. A session doesn't record the
  network address or the browser.
- **In the log** is what failed, never an address, code, token, cookie or goal. Codes go to the terminal only on a
  developer's machine: that needs `LOCAL_SIGN_IN`, which `pnpm start` sets, and then the Worker has accounts only for
  requests to local addresses. So on a deployed Worker the setting switches accounts off.

### Cookie or token

- **Web:** an `HttpOnly` session cookie, same origin. A request that may change something needs the app's own `Origin`.
- **iOS:** a token. The client sends `x-session: token` with every request. The answer to signing in then has the token
  in the header `set-auth-token`. It goes into the Keychain, and with every request as `authorization: Bearer <token>`.
  No answer sets a cookie for such a client, and it needs no `Origin`.
- `set-auth-token` comes again when a use has extended the session, on any answer: the 90 days start anew. The token
  stays the same.
- It never comes to a request with an `Origin` header, or without one of those two headers, so no browser gets it.
- A request with `x-session: token` or `authorization` is a token client's, and its cookies count for nothing. So a
  script on the page can't trade its cookie for a token, and a cookie that Cloudflare set on an app does no harm. If the
  token is no good, a valid cookie beside it doesn't help.
- From another origin, any request that may change something is refused, with or without cookies or a token.
- The `token` in the body of an answer is **not** the one to send. It isn't signed, and the server refuses it: scripts
  on the page can read it, and it is in the database.

### Which account

A client may name the account that it means with the header `x-account: <user id>`, when it reads or syncs goals and when
it deletes the account. If the session is somebody else's, the answer is `401 not-signed-in` and nothing happens. The web
app always does: all tabs of a browser share one cookie, and somebody else can have signed in in another one.

### Errors

The Worker's own errors are `{ "error": "<code>" }`: `bad-request` 400, `not-signed-in` 401, `bad-origin` 403,
`not-found` 404, `cursor-expired` 410, `request-too-large` 413, `too-many-requests` 429, `server-error` 500,
`unavailable` 503.

The routes under `/api/auth` also answer in Better Auth's words, `{ "code": "…", "message": "…" }`:

| Status | `code`              | When                                                                    |
| ------ | ------------------- | ----------------------------------------------------------------------- |
| 400    | `INVALID_EMAIL`     | The address is none                                                     |
| 400    | `VALIDATION_ERROR`  | A field of the body is missing or of the wrong kind                     |
| 400    | `INVALID_OTP`       | The code is wrong, or there is none                                     |
| 400    | `OTP_EXPIRED`       | The code is too old                                                     |
| 403    | `TOO_MANY_ATTEMPTS` | Too many wrong guesses: ask for a new code                              |
| 400    | `SESSION_EXPIRED`   | Deleting the account: the sign-in is older than 24 hours. Sign in again |
| 401    | `UNAUTHORIZED`      | Deleting the account: not signed in                                     |
| 429    | none                | Too many requests. `x-retry-after` may say for how many seconds         |

### Apple

- **Apple on the web** is a redirect; Apple answers with a cross-site form post, which the origin check has to let through for that one route. Better Auth turns it into a redirect to itself, so its `SameSite=Lax` cookie is there when it's needed. **Apple on iOS** posts the identity token and nonce, with the app's bundle ID as audience.
- Apple is optional configuration. Without its keys the server offers email codes only, and `GET /api/v1/config` says so, so clients can hide the button.
- An Apple sign-in with a verified email that already has an account joins that account. Better Auth's defaults do this, and only when both sides have verified the address. "Hide My Email" gives another address and so another account.

### Deleting the account

It deletes everything in one step and needs a sign-in from the last 24 hours; using the session doesn't count. The App
Store requires it to be possible in the app, and requires Apple's tokens to be revoked with it
(`worker/accounts.ts` has the place for that). That a code was sent stays counted for a day, without the address.

## Goals

A goal is stored whole, as the JSON the app already uses (`Goal` in `lib/graph.ts`). The server checks every goal it is sent: known fields only, the root exists, links point to steps that exist, no loops, and limits on size, steps and text length. The checks are in
`shared/protocol.ts` and `shared/goal.ts`, the limits with their reasons in `shared/limits.ts`.

- Ids are 1 to 64 lower-case letters, digits and hyphens. Swift writes UUIDs in upper case, so it has to change them.
- Texts are measured in Unicode code points, because JavaScript, Swift, SQLite and JSON Schema can all count those.
- Goals are compared by content. The order of the steps means nothing, the order of a step's links does.
- The app doesn't look at everything the server checks, such as a `doing` whose step is gone. So a client runs
  `tidyGoal` on a goal before it sends it, and keeps the result as its own.
- A goal goes into SQL as a bound value: a statement holds only 100 KB.

Each account has a counter. Every accepted change raises it and gives the goal that number as its `version`, also a
change that leaves the goal as it is, or deletes one that the account doesn't have.

Both routes take 120 requests a minute from an account, counted roughly, and 5000 changes a day by UTC. Above that they
answer `too-many-requests`. A day's limit is for the changes that were applied, and a request that could go over it is
refused as a whole.

### `GET /api/v1/goals?since=<cursor>`

What changed since the cursor, deletions included, lowest version first:

```jsonc
{
  "goals": [{ "id": "…", "version": 7, "goal": {} }], // goal: null when it was deleted
  "cursor": "7", // for the next request
  "more": false, // true: ask again right away
}
```

- Without `since`: everything.
- A page ends after 50 goals, or with the goal that takes it past 1 MiB.
- A goal that changes while a client reads the pages comes again on a later one, so the last one received counts.
- The cursor is a text to keep and send back, not a number to compute with. After pages of a first read it may look like
  `50-120`: read up to version 50, by someone who can't miss the deletions purged up to version 120. Without that, an
  account with old deletions and more than one page of goals could never be read from the start.
- `410 cursor-expired`: deletions after this cursor are no longer known (they are kept for 90 days), or the account
  never gave out this cursor. The client starts over without `since`, and keeps its unsent changes. It drops the goals
  that don't come and that it has no unsent change for.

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

Each answer holds the goal as it is now with its version, or why the change was refused:

| Reason            | Meaning                                                                               | `retry` |
| ----------------- | ------------------------------------------------------------------------------------- | ------- |
| `invalid`         | The change or one of its goals breaks a rule, or its `id` was used for another change | `false` |
| `too-large`       | The goal is over a limit                                                              | `false` |
| `other-root`      | The account has a different goal under this id                                        | `false` |
| `merge-too-large` | Merged with what another device changed, the goal is over a limit                     | `true`  |
| `account-full`    | Too many goals, or too large together                                                 | `true`  |
| `busy`            | Other requests kept changing the goal                                                 | `true`  |

`retry` says whether the same change may be accepted later. It is in the answer, so that a client also knows what to do
with a reason that was added after it was built. A refused change has no effect and isn't remembered. The client keeps
its goal and goes on from the same `base`; a further edit makes a new change with a new `id`. After `other-root` it can
send its goal as a new one, under a new id.

A change that comes again with the same `id` isn't applied again. It is answered with the goal as it is now. The server
knows ids for 90 days; after that, a change that comes again is a new one. The same change has the same `goalId`, `base`
and `goal`; the order of the steps may differ.

A request fails as a whole, with `{ "error": "<code>" }`, when it isn't a list of changes, has too many, or has two for
one goal. It is worth repeating as it is only after status 429 or 5xx, or without an answer.

A client has at most one change per goal on its way:

1. It sends `base` and `goal`, and keeps both until the answer arrives. Without an answer it sends the same change again, with the same `id`.
2. If the goal wasn't edited meanwhile, the client takes over the goal in the answer.
3. If it was, the client keeps showing its own goal and sends the next change with the goal it _sent_ last as `base`, not the one from the answer. So the server sees exactly what the user did since, and nothing is lost or counted twice.
4. A goal with an unsent or unanswered change ignores what `GET` says about it. The answer to the change brings the same news.

### Two devices change the same goal

The server merges, so that no client has to. If the stored goal equals `base`, the change is stored as it is. Otherwise a three-way merge of base, stored and sent goal, step by step and field by field:

- Changed on one side: that change is kept. Changed on both: the later request wins, for that field only.
- Blocker links merge as a set: stored ones first, then sent ones. A side has a say about a link only if it has both
  steps; otherwise the link went with the step, and comes back with it.
- A link that would close a loop is left out. That is always a sent one, and of those the one further from the goal.
- A step deleted on one side and changed on the other stays. Changed means: its text, answer, done, time or links, a new
  link to it, or that it was started. A link that went with a deleted step is not a change.
- If every step above it was deleted, the nearest ones come back with it, but not the steps beside it.
- A step that both sides still have never disappears, even if each took away or deleted what the other one kept it by. It
  gets the link back that it had, stored before sent. If it had none, or that would close a loop, the goal itself links
  to it.
- A goal deleted on one side and changed on the other stays, as the side that changed it has it.
- Counters (`stuck`) add up what each side added. Undo can lower them, but not below 0.
- `doing`: like any field, but a step that is done is not being done. Then it is the stored one, or none.
- `at`: the later one.
- The same new goal from two devices (`base` is null) merges by the same rules: nothing was deleted, so all steps of both
  stay.
- The root of a goal never changes. If it differs, these are two goals under one id: `other-root`.

The result passes the same checks as any goal. If it is over a limit, nothing is stored: `merge-too-large`.

The merge is `shared/merge.ts`. `shared/merge.vectors.json` has its cases as data, for other clients.

### How the server writes

D1 has no transactions that wait for the Worker. So for each change the Worker reads the goal, merges, and then writes in
one batch, which D1 runs as one transaction (`worker/goals.ts`):

1. It notes the change as applied, at the next version. Only if the goal is still at the version that was read, the
   account has room, and the change isn't noted yet.
2. It writes the goal, if there is that note.
3. It raises the counter and the account's totals, if there is that note.

If the first finds something changed, none of the three does anything, and the Worker starts again from reading; after
4 times the answer is `busy`. Batches run one after the other, so versions appear in their order, and a reader never
gets a cursor past one that is still to come.

### Cleanup

Once a day (`worker/cleanup.ts`): sessions and codes that have run out, what the limits on codes count after a day,
deletion marks and the ids of applied changes after 90 days. At most 100,000 rows of each; the rest goes the next day.
An account remembers the highest version of its purged marks, which is what makes a cursor expired.

## On the device

Signed out, the app shows only sign-in. This is how the web app does it; what is said about the user holds for iOS too.

### What is saved

In localStorage, with `lib/goal-storage.ts` as the only module that touches it:

| Key                               | Value                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `unblocked:accounts`              | Who is signed in, who else has goals here, and whose the goals from before are      |
| `unblocked:account:<id>:goal:<…>` | One goal, with what is unsent of it: `base`, the change on its way, and any refusal |
| `unblocked:account:<id>:cursor`   | How far the account was read                                                        |
| `unblocked:goal:<…>`              | A goal from before there were accounts                                              |

The app starts from these without waiting for the network. The tab can be gone after any single write, so
(`lib/device.ts`):

- A goal and what is unsent of it are one value.
- A change is saved with its id before it is sent, so that it goes out again as the same one.
- The cursor is saved after the goals that came with it, and removed before them. When everything is read from the start,
  it is saved only with the last page: until then nobody knows which goals are gone.
- What doesn't fit into a full storage stays in memory, is sent all the same, and is tried again with the next change. The
  cursor waits for it. If then the answer is lost and the page is closed as well, the change goes out again under another
  id, and the merge can count a `stuck` twice.

### Syncing

- Runs at start, a second after a change, when the connection returns and when the app comes back into view. One run at a
  time across tabs. After a failure again in 5 seconds, then twice as long each time, up to 5 minutes. It doesn't ask for
  news in between.
- A run sends first and then reads. It reads also when the server can't take changes, such as after too many in a day.
- An edit is merged with what another tab has just saved, by the rules of the server.
- A goal that changes elsewhere, on another device or in another tab, drops its undo steps: undo puts a whole goal back
  and would undo the other one's work. The user stays at the step they see, with what they typed. Only if that step is
  gone they get to what the goal is at now; if the goal is gone, home, where the app says so.

| Status                                     | When                                              |
| ------------------------------------------ | ------------------------------------------------- |
| "Saved"                                    | The server has everything                         |
| "Saved on this device"                     | Something is still to be sent, or was refused     |
| "Not saved. Your next change tries again." | Something is neither at the server nor saved here |
| "Loading your goals…"                      | The account has never been read completely        |
| "Nothing is saved in this view."           | Signed out, and the browser blocks storage        |

### Refused changes

The goal stays on the device, and while `retry` is true the change is sent again later. Unless the reason is only `busy`,
the goal says that it is only on this device and what one can do. After the next edit it is sent again in any case.
After `other-root` it becomes a goal of its own, under the id of
the refused change, so that this ends the same however often it is interrupted. The user stays with it and isn't told.

### Who is signed in

- **The session is over** (401): everything stays, can be edited, and waits. The app says so and offers to sign in again.
  The same account then goes on.
- **Somebody else signs in:** the first account's goals and unsent changes stay on the device under its id, out of sight,
  and go on when that person signs in again. The account screen lists such accounts and can remove their goals, with a
  warning if some were never sent. An address that was deleted and signs in again is another account.
- **Signing out** needs the server, because only it can end the session: no script can remove the cookie. Without its
  answer nothing changes, and the app says that the user is still signed in. If some changes aren't sent, it tries that
  first and then warns with their number. After the server's answer the goals are removed. A page that is closed in
  between finishes signing out when it opens the next time.
- **Deleting the account** asks first, and then for a new code if the sign-in is older than 24 hours. If the code turns
  out to belong to another account, because this one was deleted elsewhere, nothing is deleted.

### Goals from before accounts

They go to the first account that signs in on that browser, and to no other. Each stays in its old place until the server
has it, so an interruption loses nothing, and an entry remembers where it came from, so none is taken twice. One that the
server refuses stays in both places. Signing out removes them as well, after the warning. One that can't be read is left
alone.

## iOS

`docs/openapi.json` is generated from the same schemas the server checks with, so that the Swift client can be generated from it. CI fails when it is out of date. API changes within `/api/v1` only ever add.

## Tests

- **Unit:** `shared/` (checks, merge) and the client's sync steps, in Node, with Stryker. `lib/sync.test.ts` simulates two devices and a server with random edits, lost answers and pages that are closed between writes, and checks that all end up the same with nothing lost. `FC_RUNS` and `FC_SEED` make it run longer.
- **Server:** the Hono app with a real local D1 inside the Workers runtime, as in gruv.app. A layer of its own.
- **Integration:** stories, with the network (`story-server.ts`) and the device storage (`story-goals.ts`) mocked.
- **e2e:** the exported app served by `wrangler dev` with a local D1, nothing mocked. This is also the only test of `_headers` and the service worker as deployed. A test reads its sign-in code from the local Worker's terminal output (`e2e/api.ts`), the only place a code goes there, so no test-only route exists that could be deployed by mistake.
- Apple can't be tested end to end locally, because it accepts no localhost addresses. Server tests replace the check of Apple's token; the real thing is a manual check after the first deploy.

## Order of work

1. Static export, the Worker serving it, e2e against `wrangler dev`.
2. `shared/`: goal schema, limits, merge.
3. Worker: email sign-in, goals API, account deletion, cleanup.
4. Web app: sign-in, sync, import of old goals.
5. Apple, `docs/openapi.json`.

Each step ends with every check passing and its own mutation testing.

## What only Benno can do

Until 1 to 4 are done, a deployed Worker answers `unavailable` for accounts, and the app says that signing in isn't possible.

1. Create the database with `pnpm wrangler d1 create unblocked`, and put its id into `wrangler.jsonc` in place of
   `REPLACE-WITH-THE-ID-OF-YOUR-D1-DATABASE`. A local database belongs to that id: with another one it starts empty.
2. Choose the domain, and set up sending mail for it in Cloudflare (Email Service).
3. In `wrangler.jsonc`, set `APP_ORIGIN` (`https://` and the domain, nothing after it) and `MAIL_FROM` (an address that
   may send), and add the domain under `routes`. Leave `LOCAL_SIGN_IN` empty.
4. Set the secret, at least 32 random characters: `openssl rand -base64 48 | pnpm wrangler secret put BETTER_AUTH_SECRET`.
   Another secret later signs everybody out.
5. Before every deploy: `pnpm wrangler d1 migrations apply DB --remote`, `pnpm build`, then `pnpm wrangler deploy`.
6. For Apple: a developer account with an App ID, a Services ID and a key.
