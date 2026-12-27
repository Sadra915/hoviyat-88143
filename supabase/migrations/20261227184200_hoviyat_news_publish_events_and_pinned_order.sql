do $$
declare
  v_definition text;
  v_anchor text;
  v_replacement text;
begin
  v_definition:=pg_get_functiondef('public.hoviyat_admin_upsert_news_post(uuid,jsonb)'::regprocedure);
  if position('v_was_new boolean' in v_definition)=0 then
    v_definition:=replace(v_definition,'  v_snapshot jsonb;','  v_snapshot jsonb;'||chr(10)||'  v_was_new boolean:=p_id is null;');
  end if;
  v_anchor:='  return jsonb_build_object(''ok'',true,''id'',v_id,''slug'',v_slug,''status'',v_status,''revision'',v_revision);';
  if position(v_anchor in v_definition)=0 then raise exception 'NEWS_EVENT_EMIT_ANCHOR_MISSING'; end if;
  v_replacement:=
    '  if v_status=''published'' then'||chr(10)||
    '    insert into public.hoviyat_news_events(post_id,slug,event_type,title,category,published_at)'||chr(10)||
    '    values(v_id,v_slug,case when v_was_new then ''published'' else ''updated'' end,v_title,v_category,coalesce(v_published_at,now()));'||chr(10)||
    '  elsif v_status=''archived'' then'||chr(10)||
    '    insert into public.hoviyat_news_events(post_id,slug,event_type,title,category,published_at)'||chr(10)||
    '    values(v_id,v_slug,''archived'',v_title,v_category,now());'||chr(10)||
    '  end if;'||chr(10)||v_anchor;
  v_definition:=replace(v_definition,v_anchor,v_replacement);
  execute v_definition;

  v_definition:=pg_get_functiondef('public.hoviyat_get_news_feed(text,text,timestamptz,integer)'::regprocedure);
  if position('jsonb_agg(item order by is_pinned desc,published_at desc)' in v_definition)=0 then
    v_definition:=replace(v_definition,
      'jsonb_agg(item order by published_at desc)',
      'jsonb_agg(item order by is_pinned desc,published_at desc)'
    );
    v_definition:=replace(v_definition,'    ) item,p.published_at','    ) item,p.published_at,p.is_pinned');
    execute v_definition;
  end if;
end
$$;
