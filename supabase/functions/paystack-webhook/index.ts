import { createClient } from 'npm:@supabase/supabase-js@2'
import { isExpectedPayment, verifyPaystackTransaction } from '../_shared/paystack.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function hasValidSignature(payload: string, signature: string, secret: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  )
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)))
  const expected = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  if (signature.length !== expected.length) return false

  let difference = 0
  for (let index = 0; index < expected.length; index += 1) {
    difference |= signature.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return difference === 0
}

Deno.serve(async request => {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const paystackSecret = Deno.env.get('PAYSTACK_SECRET_KEY')
  const signature = request.headers.get('Paystack-Signature') ?? request.headers.get('x-paystack-signature')
  if (!supabaseUrl || !serviceRoleKey || !paystackSecret) {
    console.error('Paystack webhook is missing required function secrets')
    return jsonResponse({ error: 'Webhook is not configured' }, 500)
  }
  if (!signature) return jsonResponse({ error: 'Missing Paystack signature' }, 401)

  const rawBody = await request.text()
  if (!await hasValidSignature(rawBody, signature, paystackSecret)) {
    return jsonResponse({ error: 'Invalid Paystack signature' }, 401)
  }

  let event: {
    event?: unknown
    data?: { reference?: unknown; reason?: unknown }
  }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return jsonResponse({ error: 'Invalid webhook body' }, 400)
  }

  if (event.event === 'transfer.success' || event.event === 'transfer.failed' || event.event === 'transfer.reversed') {
    const reference = event.data?.reference
    if (typeof reference !== 'string'
      || !/^landride-(?:driver-)?withdrawal-[0-9a-f-]{36}$/i.test(reference)) {
      return jsonResponse({ received: true })
    }

    const admin = createClient(supabaseUrl, serviceRoleKey)
    const table = reference.startsWith('landride-driver-withdrawal-')
      ? 'driver_earnings_withdrawals'
      : 'service_fee_withdrawals'
    const status = event.event === 'transfer.success'
      ? 'success'
      : event.event === 'transfer.failed' ? 'failed' : 'reversed'
    const reason = event.event === 'transfer.failed' && typeof event.data?.reason === 'string'
      ? event.data.reason
      : null
    let update = admin.from(table)
      .update({ status, failure_reason: reason, updated_at: new Date().toISOString() })
      .eq('reference', reference)
    update = status === 'reversed'
      ? update.neq('status', 'reversed')
      : update.in('status', ['processing', 'otp_required'])
    const { error } = await update
    if (error) {
      console.error('Could not update Paystack withdrawal from webhook:', error.message)
      return jsonResponse({ error: 'Could not update transfer status' }, 500)
    }
    return jsonResponse({ received: true })
  }

  if (event.event !== 'charge.success') return jsonResponse({ received: true })
  if (typeof event.data?.reference !== 'string' || !/^landride-[0-9a-f-]{36}$/i.test(event.data.reference)) {
    return jsonResponse({ received: true })
  }

  const admin = createClient(supabaseUrl, serviceRoleKey)
  const { data: payment, error: paymentError } = await admin
    .from('wallet_funding_payments')
    .select('reference,amount,status')
    .eq('reference', event.data.reference)
    .maybeSingle()
  if (paymentError) {
    console.error('Could not load webhook payment:', paymentError.message)
    return jsonResponse({ error: 'Could not process webhook' }, 500)
  }
  if (!payment || payment.status === 'success') return jsonResponse({ received: true })
  if (payment.status !== 'pending') return jsonResponse({ received: true })

  try {
    const amountKobo = Math.round(Number(payment.amount) * 100)
    const transaction = await verifyPaystackTransaction(payment.reference, paystackSecret)
    if (!isExpectedPayment(transaction, payment.reference, amountKobo)) {
      console.error('Paystack webhook did not match a successful wallet transaction')
      return jsonResponse({ error: 'Payment verification did not match' }, 400)
    }

    const { error: creditError } = await admin.rpc('complete_wallet_funding', {
      p_reference: payment.reference,
      p_amount_kobo: amountKobo,
    })
    if (creditError) {
      console.error('Could not credit webhook wallet payment:', creditError.message)
      return jsonResponse({ error: 'Could not credit verified payment' }, 500)
    }
  } catch (error) {
    console.error('Could not verify Paystack webhook transaction:', error)
    return jsonResponse({ error: 'Could not verify payment' }, 502)
  }

  return jsonResponse({ received: true })
})
