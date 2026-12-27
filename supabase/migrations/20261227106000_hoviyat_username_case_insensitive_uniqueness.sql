create or replace function private.hoviyat_assert_unique_username(
  p_entity_type text,p_entity_id uuid,p_username text
) returns void
language plpgsql
security definer
set search_path=''
as $$
declare v_username text:=lower(trim(coalesce(p_username,'')));
begin
  if v_username='' then return; end if;
  if v_username !~ '^[a-z0-9_]{3,30}$' then raise exception 'USERNAME_INVALID' using errcode='22023'; end if;
  if v_username=any(array[
    'admin','administrator','support','help','hoviyat','hovi','settings',
    'security','notifications','premium','stars','gift','gifts','boost',
    'channel','group','groups','users','api','www','mail','root','system'
  ]) then raise exception 'USERNAME_RESERVED' using errcode='23505'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_username,0));

  if exists(select 1 from public.profiles p where lower(p.username)=v_username and p.id is distinct from p_entity_id) then
    raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505';
  end if;
  if p_entity_type<>'group' and exists(select 1 from public.groups g where lower(g.username)=v_username and g.id is distinct from p_entity_id) then
    raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505';
  end if;
  if p_entity_type<>'channel' and exists(select 1 from public.channels c where lower(c.username)=v_username and c.id is distinct from p_entity_id) then
    raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505';
  end if;
end;
$$;
revoke all on function private.hoviyat_assert_unique_username(text,uuid,text) from public,anon,authenticated;
