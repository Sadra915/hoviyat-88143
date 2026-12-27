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
  v_started_at timestamptz;
  v_processed integer:=0;
  v_original_uid text:=current_setting('request.jwt.claim.sub',true);
  v_original_role text:=current_setting('request.jwt.claim.role',true);
  v_original_claims text:=current_setting('request.jwt.claims',true);
begin
  for v_job in
    select * from public.hoviyat_scheduled_messages
    where status='pending' and scheduled_at<=clock_timestamp()
      and (p_ids is null or id=any(p_ids))
    order by scheduled_at,id
    for update skip locked
    limit 100
  loop
    begin
      v_uid:=v_job.sender_id;
      v_started_at:=clock_timestamp();
      v_sent_id:=null;
      perform set_config('request.jwt.claim.sub',v_uid::text,true);
      perform set_config('request.jwt.claim.role','authenticated',true);
      perform set_config('request.jwt.claims',jsonb_build_object(
        'sub',v_uid,'role','authenticated','aud','authenticated'
      )::text,true);

      if v_job.chat_type='channel' and not exists(
        select 1 from public.channels c where c.id=v_job.chat_id::uuid and c.scheduled_posts_enabled
      ) then
        raise exception 'SCHEDULED_POSTS_DISABLED';
      end if;

      if v_job.chat_type='chat' then
        perform public.send_chat_message(
          v_job.chat_id,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to
        );
        select m.id into v_sent_id
        from public.chat_messages m
        where m.chat_id=v_job.chat_id and m.sender_id=v_uid and m.created_at>=v_started_at
        order by m.created_at desc limit 1;
      elsif v_job.chat_type='group' then
        perform public.send_group_message(
          v_job.chat_id::uuid,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to
        );
        select m.id into v_sent_id
        from public.group_messages m
        where m.group_id=v_job.chat_id::uuid and m.sender_id=v_uid and m.created_at>=v_started_at
        order by m.created_at desc limit 1;
      else
        perform public.post_channel_message(v_job.chat_id::uuid,'text',v_job.body,null);
        select m.id into v_sent_id
        from public.channel_posts m
        where m.channel_id=v_job.chat_id::uuid and m.sender_id=v_uid and m.created_at>=v_started_at
        order by m.created_at desc limit 1;
      end if;

      if v_sent_id is null then raise exception 'SCHEDULED_SEND_ROW_NOT_FOUND'; end if;
      update public.hoviyat_scheduled_messages
        set status='sent',sent_message_id=v_sent_id,last_error=null,updated_at=clock_timestamp()
      where id=v_job.id;
    exception when others then
      update public.hoviyat_scheduled_messages
        set status='failed',last_error=left(SQLERRM,500),updated_at=clock_timestamp()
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
