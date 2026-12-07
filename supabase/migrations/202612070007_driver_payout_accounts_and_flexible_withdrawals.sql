create table if not exists public.driver_payout_accounts (
  driver_id uuid primary key references auth.users(id) on delete cascade,
  recipient_code text not null,
  recipient_name text not null,
  bank_code text not null,
  bank_name text not null,
  account_last4 text not null check (account_last4 ~ '^[0-9]{4}$'),
  updated_at timestamptz not null default now()
);

alter table public.driver_payout_accounts enable row level security;
revoke all on public.driver_payout_accounts from public, anon, authenticated;
grant select on public.driver_payout_accounts to authenticated;
grant all on public.driver_payout_accounts to service_role;

drop policy if exists "Drivers read their payout account" on public.driver_payout_accounts;
create policy "Drivers read their payout account" on public.driver_payout_accounts
  for select to authenticated
  using (driver_id = auth.uid() and public.current_role() = 'driver');

alter table public.driver_earnings_withdrawals
  alter column amount type numeric using amount::numeric;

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
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the withdrawal service can reserve driver earnings' using errcode = '42501';
  end if;
  if p_reference is null or p_amount is null or p_amount <= 0
    or p_amount <> trunc(p_amount)
    or p_requested_by is null or p_recipient_code is null
    or p_recipient_name is null or p_bank_name is null
    or p_account_last4 is null or p_account_last4 !~ '^[0-9]{4}$'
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
