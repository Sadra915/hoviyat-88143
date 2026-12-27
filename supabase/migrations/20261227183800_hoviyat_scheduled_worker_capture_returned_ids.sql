create or replace function public.process_hoviyat_scheduled_messages(p_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path=''
as $$
declare
  v_job public.hoviyat_scheduled_messages;
  v_uid uuid;
  v_sent_id uuid;
  v_processed integer:=0;
  v_original_uid text:=current_setting('request.jwt.claim.sub',true);
  v_original_role text:=current_setting('request.jwt.claim.role',true);
  v_original_claims text:=current_setting('request.jwt.claims',true);
begin
  for v_job in
    select * from public.hoviyat_scheduled_messages
    where status='queued' and scheduled_for<=clock_timestamp()
      and (p_ids is null or id=any(p_ids))
    order by scheduled_for,id
    for update skip locked
    limit 100
  loop
    begin
      update public.hoviyat_scheduled_messages
        set status='processing',attempts=attempts+1,updated_at=clock_timestamp()
      where id=v_job.id;

      v_uid:=v_job.user_id;
      v_sent_id:=null;
      perform set_config('request.jwt.claim.sub',v_uid::text,true);
      perform set_config('request.jwt.claim.role','authenticated',true);
      perform set_config('request.jwt.claims',jsonb_build_object(
        'sub',v_uid,'role','authenticated','aud','authenticated'
      )::text,true);

      if v_job.scope_type='private' then
        select (public.send_chat_message(
          v_job.scope_id,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to
        )).id into v_sent_id;
      elsif v_job.scope_type='group' then
        select (public.send_group_message(
          v_job.scope_id::uuid,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to
        )).id into v_sent_id;
      elsif v_job.scope_type='channel' then
        if not exists(
          select 1 from public.channels c where c.id=v_job.scope_id::uuid and c.scheduled_posts_enabled
        ) then raise exception 'SCHEDULED_POSTS_DISABLED'; end if;
        select (public.post_channel_message(v_job.scope_id::uuid,'text',v_job.body,null)).id into v_sent_id;
      else
        raise exception 'SCHEDULED_SCOPE_INVALID';
      end if;

      if v_sent_id is null then raise exception 'SCHEDULED_SEND_RETURNED_NO_ID'; end if;
      update public.hoviyat_scheduled_messages
        set status='sent',sent_message_id=v_sent_id,error=null,updated_at=clock_timestamp()
      where id=v_job.id;
    exception when others then
      update public.hoviyat_scheduled_messages
        set status='failed',error=left(SQLERRM,500),updated_at=clock_timestamp()
      where id=v_job.id;
    end;
    v_processed:=v_processed+1;
  end loop;

  perform set_config('request.jwt.claim.sub',coalesce(v_original_uid,''),true);
  perform set_config('request.jwt.claim.role',coalesce(v_original_role,''),true);
  perform set_config('request.jwt.claims',coalesce(v_original_claims,''),true);
  return v_processed;
end;
$$;
revoke all on function public.process_hoviyat_scheduled_messages(uuid[]) from public,anon,authenticated;
