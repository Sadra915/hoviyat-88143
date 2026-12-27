create or replace function public.hoviyat_admin_attach_news_media(
  p_post_id uuid,p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_path text;
  v_type text;
  v_mime text;
  v_size bigint;
  v_alt text;
  v_caption text;
  v_order integer;
  v_id uuid;
begin
  if v_uid is null or not coalesce(public.is_admin(),false) then
    raise exception 'ADMIN_REQUIRED' using errcode='42501';
  end if;
  if jsonb_typeof(p_data)<>'object' then raise exception 'INVALID_NEWS_MEDIA_PAYLOAD' using errcode='22023'; end if;
  if not exists(select 1 from public.hoviyat_news_posts where id=p_post_id) then raise exception 'NEWS_POST_NOT_FOUND'; end if;
  v_path:=trim(coalesce(p_data->>'storage_path',''));
  v_type:=coalesce(p_data->>'media_type','');
  v_mime:=nullif(p_data->>'mime_type','');
  v_size:=nullif(p_data->>'byte_size','')::bigint;
  v_alt:=coalesce(p_data->>'alt_text','');
  v_caption:=coalesce(p_data->>'caption','');
  v_order:=coalesce(nullif(p_data->>'sort_order','')::integer,0);
  if v_path='' or v_path !~ ('^'||p_post_id::text||'/[A-Za-z0-9._-]{1,180}$') then
    raise exception 'NEWS_MEDIA_PATH_INVALID' using errcode='22023';
  end if;
  if v_type not in ('image','video','document') then raise exception 'NEWS_MEDIA_TYPE_INVALID' using errcode='22023'; end if;
  if v_size is not null and v_size not between 0 and 104857600 then raise exception 'NEWS_MEDIA_SIZE_INVALID' using errcode='22023'; end if;
  if char_length(v_alt)>300 or char_length(v_caption)>1000 then raise exception 'NEWS_MEDIA_TEXT_TOO_LONG' using errcode='22023'; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id='hoviyat-news-media' and o.name=v_path) then
    raise exception 'NEWS_MEDIA_FILE_NOT_FOUND_IN_STORAGE' using errcode='42501';
  end if;
  insert into public.hoviyat_news_media(
    post_id,storage_path,media_type,mime_type,byte_size,alt_text,caption,sort_order,created_by
  ) values(p_post_id,v_path,v_type,v_mime,v_size,v_alt,v_caption,v_order,v_uid)
  returning id into v_id;
  return jsonb_build_object('ok',true,'id',v_id,'post_id',p_post_id,'storage_path',v_path);
end;
$$;
revoke all on function public.hoviyat_admin_attach_news_media(uuid,jsonb) from public,anon;
grant execute on function public.hoviyat_admin_attach_news_media(uuid,jsonb) to authenticated;

insert into public.hoviyat_news_posts(
  slug,title,summary,body_md,category,status,is_pinned,is_featured,rights_status,published_at
)
values(
  'news-center-launch',
  'مرکز اخبار و قابلیت‌های هویت',
  'مرجع رسمی اطلاعیه‌ها، آموزش‌ها و معرفی قابلیت‌های پیام‌رسان هویت.',
  'به مرکز اخبار و قابلیت‌های هویت خوش آمدید.

در این بخش، اطلاعیه‌های رسمی، معرفی امکانات، راهنماهای استفاده، تغییرات نسخه و هشدارهای امنیتی هویت منتشر می‌شوند.

محتواهای این مرکز با نگارش مستقل هویت تهیه می‌شوند. هرگاه از یک منبع عمومی برای تحقیق استفاده شود، نام منبع و پیوند آن در همان مطلب درج خواهد شد.',
  'announcement','published',true,true,'original',now()
)
on conflict(slug) do nothing;

do $$
declare
  v_post public.hoviyat_news_posts;
begin
  select * into v_post from public.hoviyat_news_posts where slug='news-center-launch';
  if v_post.id is not null and not exists(select 1 from public.hoviyat_news_events where post_id=v_post.id and event_type='published') then
    insert into public.hoviyat_news_events(post_id,slug,event_type,title,category,published_at)
    values(v_post.id,v_post.slug,'published',v_post.title,v_post.category,v_post.published_at);
  end if;
end
$$;
