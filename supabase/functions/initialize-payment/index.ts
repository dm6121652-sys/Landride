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

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  let body: { amount?: unknown } | null
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ error: 'Invalid request body' }, 400)
  }

  const amount = body && typeof body === 'object' ? body.amount : undefined
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 100 || amount > 100000) {
    return jsonResponse({ error: 'Amount must be a whole naira value between ₦100 and ₦100,000' }, 400)
  }

  const authorization = request.headers.get('Authorization')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const paystackSecret = Deno.env.get('PAYSTACK_SECRET_KEY')
  const callbackUrl = Deno.env.get('PAYSTACK_CALLBACK_URL')
  if (!authorization) return jsonResponse({ error: 'Sign in to fund your wallet' }, 401)
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !paystackSecret || !callbackUrl) {
    console.error('Paystack initialization is missing required function secrets')
    return jsonResponse({ error: 'Paystack is not configured. Please contact support.' }, 500)
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  const { data: userResult, error: userError } = await userClient.auth.getUser()
  if (userError || !userResult.user) return jsonResponse({ error: 'Your session is invalid. Sign in again.' }, 401)
  if (!userResult.user.email) return jsonResponse({ error: 'Your account needs an email address to use Paystack' }, 400)

  const admin = createClient(supabaseUrl, serviceRoleKey)
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('role')
    .eq('id', userResult.user.id)
    .single()
  if (profileError) {
    console.error('Could not load wallet owner profile:', profileError.message)
    return jsonResponse({ error: 'Could not verify your account. Please try again.' }, 500)
  }
  if (profile.role !== 'student') return jsonResponse({ error: 'Only student accounts can fund a wallet' }, 403)

  const reference = `landride-${crypto.randomUUID()}`
  const { error: insertError } = await admin.from('wallet_funding_payments').insert({
    reference,
    student_id: userResult.user.id,
    amount,
  })
  if (insertError) {
    console.error('Could not create wallet payment record:', insertError.message)
    return jsonResponse({ error: 'Could not start your payment. Please try again.' }, 500)
  }

  let response: Response
  try {
    response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: userResult.user.email,
        amount: amount * 100,
        currency: 'NGN',
        reference,
        callback_url: callbackUrl,
      }),
    })
  } catch (error) {
    console.error('Paystack initialization request failed:', error)
    await admin.from('wallet_funding_payments').update({ status: 'failed' }).eq('reference', reference)
    return jsonResponse({ error: 'Could not reach Paystack. Please try again.' }, 502)
  }

  const result = await response.json().catch(() => null) as {
    status?: boolean
    data?: { authorization_url?: string; reference?: string }
  } | null
  if (!response.ok || !result?.status || !result.data?.authorization_url || result.data.reference !== reference) {
    await admin.from('wallet_funding_payments').update({ status: 'failed' }).eq('reference', reference)
    console.error('Paystack did not return a valid checkout session')
    return jsonResponse({ error: 'Could not start your Paystack checkout. Please try again.' }, 502)
  }

  return jsonResponse({ authorization_url: result.data.authorization_url })
})
