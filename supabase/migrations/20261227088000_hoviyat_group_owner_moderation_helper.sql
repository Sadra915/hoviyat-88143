-- Ensure the legacy moderation RPC recognizes the canonical owner field.
create or replace function public._is_group_manager(p_group_id uuid,p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select exists (
    select 1
    from public.groups g
    where g.id=p_group_id
      and (p_uid=g.owner_id or p_uid=any(coalesce(g.admins,'{}'::uuid[])))
  );
$$;
