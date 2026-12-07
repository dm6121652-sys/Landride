import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { DriverRide, Vehicle } from '../types'

type ProfileTabProps = {
  driverFullName: string
  driverEmail: string
  online: boolean
  vehicle: Vehicle | null
  rides: DriverRide[]
  onSignOut: () => void
}

export function ProfileTab({
  driverFullName,
  driverEmail,
  online,
  vehicle,
  rides,
  onSignOut,
}: ProfileTabProps) {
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
          <Text style={styles.driverEmail}>{driverEmail || 'driver@landride.ng'}</Text>
          <View style={styles.badgesRow}>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>LANDRIDE DRIVER</Text>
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
            No shuttle is assigned to your account yet. Contact the Landride owner to assign a vehicle.
          </Text>
        )}
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.cardTitle}>Payout account privacy</Text>
        <Text style={styles.unassignedText}>
          Enter and verify your bank account in the wallet when withdrawing. Paystack handles account verification; Landride stores only the bank, recipient name, and last four digits.
        </Text>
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
