create function public.admin_driver_metrics()
returns table (registered_drivers bigint, shuttle_earnings numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() is distinct from 'admin'::public.user_role then
    raise exception 'Only admins can view driver metrics' using errcode = '42501';
  end if;

  return query
  select
    (select count(*)::bigint from public.profiles profile where profile.role = 'driver'),
    (
      select coalesce(sum(earnings.amount), 0)::numeric
      from public.driver_earnings_ledger earnings
      where earnings.status <> 'refunded'
    );
end;
$$;
revoke all on function public.admin_driver_metrics() from public, anon;
grant execute on function public.admin_driver_metrics() to authenticated;
