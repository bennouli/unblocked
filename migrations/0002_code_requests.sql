-- One row per sign-in code that was sent, for the limits in worker/code-limits.ts. Kept for a day.
-- "email" is lower-cased, and empty once its account is deleted. "sentAt" is in milliseconds since 1970. "network" is
-- which network address asked, as a keyed hash.
create table "codeRequest" ("email" text not null, "sentAt" integer not null, "network" text not null);

create index "codeRequest_email_sentAt_idx" on "codeRequest" ("email", "sentAt");
create index "codeRequest_network_sentAt_idx" on "codeRequest" ("network", "sentAt");
create index "codeRequest_sentAt_idx" on "codeRequest" ("sentAt");
