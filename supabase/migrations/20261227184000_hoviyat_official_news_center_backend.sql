create table if not exists public.hoviyat_news_posts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null check(char_length(trim(title)) between 3 and 160),
  summary text not null default '' check(char_length(summary)<=700),
  body_md text not null default '' check(char_length(body_md)<=30000),
  category text not null default 'announcement' check(category in ('announcement','feature','tutorial','release','security','maintenance','community')),
  app_version text,
  status text not null default 'draft' check(status in ('draft','scheduled','published','archived')),
  is_pinned boolean not null default false,
  is_featured boolean not null default false,
  source_name text,
  source_url text,
  source_published_at timestamptz,
  attribution text,
  rights_status text not null default 'original' check(rights_status in ('original','licensed','summary_only')),
  source_key text,
  published_at timestamptz,
  scheduled_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(source_url is null or source_url ~* '^https?://'),
  check(status<>'scheduled' or scheduled_at is not null),
  check(rights_status='original' or (source_url is not null and length(trim(coalesce(attribution,'')))>0))
);
create index if not exists hoviyat_news_posts_public_feed_idx
  on public.hoviyat_news_posts(status,published_at desc) where status='published';
create index if not exists hoviyat_news_posts_schedule_idx
  on public.hoviyat_news_posts(status,scheduled_at) where status='scheduled';
create index if not exists hoviyat_news_posts_search_idx
  on public.hoviyat_news_posts using gin(to_tsvector('simple',coalesce(title,'')||' '||coalesce(summary,'')||' '||coalesce(body_md,'')));
create unique index if not exists hoviyat_news_posts_source_key_uidx
  on public.hoviyat_news_posts(source_key) where source_key is not null;

create table if not exists public.hoviyat_news_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.hoviyat_news_posts(id) on delete cascade,
  storage_path text not null unique,
  media_type text not null check(media_type in ('image','video','document')),
  mime_type text,
  byte_size bigint check(byte_size is null or byte_size between 0 and 104857600),
  width integer,
  height integer,
  duration_seconds numeric,
  alt_text text not null default '',
  caption text not null default '',
  sort_order integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_news_media_post_idx on public.hoviyat_news_media(post_id,sort_order);

create table if not exists public.hoviyat_news_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  source_url text not null unique check(source_url ~* '^https?://'),
  source_type text not null check(source_type in ('blog','channel','website','documentation','release_notes')),
  topic text not null default '',
  official boolean not null default false,
  enabled boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.hoviyat_news_revisions (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.hoviyat_news_posts(id) on delete cascade,
  revision_number integer not null,
  snapshot jsonb not null,
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(post_id,revision_number)
);

create table if not exists public.hoviyat_news_events (
  id bigint generated always as identity primary key,
  post_id uuid not null,
  slug text not null,
  event_type text not null check(event_type in ('published','updated','archived')),
  title text not null,
  category text not null,
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_news_events_created_idx on public.hoviyat_news_events(created_at desc);

alter table public.hoviyat_news_posts enable row level security;
alter table public.hoviyat_news_media enable row level security;
alter table public.hoviyat_news_sources enable row level security;
alter table public.hoviyat_news_revisions enable row level security;
alter table public.hoviyat_news_events enable row level security;

revoke all on public.hoviyat_news_posts,public.hoviyat_news_media,public.hoviyat_news_sources,public.hoviyat_news_revisions,public.hoviyat_news_events from public,anon,authenticated;
grant select on public.hoviyat_news_posts,public.hoviyat_news_media,public.hoviyat_news_sources,public.hoviyat_news_events to anon,authenticated;

drop policy if exists hoviyat_news_posts_read on public.hoviyat_news_posts;
create policy hoviyat_news_posts_read on public.hoviyat_news_posts
for select to anon,authenticated
using((status='published' and published_at<=now()) or coalesce(public.is_admin(),false));

drop policy if exists hoviyat_news_media_read on public.hoviyat_news_media;
create policy hoviyat_news_media_read on public.hoviyat_news_media
for select to anon,authenticated
using(
  exists(select 1 from public.hoviyat_news_posts p where p.id=post_id and p.status='published' and p.published_at<=now())
  or coalesce(public.is_admin(),false)
);

drop policy if exists hoviyat_news_sources_read on public.hoviyat_news_sources;
create policy hoviyat_news_sources_read on public.hoviyat_news_sources
for select to anon,authenticated using(enabled or coalesce(public.is_admin(),false));

drop policy if exists hoviyat_news_events_read on public.hoviyat_news_events;
create policy hoviyat_news_events_read on public.hoviyat_news_events
for select to anon,authenticated
using(exists(select 1 from public.hoviyat_news_posts p where p.id=post_id and p.status='published' and p.published_at<=now())
  or coalesce(public.is_admin(),false));

insert into public.hoviyat_news_sources(name,source_url,source_type,topic,official,notes)
values
 ('Telegram Blog','https://telegram.org/blog','blog','Telegram product releases and feature explanations',true,'Research source only; do not republish protected content.'),
 ('Telegram News','https://t.me/telegram','channel','Official Telegram announcements and feature updates',true,'Use only public material with proper attribution and rights review.'),
 ('Telegram Tips','https://t.me/TelegramTips','channel','Official usage tips and feature education',true,'Use as a research reference; write original HOVIYAT explanations.'),
 ('WhatsApp Blog','https://blog.whatsapp.com/','blog','Messaging product updates and safety features',true,'Competitive research source.'),
 ('Signal Blog','https://signal.org/blog/','blog','Privacy, messaging and security updates',true,'Competitive research source.'),
 ('Discord Blog','https://discord.com/blog','blog','Community, moderation and messaging product updates',true,'Competitive research source.'),
 ('Element Blog','https://element.io/blog','blog','Matrix messaging, collaboration and security updates',true,'Competitive research source.')
on conflict(source_url) do update set
  name=excluded.name,source_type=excluded.source_type,topic=excluded.topic,official=excluded.official,notes=excluded.notes;

drop policy if exists hoviyat_news_media_storage_public_read on storage.objects;
create policy hoviyat_news_media_storage_public_read on storage.objects
for select to anon,authenticated using(bucket_id='hoviyat-news-media');
drop policy if exists hoviyat_news_media_storage_admin_insert on storage.objects;
create policy hoviyat_news_media_storage_admin_insert on storage.objects
for insert to authenticated with check(bucket_id='hoviyat-news-media' and coalesce(public.is_admin(),false));
drop policy if exists hoviyat_news_media_storage_admin_update on storage.objects;
create policy hoviyat_news_media_storage_admin_update on storage.objects
for update to authenticated using(bucket_id='hoviyat-news-media' and coalesce(public.is_admin(),false))
with check(bucket_id='hoviyat-news-media' and coalesce(public.is_admin(),false));
drop policy if exists hoviyat_news_media_storage_admin_delete on storage.objects;
create policy hoviyat_news_media_storage_admin_delete on storage.objects
for delete to authenticated using(bucket_id='hoviyat-news-media' and coalesce(public.is_admin(),false));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('hoviyat-news-media','hoviyat-news-media',true,104857600,array['image/jpeg','image/png','image/webp','image/gif','video/mp4','application/pdf'])
on conflict(id) do update set public=true,file_size_limit=104857600,allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.hoviyat_get_news_feed(
  p_category text default null,
  p_search text default null,
  p_before timestamptz default null,
  p_limit integer default 20
) returns jsonb
language plpgsql
security definer
set search_path=''
stable
as $$
declare v_items jsonb; v_limit integer:=greatest(1,least(50,coalesce(p_limit,20)));
begin
  select coalesce(jsonb_agg(item order by published_at desc),'[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'id',p.id,'slug',p.slug,'title',p.title,'summary',p.summary,'body_md',p.body_md,
      'category',p.category,'app_version',p.app_version,'is_pinned',p.is_pinned,
      'is_featured',p.is_featured,'source_name',p.source_name,'source_url',p.source_url,
      'source_published_at',p.source_published_at,'attribution',p.attribution,
      'rights_status',p.rights_status,'published_at',p.published_at,
      'media',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'path',m.storage_path,'type',m.media_type,
        'mime_type',m.mime_type,'width',m.width,'height',m.height,'duration',m.duration_seconds,
        'alt',m.alt_text,'caption',m.caption) order by m.sort_order)
        from public.hoviyat_news_media m where m.post_id=p.id),'[]'::jsonb)
    ) item,p.published_at
    from public.hoviyat_news_posts p
    where p.status='published' and p.published_at<=now()
      and (p_category is null or p.category=p_category)
      and (p_before is null or p.published_at<p_before)
      and (nullif(trim(p_search),'') is null or
        to_tsvector('simple',coalesce(p.title,'')||' '||coalesce(p.summary,'')||' '||coalesce(p.body_md,''))
        @@ plainto_tsquery('simple',trim(p_search)))
    order by p.is_pinned desc,p.published_at desc
    limit v_limit
  ) q;
  return jsonb_build_object('items',v_items,'count',jsonb_array_length(v_items));
end;
$$;

create or replace function public.hoviyat_get_news_post(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path=''
stable
as $$
declare v_post public.hoviyat_news_posts; v_media jsonb;
begin
  select * into v_post from public.hoviyat_news_posts
  where slug=p_slug and status='published' and published_at<=now();
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'path',m.storage_path,'type',m.media_type,
    'mime_type',m.mime_type,'width',m.width,'height',m.height,'duration',m.duration_seconds,
    'alt',m.alt_text,'caption',m.caption) order by m.sort_order),'[]'::jsonb)
  into v_media from public.hoviyat_news_media m where m.post_id=v_post.id;
  return jsonb_build_object('id',v_post.id,'slug',v_post.slug,'title',v_post.title,'summary',v_post.summary,
    'body_md',v_post.body_md,'category',v_post.category,'app_version',v_post.app_version,
    'source_name',v_post.source_name,'source_url',v_post.source_url,'source_published_at',v_post.source_published_at,
    'attribution',v_post.attribution,'rights_status',v_post.rights_status,'published_at',v_post.published_at,'media',v_media);
end;
$$;

create or replace function public.hoviyat_admin_upsert_news_post(p_id uuid,p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_id uuid;
  v_slug text;
  v_title text;
  v_summary text;
  v_body text;
  v_category text;
  v_status text;
  v_rights text;
  v_source_url text;
  v_source_name text;
  v_attribution text;
  v_source_at timestamptz;
  v_scheduled_at timestamptz;
  v_published_at timestamptz;
  v_version text;
  v_source_key text;
  v_revision integer;
  v_snapshot jsonb;
begin
  if v_uid is null or not coalesce(public.is_admin(),false) then
    raise exception 'ADMIN_REQUIRED' using errcode='42501';
  end if;
  if jsonb_typeof(p_data)<>'object' then raise exception 'INVALID_NEWS_PAYLOAD' using errcode='22023'; end if;

  v_title:=trim(coalesce(p_data->>'title',''));
  v_summary:=coalesce(p_data->>'summary','');
  v_body:=coalesce(p_data->>'body_md','');
  v_category:=coalesce(p_data->>'category','announcement');
  v_status:=coalesce(p_data->>'status','draft');
  v_rights:=coalesce(p_data->>'rights_status','original');
  v_slug:=lower(trim(coalesce(p_data->>'slug','')));
  if v_slug='' then
    v_slug:='news-'||replace(gen_random_uuid()::text,'-','');
  end if;
  v_source_url:=nullif(trim(p_data->>'source_url'),'');
  v_source_name:=nullif(trim(p_data->>'source_name'),'');
  v_attribution:=nullif(trim(p_data->>'attribution'),'');
  v_source_at:=nullif(p_data->>'source_published_at','')::timestamptz;
  v_scheduled_at:=nullif(p_data->>'scheduled_at','')::timestamptz;
  v_published_at:=nullif(p_data->>'published_at','')::timestamptz;
  v_version:=nullif(trim(p_data->>'app_version'),'');
  if char_length(v_title)<3 or char_length(v_title)>160 or char_length(v_summary)>700 or char_length(v_body)>30000 then
    raise exception 'NEWS_CONTENT_LENGTH_INVALID' using errcode='22023';
  end if;
  if v_category not in ('announcement','feature','tutorial','release','security','maintenance','community') then raise exception 'NEWS_CATEGORY_INVALID'; end if;
  if v_status not in ('draft','scheduled','published','archived') then raise exception 'NEWS_STATUS_INVALID'; end if;
  if v_rights not in ('original','licensed','summary_only') then raise exception 'NEWS_RIGHTS_STATUS_INVALID'; end if;
  if v_source_url is not null and v_source_url !~* '^https?://' then raise exception 'NEWS_SOURCE_URL_INVALID'; end if;
  if v_rights<>'original' and (v_source_url is null or v_attribution is null) then
    raise exception 'NEWS_ATTRIBUTION_REQUIRED' using errcode='22023';
  end if;
  if v_status='scheduled' and (v_scheduled_at is null or v_scheduled_at<=now()) then
    raise exception 'NEWS_SCHEDULE_TIME_INVALID' using errcode='22023';
  end if;
  v_source_key:=case when v_source_url is not null then lower(v_source_url)||'|'||coalesce(v_source_at::text,'') else null end;

  if p_id is null then
    insert into public.hoviyat_news_posts(
      slug,title,summary,body_md,category,app_version,status,is_pinned,is_featured,source_name,
      source_url,source_published_at,attribution,rights_status,source_key,published_at,scheduled_at,created_by,updated_by
    ) values (
      v_slug,v_title,v_summary,v_body,v_category,v_version,v_status,
      coalesce((p_data->>'is_pinned')::boolean,false),coalesce((p_data->>'is_featured')::boolean,false),
      v_source_name,v_source_url,v_source_at,v_attribution,v_rights,v_source_key,
      case when v_status='published' then coalesce(v_published_at,now()) else null end,v_scheduled_at,v_uid,v_uid
    ) returning id into v_id;
  else
    v_id:=p_id;
    update public.hoviyat_news_posts set
      slug=v_slug,title=v_title,summary=v_summary,body_md=v_body,category=v_category,app_version=v_version,
      status=v_status,is_pinned=coalesce((p_data->>'is_pinned')::boolean,false),
      is_featured=coalesce((p_data->>'is_featured')::boolean,false),source_name=v_source_name,
      source_url=v_source_url,source_published_at=v_source_at,attribution=v_attribution,rights_status=v_rights,
      source_key=v_source_key,published_at=case when v_status='published' then coalesce(v_published_at,published_at,now()) else published_at end,
      scheduled_at=v_scheduled_at,updated_by=v_uid,updated_at=now()
    where id=v_id;
    if not found then raise exception 'NEWS_POST_NOT_FOUND'; end if;
  end if;

  select coalesce(max(revision_number),0)+1 into v_revision from public.hoviyat_news_revisions where post_id=v_id;
  select to_jsonb(p) into v_snapshot from public.hoviyat_news_posts p where id=v_id;
  insert into public.hoviyat_news_revisions(post_id,revision_number,snapshot,changed_by)
  values(v_id,v_revision,v_snapshot,v_uid);
  return jsonb_build_object('ok',true,'id',v_id,'slug',v_slug,'status',v_status,'revision',v_revision);
end;
$$;

create or replace function public.hoviyat_admin_list_news_posts(p_status text default null,p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare v_uid uuid:=(select auth.uid()); v_items jsonb;
begin
  if v_uid is null or not coalesce(public.is_admin(),false) then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.updated_at desc),'[]'::jsonb) into v_items
  from (
    select id,slug,title,summary,category,status,is_pinned,is_featured,source_name,source_url,
      attribution,rights_status,published_at,scheduled_at,created_at,updated_at,updated_by
    from public.hoviyat_news_posts
    where p_status is null or status=p_status
    order by updated_at desc limit greatest(1,least(200,coalesce(p_limit,100)))
  ) q;
  return jsonb_build_object('items',v_items,'count',jsonb_array_length(v_items));
end;
$$;

create or replace function public.hoviyat_publish_scheduled_news()
returns integer
language plpgsql
security definer
set search_path=''
as $$
declare v_post public.hoviyat_news_posts; v_count integer:=0;
begin
  for v_post in
    select * from public.hoviyat_news_posts
    where status='scheduled' and scheduled_at<=now()
    order by scheduled_at,id for update skip locked limit 100
  loop
    update public.hoviyat_news_posts
      set status='published',published_at=coalesce(scheduled_at,now()),updated_at=now()
      where id=v_post.id;
    insert into public.hoviyat_news_events(post_id,slug,event_type,title,category,published_at)
    values(v_post.id,v_post.slug,'published',v_post.title,v_post.category,coalesce(v_post.scheduled_at,now()));
    v_count:=v_count+1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.hoviyat_get_news_feed(text,text,timestamptz,integer) from public;
revoke all on function public.hoviyat_get_news_post(text) from public;
revoke all on function public.hoviyat_admin_upsert_news_post(uuid,jsonb) from public,anon;
revoke all on function public.hoviyat_admin_list_news_posts(text,integer) from public,anon;
revoke all on function public.hoviyat_publish_scheduled_news() from public,anon,authenticated;
grant execute on function public.hoviyat_get_news_feed(text,text,timestamptz,integer) to anon,authenticated;
grant execute on function public.hoviyat_get_news_post(text) to anon,authenticated;
grant execute on function public.hoviyat_admin_upsert_news_post(uuid,jsonb) to authenticated;
grant execute on function public.hoviyat_admin_list_news_posts(text,integer) to authenticated;

do $$
declare v_job_id bigint;
begin
  for v_job_id in select jobid from cron.job where jobname='hoviyat-news-publisher' loop
    perform cron.unschedule(v_job_id);
  end loop;
  perform cron.schedule('hoviyat-news-publisher','* * * * *','select public.hoviyat_publish_scheduled_news();');
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_news_events') then
    alter publication supabase_realtime add table public.hoviyat_news_events;
  end if;
end
$$;
