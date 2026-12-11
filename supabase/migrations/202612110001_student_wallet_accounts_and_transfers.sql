-- Student-to-student wallet transfers use the recipient's existing matric
-- number. No Landride account number or dedicated bank account is required.

-- Remove account-number fields from an earlier, unshipped implementation.
alter table public.wallets
  drop column if exists account_number,
  drop column if exists account_name,
  drop column if exists bank_name,
  drop column if exists paystack_customer_code,
  drop column if exists deposit_account_number,
  drop column if exists deposit_account_name,
  drop column if exists deposit_bank_name,
  drop column if exists deposit_account_status;

drop function if exists public.start_student_deposit_account(uuid);
drop function if exists public.set_student_deposit_account(text,text,text,text,text,text);
drop function if exists public.complete_student_bank_deposit(text,text,bigint);
drop sequence if exists public.landride_wallet_account_number_seq;

-- The lookup only returns a name for an exact matric match, rather than
-- exposing a searchable student directory through table reads.
create or replace function public.resolve_student_recipient(p_matric_number text)
returns table(display_name text, matric_number text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.current_role() is distinct from 'student'::public.user_role then
    raise exception 'Only signed-in students can look up a recipient' using errcode = '42501';
  end if;
  if p_matric_number is null or length(trim(p_matric_number)) < 3 or length(trim(p_matric_number)) > 32 then
    raise exception 'Enter a valid matric number' using errcode = '22023';
  end if;
  return query
    select coalesce(p.display_name, 'Landride student'), p.matric_number
    from public.profiles p
    where p.role = 'student'
      and p.id <> auth.uid()
      and upper(trim(p.matric_number)) = upper(trim(p_matric_number))
    limit 1;
end;
$$;
revoke all on function public.resolve_student_recipient(text) from public, anon;
grant execute on function public.resolve_student_recipient(text) to authenticated;

-- Move funds atomically and record a matching debit and credit. The recipient
-- is resolved again inside the transfer, so the client cannot swap identities.
create or replace function public.transfer_wallet_by_matric(
  p_recipient_matric text,
  p_amount numeric
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sender uuid := auth.uid();
  v_recipient uuid;
  v_recipient_name text;
  v_matric text;
  v_amount numeric(12,2);
  v_reference text := 'wallet-transfer:' || gen_random_uuid()::text;
begin
  if v_sender is null or public.current_role() is distinct from 'student'::public.user_role then
    raise exception 'Only signed-in students can send wallet money' using errcode = '42501';
  end if;
  v_amount := round(p_amount, 2);
  if v_amount is null or v_amount < 1 or v_amount <> p_amount then
    raise exception 'Enter a valid amount of at least ₦1' using errcode = '22023';
  end if;
  if p_recipient_matric is null or length(trim(p_recipient_matric)) < 3 or length(trim(p_recipient_matric)) > 32 then
    raise exception 'Enter a valid matric number' using errcode = '22023';
  end if;

  select p.id, coalesce(p.display_name, 'Landride student'), p.matric_number
    into v_recipient, v_recipient_name, v_matric
  from public.profiles p
  where p.role = 'student'
    and p.id <> v_sender
    and upper(trim(p.matric_number)) = upper(trim(p_recipient_matric))
  limit 1;
  if v_recipient is null then
    raise exception 'No other student was found with that matric number' using errcode = 'P0002';
  end if;

  perform 1 from public.wallets where student_id in (v_sender, v_recipient)
    order by student_id for update;
  update public.wallets set balance = balance - v_amount, updated_at = now()
    where student_id = v_sender and balance >= v_amount;
  if not found then raise exception 'Your wallet does not have enough money' using errcode = 'P0001'; end if;
  update public.wallets set balance = balance + v_amount, updated_at = now()
    where student_id = v_recipient;
  if not found then raise exception 'Recipient wallet is unavailable' using errcode = 'P0002'; end if;

  insert into public.wallet_transactions(student_id, amount, type, description, reference)
  values
    (v_sender, v_amount, 'debit', 'Sent to ' || v_recipient_name, v_reference),
    (v_recipient, v_amount, 'credit', 'Received from a Landride student', v_reference);
  return jsonb_build_object('reference', v_reference, 'recipient_name', v_recipient_name, 'recipient_matric', v_matric);
end;
$$;
revoke all on function public.transfer_wallet_by_matric(text, numeric) from public, anon;
grant execute on function public.transfer_wallet_by_matric(text, numeric) to authenticated;
