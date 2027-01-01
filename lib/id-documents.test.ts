import { test } from "node:test";
import assert from "node:assert/strict";
import { idDocumentLink, idDocumentPath, isAllowedIdDocument, ownIdDocumentPath } from "./id-documents";

const A = "63329649-3af9-4b8c-aefc-b71d4efca4ea";
const B = "335baf11-8100-41a1-8d2a-386ac0581dab";
const FILE = "4e652721-ab70-4c6f-a619-aa3e7252bc13.png";

test("a link round-trips to its own organization's path", () => {
  assert.equal(ownIdDocumentPath(idDocumentLink(A, FILE), A), `${A}/${FILE}`);
});

test("another organization's link is refused", () => {
  assert.equal(ownIdDocumentPath(idDocumentLink(B, FILE), A), null);
  assert.equal(isAllowedIdDocument(idDocumentLink(B, FILE), A), false);
});

test("malformed names and path tricks are refused", () => {
  for (const f of ["..", "x.png", `../${B}/${FILE}`, `${FILE}?x=1`, FILE.replace("png", "svg"), ""]) {
    assert.equal(idDocumentPath(A, f), null, f);
    assert.equal(ownIdDocumentPath(`/api/id-documents/${A}/${f}`, A), null, f);
  }
  assert.equal(idDocumentPath("../x", FILE), null);
});

test("outside URLs are refused, unchanged legacy values are kept", () => {
  const legacy = "https://x.supabase.co/storage/v1/object/public/pms-media/id-documents/1-a.png";
  assert.equal(isAllowedIdDocument("javascript:alert(1)", A), false);
  assert.equal(isAllowedIdDocument(legacy, A), false);
  assert.equal(isAllowedIdDocument(legacy, A, legacy), true);
  assert.equal(isAllowedIdDocument(null, A, legacy), true);
});
