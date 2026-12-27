-- Group read markers live on the existing groups rows, matching chats.last_read.
alter table public.groups
  add column if not exists last_read jsonb not null default '{}'::jsonb;

create or replace function public.mark_group_read(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = 'public', 'pg_catalog'
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode='28000';
  end if;

  update public.groups
  set unread_counts = jsonb_set(coalesce(unread_counts,'{}'::jsonb),array[v_uid::text],'0'::jsonb,true),
      last_read = jsonb_set(coalesce(last_read,'{}'::jsonb),array[v_uid::text],to_jsonb(now()),true)
  where id=p_group_id
    and v_uid=any(coalesce(members,'{}'::uuid[]));

  if not found then
    raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
  end if;
end;
$function$;
