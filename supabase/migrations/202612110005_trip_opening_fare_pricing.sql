alter table public.trips
  add column if not exists opening_fare_booking_id uuid;

comment on column public.trips.opening_fare_booking_id is
  'Accepted booking currently unlocking per-seat pricing for this trip; cleared if its fare is refunded.';

with existing_openers as (
  select distinct on (b.trip_id) b.trip_id, b.id as booking_id
  from public.bookings b
  join public.driver_earnings_ledger earnings on earnings.booking_id = b.id
  join public.trips t on t.id = b.trip_id
  where t.status in ('scheduled', 'active')
    and b.status in ('confirmed', 'picked_up', 'completed')
    and earnings.status in ('pending', 'available')
  order by b.trip_id, b.created_at, b.id
)
update public.trips t
set opening_fare_booking_id = existing_openers.booking_id
from existing_openers
where t.id = existing_openers.trip_id
  and t.opening_fare_booking_id is null;

create or replace function public.snapshot_booking_fare()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_opening_booking_id uuid;
begin
  select t.opening_fare_booking_id
    into v_opening_booking_id
  from public.trips t
  where t.id = new.trip_id;
  if not found then
    raise exception 'Shuttle trip could not be loaded' using errcode = 'P0002';
  end if;

  if v_opening_booking_id is null then
    new.fare_amount := greatest(1000::numeric, 200::numeric * new.seats);
  else
    new.fare_amount := 200::numeric * new.seats;
  end if;
  return new;
end;
$$;

create or replace function public.collect_booking_driver_fare(
  p_booking_id uuid,
  p_driver_id uuid
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_student_id uuid;
  v_trip_id uuid;
  v_seats integer;
  v_opening_booking_id uuid;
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

  select b.student_id, b.trip_id, b.seats, t.opening_fare_booking_id
    into v_student_id, v_trip_id, v_seats, v_opening_booking_id
  from public.bookings b
  join public.trips t on t.id = b.trip_id
  join public.vehicles v on v.id = t.vehicle_id and v.driver_id = p_driver_id
  where b.id = p_booking_id
  for update of t;
  if not found then
    raise exception 'Ride fare could not be calculated for this driver' using errcode = 'P0002';
  end if;

  if v_opening_booking_id is null then
    v_fare := greatest(1000::numeric, 200::numeric * v_seats);
  else
    v_fare := 200::numeric * v_seats;
  end if;

  update public.bookings set fare_amount = v_fare where id = p_booking_id;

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

  insert into public.driver_earnings_ledger
    (booking_id, driver_id, amount, status)
  values
    (p_booking_id, p_driver_id, v_fare, 'pending');

  if v_opening_booking_id is null then
    update public.trips
    set opening_fare_booking_id = p_booking_id
    where id = v_trip_id and opening_fare_booking_id is null;
    if not found then
      raise exception 'Trip fare state changed unexpectedly; please accept the ride again' using errcode = '40001';
    end if;
  end if;
end;
$$;
revoke all on function public.collect_booking_driver_fare(uuid, uuid) from public, anon, authenticated;

create or replace function public.refund_booking_driver_fare(p_booking_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_trip_id uuid;
  v_earning public.driver_earnings_ledger%rowtype;
begin
  select trip_id into v_trip_id
  from public.bookings
  where id = p_booking_id;
  if not found then
    return;
  end if;

  perform 1 from public.trips where id = v_trip_id for update;
  if not found then
    return;
  end if;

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

  update public.trips
  set opening_fare_booking_id = null
  where id = v_trip_id and opening_fare_booking_id = p_booking_id;
end;
$$;
revoke all on function public.refund_booking_driver_fare(uuid) from public, anon, authenticated;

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

  perform 1 from public.trips where id = v_booking.trip_id for update;
  if not found then
    raise exception 'Ride trip could not be loaded' using errcode = 'P0002';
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
    perform 1 from public.trips where id = v_booking.trip_id for update;
    if not found then
      raise exception 'Ride trip could not be loaded' using errcode = 'P0002';
    end if;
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

drop function if exists public.available_trips(integer);
create function public.available_trips(p_seats integer default 1)
returns table (
  trip_id uuid,
  vehicle_id uuid,
  vehicle_name text,
  seats_total integer,
  seats_available integer,
  fare_per_seat numeric,
  solo_fare numeric,
  departs_at timestamptz,
  status public.trip_status,
  opening_fare_paid boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() <> 'student' then
    raise exception 'Only signed-in students can search for shuttles' using errcode = '42501';
  end if;
  if p_seats is null or p_seats < 1 then
    raise exception 'Choose at least one seat' using errcode = '22023';
  end if;

  return query
  with eligible_trips as (
    select t.id as trip_id, v.id as vehicle_id, v.name as vehicle_name,
      v.seats_total,
      (v.seats_total - coalesce(used.seats_used, 0))::integer as seats_available,
      v.fare_per_seat, v.solo_fare, t.departs_at, t.status,
      (t.opening_fare_booking_id is not null) as opening_fare_paid,
      row_number() over (
        partition by v.id
        order by case t.status when 'active' then 0 else 1 end,
          case when t.status = 'active' then t.created_at end desc,
          t.departs_at nulls last, t.created_at desc, t.id
      ) as trip_rank
    from public.trips t
    join public.vehicles v on v.id = t.vehicle_id and v.enabled = true
    join public.driver_locations dl on dl.driver_id = v.driver_id and dl.online = true
    left join lateral (
      select sum(b.seats)::integer as seats_used
      from public.bookings b
      where b.trip_id = t.id and b.status in ('pending', 'confirmed', 'picked_up')
    ) used on true
    where t.status in ('scheduled', 'active')
      and (t.status = 'active' or t.departs_at is null or t.departs_at >= now())
      and v.seats_total - coalesce(used.seats_used, 0) >= p_seats
  )
  select eligible_trips.trip_id, eligible_trips.vehicle_id,
    eligible_trips.vehicle_name, eligible_trips.seats_total,
    eligible_trips.seats_available, eligible_trips.fare_per_seat,
    eligible_trips.solo_fare, eligible_trips.departs_at, eligible_trips.status,
    eligible_trips.opening_fare_paid
  from eligible_trips
  where eligible_trips.trip_rank = 1
  order by eligible_trips.departs_at nulls last, eligible_trips.vehicle_name;
end;
$$;
revoke all on function public.available_trips(integer) from public;
grant execute on function public.available_trips(integer) to authenticated;
