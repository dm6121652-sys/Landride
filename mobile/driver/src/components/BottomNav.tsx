import { Pressable, StyleSheet, Text, View } from 'react-native'
import { DriverTab } from '../types'

type BottomNavProps = {
  activeTab: DriverTab
  onSelect: (tab: DriverTab) => void
  activeRideCount: number
}

const TABS: { key: DriverTab; label: string; icon: string }[] = [
  { key: 'overview', label: 'Overview', icon: '⊞' },
  { key: 'wallet', label: 'Wallet', icon: '₦' },
  { key: 'profile', label: 'Profile', icon: '☺' },
]

export function BottomNav({ activeTab, onSelect, activeRideCount }: BottomNavProps) {
  return (
    <View style={styles.wrapper}>
      <View style={styles.bar}>
        {TABS.map(tab => {
          const active = activeTab === tab.key
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onSelect(tab.key)}
              style={({ pressed }) => [styles.tab, active && styles.tabActive, pressed && styles.pressed]}
            >
              <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
                <Text style={[styles.icon, active && styles.iconActive]}>{tab.icon}</Text>
                {tab.key === 'overview' && activeRideCount > 0 && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{activeRideCount > 9 ? '9+' : activeRideCount}</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.label, active && styles.labelActive]}>{tab.label}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#dfe8e2',
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
    shadowColor: '#163c29',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -4 },
    elevation: 8,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
    gap: 8,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: 14,
    gap: 3,
  },
  tabActive: {
    backgroundColor: '#edf5ef',
  },
  pressed: {
    opacity: 0.8,
  },
  iconWrap: {
    position: 'relative',
    width: 28,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {},
  icon: {
    fontSize: 17,
    fontWeight: '700',
    color: '#7c897f',
  },
  iconActive: {
    color: '#0b7540',
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7c897f',
  },
  labelActive: {
    color: '#0b7540',
    fontWeight: '800',
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -6,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#0b8a4b',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#fff',
  },
})
