alter function public.send_group_message(uuid,text,text,text,numeric,jsonb,uuid)
  set search_path='';
alter function public.post_channel_message(uuid,text,text,text)
  set search_path='';
alter function public.toggle_group_reaction(uuid,uuid,text)
  set search_path='';
alter function public.submit_verification_request(text,uuid,text)
  set search_path='';
