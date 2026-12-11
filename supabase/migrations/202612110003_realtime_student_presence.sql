drop function if exists public.admin_student_metrics();
drop function if exists public.student_heartbeat();
drop table if exists public.student_presence;

drop policy if exists "Students and admins can read student presence" on realtime.messages;
drop policy if exists "Students can publish their own presence" on realtime.messages;

create policy "Students and admins can read student presence"
on realtime.messages
for select
to authenticated
using (
  extension = 'presence'
  and (
    (
      public.current_role() = 'admin'::public.user_role
      and realtime.topic() like 'student-presence:%'
    )
    or (
      public.current_role() = 'student'::public.user_role
      and realtime.topic() = 'student-presence:' || (select auth.uid())::text
    )
  )
);

create policy "Students can publish their own presence"
on realtime.messages
for insert
to authenticated
with check (
  extension = 'presence'
  and public.current_role() = 'student'::public.user_role
  and realtime.topic() = 'student-presence:' || (select auth.uid())::text
);

create function public.admin_student_metrics()
returns table (registered_students bigint, shuttle_fares_collected numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() is distinct from 'admin'::public.user_role then
    raise exception 'Only admins can view student metrics' using errcode = '42501';
  end if;

  return query
  select
    (
      select count(*)::bigint
      from public.profiles profile
      where profile.role = 'student'
    ),
    (
      select coalesce(sum(earnings.amount), 0)::numeric
      from public.driver_earnings_ledger earnings
      where earnings.status <> 'refunded'
    );
end;
$$;
revoke all on function public.admin_student_metrics() from public, anon;
grant execute on function public.admin_student_metrics() to authenticated;
