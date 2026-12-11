import { useCallback, useEffect, useState } from 'react'
import { Mail, RefreshCw, Users } from 'lucide-react'
import { supabase } from './lib/supabase'

type RecipientPreview = { recipientCount: number }
type SendResult = { accepted: number; total: number }

async function functionErrorMessage(error: { message: string; context?: unknown }) {
  if (error.context instanceof Response) {
    const body: unknown = await error.context.clone().json().catch(() => null)
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error
    }
  }
  return error.message
}

export default function AdminEmailCampaign() {
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [recipientCount, setRecipientCount] = useState<number | null>(null)
  const [loadingRecipients, setLoadingRecipients] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadRecipients = useCallback(async () => {
    if (!supabase) {
      setError('Email sending is unavailable because Supabase is not configured.')
      setLoadingRecipients(false)
      return
    }
    setLoadingRecipients(true)
    setError('')
    const { data, error: invokeError } = await supabase.functions.invoke<RecipientPreview>('admin-send-email', {
      body: { action: 'preview' },
    })
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      setRecipientCount(null)
    } else if (!data || !Number.isInteger(data.recipientCount) || data.recipientCount < 0) {
      setError('Could not read the recipient count from the email service.')
      setRecipientCount(null)
    } else {
      setRecipientCount(data.recipientCount)
    }
    setLoadingRecipients(false)
  }, [])

  useEffect(() => { void loadRecipients() }, [loadRecipients])

  async function sendEmail() {
    if (!supabase || recipientCount === null || recipientCount === 0 || !subject.trim() || !message.trim()) return
    const confirmed = window.confirm(
      `Send this email to all ${recipientCount.toLocaleString()} user accounts with an email address? Each recipient will get a separate email.`,
    )
    if (!confirmed) return

    setSending(true)
    setError('')
    setNotice('')
    const { data, error: invokeError } = await supabase.functions.invoke<SendResult>('admin-send-email', {
      body: {
        action: 'send',
        subject: subject.trim(),
        message: message.trim(),
        expectedRecipientCount: recipientCount,
      },
    })
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
    } else if (!data || !Number.isInteger(data.accepted) || !Number.isInteger(data.total)) {
      setError('The email service returned an unexpected response. Check the Resend dashboard before retrying.')
    } else {
      setNotice(`Resend accepted emails for ${data.accepted.toLocaleString()} of ${data.total.toLocaleString()} users.`)
    }
    setSending(false)
  }

  return <section className="admin-card admin-email-card">
    <div className="admin-card-head">
      <div><span>LMUSHUTTLES ANNOUNCEMENTS</span><h2>Compose an email</h2></div>
    </div>
    <div className="admin-email-audience">
      <div><Users size={17}/><span>{loadingRecipients ? 'Counting recipients…' : `${(recipientCount ?? 0).toLocaleString()} user accounts with an email address`}</span></div>
      <button className="button button-outline button-small" onClick={() => void loadRecipients()} disabled={loadingRecipients || sending}>
        <RefreshCw size={14}/> Refresh count
      </button>
    </div>
    <div className="admin-email-fields">
      <label>Subject
        <input value={subject} onChange={event => { setSubject(event.target.value); setError(''); setNotice('') }} maxLength={180} placeholder="A clear subject for your announcement"/>
      </label>
      <label>Message
        <textarea value={message} onChange={event => { setMessage(event.target.value); setError(''); setNotice('') }} maxLength={10000} rows={12} placeholder="Write your message to students, drivers, and admins..."/>
      </label>
    </div>
    <p className="admin-email-hint">Use this for service announcements and important updates. Messages are branded and sent separately, so recipients cannot see other users’ email addresses.</p>
    {error && <div className="dashboard-error" role="alert">{error}</div>}
    {notice && <div className="admin-notice" role="status">{notice}</div>}
    <div className="admin-email-actions">
      <span>{message.length.toLocaleString()} / 10,000 characters</span>
      <button className="button button-primary" onClick={() => void sendEmail()} disabled={sending || loadingRecipients || recipientCount === null || recipientCount === 0 || !subject.trim() || !message.trim()}>
        <Mail size={15}/>{sending ? 'Sending…' : `Send to all ${recipientCount?.toLocaleString() ?? 'users'}`}
      </button>
    </div>
  </section>
}
