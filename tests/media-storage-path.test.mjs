import assert from "node:assert/strict";
import { buildPrivateMediaObjectPath } from "../js/media-storage-path.mjs";

const scopeId = "11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const path = buildPrivateMediaObjectPath({
  scopeId,
  userId,
  fileName: "photo.webp",
  kind: "image",
  timestamp: 1798488000000,
  nonce: "probe-token-123"
});

const parts = path.split("/");
assert.equal(parts.length, 3, "Storage object must contain exactly three path segments");
assert.equal(parts[0], scopeId, "First segment must exactly match the conversation id");
assert.equal(parts[1], userId, "Second segment must be the full authenticated user UUID");
assert.match(parts[2], /^1798488000000_probe-token-123_image_photo\.webp$/);
assert.equal(parts[1].length, 36, "User UUID must never be truncated");

assert.throws(() => buildPrivateMediaObjectPath({
  scopeId: "../other-chat",
  userId,
  fileName: "x.png",
  timestamp: 1,
  nonce: "n"
}), /HOVIYAT_INVALID_MEDIA_SCOPE_ID/);

assert.throws(() => buildPrivateMediaObjectPath({
  scopeId,
  userId: "33333333-3333-4333-8333",
  fileName: "x.png",
  timestamp: 1,
  nonce: "n"
}), /HOVIYAT_INVALID_MEDIA_USER_ID/);

assert.throws(() => buildPrivateMediaObjectPath({
  scopeId,
  userId,
  fileName: "x.png",
  timestamp: 0,
  nonce: "n"
}), /HOVIYAT_INVALID_MEDIA_TIMESTAMP/);

console.log("Private media Storage path contract passed.");
