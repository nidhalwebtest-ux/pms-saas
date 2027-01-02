import { test } from "node:test";
import assert from "node:assert/strict";
import { STAMP_MAX_BYTES, stampMimeType } from "./company-stamp-type";

test("stamp images are recognised by content", () => {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  assert.equal(stampMimeType(Uint8Array.from([...png, 1])), "image/png");
  assert.equal(stampMimeType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(stampMimeType(Buffer.from("RIFF1234WEBPVP8 ")), "image/webp");
  assert.equal(stampMimeType(Buffer.from("<svg onload=alert(1)>")), null);
  assert.equal(stampMimeType(new Uint8Array()), null);
  const big = new Uint8Array(STAMP_MAX_BYTES + 1); big.set(png);
  assert.equal(stampMimeType(big), null);
});
