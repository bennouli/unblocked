# Backend and accounts

Status: everything here is built, except "Sign in with Apple" in the iOS app. Live at `unblocked.bennouli.dev` since
2026-12-30, with sign-in by email. Nothing has run against the real Apple yet: "What only Benno can do" has the steps, and
"Not verified" what to look at then.

## Decided by Benno (2026-12-28)

- An account is required. Goals belong to it and are the same on every device.
- Editing works offline and syncs later, on the web and on iOS.
- Sign-in is by a six-digit email code or with Apple.
- One Cloudflare Worker serves the static Next.js build and answers `/api` with Hono. Data is in D1.
- It is at `unblocked.bennouli.dev`, for now.
- An iOS app will use the same API.

Everything below follows from that, but is Claude's proposal.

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
| `POST /api/auth/sign-in/apple`                   | see "Apple in an app"                 | apps only: starts a session, as a code does        |
| `POST /api/auth/sign-in/social`                  | see "Apple on the web"                | browsers only: gives the address at Apple          |
| `POST` and `GET /api/auth/callback/apple`        | what Apple sends                      | browsers on their way back from Apple              |

No other route of Better Auth can be reached. Their bodies are at most 4 KB. Those for Apple are `not-found` where Apple
isn't set up.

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
- From another origin, any request that may change something is refused, with or without cookies or a token. The one
  exception is `POST /api/auth/callback/apple`, which changes nothing.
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

| Status | `code`               | When                                                                    |
| ------ | -------------------- | ----------------------------------------------------------------------- |
| 400    | `INVALID_EMAIL`      | The address is none                                                     |
| 400    | `VALIDATION_ERROR`   | A field of the body is missing or of the wrong kind                     |
| 400    | `INVALID_OTP`        | The code is wrong, or there is none                                     |
| 400    | `OTP_EXPIRED`        | The code is too old                                                     |
| 403    | `TOO_MANY_ATTEMPTS`  | Too many wrong guesses: ask for a new code                              |
| 400    | `SESSION_EXPIRED`    | Deleting the account: the sign-in is older than 24 hours. Sign in again |
| 401    | `UNAUTHORIZED`       | Deleting the account: not signed in                                     |
| 401    | `INVALID_TOKEN`      | Apple in an app: the identity token, nonce or code is no good           |
| 403    | `EMAIL_NOT_VERIFIED` | Apple in an app: Apple gave no address, or hasn't checked it            |
| 429    | none                 | Too many requests. `x-retry-after` may say for how many seconds         |

### Apple

Optional. Without all five settings ("What only Benno can do") its routes are `not-found`, `GET /api/v1/config` says
`"apple": false`, clients hide the button, and signing in by email is as ever. The code is `worker/apple.ts` (talking to
Apple), `worker/apple-sign-in.ts` (a plugin of Better Auth) and `worker/apple-tokens.ts` (revoking). Better Auth's own
Apple provider isn't used: it needs a client secret that somebody makes by hand twice a year, keeps the identity token and
the name, takes a nonce that a stolen token shows, and leaves the app without a token to revoke.

**Whose account.** An Apple account is known by Apple's id for it (`sub`), so a later change of the address changes nothing
here. The first time, the address decides: if Apple says it has verified it, the account with that address is joined, or a
new one made. Without a verified address there is no sign-in and no account, because it could be somebody else's. "Hide My
Email" gives an address of its own, and so an account of its own, next to one that the same person has by email. The two
can't be joined later. No name is asked for or stored.

**What is stored:** Apple's id and, only for revoking, one refresh token for the web and one for the app, each the newest.
They are encrypted with a key made from `BETTER_AUTH_SECRET` (XChaCha20-Poly1305), so the database alone doesn't give them
away. With another secret they can't be read any more. The identity and access tokens are never stored.

**The client secret** that Apple wants is a JWT. The Worker makes it from the key, for an hour, and keeps it in memory, so
nobody has to renew anything.

**Limits:** a network address can start or finish signing in with Apple 20 times in 10 minutes.

#### Apple on the web

1. The page asks for the address with `{ "provider": "apple", "callbackURL": "/?apple=sign-in" }`, or `/?apple=delete` when
   somebody signs in again to delete the account. Nothing else is accepted, so nobody can choose where the way ends. The
   answer is `{ "url": "…" }`, and a cookie that is bound to this way for 10 minutes.
2. Apple sends the browser back with a form, from its own page. That `POST` comes without our cookies (`SameSite=Lax`) and
   passes the check of the origin. It only answers with a redirect to the same path with `state`, `code` and `error` in the
   query: it reads no cookie, asks nobody and stores nothing. Anybody could send a browser there with a `GET` anyway.
3. The `GET` checks that the `state` is known, unused and this browser's, trades the code for the identity token, checks
   that one (signature, issuer, audience, time, nonce), starts the session and leads to the `callbackURL`. If something
   went wrong, `error` is in its query.
4. The page takes that out of its address, asks who is signed in and goes on as after a code. It never shows `error`, only
   texts of its own. The service worker leaves `/api` alone, so it isn't in the way.

`/?apple=delete` only opens the question whether to delete the account. Anybody could send somebody to that address.

#### Apple in an app

1. Make a random `nonce` for each sign-in, 16 to 256 characters: 32 random bytes in hex are fine.
2. Give Apple its hash: `request.nonce` = SHA-256 of the text's UTF-8 bytes, as 64 lower-case hex digits. Ask for the scope
   `.email` only.
3. Send, with `x-session: token` and without `Origin`:

```jsonc
// POST /api/auth/sign-in/apple
{
  "identityToken": "eyJ…", // credential.identityToken, as UTF-8 text
  "authorizationCode": "c…", // credential.authorizationCode, as UTF-8 text
  "nonce": "…", // the text itself, not the hash
}
```

4. The answer is as for a code: `{ "token": "…", "user": { "id": "…", "email": "…" } }`, and the token to keep is in
   `set-auth-token`.

All three are required. The token shows only the hash, so whoever steals one can't send the nonce. The code works once and
for 5 minutes, and only through it does the server get a token that it can revoke later. So a request can't be repeated:
after no answer, 401 or 5xx the app starts again at Apple, with a new nonce.

### Deleting the account

It deletes everything in one step and needs a sign-in from the last 24 hours; using the session doesn't count. The App
Store requires it to be possible in the app, and requires Apple's tokens to be revoked with it. That a code was sent stays
counted for a day, without the address.

After the data is gone, and after the answer, the Worker revokes the tokens of the web and the app, each with its own client
id. If Apple doesn't answer, or with 429 or 5xx, it tries twice more, after half a second and 3 seconds. Then it gives up:
nothing is left that could be tried again later, and the log says so without saying for whom. The account is deleted all
the same. The user then still finds the app in the settings of their Apple account and can remove it there. The same goes
if the settings for Apple or `BETTER_AUTH_SECRET` were changed since. If the data can't be deleted, nothing is revoked.

**Signing in again** for that can be done either way, with Apple or with a code, if the server has both. A client offers both
and doesn't send a code unasked: at an address from "Hide My Email" a code only arrives if our sender is registered with
Apple, and one can't tell from every such address that it is one.

## Goals

A goal is stored whole, as the JSON the app already uses (`Goal` in `lib/graph.ts`). The server checks every goal it is sent: the root exists, links point to steps that exist, no loops, and limits on size, steps and text length. The checks are in
`shared/protocol.ts` and `shared/goal.ts`, the limits with their reasons in `shared/limits.ts`.

- Ids are 1 to 64 lower-case letters, digits and hyphens. Swift writes UUIDs in upper case, so it has to change them.
- Texts are measured in Unicode code points, because JavaScript, Swift, SQLite and JSON Schema can all count those.
- `u: true` marks a step as unattainable: nothing one can simply do, such as a fear. The iOS app has this. There such a step
  never blocks the one above it, is never started and has no time, and with `d` it is accepted rather than done. Without
  it a step has no `u`; `false` is refused. The goal itself can't be unattainable: a client ignores `u` there. The web app
  keeps the field but shows such a step like any other.
- `x` is a step's description: what it means, in more words than its text. It is left out when there is none, never
  `""` (refused: `invalid`), and is up to 5000 code points (over that: `too-large`).
- `k` is a step's tasks: a checklist inside the step, in order, such as `[{ "i": "t1", "t": "Buy paint", "d": false }]`.
  `i` is an id, unique within the step (the same one twice: `invalid`; other steps may use it too), `t` the text, up to
  1000 code points like a step's, and `d` whether it is done. Tasks never block anything and never change the state of
  their step: a step with open tasks can be done, and one whose tasks are all done isn't. The list is left out when
  there are none, never `[]` (refused: `invalid`), and has at most 50 (over that: `too-large`). The web app keeps a
  step's description and tasks but doesn't show them yet.
- `project: { "name": "…", "icon": "…" }` says which project a goal belongs to. It is left out when the goal belongs to
  none, never `null`. A project is known by its name alone, compared exactly: goals with the same `name` belong to the
  same project. There is no record of projects: one exists while a goal names it. The name is up to 100 code points
  (over that: `too-large`) and not blank (empty or only white space: `invalid`); clients trim it before they save it.
  `icon` has the form of an id, and the server takes any such name, so that icons can be added later. A client shows its
  default, `folder`, for one it doesn't know, and keeps the name as it is. The icons now are `folder`, `home`, `work`,
  `heart`, `book`, `study`, `fitness`, `nature`, `art`, `music`, `tools`, `travel`, `shopping`, `people`, `star`, `idea`,
  `games`, `money`, `health` and `code`. The web app keeps a goal's project but doesn't show it yet.
- Fields that the server doesn't know are ignored, in a goal as anywhere else in a request to `/api/v1` or `POST /api/auth/sign-in/apple`, so that an app that is newer
  or older than the server goes on syncing. They aren't stored, so no other device gets them, and a change that only
  differs from its `base` in such a field changes nothing. An unknown value of a known field is still refused.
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
- A step deleted on one side and changed on the other stays. Changed means: its text, answer, done, time, unattainable,
  description, tasks or links, a new link to it, or that it was started. A link that went with a deleted step is not a change.
- If every step above it was deleted, the nearest ones come back with it, but not the steps beside it.
- A step that both sides still have never disappears, even if each took away or deleted what the other one kept it by. It
  gets the link back that it had, stored before sent. If it had none, or that would close a loop, the goal itself links
  to it.
- A goal deleted on one side and changed on the other stays, as the side that changed it has it.
- Counters (`stuck`) add up what each side added. Undo can lower them, but not below 0.
- Marking a step as unattainable and starting it or giving it a time are different fields, so both stay. A client that
  knows `u` ignores `doing` and `w` of such a step.
- `doing`: like any field, but a step that is done is not being done. Then it is the stored one, or none.
- `at`: the later one.
- `x`, a step's description: like any field. If the sent step has another one than `base`, or none where `base` had
  one, it wins; otherwise the stored one stays.
- `k`, a step's tasks: one value, the whole list. If the sent list differs from the one in `base` in anything (a task
  added, removed, moved, renamed, done or not), it wins as a whole; otherwise the stored one stays. So when both sides
  changed a step's tasks, the changes of the stored side are lost.
- `project`: one value, name and icon together. If the sent goal has another project than `base`, or none where `base`
  had one, it wins; otherwise the stored one stays. So taking a goal out of its project is a change like moving it.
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
- **Deleting the account** asks first, and then for a new sign-in if the last is older than 24 hours: a code, or Apple
  where there is that. If it turns out to belong to another account, because this one was deleted elsewhere or another
  Apple account was chosen, nothing is deleted. After Apple the page is a new one, so it asks once more.
- **Back from Apple** the page shows nothing until it knows who is signed in. Then everything above holds as after a code.
  Without that, it is at signing in, or where it was, and says why.

### Goals from before accounts

They go to the first account that signs in on that browser, and to no other. Each stays in its old place until the server
has it, so an interruption loses nothing, and an entry remembers where it came from, so none is taken twice. One that the
server refuses stays in both places. Signing out removes them as well, after the warning. One that can't be read is left
alone.

## iOS

What an app needs beyond the rules above. `docs/openapi.json` has every request and answer. It is generated from the schemas
that the server checks with (`pnpm openapi`), a unit test fails when it is out of date, and the server tests hold every
answer of the Worker to it. Changes within `/api/v1` only ever add: ignore fields you don't know, and treat an unknown error
code by its status and an unknown reason by its `retry`. The server does the same with requests: it ignores a field it
doesn't know, so an app may send one that a later server will understand. It won't be stored until then.

**Every request** has `x-session: token`, also those before signing in, and once there is a token
`authorization: Bearer <token>`. Send no `Origin`, and let `URLSession` keep no cookies.

**Signing in.** Ask `GET /api/v1/config` which ways there are. By email: send the address, then the code. With Apple: see
"Apple in an app". The app needs the capability "Sign in with Apple". The App Store wants a way like Apple's next to
sign-ins of other companies; an email code isn't one, but offer both.

**The token.** Take `set-auth-token` from **every** answer that has it, not only from signing in. Keep it in the Keychain as
`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, so that a sync in the background can read it and no backup takes it to
another device. The Keychain outlives the app: after a new install, drop what is there. Keep `user.id` next to it and send it
as `x-account` with goals and with deleting.

**401 `not-signed-in`:** the session is over. Drop the token, keep every goal and change, and ask to sign in again. The same
`user.id` goes on; another one must never see or send them.

**Apple's side.** If `getCredentialState` says `.revoked`, the user has removed the app in their Apple account. The session
here still holds; sign out then. Signing out needs an answer from the server, or the session goes on without the app.

**Syncing.** The rules are "`GET /api/v1/goals`", "`POST /api/v1/goals/sync`" and "On the device". In short:

1. Save a goal together with what is unsent of it, in one write: the `base`, and the change on its way with its `id`.
2. Send first: at most 50 changes and 2 MiB a request (`shared/limits.ts` has all limits). Save the change before sending.
   Without an answer send the same one again, with the same `id`.
3. Then read from the cursor until `more` is false. Skip goals that have something unsent. Save the cursor after the goals.
4. `410`: read from the start, and at the end drop the goals that didn't come and have nothing unsent.
5. After a failure wait 5 seconds, then twice as long each time, up to 5 minutes. Don't repeat a 400 or 413 as it is.

An app doesn't have to merge: the server does. It has to if two processes of it edit the same goal, such as a widget, or if it
wants to show the result before the answer. Then `shared/merge.vectors.json` has the cases: `base`, `stored` and `sent`, with
`goal` or `refused` for what has to come out.

**Goals:** ids in lower case, times in whole milliseconds since 1970, and no key for `w` when there is none (not `null`), but
`null` for `doing`, `base` and `goal`, which are required. Swift's `JSONEncoder` leaves those out by itself, so write them out.

**Deleting the account** has to be in the app. `POST /api/auth/delete-user` with `{}` and `x-account`. On 400
`SESSION_EXPIRED` let them sign in again, with Apple or a code, compare the new `user.id` with the one before, and only then
send it again. After 200 remove the token, the goals and the cursor. The server revokes Apple's tokens; the app does nothing.

## Tests

- **Unit:** `shared/` (checks, merge) and the client's sync steps, in Node, with Stryker. `lib/sync.test.ts` simulates two devices and a server with random edits, lost answers and pages that are closed between writes, and checks that all end up the same with nothing lost. `FC_RUNS` and `FC_SEED` make it run longer.
- **Server:** the Hono app with a real local D1 inside the Workers runtime, as in gruv.app. A layer of its own.
- **Integration:** stories, with the network (`story-server.ts`) and the device storage (`story-goals.ts`) mocked.
- **e2e:** the exported app served by `wrangler dev` with a local D1, nothing mocked. This is also the only test of `_headers` and the service worker as deployed. A test reads its sign-in code from the local Worker's terminal output (`e2e/api.ts`), the only place a code goes there, so no test-only route exists that could be deployed by mistake.
- **Apple** can't be tested end to end locally, because it accepts no localhost addresses. In the server tests
  (`worker/test/apple.ts`) something else answers at the network: it signs identity tokens with a key made for the run, and
  checks our client secret, so everything on our side is the real thing. `e2e/apple.spec.ts` sends the form from another
  origin in a real browser and comes back cancelled. The rest is a manual check after the first deploy.

## Order of work

1. Static export, the Worker serving it, e2e against `wrangler dev`.
2. `shared/`: goal schema, limits, merge.
3. Worker: email sign-in, goals API, account deletion, cleanup.
4. Web app: sign-in, sync, import of old goals.
5. Apple, `docs/openapi.json`.

Each step ends with every check passing and its own mutation testing.

## What only Benno can do

Until 1 to 4 are done, a deployed Worker answers `unavailable` for accounts, and the app says that signing in isn't possible.

1. Done: the database `unblocked` exists, and its id is in `wrangler.jsonc`. Its tables come with the migrations in 5. A
   local database belongs to that id: with another one it starts empty.
2. In Cloudflare's Email Service, under Email Sending, choose Onboard Domain and `unblocked.bennouli.dev`. The account needs
   the Workers Paid plan: on the free one, codes reach only addresses that were verified in the account.
3. The address is set in `wrangler.jsonc`: `routes`, `APP_ORIGIN` and `MAIL_FROM`. Leave `LOCAL_SIGN_IN` empty. The first
   deploy makes the DNS record and the certificate. `bennouli.dev` has a catch-all for its subdomains; if its "Page not
   found" still shows after that, a Worker route such as `*.bennouli.dev/*` comes first. Then add the route
   `unblocked.bennouli.dev/*` without a Worker, in the dashboard.
   Another address later signs everybody out, leaves behind what a device hasn't sent, and has to be changed at Apple too.
4. Done on 2026-12-30: the secret, at least 32 random characters: `openssl rand -base64 48 | pnpm wrangler secret put BETTER_AUTH_SECRET`.
   Another secret later signs everybody out.
5. Before every deploy: `pnpm wrangler d1 migrations apply DB --remote`, `pnpm build`, then `pnpm wrangler deploy`.
6. For Apple, optional: below.

### Apple

In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources), with a paid developer account. Do
1 to 5 above first. The menus are as Apple's help describes them; Claude hasn't seen them.

1. **App ID:** Identifiers, +, App IDs, App. An explicit bundle ID, such as `com.example.unblocked`. Tick "Sign in with
   Apple" as a primary App ID. It goes into `APPLE_APP_ID`. Also needed if there is no app yet: the web's ID hangs on it.
2. **Services ID:** Identifiers, +, Services IDs. An identifier of its own, such as `com.example.unblocked.web`. Its
   description is what people read at Apple when they sign in on the web. It goes into `APPLE_SERVICES_ID`.
3. **Domain and return URL:** open the Services ID, tick "Sign in with Apple", Configure. Primary App ID: the one from 1.
   Domain: `unblocked.bennouli.dev`. Return URL: `https://unblocked.bennouli.dev/api/auth/callback/apple`, exactly. Then Continue and Save.
4. **Key:** Keys, +, tick "Sign in with Apple", Configure, the App ID from 1, Register. Download `AuthKey_….p8`: that works
   only once. The Key ID goes into `APPLE_KEY_ID`.
5. **Team ID:** under Membership details. It goes into `APPLE_TEAM_ID`.
6. Put these four into `vars` in `wrangler.jsonc`. They are no secrets.
7. The key is one: `pnpm wrangler secret put APPLE_PRIVATE_KEY < AuthKey_….p8`. Keep the file somewhere safe, outside the
   repo.
8. **Mail to hidden addresses:** Services, Sign in with Apple for Email Communication, Configure. Add the domain and the
   address of `MAIL_FROM`. The domain needs an SPF record that covers Cloudflare's mail service. Without this, codes to
   addresses from "Hide My Email" don't arrive, and those people can sign in only with Apple.
9. Deploy as in 5 above; the migration `0004` has to be applied. `https://unblocked.bennouli.dev/api/v1/config` must say `"apple": true`.
   If it doesn't, one of the five values is missing or has the wrong form. It says so also with a key that is broken or
   isn't the one of that Key ID: only signing in shows that, and the log then has `AppleError` or `invalid_client`.

A new key later: put the new one in place (4, 6 and 7), deploy, and only then revoke the old one. Nobody is signed out.

### Not verified

Only a real Apple account and a deployed Worker can show these. Try each once after the first deploy:

- Signing in on the web, the first time and again, in Safari too. If it always fails, the log has the reason. With
  `unable_to_get_user_info`, look first at the nonce: Apple documents that it puts it into the token as it was sent.
- Cancelling at Apple, with "Hide My Email" and without. A code sent to a hidden address arrives.
- Deleting an account: the app is gone from the settings of the Apple account. Apple's docs don't say whether revoking the
  newest token of a client also ends the older ones; the Worker keeps only the newest.
- That Apple accepts the client secret and the key as they are, and answers the Worker within 8 seconds.
- The way through the app, when there is one.
