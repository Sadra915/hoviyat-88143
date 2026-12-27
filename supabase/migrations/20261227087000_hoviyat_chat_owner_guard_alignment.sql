-- Align legacy table guards with the canonical owner_id field.
-- This preserves all previous member/admin array restrictions while recognizing the owner.
create or replace function public._groups_guard()
returns trigger
language plpgsql
set search_path = public, auth, pg_catalog
as $$
begin
  if auth.uid()=old.owner_id or auth.uid()=any(old.admins) then
    return new;
  end if;

  if new.name is distinct from old.name
     or new.description is distinct from old.description
     or new.photo_url is distinct from old.photo_url
     or new.owner_id is distinct from old.owner_id
     or new.permissions is distinct from old.permissions then
    raise exception 'فقط ادمین گروه می‌تواند نام/توضیحات/عکس/مالک/دسترسی‌ها را تغییر دهد';
  end if;

  if new.admins is distinct from old.admins and new.admins<>array_remove(old.admins,auth.uid()) then
    raise exception 'عضو عادی فقط می‌تواند خودش را از فهرست ادمین‌ها خارج کند';
  end if;

  if new.members is distinct from old.members then
    if new.members=array_remove(old.members,auth.uid()) then
      return new;
    end if;
    if coalesce((old.permissions->>'add_users')::boolean,true)
       and old.members <@ new.members
       and array_length(new.members,1)=coalesce(array_length(old.members,1),0)+1 then
      return new;
    end if;
    raise exception 'شما اجازه‌ی این تغییر در فهرست اعضا را ندارید';
  end if;

  return new;
end;
$$;

create or replace function public._channels_guard()
returns trigger
language plpgsql
set search_path = public, auth, pg_catalog
as $$
begin
  if auth.uid()=old.owner_id or auth.uid()=any(old.admins) then
    return new;
  end if;

  if new.name is distinct from old.name
     or new.description is distinct from old.description
     or new.photo_url is distinct from old.photo_url
     or new.is_public is distinct from old.is_public
     or new.owner_id is distinct from old.owner_id
     or new.last_message is distinct from old.last_message then
    raise exception 'فقط ادمین کانال می‌تواند این فیلدها را تغییر دهد';
  end if;

  if new.subscribers is distinct from old.subscribers
     and new.subscribers<>array_remove(old.subscribers,auth.uid())
     and new.subscribers<>(old.subscribers||auth.uid()) then
    raise exception 'عضو فقط می‌تواند خودش را عضو/لغو عضو کند';
  end if;

  if new.admins is distinct from old.admins and new.admins<>array_remove(old.admins,auth.uid()) then
    raise exception 'عضو فقط می‌تواند خودش را از ادمین‌ها خارج کند';
  end if;

  return new;
end;
$$;
