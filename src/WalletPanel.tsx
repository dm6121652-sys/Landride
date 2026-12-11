import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ArrowDownLeft, ArrowUpRight, CreditCard, Plus, Search, Send, Wallet, X } from 'lucide-react'
import { supabase } from './lib/supabase'

type WalletTx = {
  id: string
  amount: number
  type: 'credit' | 'debit'
  description: string
  created_at: string
  reference: string | null
}
type Recipient = { display_name: string; matric_number: string }

const naira = (v: number) => `₦${Number(v).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`

const FUND_AMOUNTS = [500, 1000, 2000, 5000]

export default function WalletPanel({ session }: { session: Session }) {
  const [balance, setBalance] = useState<number | null>(null)
  const [transactions, setTransactions] = useState<WalletTx[]>([])
  const [loading, setLoading] = useState(true)
  const [txLoading, setTxLoading] = useState(true)
  const [error, setError] = useState('')

  /* Fund modal state */
  const [fundOpen, setFundOpen] = useState(false)
  const [fundAmount, setFundAmount] = useState('')
  const [fundBusy, setFundBusy] = useState(false)
  const [fundError, setFundError] = useState('')
  const [paymentMessage, setPaymentMessage] = useState('')
  const [paymentError, setPaymentError] = useState(false)
  const [recipientMatric, setRecipientMatric] = useState('')
  const [resolvedRecipient, setResolvedRecipient] = useState<Recipient | null>(null)
  const [lookupBusy, setLookupBusy] = useState(false)
  const [transferAmount, setTransferAmount] = useState('')
  const [transferBusy, setTransferBusy] = useState(false)
  const [transferError, setTransferError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const fetchBalance = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    const { data, error } = await supabase
      .from('wallets')
      .select('balance')
      .eq('student_id', session.user.id)
      .single()
    if (error && error.code !== 'PGRST116') {
      setError(error.message)
    } else {
      setBalance(data?.balance ?? 0)
      setError('')
    }
    setLoading(false)
  }, [session.user.id])

  async function lookupRecipient() {
    const matric = recipientMatric.trim().toUpperCase()
    if (matric.length < 3) { setTransferError('Enter the student’s matric number.'); return }
    if (!supabase) { setTransferError('LMUShuttles is not connected.'); return }
    setLookupBusy(true); setTransferError(''); setResolvedRecipient(null)
    const { data, error } = await supabase.rpc('resolve_student_recipient', { p_matric_number: matric })
    setLookupBusy(false)
    if (error) { setTransferError(error.message); return }
    const found = (data as Recipient[] | null)?.[0]
    if (!found) { setTransferError('No other student was found with that matric number.'); return }
    setResolvedRecipient(found)
  }

  async function sendToStudent() {
    const amount = Number(transferAmount)
    if (!resolvedRecipient) { setTransferError('Find and confirm the student first.'); return }
    if (!Number.isFinite(amount) || amount < 1 || Math.round(amount * 100) !== amount * 100) { setTransferError('Enter a valid amount of at least ₦1.'); return }
    if (!supabase) { setTransferError('LMUShuttles is not connected.'); return }
    if (!window.confirm(`Send ${naira(amount)} to ${resolvedRecipient.display_name} (${resolvedRecipient.matric_number})? Wallet transfers cannot be undone after they complete.`)) return
    setTransferBusy(true); setTransferError('')
    const { data, error } = await supabase.rpc('transfer_wallet_by_matric', { p_recipient_matric: resolvedRecipient.matric_number, p_amount: amount })
    setTransferBusy(false)
    if (error) { setTransferError(error.message); return }
    const result = data as { recipient_name?: string } | null
    setPaymentError(false)
    setPaymentMessage(`Sent ${naira(amount)} to ${result?.recipient_name ?? resolvedRecipient.display_name}.`)
    setRecipientMatric(''); setResolvedRecipient(null); setTransferAmount('')
    await Promise.all([fetchBalance(), fetchTransactions()])
  }

  const fetchTransactions = useCallback(async () => {
    if (!supabase) return
    setTxLoading(true)
    const { data, error } = await supabase
      .from('wallet_transactions')
      .select('id,amount,type,description,created_at,reference')
      .eq('student_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(30)
    if (!error) setTransactions((data ?? []) as WalletTx[])
    setTxLoading(false)
  }, [session.user.id])

  useEffect(() => {
    void fetchBalance()
    void fetchTransactions()

    const client = supabase
    if (!client) return
    const channel = client
      .channel(`wallet-${session.user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wallets', filter: `student_id=eq.${session.user.id}` }, () => { void fetchBalance() })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'wallet_transactions', filter: `student_id=eq.${session.user.id}` }, () => { void fetchTransactions() })
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [fetchBalance, fetchTransactions, session.user.id])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const reference = params.get('reference') || params.get('trxref')
    if (!reference) return

    params.delete('reference')
    params.delete('trxref')
    params.delete('status')
    const query = params.toString()
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)

    let active = true
    void (async () => {
      if (!supabase) {
        setPaymentError(true)
        setPaymentMessage('Could not verify the payment because LMUShuttles is not connected.')
        return
      }

      const { error } = await supabase.functions.invoke('verify-payment', { body: { reference } })
      if (!active) return
      if (error) {
        setPaymentError(true)
        setPaymentMessage(`Payment was not verified: ${error.message}`)
        return
      }

      setPaymentError(false)
      setPaymentMessage('Payment verified. Your wallet has been credited.')
      await Promise.all([fetchBalance(), fetchTransactions()])
    })()

    return () => { active = false }
  }, [fetchBalance, fetchTransactions])

  function openFund() {
    setFundOpen(true)
    setFundAmount('')
    setFundError('')
    setTimeout(() => inputRef.current?.focus(), 80)
  }

  function closeFund() {
    if (fundBusy) return
    setFundOpen(false)
  }

  async function submitFund() {
    const parsed = Number(fundAmount.replace(/,/g, ''))
    if (!fundAmount || !Number.isInteger(parsed) || parsed < 100) {
      setFundError('Enter a valid amount (minimum ₦100)')
      return
    }
    if (parsed > 100000) {
      setFundError('Maximum single top-up is ₦100,000')
      return
    }
    if (!supabase) { setFundError('Not connected'); return }

    setFundBusy(true)
    setFundError('')

    const { data, error } = await supabase.functions.invoke('initialize-payment', { body: { amount: parsed } })
    if (error) {
      setFundBusy(false)
      setFundError(error.message)
      return
    }

    const authorizationUrl = (data as { authorization_url?: unknown } | null)?.authorization_url
    let checkoutUrl: URL | null = null
    if (typeof authorizationUrl === 'string') {
      try {
        checkoutUrl = new URL(authorizationUrl)
      } catch {
        checkoutUrl = null
      }
    }
    if (!checkoutUrl || checkoutUrl.protocol !== 'https:' || checkoutUrl.hostname !== 'checkout.paystack.com') {
      setFundBusy(false)
      setFundError('Paystack did not return a valid checkout link. Please try again.')
      return
    }

    window.location.assign(checkoutUrl.href)
  }

  const creditTotal = transactions.filter(t => t.type === 'credit').reduce((s, t) => s + t.amount, 0)
  const debitTotal = transactions.filter(t => t.type === 'debit').reduce((s, t) => s + t.amount, 0)

  return (
    <div className="wallet-page">

      {/* Balance hero */}
      <div className="wallet-hero">
        <div className="wallet-hero-left">
          <span className="wallet-label">LMUShuttles Wallet</span>
          <div className="wallet-balance-row">
            {loading
              ? <span className="wallet-balance-skeleton" />
              : <strong className="wallet-balance">{naira(balance ?? 0)}</strong>}
          </div>
          {paymentMessage && <div className={paymentError ? 'dashboard-error' : 'auth-success'} role={paymentError ? 'alert' : 'status'}>{paymentMessage}</div>}
          <p className="wallet-sub">Available for campus rides</p>
        </div>
        <div className="wallet-hero-actions">
          <button className="button button-primary wallet-fund-btn" onClick={openFund}>
            <Plus size={16} /> Fund wallet
          </button>
        </div>
      </div>

      <section className="wallet-transfer-card reference-panel">
        <div className="wallet-account-heading"><span className="wallet-account-icon"><Send size={17}/></span><div><strong>Send money to a student</strong><span>Look them up by matric number, confirm their name, then send from your wallet.</span></div></div>
        <div className="wallet-recipient-lookup">
          <label className="form-label" htmlFor="transfer-matric">Recipient matric number</label>
          <div className="wallet-recipient-input-row"><input id="transfer-matric" className="wallet-transfer-input" autoComplete="off" placeholder="Enter their matric number" value={recipientMatric} onChange={event => { setRecipientMatric(event.target.value); setResolvedRecipient(null); setTransferAmount(''); setTransferError('') }} onKeyDown={event => { if (event.key === 'Enter') void lookupRecipient() }}/><button className="button button-secondary wallet-transfer-toggle" type="button" onClick={() => void lookupRecipient()} disabled={lookupBusy || recipientMatric.trim().length < 3}>{lookupBusy ? 'Searching…' : <><Search size={15}/> Find student</>}</button></div>
        </div>
        {resolvedRecipient && <div className="wallet-recipient-confirm"><span className="wallet-recipient-avatar">{resolvedRecipient.display_name.trim().charAt(0).toUpperCase()}</span><div><strong>{resolvedRecipient.display_name}</strong><span>{resolvedRecipient.matric_number}</span></div><span className="recipient-confirmed-label">Student found</span></div>}
        {resolvedRecipient && <div className="wallet-transfer-form"><label className="form-label" htmlFor="transfer-amount">Amount to send</label><div className="wallet-amount-input-wrap"><span className="wallet-amount-prefix">₦</span><input id="transfer-amount" className="wallet-amount-input" type="number" min="1" step="0.01" placeholder="0.00" value={transferAmount} onChange={event => setTransferAmount(event.target.value)}/></div><button className="button button-primary wallet-fund-submit" type="button" disabled={transferBusy || !transferAmount} onClick={() => void sendToStudent()}>{transferBusy ? 'Sending…' : 'Review and send'}</button></div>}
        {transferError && <div className="dashboard-error" role="alert">{transferError}</div>}
        <p className="wallet-transfer-footnote">Transfers move money between LMUShuttles wallets. Add funds to your wallet first if needed.</p>
      </section>

      {/* Stat chips */}
      <div className="wallet-stats">
        <div className="wallet-stat-chip">
          <span className="wsc-icon wsc-icon-credit"><ArrowDownLeft size={15} /></span>
          <div>
            <strong>{naira(creditTotal)}</strong>
            <span>Total funded</span>
          </div>
        </div>
        <div className="wallet-stat-chip">
          <span className="wsc-icon wsc-icon-debit"><ArrowUpRight size={15} /></span>
          <div>
            <strong>{naira(debitTotal)}</strong>
            <span>Total spent</span>
          </div>
        </div>
        <div className="wallet-stat-chip">
          <span className="wsc-icon"><Wallet size={15} /></span>
          <div>
            <strong>{transactions.length}</strong>
            <span>Transactions</span>
          </div>
        </div>
      </div>

      {/* Transaction history */}
      <section className="reference-panel wallet-tx-panel">
        <div className="panel-heading">
          <div>
            <span className="section-kicker">TRANSACTION HISTORY</span>
            <h2>Recent activity</h2>
          </div>
        </div>

        {error && <div className="dashboard-error">{error}</div>}

        {txLoading ? (
          <div className="rides-empty">Loading transactions…</div>
        ) : transactions.length === 0 ? (
          <div className="rides-empty">
            <Wallet size={22} />
            <strong>No transactions yet</strong>
            <span>Fund your wallet to get started.</span>
            <button className="button button-primary button-small" onClick={openFund}>
              <Plus size={14} /> Fund wallet
            </button>
          </div>
        ) : (
          <div className="wallet-tx-list">
            {transactions.map(tx => (
              <div className="wallet-tx-row" key={tx.id}>
                <span className={`wallet-tx-icon ${tx.type === 'credit' ? 'tx-credit' : 'tx-debit'}`}>
                  {tx.type === 'credit' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                </span>
                <div className="wallet-tx-info">
                  <strong>{tx.description}</strong>
                  <span>{new Date(tx.created_at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                </div>
                <span className={`wallet-tx-amount ${tx.type === 'credit' ? 'tx-credit' : 'tx-debit'}`}>
                  {tx.type === 'credit' ? '+' : '−'}{naira(tx.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Fund modal */}
      {fundOpen && (
        <div className="wallet-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeFund() }}>
          <div className="wallet-modal" role="dialog" aria-modal="true" aria-labelledby="fund-modal-title">
            <div className="wallet-modal-head">
              <div>
                <span className="section-kicker">ADD MONEY</span>
                <h2 id="fund-modal-title">Fund your wallet</h2>
              </div>
              <button className="shuttle-dialog-close" onClick={closeFund} aria-label="Close" disabled={fundBusy}>
                <X size={18} />
              </button>
            </div>

            <p className="wallet-modal-desc">
              Choose an amount or enter a custom value. Your wallet is credited after Paystack confirms payment.
            </p>

            {/* Quick amounts */}
            <div className="wallet-quick-amounts">
              {FUND_AMOUNTS.map(amt => (
                <button
                  key={amt}
                  className={`wallet-quick-chip ${fundAmount === String(amt) ? 'is-selected' : ''}`}
                  onClick={() => { setFundAmount(String(amt)); setFundError('') }}
                >
                  ₦{amt.toLocaleString()}
                </button>
              ))}
            </div>

            {/* Custom input */}
            <label className="form-label" htmlFor="fund-amount-input">Or enter amount</label>
            <div className="wallet-amount-input-wrap">
              <span className="wallet-amount-prefix">₦</span>
              <input
                ref={inputRef}
                id="fund-amount-input"
                className="wallet-amount-input"
                type="number"
                min="100"
                max="100000"
                step="50"
                placeholder="0.00"
                value={fundAmount}
                onChange={e => { setFundAmount(e.target.value); setFundError('') }}
                onKeyDown={e => { if (e.key === 'Enter') void submitFund() }}
              />
            </div>

            {fundError && <div className="dashboard-error" role="alert">{fundError}</div>}

            <div className="wallet-modal-notice">
              <CreditCard size={13} />
              <span>You will complete payment securely on Paystack.</span>
            </div>

            <button
              className="button button-primary wallet-fund-submit"
              onClick={() => void submitFund()}
              disabled={fundBusy || !fundAmount}
            >
              {fundBusy ? 'Processing…' : `Add ${fundAmount ? `₦${Number(fundAmount).toLocaleString()}` : 'funds'} →`}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
