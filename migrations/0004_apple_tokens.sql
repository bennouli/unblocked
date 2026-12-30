-- What signing in with Apple leaves in an account, so that Apple can be told when it is deleted (worker/apple-sign-in.ts):
-- a refresh token of the web app and one of the iOS app. Both are encrypted with the server's secret.
alter table "account" add column "appleWebToken" text;

alter table "account" add column "appleAppToken" text;
