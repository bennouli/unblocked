-- The goals of an account: docs/backend.md, "Goals". Read and written by worker/goals.ts, tidied by worker/cleanup.ts.
-- Every row belongs to a user and goes with the user's row. Times are in milliseconds since 1970.

-- What an account has altogether. The write that changes a goal changes this in the same transaction.
create table "goalAccount" (
  "userId" text not null primary key references "user" ("id") on delete cascade,
  -- The version of the last write. No version is used twice.
  "counter" integer not null default 0,
  -- How many goals there are, deleted ones not counted, and how large they are together.
  "goals" integer not null default 0,
  "bytes" integer not null default 0,
  -- The highest version whose deletion mark was purged.
  "purged" integer not null default 0,
  -- The day of the last sync, in days since 1970, and how many changes were applied on it.
  "day" integer not null,
  "changes" integer not null default 0
);

-- A goal as JSON, with its size in bytes. A deleted one keeps its row for a while as a deletion mark: no JSON, and
-- "deletedAt" instead. "json" is last, so that SQLite reads the other columns without it.
create table "goal" (
  "userId" text not null references "user" ("id") on delete cascade,
  "id" text not null,
  "version" integer not null,
  "bytes" integer not null,
  "deletedAt" integer,
  "json" text,
  primary key ("userId", "id"),
  check (("json" is null) = ("deletedAt" is not null))
);

create unique index "goal_userId_version_idx" on "goal" ("userId", "version");
create index "goal_deletedAt_idx" on "goal" ("deletedAt") where "deletedAt" is not null;

-- The changes that were applied, so that one that comes again isn't applied again. "content" is a hash of the change,
-- "version" the one it gave its goal.
create table "appliedChange" (
  "userId" text not null references "user" ("id") on delete cascade,
  "id" text not null,
  "content" text not null,
  "version" integer not null,
  "appliedAt" integer not null,
  primary key ("userId", "id")
);

create index "appliedChange_appliedAt_idx" on "appliedChange" ("appliedAt");
