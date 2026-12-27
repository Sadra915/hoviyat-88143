create or replace function public.admin_upsert_hoviyat_mini_app(
  p_id uuid,p_slug text,p_title text,p_description text,p_category text,
  p_launch_url text,p_origin text,p_icon_path text,p_banner_path text,
  p_capabilities text[],p_status text,p_version text,p_sort_order integer
)
returns uuid language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid();
  v_id uuid:=coalesce(p_id,gen_random_uuid());
  v_host text;
  v_origin_host text;
begin
  if not public.is_admin() then
    raise exception 'فقط مدیران هویت مجاز هستند' using errcode='42501';
  end if;
  if p_slug !~ '^[a-z0-9][a-z0-9_-]{1,39}$'
    or char_length(coalesce(p_title,'')) not between 2 and 80
    or char_length(coalesce(p_description,''))>1000
    or p_launch_url !~* '^https://[^[:space:]]+$'
    or p_origin !~* '^https://[^/[:space:]]+$'
    or p_status not in ('draft','published','suspended') then
    raise exception 'اطلاعات Mini App معتبر نیست' using errcode='22023';
  end if;

  v_host:=lower(split_part(split_part(p_launch_url,'://',2),'/',1));
  v_origin_host:=lower(split_part(split_part(p_origin,'://',2),'/',1));
  if v_host<>v_origin_host then
    raise exception 'Launch URL must match the registered exact origin' using errcode='22023';
  end if;
  if v_host in ('localhost','localhost.localdomain','0.0.0.0','metadata.google.internal')
     or v_host ~ '^(127\.|10\.|192\.168\.|169\.254\.)'
     or v_host ~ '^172\.(1[6-9]|2[0-9]|3[01])\.'
     or v_host like '%.local' or v_host like '%.internal'
     or v_host like '%telegram.org' or v_host like '%t.me'
     or v_host like '%telegram.me' or v_host like '%telegram.dog' then
    raise exception 'This host is not allowed for HOVIYAT Mini Apps' using errcode='22023';
  end if;

  if exists(
    select 1 from unnest(coalesce(p_capabilities,'{}'::text[])) c
    where c not in (
      'profile.read','economy.read','premium.request','stars.topup.request',
      'storage.read','storage.write','gift.send','notifications.send',
      'theme.apply','share','data.send'
    )
  ) then
    raise exception 'Unsupported Mini App capability' using errcode='22023';
  end if;

  insert into public.hoviyat_mini_apps(
    id,slug,title,description,category,launch_url,origin,icon_path,banner_path,
    capabilities,status,version,sort_order,created_by,updated_by
  )
  values(
    v_id,lower(p_slug),btrim(p_title),coalesce(p_description,''),coalesce(nullif(p_category,''),'general'),
    p_launch_url,p_origin,p_icon_path,p_banner_path,coalesce(p_capabilities,'{}'::text[]),
    p_status,coalesce(p_version,'1.0.0'),coalesce(p_sort_order,1000),v_uid,v_uid
  )
  on conflict(id) do update set
    slug=excluded.slug,title=excluded.title,description=excluded.description,category=excluded.category,
    launch_url=excluded.launch_url,origin=excluded.origin,icon_path=excluded.icon_path,
    banner_path=excluded.banner_path,capabilities=excluded.capabilities,status=excluded.status,
    version=excluded.version,sort_order=excluded.sort_order,updated_by=v_uid,updated_at=now();
  return v_id;
end;
$function$;
