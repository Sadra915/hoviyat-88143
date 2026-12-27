/**
 * groups.js
 * لایه داده گروه‌ها: ساخت گروه، عضویت/خروج، ارسال و دریافت پیام گروهی، مدیریت ادمین.
 * (نسخه Supabase — عملیات مرکب از طریق توابع RPC تعریف‌شده در supabase/schema.sql)
 */
import { supabase, auth, uniqueChannelName, waitForAuthReady } from "./supabase-init.js";
import { uploadPrivateMedia, hydrateMediaMessages } from "./media-storage.js";
import { assertActionAllowed } from "./restrictions.js";

/** نام فایل کاربر می‌تواند کاراکترهای ناامن برای مسیر Storage داشته باشد؛ پاک‌سازی می‌شود. */
function sanitizeFilename(name) {
  const cleaned = String(name || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.slice(-60) || "file";
}

const GROUP_SAFE_COLUMNS = "id,name,description,photo_url,owner_id,member_info,unread_counts,last_message,last_message_at,last_sender_id,created_at,permissions,rules,max_members,is_public,pinned_message_id,is_blocked,blocked_reason,blocked_at,username,is_forum,slow_mode_seconds,join_approval,content_protection,welcome_message,member_tags_enabled,admin_log_enabled,last_read,participants_hidden,pre_history_hidden,join_to_send,anti_spam_enabled,view_forum_as_messages,autotranslation_enabled,allowed_reactions,reactions_limit,paid_reactions_enabled,sticker_set,emoji_set,linked_channel_id,boosts_to_unblock_restrictions";

async function attachGroupDirectory(rows) {
  const list = rows || [];
  if (!list.length) return [];
  const { data, error } = await supabase.rpc("hoviyat_get_chat_member_directory", {
    p_chat_type: "group", p_chat_ids: list.map(row => row.id),
  });
  if (error) throw error;
  const byChat = new Map();
  for (const item of data || []) {
    const key = String(item.chat_id);
    const bucket = byChat.get(key) || [];
    bucket.push(item);
    byChat.set(key, bucket);
  }
  return list.map(row => {
    const directory = byChat.get(String(row.id)) || [];
    return {
      ...row,
      members: directory.filter(item => item.user_id).map(item => item.user_id),
      admins: directory.filter(item => item.user_id && (item.is_admin || item.is_owner)).map(item => item.user_id),
      member_count: Number(directory[0]?.total_count || 0),
    };
  });
}

const DEFAULT_GROUP_PERMISSIONS = {
  send_messages: true, forward: true, media: true, stickers_gifs: true,
  links: true, view_members: true, add_users: true,
};

function mapGroup(row) {
  return {
    id: row.id, kind: "group", type: "group", name: row.name, description: row.description || "",
    rules: row.rules || "", inviteCode: row.invite_code, maxMembers: row.max_members,
    isPublic: !!row.is_public, pinnedMessageId: row.pinned_message_id,
    photoURL: row.photo_url, permissions: { ...DEFAULT_GROUP_PERMISSIONS, ...(row.permissions || {}) },
    ownerId: row.owner_id, admins: row.admins || [], members: row.members || [], memberCount: Number(row.member_count ?? row.members?.length ?? 0),
    memberInfo: row.member_info || {}, unreadCounts: row.unread_counts || {},
    lastMessage: row.last_message, lastMessageAt: row.last_message_at,
    lastSenderId: row.last_sender_id, createdAt: row.created_at,
    isBlocked: !!row.is_blocked, blockedReason: row.blocked_reason || "", blockedAt: row.blocked_at,
  };
}

function mapMessage(row) {
  return {
    id: row.id, senderId: row.sender_id, senderName: row.sender_name, type: row.type,
    body: row.body, mediaURL: row.media_url, duration: row.duration, waveform: row.waveform || [],
    reactions: row.reactions || {}, createdAt: row.created_at, replyTo: row.reply_to || null,
  };
}

/** ساخت گروه جدید؛ سازنده به‌صورت خودکار ادمین و عضو می‌شود. برمی‌گرداند: groupId */
export async function createGroup(name, memberUsers, opts = {}) {
  await assertActionAllowed('create_group');
  const { data, error } = await supabase.rpc("create_group", {
    p_name: name.trim(), p_member_ids: memberUsers.map(u => u.uid),
  });
  if (error) throw error;
  if (opts.isPublic || opts.maxMembers) {
    const patch = {};
    if (opts.isPublic) patch.is_public = true;
    if (opts.maxMembers) patch.max_members = opts.maxMembers;
    await supabase.from("groups").update(patch).eq("id", data.id);
  }
  return data.id;
}

/** پیوستن به گروه با کد دعوت */
export async function joinGroupByCode(code) {
  const { data, error } = await supabase.rpc("join_group_by_code", { p_code: code.trim() });
  if (error) throw error;
  if (data?.status === "pending") return { pending: true, id: data.id, requestId: data.request_id };
  if (!data?.id || !["joined", "already_member"].includes(data.status)) {
    throw new Error("پاسخ عضویت گروه معتبر نیست.");
  }
  return getGroup(data.id);
}

/** جستجوی گروه‌های عمومی (قابل جستجو برای همه، حتی غیرعضو) */
export async function searchPublicGroups(term) {
  let q = supabase.from("groups").select(GROUP_SAFE_COLUMNS).eq("is_public", true).limit(20);
  if (term) q = q.ilike("name", `%${term}%`);
  const { data, error } = await q;
  if (error) throw error;
  return (await attachGroupDirectory(data || [])).map(mapGroup);
}

export function watchMyGroups(callback) {
  const me = auth.currentUser;
  let stopped = false;

  async function refetch() {
    const { data: membershipRows, error: membershipError } = await supabase.from("hoviyat_chat_memberships")
      .select("chat_id").eq("chat_type", "group").eq("user_id", me.uid).is("left_at", null).limit(300);
    if (membershipError) throw membershipError;
    const ids = [...new Set((membershipRows || []).map(row => row.chat_id))];
    const { data, error } = ids.length
      ? await supabase.from("groups").select(GROUP_SAFE_COLUMNS).in("id", ids).eq("is_blocked", false).order("last_message_at", { ascending: false })
      : { data: [], error: null };
    if (error) throw error;
    const enriched = await attachGroupDirectory(data || []);
    if (!stopped) callback(enriched.map(mapGroup));
  }

  refetch();
  const channel = supabase
    .channel(uniqueChannelName(`groups-list-${me.uid}`))
    .on("postgres_changes", { event: "*", schema: "public", table: "hoviyat_chat_metadata_events", filter: "chat_type=eq.group" }, refetch)
    .on("postgres_changes", { event: "*", schema: "public", table: "hoviyat_chat_memberships", filter: `user_id=eq.${me.uid}` }, refetch)
    .subscribe();

  return () => { stopped = true; supabase.removeChannel(channel); };
}

export function watchGroupMessages(groupId, callback) {
  let stopped = false;

  async function refetch() {
    const { data } = await supabase.from("group_messages")
      .select("*").eq("group_id", groupId).order("created_at", { ascending: true }).limit(300);
    if (!stopped) callback(await hydrateMediaMessages((data || []).map(mapMessage)));
  }

  refetch();
  const channel = supabase
    .channel(uniqueChannelName(`group-messages-${groupId}`))
    .on("postgres_changes", { event: "*", schema: "public", table: "group_messages", filter: `group_id=eq.${groupId}` }, refetch)
    .subscribe();

  return () => { stopped = true; supabase.removeChannel(channel); };
}

export async function sendGroupText(groupId, text, replyTo = null) {
  await assertActionAllowed('send_messages');
  const body = text.trim();
  if (!body) return;
  const { error } = await supabase.rpc("send_group_message", {
    p_group_id: groupId, p_type: "text", p_body: body, p_reply_to: replyTo,
  });
  if (error) throw error;
}

export async function sendGroupSticker(groupId, sticker, replyTo = null) {
  await assertActionAllowed('send_messages');
  const { error } = await supabase.rpc("send_group_message", {
    p_group_id: groupId, p_type: "sticker", p_body: sticker, p_reply_to: replyTo,
  });
  if (error) throw error;
}

export async function deleteGroupMessage(groupId, messageId) {
  const { error } = await supabase.from("group_messages").delete().eq("id", messageId).eq("group_id", groupId);
  if (error) throw error;
}

export async function sendGroupImage(groupId, file) {
  await assertActionAllowed('send_media');
  const uploaded = await uploadPrivateMedia("group-media", groupId, file, "image");
  const { error } = await supabase.rpc("send_group_message", { p_group_id: groupId, p_type: "image", p_media_url: uploaded.ref });
  if (error) throw error;
}

export async function sendGroupVideo(groupId, file) {
  await assertActionAllowed('send_media');
  const uploaded = await uploadPrivateMedia("group-media", groupId, file, "video");
  const { error } = await supabase.rpc("send_group_message", { p_group_id: groupId, p_type: "video", p_media_url: uploaded.ref });
  if (error) throw error;
  return uploaded;
}

export async function sendGroupVoice(groupId, blob, durationSec, waveform) {
  await assertActionAllowed('send_voice');
  const uploaded = await uploadPrivateMedia("group-media", groupId, new File([blob], `voice_${Date.now()}.webm`, { type: blob.type || "audio/webm" }), "voice");
  const { error } = await supabase.rpc("send_group_message", {
    p_group_id: groupId, p_type: "voice", p_media_url: uploaded.ref,
    p_duration: durationSec, p_waveform: waveform || [],
  });
  if (error) throw error;
}

export async function toggleGroupReaction(groupId, messageId, emoji) {
  await assertActionAllowed('react');
  await supabase.rpc("toggle_group_reaction", { p_group_id: groupId, p_message_id: messageId, p_emoji: emoji });
}

export async function markGroupRead(groupId) {
  await supabase.rpc("mark_group_read", { p_group_id: groupId });
}

export async function addGroupMember(groupId, user) {
  const { error } = await supabase.rpc("hoviyat_add_chat_members", {
    p_chat_type: "group", p_chat_id: groupId, p_user_ids: [user.uid],
  });
  if (error) throw error;
}

export async function removeGroupMember(groupId, uid) {
  const { error } = await supabase.rpc("hoviyat_remove_chat_member", {
    p_chat_type: "group", p_chat_id: groupId, p_user_id: uid,
  });
  if (error) throw error;
}

export async function leaveGroup(groupId) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("ابتدا وارد حساب شوید.");
  return removeGroupMember(groupId, uid);
}

export async function promoteGroupAdmin(groupId, uid) {
  const { error } = await supabase.rpc("hoviyat_set_chat_admin", {
    p_chat_type: "group", p_chat_id: groupId, p_user_id: uid,
    p_rights: {
      change_info: true, delete_messages: true, ban_users: true, invite_users: true,
      pin_messages: true, add_admins: true, manage_call: true, manage_topics: true,
      post_messages: true, edit_messages: true, post_stories: true, edit_stories: true,
      delete_stories: true, manage_direct_messages: true,
    },
    p_rank: "",
  });
  if (error) throw error;
}

export function isGroupAdmin(group) {
  return (group.admins || []).includes(auth.currentUser?.uid);
}

export async function getGroup(groupId) {
  const { data, error } = await supabase.from("groups").select(GROUP_SAFE_COLUMNS).eq("id", groupId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [enriched] = await attachGroupDirectory([data]);
  const { data: inviteCode, error: inviteError } = await supabase.rpc("hoviyat_get_group_invite_code", { p_group_id: groupId });
  if (inviteError && inviteError.code !== "42501") throw inviteError;
  return mapGroup({ ...enriched, invite_code: inviteCode || null });
}

/** ویرایش نام/توضیحات گروه — فقط ادمین‌ها اجازه دارند (توسط تریگر _groups_guard در دیتابیس چک می‌شود) */
export async function updateGroupInfo(groupId, { name, description, rules }) {
  const patch = {};
  if (name !== undefined) patch.name = name.trim();
  if (description !== undefined) patch.description = description.trim();
  if (rules !== undefined) patch.rules = rules.trim();
  const { error } = await supabase.from("groups").update(patch).eq("id", groupId);
  if (error) throw error;
}

export async function pinGroupMessage(groupId, messageId) {
  const { error } = await supabase.from("groups").update({ pinned_message_id: messageId }).eq("id", groupId);
  if (error) throw error;
}
export async function unpinGroupMessage(groupId) {
  const { error } = await supabase.from("groups").update({ pinned_message_id: null }).eq("id", groupId);
  if (error) throw error;
}

/** ساخت یه کد دعوت تازه (کد قبلی دیگه کار نمی‌کنه) */
export async function regenerateInviteCode(groupId) {
  const { data, error } = await supabase.rpc("hoviyat_regenerate_group_invite_code", { p_group_id: groupId });
  if (error) throw error;
  return data;
}

/** گزارش خودِ گروه (نه یه پیام خاص) به پنل ادمین */
export async function reportGroup(groupId, groupName, reason) {
  await waitForAuthReady();
  const { error } = await supabase.from("reports").insert({
    reporter_id: auth.currentUser?.uid,
    reason: reason || "بدون دلیل مشخص",
    target_type: "group",
    target_id: groupId,
    content_preview: groupName,
  });
  if (error) throw error;
}

/** گزارش یک پیام گروهی به پنل ادمین */
export async function reportGroupMessage(groupId, message, reason) {
  await waitForAuthReady();
  const { error } = await supabase.from("reports").insert({
    reporter_id: auth.currentUser?.uid,
    reason: reason || "بدون دلیل مشخص",
    target_type: "group_message",
    target_id: message.id,
    context_id: groupId,
    content_preview: (message.type === "text" ? message.body : `[${message.type}]`)?.slice(0, 200),
  });
  if (error) throw error;
}

/** آمار ساده‌ی گروه: تعداد پیام‌ها (برای نمایش در اطلاعات گروه) */
export async function getGroupMessageCount(groupId) {
  const { count } = await supabase.from("group_messages")
    .select("id", { count: "exact", head: true }).eq("group_id", groupId);
  return count || 0;
}

/** حذف کامل گروه (فقط سازنده/owner — چک واقعی در سیاست حذف دیتابیس است) */
export async function deleteGroup(groupId) {
  const { error } = await supabase.from("groups").delete().eq("id", groupId);
  if (error) throw error;
}

/** ذخیره‌ی تنظیمات دسترسی اعضا — فقط ادمین (چک واقعی در تریگر _groups_guard) */
export async function updateGroupPermissions(groupId, permissions) {
  const { error } = await supabase.from("groups").update({ permissions }).eq("id", groupId);
  if (error) throw error;
}

/** آپلود عکس پروفایل گروه و ذخیره‌ی مرجع امن Storage — فقط ادمین */
export async function updateGroupPhoto(groupId, file) {
  const path = `${groupId}/avatar_${Date.now()}_${sanitizeFilename(file.name)}`;
  const uploaded = await uploadPrivateMedia("group-media", groupId, file, "avatar");
  const { error } = await supabase.from("groups").update({ photo_url: uploaded.ref }).eq("id", groupId);
  if (error) throw error;
  return uploaded.ref;
}

/** فقط برای پنل ادمین: همه‌ی گروه‌ها (نه فقط گروه‌هایی که خودش عضو است) */
export async function adminListAllGroups() {
  const { data, error } = await supabase.from("groups").select(GROUP_SAFE_COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (error) throw error;
  return (await attachGroupDirectory(data || [])).map(mapGroup);
}

/** مسدود/آزاد کردن یک گروه — فقط ادمین (چک واقعی سمت سرور در تابع RPC است) */
export async function adminSetGroupBlocked(groupId, blocked, reason) {
  const { error } = await supabase.rpc("admin_set_group_blocked", { p_group_id: groupId, p_blocked: blocked, p_reason: reason || null });
  if (error) throw error;
}

export { mapGroup };
