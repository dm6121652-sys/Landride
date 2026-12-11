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

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character)
}

function providerError(payload: unknown, status: number) {
  if (isRecord(payload)) {
    if (typeof payload.message === 'string') return payload.message
    if (isRecord(payload.error) && typeof payload.error.message === 'string') return payload.error.message
  }
  return `Resend returned HTTP ${status}.`
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const authorization = request.headers.get('Authorization')
  if (!authorization) return jsonResponse({ error: 'Sign in as an admin to send email' }, 401)

  let body: Record<string, unknown>
  try {
    const parsed: unknown = await request.json()
    if (!isRecord(parsed)) return jsonResponse({ error: 'Invalid request body' }, 400)
    body = parsed
  } catch {
    return jsonResponse({ error: 'Invalid request body' }, 400)
  }

  if (body.action !== 'preview' && body.action !== 'send') {
    return jsonResponse({ error: 'Choose preview or send' }, 400)
  }
  const isSending = body.action === 'send'
  const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  const expectedRecipientCount = typeof body.expectedRecipientCount === 'number' ? body.expectedRecipientCount : null
  if (isSending && (!subject || subject.length > 180 || /[\r\n]/.test(subject))) {
    return jsonResponse({ error: 'Enter a subject between 1 and 180 characters' }, 400)
  }
  if (isSending && (!message || message.length > 10_000)) {
    return jsonResponse({ error: 'Enter a message between 1 and 10,000 characters' }, 400)
  }
  if (isSending && (expectedRecipientCount === null || !Number.isSafeInteger(expectedRecipientCount) || expectedRecipientCount < 0)) {
    return jsonResponse({ error: 'Refresh the recipient count before sending' }, 400)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Admin email is missing Supabase function configuration')
    return jsonResponse({ error: 'Email service is not configured. Please contact support.' }, 500)
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  const { data: userResult, error: userError } = await userClient.auth.getUser()
  if (userError || !userResult.user) return jsonResponse({ error: 'Your session is invalid. Sign in again.' }, 401)

  const admin = createClient(supabaseUrl, serviceRoleKey)
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('role')
    .eq('id', userResult.user.id)
    .single()
  if (profileError) {
    console.error('Could not verify email sender role:', profileError.message)
    return jsonResponse({ error: 'Could not verify your admin account. Please try again.' }, 500)
  }
  if (profile.role !== 'admin') return jsonResponse({ error: 'Only admins can send email to users' }, 403)

  const resendApiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('EMAIL_FROM')
  if (isSending && (!resendApiKey || !from)) {
    console.error('Admin email is missing Resend configuration')
    return jsonResponse({ error: 'Resend is not configured. Contact the project administrator.' }, 500)
  }

  const recipients = new Set<string>()
  const pageSize = 1000
  let reachedEnd = false
  for (let page = 1; page <= 100; page += 1) {
    const { data, error: listError } = await admin.auth.admin.listUsers({ page, perPage: pageSize })
    if (listError) {
      console.error('Could not load user email recipients:', listError.message)
      return jsonResponse({ error: 'Could not load the user email list. Please try again.' }, 502)
    }

    for (const user of data.users) {
      const email = user.email?.trim()
      if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) recipients.add(email)
    }
    if (data.users.length < pageSize) {
      reachedEnd = true
      break
    }
  }
  if (!reachedEnd) {
    return jsonResponse({ error: 'The user list is too large to send in one campaign. Please contact support.' }, 413)
  }

  const recipientEmails = [...recipients]
  if (!isSending) return jsonResponse({ recipientCount: recipientEmails.length })
  if (recipientEmails.length !== expectedRecipientCount) {
    return jsonResponse({ error: 'The recipient count changed. Refresh the count and confirm the send again.' }, 409)
  }
  if (!recipientEmails.length) return jsonResponse({ error: 'There are no user email addresses to send to.' }, 400)

  const safeSubject = escapeHtml(subject)
  const safeMessage = escapeHtml(message).replace(/\r\n?|\n/g, '<br>')
  const html = `<div style="background:#f4f7f5;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#14251b"><div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #dfe8e2;border-radius:16px;overflow:hidden"><div style="padding:20px 28px;background:#075d36;color:#ffffff;font-size:20px;font-weight:700">LMUShuttles</div><div style="padding:30px 28px"><h1 style="margin:0 0 20px;font-size:22px;line-height:1.35">${safeSubject}</h1><p style="margin:0;font-size:15px;line-height:1.7">${safeMessage}</p></div><div style="padding:16px 28px;border-top:1px solid #edf1ed;color:#69776e;font-size:12px">You’re receiving this email because you have an LMUShuttles account.</div></div></div>`
  const text = `LMUShuttles\n\n${subject}\n\n${message}\n\nYou’re receiving this email because you have an LMUShuttles account.`
  let accepted = 0

  for (let offset = 0; offset < recipientEmails.length; offset += 100) {
    const batch = recipientEmails.slice(offset, offset + 100).map(email => ({
      from,
      to: [email],
      subject,
      html,
      text,
    }))
    let response: Response
    try {
      response = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(batch),
      })
    } catch (error) {
      console.error('Could not reach Resend:', error)
      return jsonResponse({
        error: `Email delivery stopped after Resend accepted ${accepted} of ${recipientEmails.length} emails. Check the Resend dashboard before retrying.`,
      }, 502)
    }

    const result: unknown = await response.json().catch(() => null)
    const batchResult = isRecord(result) && Array.isArray(result.data) ? result.data : null
    if (!response.ok || !batchResult || batchResult.length !== batch.length) {
      const detail = providerError(result, response.status)
      console.error('Resend batch failed:', response.status, detail)
      return jsonResponse({
        error: `Email delivery stopped after Resend accepted ${accepted} of ${recipientEmails.length} emails. ${detail} Check the Resend dashboard before retrying.`,
      }, 502)
    }
    accepted += batchResult.length
    if (offset + 100 < recipientEmails.length) await new Promise(resolve => setTimeout(resolve, 600))
  }

  return jsonResponse({ accepted, total: recipientEmails.length })
})
