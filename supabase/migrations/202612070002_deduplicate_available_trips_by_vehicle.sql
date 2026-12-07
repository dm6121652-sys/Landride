-- Keep historic active trips from showing the same shuttle repeatedly.
-- Reuse the newest active trip when a driver goes online again.
create or replace function public.driver_open_trip()
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_driver uuid := auth.uid();
  v_vehicle uuid;
  v_trip uuid;
begin
  if v_driver is null or public.current_role() <> 'driver' then
    raise exception 'Only signed-in drivers can open a shuttle trip' using errcode = '42501';
  end if;

  select id into v_vehicle
  from public.vehicles
  where driver_id = v_driver and enabled = true
  for update;
  if not found then
    raise exception 'Assign an enabled shuttle to this driver first' using errcode = 'P0001';
  end if;

  select id into v_trip
  from public.trips
  where vehicle_id = v_vehicle
    and status in ('scheduled', 'active')
    and (status = 'active' or departs_at is null or departs_at >= now())
  order by case status when 'active' then 0 else 1 end,
    case when status = 'active' then created_at end desc,
    departs_at nulls last, created_at desc, id
  limit 1
  for update;
  if found then
    return v_trip;
  end if;

  insert into public.trips (vehicle_id, status, departs_at)
  values (v_vehicle, 'active', now())
  returning id into v_trip;
  return v_trip;
end;
$$;

create or replace function public.available_trips(p_seats integer default 1)
returns table (
  trip_id uuid,
  vehicle_id uuid,
  vehicle_name text,
  seats_total integer,
  seats_available integer,
  fare_per_seat numeric,
  solo_fare numeric,
  departs_at timestamptz,
  status public.trip_status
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
    eligible_trips.solo_fare, eligible_trips.departs_at, eligible_trips.status
  from eligible_trips
  where eligible_trips.trip_rank = 1
  order by eligible_trips.departs_at nulls last, eligible_trips.vehicle_name;
end;
$$;
