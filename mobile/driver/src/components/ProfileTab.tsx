import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Bank, DriverPayoutAccount, DriverRide, Vehicle } from '../types'
import { supabase } from '../supabase'

type ProfileTabProps = {
  driverFullName: string
  driverEmail: string
  online: boolean
  vehicle: Vehicle | null
  rides: DriverRide[]
  payoutAccount: DriverPayoutAccount | null
  onPayoutAccountSaved: (account: DriverPayoutAccount) => void
  onSignOut: () => void
}

async function functionErrorMessage(error: { message: string; context?: unknown }) {
  if (error.context instanceof Response) {
    const body: unknown = await error.context.clone().json().catch(() => null)
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error
    }
  }
  return error.message
}

export function ProfileTab({
  driverFullName,
  driverEmail,
  online,
  vehicle,
  rides,
  payoutAccount,
  onPayoutAccountSaved,
  onSignOut,
}: ProfileTabProps) {
  const [banks, setBanks] = useState<Bank[]>([])
  const [bankSearch, setBankSearch] = useState('')
  const [bankCode, setBankCode] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [showBankOptions, setShowBankOptions] = useState(false)
  const [busy, setBusy] = useState(false)
  const [payoutFeedback, setPayoutFeedback] = useState<{ text: string; isError: boolean } | null>(null)

  const initials = useMemo(() => {
    const parts = driverFullName.trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return 'DR'
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
  }, [driverFullName])

  const completedCount = useMemo(
    () => rides.filter(r => r.booking_status === 'completed').length,
    [rides],
  )

  const finishedCount = useMemo(
    () => rides.filter(r => ['completed', 'cancelled', 'no_show'].includes(r.booking_status)).length,
    [rides],
  )

  const completionRate = finishedCount > 0 ? Math.round((completedCount / finishedCount) * 100) : 100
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
        setPayoutFeedback({ text: await functionErrorMessage(error), isError: true })
        return
      }
      const result = data as { banks?: Bank[] } | null
      setBanks(result?.banks ?? [])
      if (!result?.banks?.length) {
        setPayoutFeedback({ text: 'Paystack returned no Nigerian banks. Check the transfer configuration.', isError: true })
      }
    })
    return () => { active = false }
  }, [])

  async function savePayoutAccount() {
    if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
      setPayoutFeedback({ text: 'Choose a bank and enter a 10-digit account number.', isError: true })
      return
    }
    setBusy(true)
    setPayoutFeedback(null)
    const { data, error } = await supabase.functions.invoke('admin-service-fee-payout', {
      body: { action: 'save_account', accountType: 'driver', bankCode, accountNumber },
    })
    setBusy(false)
    if (error) {
      setPayoutFeedback({ text: await functionErrorMessage(error), isError: true })
      return
    }
    const result = data as { payoutAccount?: DriverPayoutAccount } | null
    if (!result?.payoutAccount) {
      setPayoutFeedback({ text: 'Could not save your verified payout account. Try again.', isError: true })
      return
    }
    setAccountNumber('')
    setBankSearch('')
    setBankCode('')
    setShowBankOptions(false)
    onPayoutAccountSaved(result.payoutAccount)
    setPayoutFeedback({ text: 'Your payout account is verified and saved.', isError: false })
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>DRIVER PROFILE</Text>
        <Text style={styles.title}>Account & Shuttle</Text>
      </View>

      <View style={styles.profileCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>
        <View style={styles.profileInfo}>
          <Text style={styles.driverName}>{driverFullName}</Text>
          <Text style={styles.driverEmail}>{driverEmail || 'driver@lmushuttles.com'}</Text>
          <View style={styles.badgesRow}>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>LMUSHUTTLES DRIVER</Text>
            </View>
            <View style={[styles.statusBadge, online ? styles.statusOnline : styles.statusOffline]}>
              <Text style={[styles.statusBadgeText, online ? styles.statusOnlineText : styles.statusOfflineText]}>
                {online ? 'Online' : 'Off duty'}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.statsCard}>
        <View style={styles.statItem}>
          <Text style={styles.statValue}>{completedCount}</Text>
          <Text style={styles.statLabel}>Completed rides</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statValue}>{completionRate}%</Text>
          <Text style={styles.statLabel}>Completion rate</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statValue}>5.0 ★</Text>
          <Text style={styles.statLabel}>Driver rating</Text>
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.cardTitle}>Assigned shuttle</Text>
        {vehicle ? (
          <View style={styles.infoList}>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Shuttle name</Text>
              <Text style={styles.infoValue}>{vehicle.name}</Text>
            </View>
            <View style={[styles.infoRow, styles.infoBorder]}>
              <Text style={styles.infoLabel}>Seat capacity</Text>
              <Text style={styles.infoValue}>{vehicle.seats_total} seats</Text>
            </View>
            <View style={[styles.infoRow, styles.infoBorder]}>
              <Text style={styles.infoLabel}>Campus zone</Text>
              <Text style={styles.infoValue}>Landmark University</Text>
            </View>
            <View style={[styles.infoRow, styles.infoBorder]}>
              <Text style={styles.infoLabel}>Assignment status</Text>
              <Text style={styles.activeValue}>Active</Text>
            </View>
          </View>
        ) : (
          <Text style={styles.unassignedText}>
            No shuttle is assigned to your account yet. Contact the LMUShuttles owner to assign a vehicle.
          </Text>
        )}
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.cardTitle}>Payout account</Text>
        {payoutAccount ? (
          <View style={styles.savedAccount}>
            <Text style={styles.savedAccountName}>{payoutAccount.recipient_name}</Text>
            <Text style={styles.savedAccountDetails}>{payoutAccount.bank_name} ···· {payoutAccount.account_last4}</Text>
            <Text style={styles.savedAccountHint}>Update the account below to change where withdrawals are sent.</Text>
          </View>
        ) : (
          <Text style={styles.unassignedText}>Add and verify your bank account here. You only need to set it once before withdrawing.</Text>
        )}
        <Text style={styles.inputLabel}>BANK</Text>
        <TextInput
          value={bankSearch}
          onChangeText={value => {
            setBankSearch(value)
            setBankCode('')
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
          secureTextEntry
          value={accountNumber}
          onChangeText={value => setAccountNumber(value.replace(/\D/g, ''))}
          placeholder="10-digit account number"
          placeholderTextColor="#87938b"
          style={styles.input}
        />
        <Text style={styles.accountPrivacy}>
          Paystack verifies the account. LMUShuttles stores only Paystack’s recipient details and the last four digits, not your full account number.
        </Text>
        {!!payoutFeedback && (
          <Text style={payoutFeedback.isError ? styles.payoutError : styles.payoutSuccess}>
            {payoutFeedback.text}
          </Text>
        )}
        <Pressable
          onPress={() => void savePayoutAccount()}
          disabled={busy || !bankCode || accountNumber.length !== 10}
          style={[styles.saveAccountButton, (busy || !bankCode || accountNumber.length !== 10) && styles.disabled]}
        >
          {busy ? <ActivityIndicator color="#fff"/> : <Text style={styles.saveAccountButtonText}>{payoutAccount ? 'Update payout account' : 'Verify and save account'}</Text>}
        </Pressable>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.cardTitle}>Driver preferences</Text>
        <View style={styles.infoList}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Location sharing</Text>
            <Text style={styles.infoValue}>{online ? 'Live' : 'When online'}</Text>
          </View>
          <View style={[styles.infoRow, styles.infoBorder]}>
            <Text style={styles.infoLabel}>App version</Text>
            <Text style={styles.infoValue}>Driver v0.1.0</Text>
          </View>
        </View>
      </View>

      <Pressable
        onPress={onSignOut}
        style={({ pressed }) => [styles.signOutBtn, pressed && styles.pressed]}
      >
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { marginTop: 14, marginBottom: 14 },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 1.1, color: '#0b7540' },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.8, color: '#182a20', marginTop: 4 },
  profileCard: {
    backgroundColor: '#fff',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#dfe8e2',
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatar: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: '#073d2a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 20, fontWeight: '800', color: '#fff' },
  profileInfo: { flex: 1 },
  driverName: { fontSize: 18, fontWeight: '800', color: '#182a20' },
  driverEmail: { fontSize: 12, color: '#69776e', marginTop: 2 },
  badgesRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  roleBadge: { backgroundColor: '#edf5ef', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  roleBadgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.8, color: '#0b7540' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusOnline: { backgroundColor: '#e5f2e9' },
  statusOffline: { backgroundColor: '#f1eeeb' },
  statusBadgeText: { fontSize: 10, fontWeight: '700' },
  statusOnlineText: { color: '#0b7540' },
  statusOfflineText: { color: '#7c6756' },
  statsCard: {
    marginTop: 12,
    backgroundColor: '#fff',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#dfe8e2',
    paddingVertical: 14,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  statItem: { flex: 1, alignItems: 'center' },
  statDivider: { width: 1, height: 28, backgroundColor: '#edf1ed' },
  statValue: { fontSize: 16, fontWeight: '800', color: '#182a20' },
  statLabel: { fontSize: 10, color: '#7c897f', marginTop: 3 },
  sectionCard: {
    marginTop: 14,
    backgroundColor: '#fff',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#dfe8e2',
    padding: 16,
  },
  cardTitle: { fontSize: 15, fontWeight: '800', color: '#182a20' },
  savedAccount: { marginTop: 10, padding: 12, borderRadius: 11, backgroundColor: '#edf5ef' },
  savedAccountName: { fontSize: 13, fontWeight: '800', color: '#203629' },
  savedAccountDetails: { fontSize: 12, color: '#37644a', marginTop: 3 },
  savedAccountHint: { fontSize: 11, color: '#69776e', marginTop: 5 },
  inputLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1, color: '#637267', marginTop: 14, marginBottom: 6 },
  input: { height: 44, borderWidth: 1, borderColor: '#dfe8e2', borderRadius: 10, paddingHorizontal: 12, color: '#182a20', fontSize: 13, fontWeight: '600', backgroundColor: '#fbfdfb' },
  bankOptions: { marginTop: 4, borderWidth: 1, borderColor: '#dfe8e2', borderRadius: 10, overflow: 'hidden' },
  bankOption: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#edf1ed' },
  bankOptionText: { color: '#203629', fontSize: 12 },
  accountPrivacy: { fontSize: 11, lineHeight: 16, color: '#69776e', marginTop: 8 },
  payoutError: { fontSize: 12, lineHeight: 17, color: '#9f493d', marginTop: 10, padding: 10, backgroundColor: '#fff1ed', borderRadius: 10 },
  payoutSuccess: { fontSize: 12, lineHeight: 17, color: '#326449', marginTop: 10, padding: 10, backgroundColor: '#eaf5ed', borderRadius: 10 },
  saveAccountButton: { height: 44, borderRadius: 11, backgroundColor: '#0b7540', alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  saveAccountButtonText: { fontSize: 12, fontWeight: '800', color: '#fff' },
  disabled: { opacity: 0.55 },
  infoList: { marginTop: 10 },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    gap: 12,
  },
  infoBorder: { borderTopWidth: 1, borderTopColor: '#edf1ed' },
  infoLabel: { fontSize: 12, color: '#69776e' },
  infoValue: { fontSize: 12, fontWeight: '700', color: '#182a20', textAlign: 'right' },
  activeValue: { fontSize: 12, fontWeight: '800', color: '#0b8a4b' },
  unassignedText: { fontSize: 12, lineHeight: 18, color: '#806c59', marginTop: 8 },
  signOutBtn: {
    marginTop: 18,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#eadbd4',
    backgroundColor: '#fbf6f1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { fontSize: 13, fontWeight: '800', color: '#956a52' },
  pressed: { opacity: 0.85 },
})
