import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Bank, DriverEarning, DriverEarningsSummary, DriverWithdrawal } from '../types'
import { supabase } from '../supabase'

type WalletTabProps = {
  summary: DriverEarningsSummary | null
  earnings: DriverEarning[]
  withdrawals: DriverWithdrawal[]
  loading: boolean
  error: string
  onRefresh: () => Promise<void>
}

const formatNaira = (amount: number) => `₦${Number(amount).toLocaleString('en-NG')}`
const formatShortDate = (iso: string) =>
  new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

async function functionErrorMessage(error: { message: string; context?: unknown }) {
  if (error.context instanceof Response) {
    const body: unknown = await error.context.clone().json().catch(() => null)
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error
    }
  }
  return error.message
}

export function WalletTab({ summary, earnings, withdrawals, loading, error, onRefresh }: WalletTabProps) {
  const [banks, setBanks] = useState<Bank[]>([])
  const [bankSearch, setBankSearch] = useState('')
  const [bankCode, setBankCode] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [accountName, setAccountName] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [otp, setOtp] = useState('')
  const [pendingReference, setPendingReference] = useState('')
  const [checkingReference, setCheckingReference] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [showBankOptions, setShowBankOptions] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)

  const availableBalance = summary?.available ?? 0
  const selectedBank = banks.find(bank => bank.code === bankCode)
  const bankMatches = useMemo(() => {
    const query = bankSearch.trim().toLowerCase()
    if (!query) return banks.slice(0, 8)
    return banks.filter(bank => bank.name.toLowerCase().includes(query)).slice(0, 8)
  }, [bankSearch, banks])

  useEffect(() => {
    let active = true
    void supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'banks', accountType: 'driver' },
    }).then(async ({ data, error }) => {
      if (!active) return
      if (error) {
        setFeedback({ text: await functionErrorMessage(error), isError: true })
        return
      }
      const result = data as { banks?: Bank[] } | null
      setBanks(result?.banks ?? [])
      if (!result?.banks?.length) {
        setFeedback({ text: 'Paystack returned no Nigerian banks. Check the transfer configuration.', isError: true })
      }
    })
    return () => { active = false }
  }, [])

  async function resolveAccount() {
    if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
      setFeedback({ text: 'Choose a bank and enter a 10-digit account number.', isError: true })
      return
    }
    setBusy(true)
    setFeedback(null)
    const { data, error } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'resolve', accountType: 'driver', bankCode, accountNumber },
    })
    setBusy(false)
    if (error) {
      setAccountName('')
      setFeedback({ text: await functionErrorMessage(error), isError: true })
      return
    }
    const result = data as { accountName?: string } | null
    if (!result?.accountName) {
      setAccountName('')
      setFeedback({ text: 'Paystack could not verify that bank account.', isError: true })
      return
    }
    setAccountName(result.accountName)
    setFeedback({ text: 'Account verified. Confirm the recipient name before withdrawing.', isError: false })
  }

  async function submitWithdrawal(amount: number) {
    setBusy(true)
    setFeedback(null)
    const { data, error } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'withdraw', accountType: 'driver', amount, bankCode, accountNumber },
    })
    setBusy(false)
    if (error) {
      setFeedback({ text: await functionErrorMessage(error), isError: true })
      await onRefresh()
      return
    }
    const result = data as { status?: string; reference?: string; message?: string } | null
    if (result?.status === 'otp_required' && result.reference) {
      setPendingReference(result.reference)
    } else {
      setAccountNumber('')
      setAccountName('')
      setBankCode('')
      setBankSearch('')
      setAmountInput('')
    }
    setFeedback({ text: result?.message ?? 'Withdrawal submitted.', isError: false })
    await onRefresh()
  }

  function confirmWithdrawal() {
    const amount = Number(amountInput)
    if (!Number.isSafeInteger(amount) || amount < 500) {
      setFeedback({ text: 'Enter a whole-naira amount of at least ₦500.', isError: true })
      return
    }
    if (amount > availableBalance) {
      setFeedback({ text: 'That amount is more than your available earnings.', isError: true })
      return
    }
    if (!bankCode || !/^\d{10}$/.test(accountNumber) || !accountName) {
      setFeedback({ text: 'Verify the destination bank account before withdrawing.', isError: true })
      return
    }

    Alert.alert(
      'Confirm withdrawal',
      `Withdraw ${formatNaira(amount)} to ${accountName} (${selectedBank?.name ?? bankSearch}, ending ${accountNumber.slice(-4)})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Withdraw', onPress: () => { void submitWithdrawal(amount) } },
      ],
    )
  }

  async function finalizeWithdrawal() {
    if (!pendingReference || !/^\d{4,8}$/.test(otp)) {
      setFeedback({ text: 'Enter the Paystack transfer OTP.', isError: true })
      return
    }
    setBusy(true)
    const { data, error } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'finalize', accountType: 'driver', reference: pendingReference, otp },
    })
    setBusy(false)
    if (error) {
      setFeedback({ text: await functionErrorMessage(error), isError: true })
      return
    }
    const result = data as { message?: string } | null
    setPendingReference('')
    setOtp('')
    setFeedback({ text: result?.message ?? 'OTP submitted.', isError: false })
    await onRefresh()
  }

  async function checkWithdrawal(reference: string) {
    setCheckingReference(reference)
    const { data, error } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'check', accountType: 'driver', reference },
    })
    setCheckingReference('')
    if (error) {
      setFeedback({ text: await functionErrorMessage(error), isError: true })
      return
    }
    const result = data as { status?: string } | null
    if (result?.status === 'otp_required') setPendingReference(reference)
    else if (['success', 'failed', 'reversed'].includes(result?.status ?? '')) {
      setPendingReference('')
      setOtp('')
    }
    setFeedback({
      text: result?.status ? `Paystack transfer status: ${result.status.replace('_', ' ')}.` : 'Transfer checked.',
      isError: false,
    })
    await onRefresh()
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>DRIVER WALLET</Text>
        <Text style={styles.title}>Earnings & Payouts</Text>
        <Text style={styles.subtitle}>Ride fares are charged from student wallets and become withdrawable after you complete the ride.</Text>
      </View>
      {!!error && <Text style={styles.errorBanner}>{error}</Text>}

      <View style={styles.balanceCard}>
        <View style={styles.balanceTop}>
          <View>
            <Text style={styles.balanceLabel}>AVAILABLE BALANCE</Text>
            <Text style={styles.balanceAmount}>{formatNaira(availableBalance)}</Text>
          </View>
          <Pressable
            onPress={() => { setFeedback(null); setShowForm(current => !current) }}
            style={({ pressed }) => [styles.withdrawPill, pressed && styles.pressed]}
          >
            <Text style={styles.withdrawPillText}>{showForm ? 'Close' : 'Withdraw'}</Text>
          </Pressable>
        </View>
        <View style={styles.statsRow}>
          <View style={styles.statBox}><Text style={styles.statLabel}>TOTAL EARNED</Text><Text style={styles.statValue}>{formatNaira(summary?.total_earned ?? 0)}</Text></View>
          <View style={styles.statDivider}/>
          <View style={styles.statBox}><Text style={styles.statLabel}>PENDING RIDES</Text><Text style={styles.statValue}>{formatNaira(summary?.pending ?? 0)}</Text></View>
          <View style={styles.statDivider}/>
          <View style={styles.statBox}><Text style={styles.statLabel}>WITHDRAWN</Text><Text style={styles.statValue}>{formatNaira(summary?.withdrawn ?? 0)}</Text></View>
        </View>
      </View>

      {feedback && <Text style={feedback.isError ? styles.errorBanner : styles.successBanner}>{feedback.text}</Text>}

      {showForm && (
        <View style={styles.withdrawCard}>
          <Text style={styles.cardTitle}>Withdraw to your bank</Text>
          <Text style={styles.cardSub}>Minimum withdrawal: ₦500. Your full account number is sent to Paystack for verification and is not stored by Landride.</Text>
          <Text style={styles.inputLabel}>BANK</Text>
          <TextInput
            value={selectedBank?.name ?? bankSearch}
            onChangeText={value => {
              setBankSearch(value)
              setBankCode('')
              setAccountName('')
              setShowBankOptions(true)
            }}
            onFocus={() => setShowBankOptions(true)}
            placeholder="Search for your bank"
            placeholderTextColor="#87938b"
            style={styles.input}
          />
          {showBankOptions && bankMatches.length > 0 && (
            <View style={styles.bankOptions}>
              {bankMatches.map(bank => (
                <Pressable key={bank.code} onPress={() => {
                  setBankCode(bank.code)
                  setBankSearch(bank.name)
                  setAccountName('')
                  setShowBankOptions(false)
                }} style={styles.bankOption}>
                  <Text style={styles.bankOptionText}>{bank.name}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <Text style={styles.inputLabel}>ACCOUNT NUMBER</Text>
          <TextInput
            keyboardType="numeric"
            maxLength={10}
            value={accountNumber}
            onChangeText={value => { setAccountNumber(value.replace(/\D/g, '')); setAccountName('') }}
            placeholder="10-digit account number"
            placeholderTextColor="#87938b"
            style={styles.input}
          />
          <Pressable onPress={() => void resolveAccount()} disabled={busy || !bankCode || accountNumber.length !== 10} style={[styles.secondaryBtn, (busy || !bankCode || accountNumber.length !== 10) && styles.disabled]}>
            {busy ? <ActivityIndicator color="#0b7540"/> : <Text style={styles.secondaryBtnText}>Verify bank account</Text>}
          </Pressable>
          {!!accountName && <Text style={styles.verifiedAccount}>Verified account: {accountName}</Text>}
          <Text style={styles.inputLabel}>AMOUNT (₦)</Text>
          <TextInput keyboardType="numeric" value={amountInput} onChangeText={setAmountInput} placeholder="500" placeholderTextColor="#87938b" style={styles.input}/>
          <View style={styles.quickRow}>
            {[500, 1000, 2500].map(amount => <Pressable key={amount} onPress={() => setAmountInput(String(amount))} style={styles.quickChip}><Text style={styles.quickChipText}>{formatNaira(amount)}</Text></Pressable>)}
            <Pressable onPress={() => setAmountInput(String(Math.floor(availableBalance)))} style={styles.quickChip}><Text style={styles.quickChipText}>Max</Text></Pressable>
          </View>
          <Pressable onPress={confirmWithdrawal} disabled={busy || !accountName || !amountInput} style={[styles.primaryBtn, (busy || !accountName || !amountInput) && styles.disabled]}>
            {busy ? <ActivityIndicator color="#fff"/> : <Text style={styles.primaryBtnText}>Confirm withdrawal</Text>}
          </Pressable>
        </View>
      )}

      {pendingReference && (
        <View style={styles.withdrawCard}>
          <Text style={styles.cardTitle}>Paystack transfer OTP</Text>
          <TextInput keyboardType="numeric" maxLength={8} value={otp} onChangeText={value => setOtp(value.replace(/\D/g, ''))} placeholder="Enter OTP" placeholderTextColor="#87938b" style={styles.input}/>
          <Pressable onPress={() => void finalizeWithdrawal()} disabled={busy || otp.length < 4} style={[styles.primaryBtn, (busy || otp.length < 4) && styles.disabled]}>
            {busy ? <ActivityIndicator color="#fff"/> : <Text style={styles.primaryBtnText}>Confirm transfer</Text>}
          </Pressable>
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Recent withdrawals</Text>
        {withdrawals.length === 0 ? (
          <View style={styles.emptyBox}><Text style={styles.emptyTitle}>No withdrawals yet</Text><Text style={styles.emptyText}>Your Paystack transfer history will appear here.</Text></View>
        ) : (
          <View style={styles.listCard}>
            {withdrawals.map((item, index) => (
              <View key={item.id} style={[styles.row, index > 0 && styles.rowBorder]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{item.bank_name} ···· {item.account_last4}</Text>
                  <Text style={styles.rowMeta}>{item.recipient_name} · {formatShortDate(item.created_at)}</Text>
                  {!!item.failure_reason && <Text style={styles.errorMeta}>{item.failure_reason}</Text>}
                  {['processing', 'otp_required'].includes(item.status) && (
                    <Pressable onPress={() => void checkWithdrawal(item.reference)} disabled={checkingReference !== ''} style={styles.statusAction}>
                      <Text style={styles.statusActionText}>{checkingReference === item.reference ? 'Checking…' : 'Check transfer status'}</Text>
                    </Pressable>
                  )}
                  {item.status === 'otp_required' && !pendingReference && (
                    <Pressable onPress={() => void checkWithdrawal(item.reference)} style={styles.statusAction}><Text style={styles.statusActionText}>Continue OTP verification</Text></Pressable>
                  )}
                </View>
                <View style={styles.rowRight}>
                  <Text style={styles.rowAmount}>-{formatNaira(item.amount)}</Text>
                  <Text style={styles.rowStatus}>{item.status.replace('_', ' ')}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Ride earnings</Text>
        {loading ? (
          <View style={styles.emptyBox}><ActivityIndicator color="#0b7540"/><Text style={styles.emptyText}>Loading earnings…</Text></View>
        ) : earnings.length === 0 ? (
          <View style={styles.emptyBox}><Text style={styles.emptyTitle}>No ride earnings yet</Text><Text style={styles.emptyText}>Completed rides will appear here once a shuttle fare is configured.</Text></View>
        ) : (
          <View style={styles.listCard}>
            {earnings.map((earning, index) => (
              <View key={earning.booking_id} style={[styles.row, index > 0 && styles.rowBorder]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{earning.pickup_name} → {earning.dropoff_name}</Text>
                  <Text style={styles.rowMeta}>{earning.seats} {earning.seats === 1 ? 'seat' : 'seats'} · {formatShortDate(earning.available_at ?? earning.created_at)}</Text>
                </View>
                <View style={styles.rowRight}>
                  <Text style={[styles.rowAmount, earning.status === 'refunded' && styles.refundedAmount]}>
                    {earning.status === 'refunded' ? 'Refunded' : `+${formatNaira(earning.amount)}`}
                  </Text>
                  <Text style={styles.rowStatus}>{earning.status}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { marginTop: 14, marginBottom: 14 },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 1.1, color: '#0b7540' },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.8, color: '#182a20', marginTop: 4 },
  subtitle: { fontSize: 13, lineHeight: 19, color: '#69776e', marginTop: 4 },
  balanceCard: { backgroundColor: '#073d2a', borderRadius: 22, padding: 20, shadowColor: '#073d2a', shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  balanceTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  balanceLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.1, color: '#9ec5b0' },
  balanceAmount: { fontSize: 32, fontWeight: '800', letterSpacing: -1, color: '#fff', marginTop: 4 },
  withdrawPill: { backgroundColor: '#0b8a4b', paddingHorizontal: 16, paddingVertical: 11, borderRadius: 12 },
  withdrawPillText: { fontSize: 13, fontWeight: '800', color: '#fff' },
  pressed: { opacity: 0.85 },
  statsRow: { marginTop: 18, paddingTop: 14, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.14)', flexDirection: 'row', alignItems: 'center' },
  statBox: { flex: 1 },
  statDivider: { width: 1, height: 26, backgroundColor: 'rgba(255,255,255,0.14)', marginHorizontal: 8 },
  statLabel: { fontSize: 9, fontWeight: '700', letterSpacing: 0.8, color: '#9ec5b0' },
  statValue: { fontSize: 14, fontWeight: '800', color: '#fff', marginTop: 3 },
  errorBanner: { fontSize: 12, lineHeight: 17, color: '#9f493d', marginTop: 12, padding: 12, backgroundColor: '#fff1ed', borderRadius: 12 },
  successBanner: { fontSize: 12, lineHeight: 17, color: '#326449', marginTop: 12, padding: 12, backgroundColor: '#eaf5ed', borderRadius: 12 },
  withdrawCard: { marginTop: 14, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: '#dfe8e2', padding: 18 },
  cardTitle: { fontSize: 16, fontWeight: '800', color: '#182a20' },
  cardSub: { fontSize: 12, lineHeight: 18, color: '#69776e', marginTop: 4 },
  inputLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1, color: '#637267', marginTop: 14, marginBottom: 6 },
  input: { height: 46, borderWidth: 1, borderColor: '#dfe8e2', borderRadius: 11, paddingHorizontal: 13, color: '#182a20', fontSize: 14, fontWeight: '600', backgroundColor: '#fbfdfb' },
  bankOptions: { marginTop: 4, borderWidth: 1, borderColor: '#dfe8e2', borderRadius: 10, overflow: 'hidden' },
  bankOption: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#edf1ed' },
  bankOptionText: { color: '#203629', fontSize: 12 },
  verifiedAccount: { marginTop: 9, padding: 10, borderRadius: 9, color: '#326449', backgroundColor: '#eaf5ed', fontSize: 12, fontWeight: '600' },
  quickRow: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  quickChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, backgroundColor: '#edf5ef', borderWidth: 1, borderColor: '#d6e5da' },
  quickChipText: { fontSize: 11, fontWeight: '800', color: '#0b7540' },
  secondaryBtn: { height: 42, borderRadius: 11, borderWidth: 1, borderColor: '#dfe8e2', alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  secondaryBtnText: { fontSize: 12, fontWeight: '700', color: '#37644a' },
  primaryBtn: { height: 46, borderRadius: 11, backgroundColor: '#0b7540', alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  primaryBtnText: { fontSize: 13, fontWeight: '800', color: '#fff' },
  disabled: { opacity: 0.55 },
  section: { marginTop: 20 },
  sectionTitle: { fontSize: 17, fontWeight: '800', letterSpacing: -0.3, color: '#182a20', marginBottom: 10 },
  listCard: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#dfe8e2', paddingHorizontal: 16 },
  row: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 10 },
  rowBorder: { borderTopWidth: 1, borderTopColor: '#edf1ed' },
  rowMain: { flex: 1 },
  rowTitle: { fontSize: 13, fontWeight: '700', color: '#203629' },
  rowMeta: { fontSize: 11, color: '#7c897f', marginTop: 3 },
  errorMeta: { fontSize: 10, color: '#9f493d', marginTop: 3 },
  rowRight: { alignItems: 'flex-end' },
  rowAmount: { fontSize: 13, fontWeight: '800', color: '#0b8a4b' },
  refundedAmount: { color: '#956a52' },
  rowStatus: { fontSize: 10, fontWeight: '700', color: '#7c897f', marginTop: 2 },
  statusAction: { alignSelf: 'flex-start', marginTop: 6 },
  statusActionText: { fontSize: 11, fontWeight: '700', color: '#0b7540' },
  emptyBox: { minHeight: 70, padding: 20, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: '#d6e2d8', backgroundColor: '#fbfdfb', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 13, fontWeight: '800', color: '#2a3b30' },
  emptyText: { fontSize: 11, color: '#748279', textAlign: 'center', marginTop: 4 },
})
