import test from "node:test";
import assert from "node:assert/strict";
import { generatePassword, mustChangePassword, passwordProblem } from "./password";

test("password rules", () => {
  assert.equal(passwordProblem("Passw0rd!", "Passw0rd!"), null);
  for (const p of ["Pw0rd!", "passw0rd!", "Password!", "Passw0rdd", "", undefined, 12345678]) assert.equal(passwordProblem(p, p), "passwordWeak");
  assert.equal(passwordProblem("Passw0rd!", "Passw0rd?"), "passwordsMismatch");
  assert.equal(passwordProblem("Passw0rd!", undefined), "passwordsMismatch");
  const long = "Aa1!" + "x".repeat(70);
  assert.equal(passwordProblem(long, long), "passwordTooLong");
});

test("generated passwords always meet the rules and differ", () => {
  const seen = new Set(Array.from({ length: 500 }, () => generatePassword()));
  assert.equal(seen.size, 500);
  for (const p of seen) { assert.equal(p.length, 12); assert.equal(passwordProblem(p, p), null); }
});

test("must-change flag", () => {
  assert.equal(mustChangePassword(null), false);
  assert.equal(mustChangePassword({}), false);
  assert.equal(mustChangePassword({ app_metadata: { must_change_password: false } }), false);
  assert.equal(mustChangePassword({ app_metadata: { must_change_password: true } }), true);
});
