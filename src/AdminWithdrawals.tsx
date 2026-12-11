import { useCallback, useEffect, useState } from 'react'
import { ArrowDownToLine, RefreshCw, ShieldCheck } from 'lucide-react'
import { supabase } from './lib/supabase'

type Summary = {
  gross_collected: number
  refunded: number
  withdrawn: number
  reserved: number
  available: number
}
type Bank = { name: string; code: string }
type Withdrawal = {
  id: string
  amount: number
  status: string
  reference: string
  recipient_name: string
  bank_name: string
  account_last4: string
  failure_reason: string | null
  created_at: string
}

const naira = (value: number) => `₦${Number(value).toLocaleString('en-NG')}`

async function functionErrorMessage(error: { message: string; context?: unknown }) {
  if (error.context instanceof Response) {
    const body: unknown = await error.context.clone().json().catch(() => null)
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error
    }
  }
  return error.message
}

export default function AdminWithdrawals() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [banks, setBanks] = useState<Bank[]>([])
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([])
  const [amount, setAmount] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [bankCode, setBankCode] = useState('')
  const [accountName, setAccountName] = useState('')
  const [otp, setOtp] = useState('')
  const [pendingReference, setPendingReference] = useState('')
  const [checkingReference, setCheckingReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    setError('')
    const [summaryResult, withdrawalResult] = await Promise.all([
      supabase.rpc('admin_service_fee_summary'),
      supabase.from('service_fee_withdrawals')
        .select('id,amount,status,reference,recipient_name,bank_name,account_last4,failure_reason,created_at')
        .order('created_at', { ascending: false })
        .limit(25),
    ])
    if (summaryResult.error) setError(summaryResult.error.message)
    else setSummary((summaryResult.data?.[0] ?? null) as Summary | null)
    if (withdrawalResult.error) setError(withdrawalResult.error.message)
    else setWithdrawals((withdrawalResult.data ?? []) as Withdrawal[])
    setLoading(false)
  }, [])

  const loadBanks = useCallback(async () => {
    if (!supabase) return
    const { data, error: invokeError } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'banks' },
    })
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      return
    }
    const result = data as { banks?: Bank[] } | null
    setBanks(result?.banks ?? [])
    if (!result?.banks?.length) setError('Paystack returned no Nigerian banks. Check the Paystack transfer configuration.')
  }, [])

  useEffect(() => {
    void refresh()
    void loadBanks()
  }, [loadBanks, refresh])

  async function resolveAccount() {
    if (!supabase || !bankCode || !/^\d{10}$/.test(accountNumber)) {
      setError('Choose a bank and enter a 10-digit account number.')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    const { data, error: invokeError } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'resolve', bankCode, accountNumber },
    })
    setBusy(false)
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      setAccountName('')
      return
    }
    setAccountName((data as { accountName?: string } | null)?.accountName ?? '')
    if (!((data as { accountName?: string } | null)?.accountName)) {
      setError('Could not verify that account.')
      return
    }
    setNotice('Account verified. Confirm the recipient name before withdrawing.')
  }

  async function submitWithdrawal() {
    if (!supabase || !summary) return
    const parsedAmount = Number(amount)
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount < 100) {
      setError('Enter a whole-naira amount of at least ₦100.')
      return
    }
    if (parsedAmount > Number(summary.available)) {
      setError('That amount is more than the available service-fee balance.')
      return
    }
    if (!bankCode || !/^\d{10}$/.test(accountNumber) || !accountName) {
      setError('Verify the destination bank account before withdrawing.')
      return
    }
    if (!window.confirm(`Withdraw ${naira(parsedAmount)} to ${accountName} (${banks.find(bank => bank.code === bankCode)?.name}, ending ${accountNumber.slice(-4)})?`)) return

    setBusy(true)
    setError('')
    setNotice('')
    const { data, error: invokeError } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'withdraw', amount: parsedAmount, bankCode, accountNumber },
    })
    setBusy(false)
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      await refresh()
      return
    }
    const result = data as { status?: string; reference?: string; message?: string } | null
    if (result?.status === 'otp_required' && result.reference) {
      setPendingReference(result.reference)
      setNotice(result.message ?? 'Enter the Paystack transfer OTP to continue.')
    } else {
      setNotice(result?.message ?? 'Withdrawal submitted.')
      setAmount('')
      setAccountNumber('')
      setAccountName('')
      setBankCode('')
    }
    await refresh()
  }

  async function finalizeWithdrawal() {
    if (!supabase || !pendingReference || !/^\d{4,8}$/.test(otp)) {
      setError('Enter the Paystack OTP sent for this transfer.')
      return
    }
    setBusy(true)
    setError('')
    const { data, error: invokeError } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'finalize', reference: pendingReference, otp },
    })
    setBusy(false)
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      return
    }
    const result = data as { message?: string } | null
    setNotice(result?.message ?? 'OTP submitted.')
    setOtp('')
    setPendingReference('')
    await refresh()
  }

  async function checkWithdrawal(reference: string) {
    if (!supabase) return
    setCheckingReference(reference)
    setError('')
    const { data, error: invokeError } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'check', reference },
    })
    setCheckingReference('')
    if (invokeError) {
      setError(await functionErrorMessage(invokeError))
      return
    }
    const result = data as { status?: string } | null
    if (result?.status === 'otp_required') setPendingReference(reference)
    else if (result?.status === 'success' || result?.status === 'failed' || result?.status === 'reversed') {
      setPendingReference('')
      setOtp('')
    }
    setNotice(result?.status ? `Paystack transfer status: ${result.status.replace('_', ' ')}.` : 'Transfer checked.')
    await refresh()
  }

  return <div className="admin-two-col">
    <section className="admin-card">
      <div className="admin-card-head">
        <div><span>AVAILABLE FEES</span><h2>Withdraw service fees</h2></div>
        <button className="admin-inline-link" onClick={() => void refresh()} aria-label="Refresh withdrawal totals">
          <RefreshCw size={15}/>
        </button>
      </div>
      {summary && <div className="admin-withdrawal-balances">
        <div><span>Available</span><strong>{naira(summary.available)}</strong></div>
        <div><span>Collected</span><strong>{naira(summary.gross_collected - summary.refunded)}</strong></div>
        <div><span>Withdrawn</span><strong>{naira(summary.withdrawn)}</strong></div>
      </div>}
      <p className="admin-withdrawal-help"><ShieldCheck size={15}/> Fees become withdrawable after pickup, completion, or no-show so a pre-pickup cancellation can still be refunded. Account numbers are sent securely to Paystack and are not stored by LMUShuttles.</p>
      <div className="admin-form">
        <label>Amount (₦)<input type="number" min="100" step="1" value={amount} onChange={event => setAmount(event.target.value)} placeholder="100"/></label>
        <label>Bank<select value={bankCode} onChange={event => { setBankCode(event.target.value); setAccountName('') }}>
          <option value="">Choose a bank</option>{banks.map(bank => <option key={bank.code} value={bank.code}>{bank.name}</option>)}
        </select></label>
        <label>Account number<input inputMode="numeric" autoComplete="off" value={accountNumber} maxLength={10} onChange={event => { setAccountNumber(event.target.value.replace(/\D/g, '')); setAccountName('') }} placeholder="10-digit account number"/></label>
        <button className="button button-outline" onClick={() => void resolveAccount()} disabled={busy || !bankCode || accountNumber.length !== 10}>
          {busy ? 'Checking…' : 'Verify account'}
        </button>
        {accountName && <div className="admin-account-confirmation">Verified recipient: <strong>{accountName}</strong></div>}
        <button className="button button-primary" onClick={() => void submitWithdrawal()} disabled={busy || !summary || !accountName || !amount}>
          <ArrowDownToLine size={15}/>{busy ? 'Processing…' : 'Withdraw to verified account'}
        </button>
      </div>
      {pendingReference && <div className="admin-form admin-otp-form">
        <label>Paystack transfer OTP<input inputMode="numeric" autoComplete="one-time-code" value={otp} maxLength={8} onChange={event => setOtp(event.target.value.replace(/\D/g, ''))} placeholder="Enter OTP"/></label>
        <button className="button button-primary" onClick={() => void finalizeWithdrawal()} disabled={busy || otp.length < 4}>Confirm transfer</button>
      </div>}
      {loading && <div className="admin-empty">Loading service-fee balance…</div>}
      {error && <div className="dashboard-error" role="alert">{error}</div>}
      {notice && <div className="admin-notice" role="status">{notice}</div>}
    </section>

    <section className="admin-card">
      <div className="admin-card-head"><div><span>PAYSTACK TRANSFERS</span><h2>Withdrawal history</h2></div></div>
      {withdrawals.length ? withdrawals.map(withdrawal => <div className="admin-list-row" key={withdrawal.id}>
        <ArrowDownToLine size={16}/>
        <div><strong>{naira(withdrawal.amount)} · {withdrawal.recipient_name}</strong>
          <small>{withdrawal.bank_name} ···· {withdrawal.account_last4} · {withdrawal.status.replace('_', ' ')} · {new Date(withdrawal.created_at).toLocaleString()}</small>
          {withdrawal.failure_reason && <small>{withdrawal.failure_reason}</small>}
        </div>
        {['processing', 'otp_required'].includes(withdrawal.status) && <button
          className="admin-inline-link"
          onClick={() => void checkWithdrawal(withdrawal.reference)}
          disabled={busy || checkingReference !== ''}
        >{checkingReference === withdrawal.reference ? 'Checking…' : 'Check status'}</button>}
      </div>) : <div className="admin-empty">No withdrawals yet.</div>}
    </section>
  </div>
}
