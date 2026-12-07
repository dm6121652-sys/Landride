-- Paystack wallet top-ups. Payment records and wallet credits are only writable
-- through trusted Edge Functions using the service role.

drop function if exists public.fund_wallet(uuid, numeric, text);

create table public.wallet_funding_payments (
  reference text primary key,
  student_id uuid not null references auth.users(id) on delete restrict,
  amount numeric(12, 2) not null check (amount between 100 and 100000),
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index wallet_funding_payments_student_created_idx
  on public.wallet_funding_payments (student_id, created_at desc);

alter table public.wallet_funding_payments enable row level security;
revoke all on public.wallet_funding_payments from public, anon, authenticated;
grant all on public.wallet_funding_payments to service_role;

create or replace function public.complete_wallet_funding(
  p_reference text,
  p_amount_kobo bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.wallet_funding_payments%rowtype;
begin
  select * into v_payment
  from public.wallet_funding_payments
  where reference = p_reference
  for update;

  if not found then
    raise exception 'Payment reference not found' using errcode = 'P0002';
  end if;
  if p_amount_kobo is null or v_payment.amount * 100 <> p_amount_kobo::numeric then
    raise exception 'Payment amount does not match' using errcode = '22023';
  end if;
  if v_payment.status = 'success' then
    return;
  end if;
  if v_payment.status <> 'pending' then
    raise exception 'Payment is not pending' using errcode = '22023';
  end if;

  update public.wallet_funding_payments
  set status = 'success', paid_at = now()
  where reference = p_reference;

  insert into public.wallets (student_id)
  values (v_payment.student_id)
  on conflict (student_id) do nothing;

  update public.wallets
  set balance = balance + v_payment.amount, updated_at = now()
  where student_id = v_payment.student_id;

  insert into public.wallet_transactions
    (student_id, amount, type, description, reference)
  values
    (v_payment.student_id, v_payment.amount, 'credit', 'Paystack wallet top-up', p_reference);
end;
$$;

revoke all on function public.complete_wallet_funding(text, bigint) from public, anon, authenticated;
grant execute on function public.complete_wallet_funding(text, bigint) to service_role;
