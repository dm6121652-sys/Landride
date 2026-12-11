create or replace function public.admin_student_metrics()
returns table (registered_students bigint, shuttle_fares_collected numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() is distinct from 'admin'::public.user_role then
    raise exception 'Only admins can view student metrics' using errcode = '42501';
  end if;

  return query
  select
    (select count(*)::bigint from public.profiles profile where profile.role = 'student'),
    (
      select coalesce(sum(earnings.amount), 0)::numeric
      from public.driver_earnings_ledger earnings
      where earnings.status <> 'refunded'
    );
end;
$$;
revoke all on function public.admin_student_metrics() from public, anon;
grant execute on function public.admin_student_metrics() to authenticated;
