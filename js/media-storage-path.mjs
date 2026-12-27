const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeSinglePathSegment(value, label) {
  const segment = String(value ?? "");
  if (!segment || segment === "." || segment === ".." || !/^[a-zA-Z0-9_-]{1,128}$/.test(segment)) {
    throw new TypeError(`HOVIYAT_INVALID_MEDIA_${label.toUpperCase()}`);
  }
  return segment;
}

/**
 * Storage layouts are bucket-specific:
 *   conversation buckets: <conversation-id>/<full-auth-user-uuid>/<filename>
 *   story-media:          <full-auth-user-uuid>/<story-uuid>/<filename>
 * Keep identifiers in the exact folder positions enforced by Storage RLS.
 */
export function buildPrivateMediaObjectPath({
  scopeId,
  userId,
  fileName,
  kind = "media",
  layout = "conversation",
  timestamp = Date.now(),
  nonce = "upload"
}) {
  const uid = String(userId ?? "");
  if (!UUID_PATTERN.test(uid)) throw new TypeError("HOVIYAT_INVALID_MEDIA_USER_ID");

  let folderPrefix;
  if (layout === "story") {
    const parts = String(scopeId ?? "").split("/");
    if (parts.length !== 2 || parts[0] !== uid || !UUID_PATTERN.test(parts[1])) {
      throw new TypeError("HOVIYAT_INVALID_MEDIA_STORY_SCOPE");
    }
    folderPrefix = `${uid}/${parts[1]}`;
  } else if (layout === "conversation") {
    folderPrefix = safeSinglePathSegment(scopeId, "scope_id");
  } else {
    throw new TypeError("HOVIYAT_INVALID_MEDIA_LAYOUT");
  }

  const time = Number(timestamp);
  if (!Number.isSafeInteger(time) || time <= 0) throw new TypeError("HOVIYAT_INVALID_MEDIA_TIMESTAMP");

  const token = String(nonce ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 48);
  if (!token) throw new TypeError("HOVIYAT_INVALID_MEDIA_NONCE");

  const safeKind = String(kind ?? "media").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24) || "media";
  const safeFileName = String(fileName ?? "file")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/[\/]/g, "_")
    .slice(-80) || "file";

  const objectName = `${time}_${token}_${safeKind}_${safeFileName}`;
  return layout === "story"
    ? `${folderPrefix}/${objectName}`
    : `${folderPrefix}/${uid}/${objectName}`;
}
