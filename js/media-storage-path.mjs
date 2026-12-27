const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeSinglePathSegment(value, label) {
  const segment = String(value ?? "");
  if (!segment || segment === "." || segment === ".." || !/^[a-zA-Z0-9_-]{1,128}$/.test(segment)) {
    throw new TypeError(`HOVIYAT_INVALID_MEDIA_${label.toUpperCase()}`);
  }
  return segment;
}

/**
 * Storage policies and private.hoviyat_storage_media_owned require:
 *   <conversation-id>/<full-auth-user-uuid>/<filename>
 * Keep each component a single path segment; never shorten the UUID.
 */
export function buildPrivateMediaObjectPath({
  scopeId,
  userId,
  fileName,
  kind = "media",
  timestamp = Date.now(),
  nonce = "upload"
}) {
  const scope = safeSinglePathSegment(scopeId, "scope_id");
  const uid = String(userId ?? "");
  if (!UUID_PATTERN.test(uid)) throw new TypeError("HOVIYAT_INVALID_MEDIA_USER_ID");

  const time = Number(timestamp);
  if (!Number.isSafeInteger(time) || time <= 0) throw new TypeError("HOVIYAT_INVALID_MEDIA_TIMESTAMP");

  const token = String(nonce ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 48);
  if (!token) throw new TypeError("HOVIYAT_INVALID_MEDIA_NONCE");

  const safeKind = String(kind ?? "media").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24) || "media";
  const safeFileName = String(fileName ?? "file")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/[\/]/g, "_")
    .slice(-80) || "file";

  return `${scope}/${uid}/${time}_${token}_${safeKind}_${safeFileName}`;
}
