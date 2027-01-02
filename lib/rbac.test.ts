import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MATRICES, atLeast, exceeds, normalizeMatrix, overridesFrom, resolvePermissions } from "./rbac";

const role = (key: string | null, permissions: unknown) => ({ key, permissions });

test("no exceptions: the role decides, exactly as before", () => {
  const plain = resolvePermissions("STAFF", role("STAFF", DEFAULT_MATRICES.STAFF));
  for (const empty of [null, undefined, {}, [], "x"]) {
    assert.deepEqual(resolvePermissions("STAFF", role("STAFF", DEFAULT_MATRICES.STAFF), empty).perms, plain.perms);
  }
});

test("a personal exception can give more or less than the role", () => {
  const { perms } = resolvePermissions("STAFF", role("STAFF", DEFAULT_MATRICES.STAFF), { vendors: "FULL", tenants: "NONE" });
  assert.equal(perms.vendors, "FULL");
  assert.equal(perms.tenants, "NONE");
  assert.equal(perms.reservations, "FULL"); // untouched
});

test("exceptions also apply to someone without an assigned role", () => {
  assert.equal(resolvePermissions("STAFF", null, { vendors: "FULL" }).perms.vendors, "FULL");
});

test("unknown entries and levels are ignored", () => {
  const base = normalizeMatrix(DEFAULT_MATRICES.STAFF);
  assert.deepEqual(overridesFrom(base, { nonsense: "FULL", vendors: "ROOT", tenants: 5, __proto__: "FULL" }), {});
});

test("only real differences are stored", () => {
  const base = normalizeMatrix(DEFAULT_MATRICES.STAFF);
  assert.deepEqual(overridesFrom(base, { ...base, units: "EDIT" }), { units: "EDIT" });
});

test("exceptions never turn someone into the owner", () => {
  assert.equal(resolvePermissions("STAFF", role("STAFF", DEFAULT_MATRICES.STAFF), DEFAULT_MATRICES.OWNER).isOwner, false);
});

test("exceeds: nobody can hand out more than they have", () => {
  const staff = normalizeMatrix(DEFAULT_MATRICES.STAFF);
  assert.equal(exceeds(staff, staff), false);
  assert.equal(exceeds(staff, normalizeMatrix(DEFAULT_MATRICES.MANAGER)), false);
  assert.equal(exceeds({ ...staff, team: "VIEW" }, staff), true);
  assert.ok(atLeast(staff, "tenants", "FULL"));
});
