/**
 * channels.js
 * لایه داده کانال‌ها: ساخت کانال، عضویت/لغو عضویت، پست‌گذاری (فقط ادمین)، جستجوی کانال عمومی.
 * (نسخه Supabase)
 */
import { supabase, auth, uniqueChannelName } from "./supabase-init.js";
import { uploadPrivateMedia, hydrateMediaMessages } from "./media-storage.js";
import { assertActionAllowed } from "./restrictions.js";

/** نام فایل کاربر می‌تواند کاراکترهای ناامن برای مسیر Storage داشته باشد؛ پاک‌سازی می‌شود. */
function sanitizeFilename(name) {
  const cleaned = String(name || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.slice(-60) || "file";
}

const CHANNEL_SAFE_COLUMNS = "id,name,description,photo_url,owner_id,is_public,last_message,last_message_at,created_at,verified,username,comments_enabled,signatures_enabled,content_protection,slow_mode_seconds,welcome_message,scheduled_posts_enabled,participants_hidden,pre_history_hidden,join_to_send,join_approval,anti_spam_enabled,view_forum_as_messages,autotranslation_enabled,signatures_profiles_enabled,allowed_reactions,reactions_limit,paid_reactions_enabled,paid_messages_stars,paid_messages_enabled,sticker_set,emoji_set,discussion_group_id,linked_channel_id,boosts_to_unblock_restrictions";

async function attachChannelDirectory(rows) {
  const list = rows || [];
  if (!list.length) return [];
  const { data, error } = await supabase.rpc("hoviyat_get_chat_member_directory", {
    p_chat_type: "channel", p_chat_ids: list.map(row => row.id),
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
      subscribers: directory.filter(item => item.user_id).map(item => item.user_id),
      admins: directory.filter(item => item.user_id && (item.is_admin || item.is_owner)).map(item => item.user_id),
      subscriber_count: Number(directory[0]?.total_count || 0),
    };
  });
}

function mapChannel(row) {
  return {
    id: row.id, kind: "channel", type: "channel", name: row.name, description: row.description,
    photoURL: row.photo_url, ownerId: row.owner_id, admins: row.admins || [],
    subscribers: row.subscribers || [], subscriberCount: Number(row.subscriber_count ?? row.subscribers?.length ?? 0), isPublic: row.is_public, verified: !!row.verified,
    lastMessage: row.last_message, lastMessageAt: row.last_message_at, createdAt: row.created_at,
  };
}

function mapPost(row) {
  return {
    id: row.id, senderId: row.sender_id, type: row.type, body: row.body,
    mediaURL: row.media_url, reactions: row.reactions || {}, createdAt: row.created_at,
  };
}

export async function createChannel(name, description, isPublic) {
  await assertActionAllowed('create_channel');
  const me = auth.currentUser;
  const { data, error } = await supabase.from("channels").insert({
    name: name.trim(), description: (description || "").trim(),
    owner_id: me.uid, admins: [me.uid], subscribers: [me.uid], is_public: !!isPublic,
    last_message: "کانال ساخته شد 📢",
  }).select("id").single();
  if (error) throw error;
  return data.id;
}

export function watchMyChannels(callback) {
  const me = auth.currentUser;
  let stopped = false;

  async function refetch() {
    const { data: membershipRows, error: membershipError } = await supabase.from("hoviyat_chat_memberships")
      .select("chat_id").eq("chat_type", "channel").eq("user_id", me.uid).is("left_at", null).limit(300);
    if (membershipError) throw membershipError;
    const ids = [...new Set((membershipRows || []).map(row => row.chat_id))];
    const { data, error } = ids.length
      ? await supabase.from("channels").select(CHANNEL_SAFE_COLUMNS).in("id", ids).order("last_message_at", { ascending: false })
      : { data: [], error: null };
    if (error) throw error;
    const enriched = await attachChannelDirectory(data || []);
    if (!stopped) callback(enriched.map(mapChannel));
  }

  refetch();
  const channel = supabase
    .channel(uniqueChannelName(`channels-list-${me.uid}`))
    .on("postgres_changes", { event: "*", schema: "public", table: "hoviyat_chat_metadata_events", filter: "chat_type=eq.channel" }, refetch)
    .on("postgres_changes", { event: "*", schema: "public", table: "hoviyat_chat_memberships", filter: `user_id=eq.${me.uid}` }, refetch)
    .subscribe();

  return () => { stopped = true; supabase.removeChannel(channel); };
}

/** جستجوی کانال‌های عمومی بر اساس اسم (سمت کلاینت فیلتر می‌شود، برای اپ‌های بزرگ‌تر بعداً ایندکس جستجو لازم است) */
export async function searchPublicChannels(term) {
  const { data, error } = await supabase.from("channels").select(CHANNEL_SAFE_COLUMNS).eq("is_public", true).limit(100);
  if (error) throw error;
  const all = (await attachChannelDirectory(data || [])).map(mapChannel);
  const t = term.trim().toLowerCase();
  return t ? all.filter(c => c.name.toLowerCase().includes(t)) : all;
}

export function watchChannelPosts(channelId, callback) {
  let stopped = false;

  async function refetch() {
    const { data } = await supabase.from("channel_posts")
      .select("*").eq("channel_id", channelId).order("created_at", { ascending: true }).limit(300);
    if (!stopped) callback(await hydrateMediaMessages((data || []).map(mapPost)));
  }

  refetch();
  const channel = supabase
    .channel(uniqueChannelName(`channel-posts-${channelId}`))
    .on("postgres_changes", { event: "*", schema: "public", table: "channel_posts", filter: `channel_id=eq.${channelId}` }, refetch)
    .subscribe();

  return () => { stopped = true; supabase.removeChannel(channel); };
}

export async function postChannelText(channelId, text) {
  await assertActionAllowed('send_messages');
  const body = text.trim();
  if (!body) return;
  const { error } = await supabase.rpc("post_channel_message", { p_channel_id: channelId, p_type: "text", p_body: body });
  if (error) throw error;
}

export async function postChannelImage(channelId, file) {
  await assertActionAllowed('send_media');
  const uploaded = await uploadPrivateMedia("channel-media", channelId, file, "image");
  const { error } = await supabase.rpc("post_channel_message", { p_channel_id: channelId, p_type: "image", p_media_url: uploaded.ref });
  if (error) throw error;
}

export async function postChannelVideo(channelId, file) {
  await assertActionAllowed('send_media');
  const uploaded = await uploadPrivateMedia("channel-media", channelId, file, "video");
  const { error } = await supabase.rpc("post_channel_message", { p_channel_id: channelId, p_type: "video", p_media_url: uploaded.ref });
  if (error) throw error;
  return uploaded;
}

export async function subscribeChannel(channelId) {
  const { data, error } = await supabase.rpc("hoviyat_join_public_chat", {
    p_chat_type: "channel", p_chat_id: channelId,
  });
  if (error) throw error;
  return data;
}

export async function unsubscribeChannel(channelId) {
  const { error } = await supabase.rpc("unsubscribe_channel", { p_channel_id: channelId });
  if (error) throw error;
}

export async function promoteChannelAdmin(channelId, uid) {
  const { error } = await supabase.rpc("hoviyat_set_chat_admin", {
    p_chat_type: "channel", p_chat_id: channelId, p_user_id: uid,
    p_rights: {
      change_info: true, post_messages: true, edit_messages: true, delete_messages: true,
      ban_users: true, invite_users: true, pin_messages: true, add_admins: true,
      manage_call: true, manage_topics: true, post_stories: true, edit_stories: true,
      delete_stories: true, manage_direct_messages: true,
    },
    p_rank: "",
  });
  if (error) throw error;
}

export function isChannelAdmin(channel) {
  return (channel.admins || []).includes(auth.currentUser?.uid);
}

export async function getChannel(channelId) {
  const { data, error } = await supabase.from("channels").select(CHANNEL_SAFE_COLUMNS).eq("id", channelId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [enriched] = await attachChannelDirectory([data]);
  return mapChannel(enriched);
}

/** ویرایش نام/توضیحات کانال — فقط ادمین‌ها اجازه دارند (توسط تریگر _channels_guard چک می‌شود) */
export async function updateChannelInfo(channelId, { name, description }) {
  const patch = {};
  if (name !== undefined) patch.name = name.trim();
  if (description !== undefined) patch.description = description.trim();
  const { error } = await supabase.from("channels").update(patch).eq("id", channelId);
  if (error) throw error;
}

/** حذف کامل کانال (فقط سازنده/owner) */
export async function deleteChannel(channelId) {
  const { error } = await supabase.from("channels").delete().eq("id", channelId);
  if (error) throw error;
}

/** آپلود عکس پروفایل کانال — فقط ادمین (سیاست insert باکت channel-media همین الان هم فقط ادمین‌ها را مجاز می‌داند) */
export async function updateChannelPhoto(channelId, file) {
  const path = `${channelId}/avatar_${Date.now()}_${sanitizeFilename(file.name)}`;
  const uploaded = await uploadPrivateMedia("channel-media", channelId, file, "avatar");
  const { error } = await supabase.from("channels").update({ photo_url: uploaded.ref }).eq("id", channelId);
  if (error) throw error;
  return uploaded.ref;
}

/** گزارش یک پست کانال به پنل ادمین */
export async function reportChannelPost(channelId, post, reason) {
  const { error } = await supabase.from("reports").insert({
    reporter_id: auth.currentUser?.uid,
    reason: reason || "بدون دلیل مشخص",
    target_type: "channel_post",
    target_id: post.id,
    context_id: channelId,
    content_preview: (post.type === "text" ? post.body : `[${post.type}]`)?.slice(0, 200),
  });
  if (error) throw error;
}

/** درخواست تیک آبی برای یک کانال — فقط ادمین‌های همان کانال می‌توانند بفرستند */
export async function requestChannelVerification(channelId, message) {
  const { error } = await supabase.rpc("submit_verification_request", {
    p_target_type: "channel", p_target_id: channelId, p_message: message,
  });
  if (error) throw error;
}
