import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function paystackRequest(path: string, secret: string, init?: RequestInit) {
  const response = await fetch(`https://api.paystack.co${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })
  const payload = await response.json().catch(() => null) as {
    status?: boolean
    message?: string
    data?: Record<string, unknown> | Array<Record<string, unknown>>
  } | null
  return { response, payload }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const authorization = request.headers.get('Authorization')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const paystackSecret = Deno.env.get('PAYSTACK_SECRET_KEY')
  if (!authorization) return jsonResponse({ error: 'Sign in to manage withdrawals' }, 401)
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !paystackSecret) {
    console.error('Paystack payouts are missing required function secrets')
    return jsonResponse({ error: 'Paystack transfers are not configured. Please contact support.' }, 500)
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  const { data: userResult, error: userError } = await userClient.auth.getUser()
  if (userError || !userResult.user) return jsonResponse({ error: 'Your session is invalid. Sign in again.' }, 401)

  let body: Record<string, unknown>
  try {
    const parsed: unknown = await request.json()
    if (!isRecord(parsed)) return jsonResponse({ error: 'Invalid request body' }, 400)
    body = parsed
  } catch {
    return jsonResponse({ error: 'Invalid request body' }, 400)
  }
  if (body.accountType !== undefined && body.accountType !== 'admin' && body.accountType !== 'driver') {
    return jsonResponse({ error: 'Invalid payout account type' }, 400)
  }
  const accountType = body.accountType === 'driver' ? 'driver' : 'admin'
  const expectedRole = accountType === 'driver' ? 'driver' : 'admin'
  const withdrawalTable = accountType === 'driver'
    ? 'driver_earnings_withdrawals'
    : 'service_fee_withdrawals'
  const referencePattern = accountType === 'driver'
    ? /^landride-driver-withdrawal-[0-9a-f-]{36}$/i
    : /^landride-withdrawal-[0-9a-f-]{36}$/i

  const admin = createClient(supabaseUrl, serviceRoleKey)
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('role')
    .eq('id', userResult.user.id)
    .single()
  if (profileError || profile?.role !== expectedRole) {
    return jsonResponse({ error: `Only ${expectedRole}s can manage these withdrawals` }, 403)
  }

  const action = body.action
  if (action === 'banks') {
    const { response, payload } = await paystackRequest('/bank?country=nigeria&currency=NGN&perPage=100', paystackSecret)
    if (!response.ok || !payload?.status || !Array.isArray(payload.data)) {
      return jsonResponse({ error: payload?.message ?? 'Could not load Nigerian banks from Paystack' }, 502)
    }
    const banks = payload.data
      .filter(bank => bank.active !== false && typeof bank.name === 'string' && typeof bank.code === 'string')
      .map(bank => ({ name: bank.name, code: bank.code }))
    return jsonResponse({ banks })
  }

  if (action === 'resolve' || action === 'save_account') {
    if (action === 'save_account' && accountType !== 'driver') {
      return jsonResponse({ error: 'Only drivers can save a driver payout account' }, 403)
    }
    const accountNumber = body.accountNumber
    const bankCode = body.bankCode
    if (typeof accountNumber !== 'string' || !/^\d{10}$/.test(accountNumber)
      || typeof bankCode !== 'string' || !/^[A-Za-z0-9_-]{2,20}$/.test(bankCode)) {
      return jsonResponse({ error: 'Enter a valid 10-digit account number and choose a bank' }, 400)
    }

    const resolveQuery = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode })
    const { response: resolveResponse, payload: resolvePayload } = await paystackRequest(
      `/bank/resolve?${resolveQuery.toString()}`,
      paystackSecret,
    )
    const resolved = isRecord(resolvePayload?.data) ? resolvePayload.data : null
    if (!resolveResponse.ok || !resolvePayload?.status || typeof resolved?.account_name !== 'string') {
      return jsonResponse({ error: resolvePayload?.message ?? 'Could not verify that bank account' }, 422)
    }
    if (action === 'resolve') {
      return jsonResponse({ accountName: resolved.account_name })
    }

    const { response: recipientResponse, payload: recipientPayload } = await paystackRequest(
      '/transferrecipient',
      paystackSecret,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'nuban',
          name: resolved.account_name,
          account_number: accountNumber,
          bank_code: bankCode,
          currency: 'NGN',
        }),
      },
    )
    const recipient = isRecord(recipientPayload?.data) ? recipientPayload.data : null
    if (!recipientResponse.ok || !recipientPayload?.status || typeof recipient?.recipient_code !== 'string') {
      return jsonResponse({ error: recipientPayload?.message ?? 'Paystack could not create a transfer recipient' }, 502)
    }

    const recipientDetails = isRecord(recipient.details) ? recipient.details : null
    const bankName = typeof recipientDetails?.bank_name === 'string' ? recipientDetails.bank_name : bankCode
    const { data: savedAccount, error: saveError } = await admin
      .from('driver_payout_accounts')
      .upsert({
        driver_id: userResult.user.id,
        recipient_code: recipient.recipient_code,
        recipient_name: resolved.account_name,
        bank_code: bankCode,
        bank_name: bankName,
        account_last4: accountNumber.slice(-4),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'driver_id' })
      .select('recipient_name,bank_name,account_last4,updated_at')
      .single()
    if (saveError || !savedAccount) {
      console.error('Could not save driver payout account:', saveError?.message)
      return jsonResponse({ error: 'The account was verified, but could not be saved. Try again.' }, 500)
    }
    return jsonResponse({ payoutAccount: savedAccount })
  }

  if (action === 'withdraw') {
    const amount = body.amount
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount)
      || (accountType === 'driver' && (amount <= 0 || !Number.isSafeInteger(amount * 100)))
      || (accountType === 'admin' && (amount < 100 || amount > 10000000))) {
      return jsonResponse({
        error: accountType === 'driver'
          ? 'Enter a positive whole-naira amount that Paystack can process'
          : 'Admin withdrawals must be a whole-naira amount between ₦100 and ₦10,000,000',
      }, 400)
    }

    let recipientCode: string
    let recipientName: string
    let bankName: string
    let accountLast4: string

    if (accountType === 'driver') {
      const { data: payoutAccount, error: payoutAccountError } = await admin
        .from('driver_payout_accounts')
        .select('recipient_code,recipient_name,bank_name,account_last4')
        .eq('driver_id', userResult.user.id)
        .maybeSingle()
      if (payoutAccountError) {
        console.error('Could not load driver payout account:', payoutAccountError.message)
        return jsonResponse({ error: 'Could not load your saved payout account' }, 500)
      }
      if (!payoutAccount) {
        return jsonResponse({ error: 'Add and verify your payout account in Profile before withdrawing' }, 409)
      }
      recipientCode = payoutAccount.recipient_code
      recipientName = payoutAccount.recipient_name
      bankName = payoutAccount.bank_name
      accountLast4 = payoutAccount.account_last4
    } else {
      const accountNumber = body.accountNumber
      const bankCode = body.bankCode
      if (typeof accountNumber !== 'string' || !/^\d{10}$/.test(accountNumber)
        || typeof bankCode !== 'string' || !/^[A-Za-z0-9_-]{2,20}$/.test(bankCode)) {
        return jsonResponse({ error: 'Enter a valid 10-digit account number and choose a bank' }, 400)
      }
      const resolveQuery = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode })
      const { response: resolveResponse, payload: resolvePayload } = await paystackRequest(
        `/bank/resolve?${resolveQuery.toString()}`,
        paystackSecret,
      )
      const resolved = isRecord(resolvePayload?.data) ? resolvePayload.data : null
      if (!resolveResponse.ok || !resolvePayload?.status || typeof resolved?.account_name !== 'string') {
        return jsonResponse({ error: resolvePayload?.message ?? 'Could not verify that bank account' }, 422)
      }

      const { response: recipientResponse, payload: recipientPayload } = await paystackRequest(
        '/transferrecipient',
        paystackSecret,
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'nuban',
            name: resolved.account_name,
            account_number: accountNumber,
            bank_code: bankCode,
            currency: 'NGN',
          }),
        },
      )
      const recipient = isRecord(recipientPayload?.data) ? recipientPayload.data : null
      if (!recipientResponse.ok || !recipientPayload?.status || typeof recipient?.recipient_code !== 'string') {
        return jsonResponse({ error: recipientPayload?.message ?? 'Paystack could not create a transfer recipient' }, 502)
      }
      const recipientDetails = isRecord(recipient.details) ? recipient.details : null
      recipientCode = recipient.recipient_code
      recipientName = resolved.account_name
      bankName = typeof recipientDetails?.bank_name === 'string' ? recipientDetails.bank_name : bankCode
      accountLast4 = accountNumber.slice(-4)
    }

    const reference = accountType === 'driver'
      ? `landride-driver-withdrawal-${crypto.randomUUID()}`
      : `landride-withdrawal-${crypto.randomUUID()}`
    const { error: reserveError } = await admin.rpc(
      accountType === 'driver' ? 'reserve_driver_earnings_withdrawal' : 'reserve_service_fee_withdrawal',
      {
        p_reference: reference,
        p_amount: amount,
        p_requested_by: userResult.user.id,
        p_recipient_code: recipientCode,
        p_recipient_name: recipientName,
        p_bank_name: bankName,
        p_account_last4: accountLast4,
      },
    )
    if (reserveError) return jsonResponse({ error: reserveError.message }, 409)

    let transferResponse: Response
    let transferPayload: Awaited<ReturnType<typeof paystackRequest>>['payload']
    try {
      const result = await paystackRequest('/transfer', paystackSecret, {
        method: 'POST',
        body: JSON.stringify({
          source: 'balance',
          amount: amount * 100,
          recipient: recipientCode,
          reason: accountType === 'driver' ? 'LMUShuttles driver earnings withdrawal' : 'LMUShuttles service-fee withdrawal',
          reference,
        }),
      })
      transferResponse = result.response
      transferPayload = result.payload
    } catch (error) {
      console.error('Paystack transfer request outcome is unknown:', error)
      return jsonResponse({
        status: 'processing',
        reference,
        accountName: recipientName,
        accountLast4,
        message: 'Transfer status is being checked. Do not submit another withdrawal for this payment.',
      }, 202)
    }

    const transfer = isRecord(transferPayload?.data) ? transferPayload.data : null
    if (!transferResponse.ok || !transferPayload?.status || !transfer) {
      if (transferResponse.status >= 500) {
        return jsonResponse({
          status: 'processing',
          reference,
          accountName: recipientName,
          accountLast4,
          message: 'Paystack has not confirmed the transfer result yet. Check withdrawal history before trying again.',
        }, 202)
      }
      const failureReason = transferPayload?.message ?? 'Paystack rejected the transfer'
      let failedTransferUpdate = admin.from(withdrawalTable)
        .update({ status: 'failed', failure_reason: failureReason, updated_at: new Date().toISOString() })
        .eq('reference', reference)
      if (accountType === 'driver') failedTransferUpdate = failedTransferUpdate.eq('driver_id', userResult.user.id)
      const { error: updateError } = await failedTransferUpdate.in('status', ['processing', 'otp_required'])
      if (updateError) {
        console.error('Could not release a failed payout reservation:', updateError.message)
        return jsonResponse({ error: 'Paystack rejected the transfer and payout status could not be updated. Contact support.' }, 500)
      }
      return jsonResponse({ error: failureReason }, 502)
    }

    const transferStatus = transfer.status
    const status = transferStatus === 'otp'
      ? 'otp_required'
      : transferStatus === 'success' || transferStatus === 'failed' || transferStatus === 'reversed'
        ? transferStatus
        : 'processing'
    const transferCode = typeof transfer.transfer_code === 'string' ? transfer.transfer_code : null
    let transferStatusUpdate = admin.from(withdrawalTable)
      .update({ status, transfer_code: transferCode, updated_at: new Date().toISOString() })
      .eq('reference', reference)
    if (accountType === 'driver') transferStatusUpdate = transferStatusUpdate.eq('driver_id', userResult.user.id)
    const { error: updateError } = await transferStatusUpdate.in('status', ['processing', 'otp_required'])
    if (updateError) {
      console.error('Could not save Paystack transfer status:', updateError.message)
      return jsonResponse({ error: 'Transfer was submitted but its status could not be saved. Check withdrawal history.' }, 500)
    }

    return jsonResponse({
      status,
      reference,
      accountName: recipientName,
      accountLast4,
      message: status === 'otp_required'
        ? 'Paystack needs an OTP to continue this transfer.'
        : status === 'success'
          ? 'Transfer completed.'
          : status === 'failed'
            ? 'Paystack could not complete this transfer.'
            : status === 'reversed'
              ? 'Paystack reversed this transfer.'
              : 'Transfer submitted and awaiting Paystack confirmation.',
    })
  }

  if (action === 'finalize') {
    const reference = body.reference
    const otp = body.otp
    if (typeof reference !== 'string' || !referencePattern.test(reference)
      || typeof otp !== 'string' || !/^\d{4,8}$/.test(otp)) {
      return jsonResponse({ error: 'Enter the transfer reference and valid Paystack OTP' }, 400)
    }

    let withdrawalQuery = admin.from(withdrawalTable)
      .select('transfer_code,status')
      .eq('reference', reference)
    if (accountType === 'driver') withdrawalQuery = withdrawalQuery.eq('driver_id', userResult.user.id)
    const { data: withdrawal, error: withdrawalError } = await withdrawalQuery.maybeSingle()
    if (withdrawalError) return jsonResponse({ error: 'Could not load this withdrawal' }, 500)
    if (!withdrawal || withdrawal.status !== 'otp_required' || !withdrawal.transfer_code) {
      return jsonResponse({ error: 'This withdrawal is not waiting for an OTP' }, 409)
    }

    const { response, payload } = await paystackRequest('/transfer/finalize_transfer', paystackSecret, {
      method: 'POST',
      body: JSON.stringify({ transfer_code: withdrawal.transfer_code, otp }),
    })
    if (!response.ok || !payload?.status) {
      return jsonResponse({ error: payload?.message ?? 'Paystack could not finalize this transfer' }, 422)
    }
    const transfer = isRecord(payload.data) ? payload.data : null
    const status = transfer?.status === 'success' || transfer?.status === 'failed' || transfer?.status === 'reversed'
      ? transfer.status
      : 'processing'
    let finalizedTransferUpdate = admin.from(withdrawalTable)
      .update({ status, updated_at: new Date().toISOString() })
      .eq('reference', reference)
    if (accountType === 'driver') finalizedTransferUpdate = finalizedTransferUpdate.eq('driver_id', userResult.user.id)
    const { error: updateError } = await finalizedTransferUpdate.in('status', ['processing', 'otp_required'])
    if (updateError) {
      console.error('Could not save finalized Paystack transfer status:', updateError.message)
      return jsonResponse({ error: 'Paystack received the OTP, but withdrawal status could not be saved. Check withdrawal history.' }, 500)
    }
    return jsonResponse({
      status,
      reference,
      message: status === 'success'
        ? 'Transfer completed.'
        : status === 'failed'
          ? 'Paystack could not complete this transfer.'
          : status === 'reversed'
            ? 'Paystack reversed this transfer.'
            : 'OTP accepted; transfer is awaiting Paystack confirmation.',
    })
  }

  if (action === 'check') {
    const reference = body.reference
    if (typeof reference !== 'string' || !referencePattern.test(reference)) {
      return jsonResponse({ error: 'Invalid withdrawal reference' }, 400)
    }

    let withdrawalQuery = admin.from(withdrawalTable)
      .select('status')
      .eq('reference', reference)
    if (accountType === 'driver') withdrawalQuery = withdrawalQuery.eq('driver_id', userResult.user.id)
    const { data: withdrawal, error: withdrawalError } = await withdrawalQuery.maybeSingle()
    if (withdrawalError) return jsonResponse({ error: 'Could not load this withdrawal' }, 500)
    if (!withdrawal) return jsonResponse({ error: 'Withdrawal not found' }, 404)
    if (withdrawal.status === 'success' || withdrawal.status === 'failed' || withdrawal.status === 'reversed') {
      return jsonResponse({ status: withdrawal.status, reference })
    }

    const { response, payload } = await paystackRequest(
      `/transfer/verify/${encodeURIComponent(reference)}`,
      paystackSecret,
    )
    const transfer = isRecord(payload?.data) ? payload.data : null
    if (!response.ok || !payload?.status || !transfer) {
      return jsonResponse({ error: payload?.message ?? 'Paystack could not verify this transfer yet' }, 502)
    }

    const transferStatus = transfer.status
    const status = transferStatus === 'otp'
      ? 'otp_required'
      : transferStatus === 'success' || transferStatus === 'failed' || transferStatus === 'reversed'
        ? transferStatus
        : 'processing'
    const updateValues: {
      status: string
      failure_reason: string | null
      updated_at: string
      transfer_code?: string
    } = {
      status,
      failure_reason: status === 'failed' && typeof transfer.reason === 'string' ? transfer.reason : null,
      updated_at: new Date().toISOString(),
    }
    if (typeof transfer.transfer_code === 'string') updateValues.transfer_code = transfer.transfer_code
    let update = admin.from(withdrawalTable)
      .update({
        ...updateValues,
      })
      .eq('reference', reference)
    if (accountType === 'driver') update = update.eq('driver_id', userResult.user.id)
    update = status === 'reversed'
      ? update.neq('status', 'reversed')
      : update.in('status', ['processing', 'otp_required'])
    const { error: updateError } = await update
    if (updateError) {
      console.error('Could not save verified Paystack transfer status:', updateError.message)
      return jsonResponse({ error: 'Verified transfer status could not be saved. Check withdrawal history.' }, 500)
    }
    return jsonResponse({ status, reference })
  }

  return jsonResponse({ error: 'Unknown payout action' }, 400)
})
