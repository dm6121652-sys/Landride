alter table public.bookings
  add column if not exists fare_amount numeric(10,2) check (fare_amount is null or fare_amount >= 0);

create or replace function public.snapshot_booking_fare()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_fare_per_seat numeric;
  v_solo_fare numeric;
begin
  select v.fare_per_seat, v.solo_fare
    into v_fare_per_seat, v_solo_fare
  from public.trips t
  join public.vehicles v on v.id = t.vehicle_id
  where t.id = new.trip_id
  for share of v;
  if not found then
    raise exception 'Shuttle fare could not be loaded' using errcode = 'P0002';
  end if;

  if new.sharing_ok then
    if v_fare_per_seat is null then
      raise exception 'This shuttle has no shared-ride fare. Ask the Landride admin to configure it.' using errcode = 'P0001';
    end if;
    new.fare_amount := v_fare_per_seat * new.seats;
  else
    if v_solo_fare is null then
      raise exception 'This shuttle has no private-ride fare. Ask the Landride admin to configure it.' using errcode = 'P0001';
    end if;
    new.fare_amount := v_solo_fare;
  end if;
  return new;
end;
$$;

drop trigger if exists snapshot_fare_for_new_booking on public.bookings;
create trigger snapshot_fare_for_new_booking
  before insert on public.bookings
  for each row execute function public.snapshot_booking_fare();

create table if not exists public.driver_earnings_ledger (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings(id) on delete restrict,
  driver_id uuid not null references auth.users(id) on delete restrict,
  amount numeric(10,2) not null check (amount >= 0),
  status text not null check (status in ('pending', 'available', 'refunded')),
  created_at timestamptz not null default now(),
  available_at timestamptz,
  refunded_at timestamptz
);

comment on table public.driver_earnings_ledger is
  'Driver ride-fare earnings, charged from the student wallet and payable after ride completion.';

create index if not exists driver_earnings_ledger_driver_created_idx
  on public.driver_earnings_ledger (driver_id, created_at desc);

alter table public.driver_earnings_ledger enable row level security;
revoke all on public.driver_earnings_ledger from public, anon, authenticated;
grant select on public.driver_earnings_ledger to authenticated;
grant all on public.driver_earnings_ledger to service_role;

drop policy if exists "Drivers and admins read driver earnings" on public.driver_earnings_ledger;
create policy "Drivers and admins read driver earnings" on public.driver_earnings_ledger
  for select to authenticated
  using (driver_id = auth.uid() or public.current_role() = 'admin');

create table if not exists public.driver_earnings_withdrawals (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  driver_id uuid not null references auth.users(id) on delete restrict,
  amount numeric(10,2) not null check (amount > 0),
  status text not null check (status in ('otp_required', 'processing', 'success', 'failed', 'reversed')),
  recipient_code text not null,
  transfer_code text,
  recipient_name text not null,
  bank_name text not null,
  account_last4 text not null check (account_last4 ~ '^[0-9]{4}$'),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists driver_earnings_withdrawals_driver_created_idx
  on public.driver_earnings_withdrawals (driver_id, created_at desc);

alter table public.driver_earnings_withdrawals enable row level security;
revoke all on public.driver_earnings_withdrawals from public, anon, authenticated;
grant select on public.driver_earnings_withdrawals to authenticated;
grant all on public.driver_earnings_withdrawals to service_role;

drop policy if exists "Drivers and admins read earnings withdrawals" on public.driver_earnings_withdrawals;
create policy "Drivers and admins read earnings withdrawals" on public.driver_earnings_withdrawals
  for select to authenticated
  using (driver_id = auth.uid() or public.current_role() = 'admin');

create or replace function public.collect_booking_driver_fare(
  p_booking_id uuid,
  p_driver_id uuid
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_student_id uuid;
  v_seats integer;
  v_sharing_ok boolean;
  v_booked_fare numeric;
  v_fare_per_seat numeric;
  v_solo_fare numeric;
  v_fare numeric;
  v_existing public.driver_earnings_ledger%rowtype;
begin
  select * into v_existing
  from public.driver_earnings_ledger
  where booking_id = p_booking_id
  for update;
  if found then
    if v_existing.status = 'refunded' then
      raise exception 'This ride fare was already refunded' using errcode = 'P0001';
    end if;
    return;
  end if;

  select b.student_id, b.seats, b.sharing_ok, b.fare_amount, v.fare_per_seat, v.solo_fare
    into v_student_id, v_seats, v_sharing_ok, v_booked_fare, v_fare_per_seat, v_solo_fare
  from public.bookings b
  join public.trips t on t.id = b.trip_id
  join public.vehicles v on v.id = t.vehicle_id and v.driver_id = p_driver_id
  where b.id = p_booking_id
  for share of v;
  if not found then
    raise exception 'Ride fare could not be calculated for this driver' using errcode = 'P0002';
  end if;

  if v_booked_fare is not null then
    v_fare := v_booked_fare;
  elsif v_sharing_ok then
    if v_fare_per_seat is null then
      raise exception 'Ask the Landride admin to set this shuttle''s fare per seat before accepting rides' using errcode = 'P0001';
    end if;
    v_fare := v_fare_per_seat * v_seats;
  else
    if v_solo_fare is null then
      raise exception 'Ask the Landride admin to set this shuttle''s private-ride fare before accepting rides' using errcode = 'P0001';
    end if;
    v_fare := v_solo_fare;
  end if;
  if v_booked_fare is null then
    update public.bookings set fare_amount = v_fare where id = p_booking_id;
  end if;

  if v_fare > 0 then
    update public.wallets
    set balance = balance - v_fare, updated_at = now()
    where student_id = v_student_id and balance >= v_fare;
    if not found then
      raise exception 'The student wallet needs enough for the trip fare and the ₦50 service fee' using errcode = 'P0001';
    end if;

    insert into public.wallet_transactions
      (student_id, amount, type, description, reference)
    values
      (v_student_id, v_fare, 'debit', 'Shuttle ride fare', 'wallet-ride-fare:' || p_booking_id::text);
  end if;

  insert into public.driver_earnings_ledger
    (booking_id, driver_id, amount, status)
  values
    (p_booking_id, p_driver_id, v_fare, 'pending');
end;
$$;
revoke all on function public.collect_booking_driver_fare(uuid, uuid) from public, anon, authenticated;

create or replace function public.refund_booking_driver_fare(p_booking_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_earning public.driver_earnings_ledger%rowtype;
begin
  select * into v_earning
  from public.driver_earnings_ledger
  where booking_id = p_booking_id
  for update;
  if not found or v_earning.status = 'refunded' then
    return;
  end if;
  if v_earning.status = 'available' then
    raise exception 'Completed ride earnings cannot be refunded' using errcode = 'P0001';
  end if;

  update public.driver_earnings_ledger
  set status = 'refunded', refunded_at = now()
  where id = v_earning.id;

  if v_earning.amount > 0 then
    update public.wallets
    set balance = balance + v_earning.amount, updated_at = now()
    where student_id = (
      select b.student_id from public.bookings b where b.id = p_booking_id
    );
    if not found then
      raise exception 'Student wallet not found for ride-fare refund' using errcode = 'P0002';
    end if;

    insert into public.wallet_transactions
      (student_id, amount, type, description, reference)
    select b.student_id, v_earning.amount, 'credit', 'Refunded shuttle ride fare',
      'wallet-ride-fare-refund:' || p_booking_id::text
    from public.bookings b
    where b.id = p_booking_id;
  end if;
end;
$$;
revoke all on function public.refund_booking_driver_fare(uuid) from public, anon, authenticated;

create or replace function public.make_driver_earning_available(p_booking_id uuid)
returns void
language sql security definer set search_path = '' as $$
  update public.driver_earnings_ledger
  set status = 'available', available_at = now()
  where booking_id = p_booking_id and status = 'pending';
$$;
revoke all on function public.make_driver_earning_available(uuid) from public, anon, authenticated;

create or replace function public.driver_update_booking(
  p_booking_id uuid,
  p_next_status public.booking_status
) returns public.bookings
language plpgsql security definer set search_path = '' as $$
declare
  v_driver uuid := auth.uid();
  v_booking public.bookings%rowtype;
  v_allowed boolean := false;
begin
  if v_driver is null or public.current_role() <> 'driver' then
    raise exception 'Only signed-in drivers can update assigned rides' using errcode = '42501';
  end if;

  select b.* into v_booking
  from public.bookings b
  join public.trips t on t.id = b.trip_id
  join public.vehicles v on v.id = t.vehicle_id and v.driver_id = v_driver
  where b.id = p_booking_id
  for update of b;
  if not found then
    raise exception 'Ride not found for this driver' using errcode = 'P0002';
  end if;

  v_allowed := (v_booking.status = 'pending' and p_next_status in ('confirmed', 'cancelled'))
    or (v_booking.status = 'confirmed' and p_next_status in ('picked_up', 'cancelled', 'no_show'))
    or (v_booking.status = 'picked_up' and p_next_status = 'completed');
  if not v_allowed then
    raise exception 'This ride cannot move from % to %', v_booking.status, p_next_status using errcode = '22023';
  end if;

  if v_booking.status = 'pending' and p_next_status = 'confirmed' then
    perform public.collect_booking_service_fee(v_booking.id, v_booking.student_id);
    perform public.collect_booking_driver_fare(v_booking.id, v_driver);
  elsif v_booking.status = 'confirmed' and p_next_status = 'cancelled' then
    perform public.refund_booking_service_fee(v_booking.id);
    perform public.refund_booking_driver_fare(v_booking.id);
  elsif v_booking.status = 'confirmed' and p_next_status = 'no_show' then
    perform public.refund_booking_driver_fare(v_booking.id);
  elsif v_booking.status = 'picked_up' and p_next_status = 'completed' then
    perform public.make_driver_earning_available(v_booking.id);
  end if;

  update public.bookings set status = p_next_status
  where id = p_booking_id
  returning * into v_booking;
  return v_booking;
end;
$$;
revoke all on function public.driver_update_booking(uuid, public.booking_status) from public;
grant execute on function public.driver_update_booking(uuid, public.booking_status) to authenticated;

create or replace function public.cancel_booking(p_booking_id uuid)
returns public.bookings
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings%rowtype;
begin
  if auth.uid() is null or public.current_role() <> 'student' then
    raise exception 'Only signed-in students can cancel their rides' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings
    where id = p_booking_id and student_id = auth.uid() for update;
  if not found then
    raise exception 'Ride not found' using errcode = 'P0002';
  end if;
  if v_booking.status not in ('pending', 'confirmed') then
    raise exception 'This ride can no longer be cancelled' using errcode = 'P0001';
  end if;
  if v_booking.status = 'confirmed' then
    perform public.refund_booking_service_fee(v_booking.id);
    perform public.refund_booking_driver_fare(v_booking.id);
  end if;
  update public.bookings set status = 'cancelled'
  where id = p_booking_id returning * into v_booking;
  return v_booking;
end;
$$;
revoke all on function public.cancel_booking(uuid) from public;
grant execute on function public.cancel_booking(uuid) to authenticated;

create or replace function public.driver_earnings_summary()
returns table (
  total_earned numeric,
  pending numeric,
  refunded numeric,
  withdrawn numeric,
  reserved numeric,
  available numeric
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() <> 'driver' then
    raise exception 'Only signed-in drivers can view their earnings' using errcode = '42501';
  end if;

  return query
  with earnings as (
    select
      coalesce(sum(amount) filter (where status = 'available'), 0)::numeric as earned,
      coalesce(sum(amount) filter (where status = 'pending'), 0)::numeric as pending_amount,
      coalesce(sum(amount) filter (where status = 'refunded'), 0)::numeric as refunds
    from public.driver_earnings_ledger
    where driver_id = auth.uid()
  ),
  payout_totals as (
    select
      coalesce(sum(amount) filter (where status = 'success'), 0)::numeric as paid,
      coalesce(sum(amount) filter (where status in ('otp_required', 'processing')), 0)::numeric as held
    from public.driver_earnings_withdrawals
    where driver_id = auth.uid()
  )
  select earnings.earned, earnings.pending_amount, earnings.refunds,
    payout_totals.paid, payout_totals.held,
    earnings.earned - payout_totals.paid - payout_totals.held
  from earnings cross join payout_totals;
end;
$$;
revoke all on function public.driver_earnings_summary() from public;
grant execute on function public.driver_earnings_summary() to authenticated;

create or replace function public.driver_earnings_history(p_limit integer default 50)
returns table (
  booking_id uuid,
  amount numeric,
  status text,
  created_at timestamptz,
  available_at timestamptz,
  refunded_at timestamptz,
  pickup_name text,
  dropoff_name text,
  seats integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() <> 'driver' then
    raise exception 'Only signed-in drivers can view their earnings' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid earnings-history page size' using errcode = '22023';
  end if;

  return query
  select earning.booking_id, earning.amount, earning.status, earning.created_at,
    earning.available_at, earning.refunded_at,
    coalesce(pickup.name, 'Pickup removed'), coalesce(dropoff.name, 'Dropoff removed'),
    booking.seats
  from public.driver_earnings_ledger earning
  join public.bookings booking on booking.id = earning.booking_id
  left join public.stops pickup on pickup.id = booking.pickup_stop
  left join public.stops dropoff on dropoff.id = booking.dropoff_stop
  where earning.driver_id = auth.uid()
  order by earning.created_at desc, earning.booking_id
  limit p_limit;
end;
$$;
revoke all on function public.driver_earnings_history(integer) from public;
grant execute on function public.driver_earnings_history(integer) to authenticated;

create or replace function public.reserve_driver_earnings_withdrawal(
  p_reference text,
  p_amount numeric,
  p_requested_by uuid,
  p_recipient_code text,
  p_recipient_name text,
  p_bank_name text,
  p_account_last4 text
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_earned numeric;
  v_reserved numeric;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Only the withdrawal service can reserve driver earnings' using errcode = '42501';
  end if;
  if p_reference is null or p_amount is null or p_amount < 500
    or p_amount <> trunc(p_amount)
    or p_requested_by is null or p_recipient_code is null
    or p_recipient_name is null or p_bank_name is null
    or p_account_last4 !~ '^[0-9]{4}$'
    or not exists (
      select 1 from public.profiles
      where id = p_requested_by and role = 'driver'
    ) then
    raise exception 'Invalid driver withdrawal details' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('landride_driver_earnings'), hashtext(p_requested_by::text));

  select coalesce(sum(amount), 0) into v_earned
  from public.driver_earnings_ledger
  where driver_id = p_requested_by and status = 'available';
  select coalesce(sum(amount), 0) into v_reserved
  from public.driver_earnings_withdrawals
  where driver_id = p_requested_by and status in ('otp_required', 'processing', 'success');

  if p_amount > v_earned - v_reserved then
    raise exception 'Withdrawal exceeds your available driver earnings' using errcode = 'P0001';
  end if;

  insert into public.driver_earnings_withdrawals (
    reference, driver_id, amount, status, recipient_code,
    recipient_name, bank_name, account_last4
  ) values (
    p_reference, p_requested_by, p_amount, 'processing', p_recipient_code,
    p_recipient_name, p_bank_name, p_account_last4
  );
end;
$$;
revoke all on function public.reserve_driver_earnings_withdrawal(text, numeric, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.reserve_driver_earnings_withdrawal(text, numeric, uuid, text, text, text, text) to service_role;
