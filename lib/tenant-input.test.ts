import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTenantInput } from "./tenant-input";

const ORG = "org-a";
const photo = (org: string) => `/api/id-documents/${org}/00000000-0000-0000-0000-000000000000.jpg`;
const data = (body: unknown, current?: Parameters<typeof parseTenantInput>[2]) => {
  const r = parseTenantInput(body, ORG, current);
  assert.ok(r.ok, JSON.stringify(r));
  return r.data;
};
const badField = (body: unknown) => {
  const r = parseTenantInput(body, ORG);
  return r.ok ? null : r.field;
};

test("ownership, system fields and relation writes are dropped", () => {
  assert.deepEqual(data({
    firstName: "Ali", id: "x", organizationId: "org-b", organization: { connect: { id: "org-b" } }, createdById: "u",
    mergedIntoId: "t", isActive: false, totalSpent: 999, nationalId: "9", reservations: { connect: { id: "other-company" } },
  }), { firstName: "Ali" });
});

test("only sent fields are updated; empty optional fields are cleared", () => {
  assert.deepEqual(data({ city: " ", email: null, lastName: " Said " }), { city: null, email: null, lastName: "Said" });
  assert.deepEqual(data({ idNumber: "123" }), { idNumber: "123", nationalId: "123" });
  assert.deepEqual(data({ idExpiryDate: "2030-01-02", dateOfBirth: "" }), { idExpiryDate: new Date("2030-01-02"), dateOfBirth: null });
});

test("bad values are refused, including Prisma operators in place of text", () => {
  assert.equal(badField({ firstName: " " }), "firstName");
  assert.equal(badField({ phone: null }), "phone");
  assert.equal(badField({ email: { set: "x" } }), "email");
  assert.equal(badField({ idExpiryDate: "nope" }), "idExpiryDate");
  assert.equal(badField({ tags: { push: "x" } }), "tags");
  assert.equal(badField(null), "body");
  assert.equal(badField([]), "body");
});

test("ID photos must belong to the same company, or be unchanged", () => {
  assert.equal(data({ idDocumentFront: photo(ORG) }).idDocumentFront, photo(ORG));
  assert.equal(badField({ idDocumentFront: photo("org-b") }), "idDocumentFront");
  const old = { idDocumentFront: "https://old/link.jpg", idDocumentBack: null };
  assert.equal(data({ idDocumentFront: old.idDocumentFront }, old).idDocumentFront, old.idDocumentFront);
});
