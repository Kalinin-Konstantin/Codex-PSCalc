import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function readSource(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf-8");
}

test("password recovery request uses Supabase PKCE callback", () => {
  const actions = readSource("src/app/auth/actions.ts");

  assert.match(actions, /resetPasswordForEmail\(email/);
  assert.match(actions, /new URL\("\/auth\/callback"/);
  assert.match(actions, /redirect\("\/forgot-password\?status=sent"\)/);
});

test("password recovery callback exchanges the code for a session", () => {
  const callback = readSource("src/app/auth/callback/route.ts");
  const confirmation = readSource("src/app/auth/confirm/route.ts");

  assert.match(callback, /exchangeCodeForSession\(code\)/);
  assert.match(callback, /redirect\("\/account\/update-password"\)/);
  assert.match(confirmation, /verifyOtp\(\{ token_hash: tokenHash, type: "recovery" \}\)/);
});

test("new password is set only for an authenticated recovery session", () => {
  const actions = readSource("src/app/auth/actions.ts");

  assert.match(actions, /supabase\.auth\.getUser\(\)/);
  assert.match(actions, /supabase\.auth\.updateUser\(\{ password \}\)/);
  assert.match(actions, /supabase\.auth\.signOut\(\{ scope: "local" \}\)/);
});
