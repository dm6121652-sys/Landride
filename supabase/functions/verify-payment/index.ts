import { createClient } from 'npm:@supabase/supabase-js@2'
import { isExpectedPayment, verifyPaystackTransaction } from '../_shared/paystack.ts'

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

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  let body: { reference?: unknown } | null
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ error: 'Invalid request body' }, 400)
  }
  const reference = body && typeof body === 'object' ? body.reference : undefined
  if (typeof reference !== 'string' || !/^landride-[0-9a-f-]{36}$/i.test(reference)) {
    return jsonResponse({ error: 'Invalid payment reference' }, 400)
  }

  const authorization = request.headers.get('Authorization')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const paystackSecret = Deno.env.get('PAYSTACK_SECRET_KEY')
  if (!authorization) return jsonResponse({ error: 'Sign in to verify your payment' }, 401)
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !paystackSecret) {
    console.error('Paystack verification is missing required function secrets')
    return jsonResponse({ error: 'Paystack is not configured. Please contact support.' }, 500)
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  const { data: userResult, error: userError } = await userClient.auth.getUser()
  if (userError || !userResult.user) return jsonResponse({ error: 'Your session is invalid. Sign in again.' }, 401)

  const admin = createClient(supabaseUrl, serviceRoleKey)
  const { data: payment, error: paymentError } = await admin
    .from('wallet_funding_payments')
    .select('reference,amount,status')
    .eq('reference', reference)
    .eq('student_id', userResult.user.id)
    .maybeSingle()
  if (paymentError) {
    console.error('Could not load wallet payment:', paymentError.message)
    return jsonResponse({ error: 'Could not verify this payment. Please try again.' }, 500)
  }
  if (!payment) return jsonResponse({ error: 'Payment reference not found for your account' }, 404)
  if (payment.status === 'success') return jsonResponse({ verified: true })
  if (payment.status !== 'pending') return jsonResponse({ error: 'This payment is no longer pending' }, 400)

  try {
    const amountKobo = Math.round(Number(payment.amount) * 100)
    const transaction = await verifyPaystackTransaction(payment.reference, paystackSecret)
    if (!isExpectedPayment(transaction, payment.reference, amountKobo)) {
      return jsonResponse({ error: 'Paystack has not confirmed this payment' }, 400)
    }

    const { error: creditError } = await admin.rpc('complete_wallet_funding', {
      p_reference: payment.reference,
      p_amount_kobo: amountKobo,
    })
    if (creditError) {
      console.error('Could not credit verified wallet payment:', creditError.message)
      return jsonResponse({ error: 'Payment was verified, but wallet crediting failed. Please contact support.' }, 500)
    }
  } catch (error) {
    console.error('Paystack transaction verification failed:', error)
    return jsonResponse({ error: 'Could not verify the payment with Paystack. Please try again.' }, 502)
  }

  return jsonResponse({ verified: true })
})
