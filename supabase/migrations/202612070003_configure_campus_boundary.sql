do $$
begin
  update public.campus_settings
  set sw_lat = 8.118266,
      sw_lng = 5.073391,
      ne_lat = 8.126026,
      ne_lng = 5.09536,
      updated_at = now()
  where singleton = true;

  if not found then
    raise exception 'Campus settings row is missing; apply the initial schema migration first';
  end if;
end;
$$;
