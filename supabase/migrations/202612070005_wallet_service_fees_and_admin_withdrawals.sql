alter table public.service_fee_ledger
  add column if not exists refunded_at timestamptz;

comment on table public.service_fee_ledger is
  'Landride ₦50 ride service fee. Charged from the student wallet when a driver accepts.';

create table if not exists public.service_fee_withdrawals (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  amount numeric(10,2) not null check (amount > 0),
  status text not null check (status in ('otp_required', 'processing', 'success', 'failed', 'reversed')),
  requested_by uuid not null references auth.users(id),
  recipient_code text not null,
  transfer_code text,
  recipient_name text not null,
  bank_name text not null,
  account_last4 text not null check (account_last4 ~ '^[0-9]{4}$'),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists service_fee_withdrawals_created_idx
  on public.service_fee_withdrawals (created_at desc);

alter table public.service_fee_withdrawals enable row level security;
revoke all on public.service_fee_withdrawals from public, anon, authenticated;
grant select on public.service_fee_withdrawals to authenticated;
grant all on public.service_fee_withdrawals to service_role;

drop policy if exists "Admins read service fee withdrawals" on public.service_fee_withdrawals;
create policy "Admins read service fee withdrawals" on public.service_fee_withdrawals
  for select to authenticated using (public.current_role() = 'admin');

create or replace function public.collect_booking_service_fee(
  p_booking_id uuid,
  p_student_id uuid
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_balance numeric(12,2);
  v_existing public.service_fee_ledger%rowtype;
  v_reference text := 'wallet-service-fee:' || p_booking_id::text;
begin
  select * into v_existing
  from public.service_fee_ledger
  where booking_id = p_booking_id
  for update;
  if found then
    if v_existing.refunded_at is not null then
      raise exception 'This ride fee was already refunded' using errcode = 'P0001';
    end if;
    return;
  end if;

  select balance into v_balance
  from public.wallets
  where student_id = p_student_id
  for update;
  if not found or v_balance < 50 then
    raise exception 'Your wallet needs at least ₦50 for the service fee. Add funds, then ask the driver to accept again.' using errcode = 'P0001';
  end if;

  update public.wallets
  set balance = balance - 50, updated_at = now()
  where student_id = p_student_id;

  insert into public.wallet_transactions
    (student_id, amount, type, description, reference)
  values
    (p_student_id, 50, 'debit', 'Ride booking service fee', v_reference);

  insert into public.service_fee_ledger
    (booking_id, student_id, amount, provider, provider_reference)
  values
    (p_booking_id, p_student_id, 50, 'wallet', v_reference);
end;
$$;
revoke all on function public.collect_booking_service_fee(uuid, uuid) from public, anon, authenticated;

create or replace function public.refund_booking_service_fee(p_booking_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_fee public.service_fee_ledger%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('landride_service_fee_balance'));

  select * into v_fee
  from public.service_fee_ledger
  where booking_id = p_booking_id
  for update;
  if not found or v_fee.provider <> 'wallet' or v_fee.refunded_at is not null then
    return;
  end if;

  update public.service_fee_ledger
  set refunded_at = now()
  where id = v_fee.id;

  update public.wallets
  set balance = balance + v_fee.amount, updated_at = now()
  where student_id = v_fee.student_id;
  if not found then
    raise exception 'Student wallet not found for service-fee refund' using errcode = 'P0002';
  end if;

  insert into public.wallet_transactions
    (student_id, amount, type, description, reference)
  values
    (v_fee.student_id, v_fee.amount, 'credit', 'Refunded ride booking service fee',
      'wallet-service-fee-refund:' || p_booking_id::text);
end;
$$;
revoke all on function public.refund_booking_service_fee(uuid) from public, anon, authenticated;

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
  elsif v_booking.status = 'confirmed' and p_next_status = 'cancelled' then
    perform public.refund_booking_service_fee(v_booking.id);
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
  end if;
  update public.bookings set status = 'cancelled'
  where id = p_booking_id returning * into v_booking;
  return v_booking;
end;
$$;
revoke all on function public.cancel_booking(uuid) from public;
grant execute on function public.cancel_booking(uuid) to authenticated;

create or replace function public.admin_service_fee_summary()
returns table (
  gross_collected numeric,
  refunded numeric,
  withdrawn numeric,
  reserved numeric,
  available numeric
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() <> 'admin' then
    raise exception 'Only admins can view service-fee totals' using errcode = '42501';
  end if;

  return query
  with fee_totals as (
    select
      coalesce(sum(amount), 0)::numeric as gross,
      coalesce(sum(amount) filter (where refunded_at is not null), 0)::numeric as refunds
    from public.service_fee_ledger
  ),
  withdrawable_fees as (
    select coalesce(sum(fee.amount), 0)::numeric as amount
    from public.service_fee_ledger fee
    join public.bookings booking on booking.id = fee.booking_id
    where fee.refunded_at is null
      and booking.status in ('picked_up', 'completed', 'no_show')
  ),
  withdrawal_totals as (
    select
      coalesce(sum(amount) filter (where status = 'success'), 0)::numeric as paid,
      coalesce(sum(amount) filter (where status in ('otp_required', 'processing')), 0)::numeric as held
    from public.service_fee_withdrawals
  )
  select fee_totals.gross, fee_totals.refunds, withdrawal_totals.paid,
    withdrawal_totals.held,
    withdrawable_fees.amount - withdrawal_totals.paid - withdrawal_totals.held
  from fee_totals cross join withdrawable_fees cross join withdrawal_totals;
end;
$$;
revoke all on function public.admin_service_fee_summary() from public;
grant execute on function public.admin_service_fee_summary() to authenticated;

create or replace function public.admin_ride_history(
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  booking_id uuid,
  student_name text,
  matric_number text,
  pickup_name text,
  dropoff_name text,
  vehicle_name text,
  booking_status public.booking_status,
  seats integer,
  requested_at timestamptz,
  departs_at timestamptz,
  service_fee numeric,
  fee_refunded_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() <> 'admin' then
    raise exception 'Only admins can view ride history' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_offset is null or p_offset < 0 then
    raise exception 'Invalid ride-history page' using errcode = '22023';
  end if;

  return query
  select b.id, coalesce(p.display_name, 'Student'), p.matric_number,
    coalesce(pickup.name, 'Pickup removed'), coalesce(dropoff.name, 'Dropoff removed'),
    coalesce(v.name, 'Shuttle'), b.status,
    b.seats, b.created_at, t.departs_at, fee.amount, fee.refunded_at
  from public.bookings b
  left join public.trips t on t.id = b.trip_id
  left join public.vehicles v on v.id = t.vehicle_id
  left join public.profiles p on p.id = b.student_id
  left join public.stops pickup on pickup.id = b.pickup_stop
  left join public.stops dropoff on dropoff.id = b.dropoff_stop
  left join public.service_fee_ledger fee on fee.booking_id = b.id
  order by b.created_at desc, b.id
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.admin_ride_history(integer, integer) from public;
grant execute on function public.admin_ride_history(integer, integer) to authenticated;

create or replace function public.reserve_service_fee_withdrawal(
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
  v_collected numeric;
  v_reserved numeric;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Only the withdrawal service can reserve fees' using errcode = '42501';
  end if;
  if p_reference is null or p_amount is null or p_amount < 100
    or p_amount <> trunc(p_amount)
    or p_requested_by is null or p_recipient_code is null
    or p_recipient_name is null or p_bank_name is null
    or p_account_last4 !~ '^[0-9]{4}$' then
    raise exception 'Invalid withdrawal details' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('landride_service_fee_balance'));

  select coalesce(sum(fee.amount), 0) into v_collected
  from public.service_fee_ledger fee
  join public.bookings booking on booking.id = fee.booking_id
  where fee.refunded_at is null
    and booking.status in ('picked_up', 'completed', 'no_show');
  select coalesce(sum(amount), 0) into v_reserved
  from public.service_fee_withdrawals
  where status in ('otp_required', 'processing', 'success');

  if p_amount > v_collected - v_reserved then
    raise exception 'Withdrawal exceeds available service-fee balance' using errcode = 'P0001';
  end if;

  insert into public.service_fee_withdrawals (
    reference, amount, status, requested_by, recipient_code,
    recipient_name, bank_name, account_last4
  ) values (
    p_reference, p_amount, 'processing', p_requested_by, p_recipient_code,
    p_recipient_name, p_bank_name, p_account_last4
  );
end;
$$;
revoke all on function public.reserve_service_fee_withdrawal(text, numeric, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.reserve_service_fee_withdrawal(text, numeric, uuid, text, text, text, text) to service_role;
