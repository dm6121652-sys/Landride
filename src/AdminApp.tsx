import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Activity, Banknote, BusFront, Check, History, LayoutDashboard, LogOut, Mail, MapPin, Plus, RefreshCw, Shield, Trash2, Users } from 'lucide-react'
import Brand from './Brand'
import ThemeToggle from './ThemeToggle'
import AdminRideHistory from './AdminRideHistory'
import AdminWithdrawals from './AdminWithdrawals'
import AdminUsers from './AdminUsers'
import AdminEmailCampaign from './AdminEmailCampaign'
import { supabase } from './lib/supabase'

type AdminTab = 'Overview' | 'Students' | 'Drivers' | 'Admins' | 'Drivers & shuttles' | 'Campus stops' | 'Trips' | 'Ride history' | 'Email users' | 'Withdrawals'
type Profile = { id: string; display_name: string | null; matric_number: string | null; role: string }
type Vehicle = { id: string; name: string; driver_id: string | null; seats_total: number; enabled: boolean }
type Stop = { id: string; name: string; lat: number; lng: number; enabled: boolean }
type Trip = { id: string; status: string; departs_at: string | null; vehicle: { name: string } | null }
type Fee = { id: string; amount: number; booking_id: string; collected_at: string; refunded_at: string | null }
type FeeSummary = { gross_collected: number; refunded: number; withdrawn: number; reserved: number; available: number }
type StudentMetrics = { registered_students: number; shuttle_fares_collected: number }
type DriverMetrics = { registered_drivers: number; shuttle_earnings: number }

const naira = (value: number) => `₦${Number(value).toLocaleString('en-NG')}`

export default function AdminApp({ displayName, darkMode, onToggleTheme, session }: {
  displayName: string
  darkMode: boolean
  onToggleTheme: () => void
  session: Session
}) {
  const [tab, setTab] = useState<AdminTab>('Overview')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [stops, setStops] = useState<Stop[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [fees, setFees] = useState<Fee[]>([])
  const [feeSummary, setFeeSummary] = useState<FeeSummary | null>(null)
  const [studentMetrics, setStudentMetrics] = useState<StudentMetrics | null>(null)
  const [studentMetricsError, setStudentMetricsError] = useState('')
  const [onlineStudentIds, setOnlineStudentIds] = useState<Set<string>>(new Set())
  const [syncedStudentPresenceCount, setSyncedStudentPresenceCount] = useState(0)
  const [studentPresenceError, setStudentPresenceError] = useState('')
  const [driverMetrics, setDriverMetrics] = useState<DriverMetrics | null>(null)
  const [driverMetricsError, setDriverMetricsError] = useState('')
  const [onlineDriverIds, setOnlineDriverIds] = useState<Set<string>>(new Set())
  const [driverLocationsLoaded, setDriverLocationsLoaded] = useState(false)
  const [driverLocationsError, setDriverLocationsError] = useState('')
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [stopName, setStopName] = useState('')
  const [stopLat, setStopLat] = useState('')
  const [stopLng, setStopLng] = useState('')
  const [vehicleName, setVehicleName] = useState('')
  const [vehicleSeats, setVehicleSeats] = useState('4')
  const [vehicleDriver, setVehicleDriver] = useState('')
  const [busy, setBusy] = useState(false)

  const refreshStudentMetrics = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.rpc('admin_student_metrics')
    if (error) {
      setStudentMetrics(null)
      setStudentMetricsError(error.message)
      return
    }
    setStudentMetrics((data?.[0] ?? null) as StudentMetrics | null)
    setStudentMetricsError('')
  }, [])

  const refreshDriverMetrics = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.rpc('admin_driver_metrics')
    if (error) {
      setDriverMetrics(null)
      setDriverMetricsError(error.message)
      return
    }
    setDriverMetrics((data?.[0] ?? null) as DriverMetrics | null)
    setDriverMetricsError('')
  }, [])

  const refresh = useCallback(async () => {
    if (!supabase) {
      setLoading(false)
      return
    }
    void refreshStudentMetrics()
    void refreshDriverMetrics()
    setLoading(true)
    const [profilesResult, vehiclesResult, stopsResult, tripsResult, feesResult, summaryResult] = await Promise.all([
      supabase.from('profiles').select('id,display_name,matric_number,role').order('display_name'),
      supabase.from('vehicles').select('id,name,driver_id,seats_total,enabled').order('name'),
      supabase.from('stops').select('id,name,lat,lng,enabled').order('name'),
      supabase.from('trips').select('id,status,departs_at,vehicle:vehicles(name)').order('created_at', { ascending: false }).limit(30),
      supabase.from('service_fee_ledger').select('id,amount,booking_id,collected_at,refunded_at').order('collected_at', { ascending: false }).limit(100),
      supabase.rpc('admin_service_fee_summary'),
    ])
    const errors = [profilesResult.error, vehiclesResult.error, stopsResult.error, tripsResult.error, feesResult.error, summaryResult.error].filter(Boolean)
    setNotice(errors.length ? errors.map(error => error?.message).join(' · ') : '')
    setProfiles((profilesResult.data ?? []) as Profile[])
    const loadedVehicles = (vehiclesResult.data ?? []) as Vehicle[]
    setVehicles(loadedVehicles)
    setStops((stopsResult.data ?? []) as Stop[])
    setTrips((tripsResult.data ?? []) as unknown as Trip[])
    setFees((feesResult.data ?? []) as Fee[])
    setFeeSummary((summaryResult.data?.[0] ?? null) as FeeSummary | null)
    setLoading(false)
  }, [refreshDriverMetrics, refreshStudentMetrics])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (tab !== 'Students') return
    void refreshStudentMetrics()
  }, [refreshStudentMetrics, tab])
  useEffect(() => {
    if (tab !== 'Drivers') return
    void refreshDriverMetrics()
  }, [refreshDriverMetrics, tab])
  useEffect(() => {
    const client = supabase
    if (tab !== 'Students' || !client) {
      setOnlineStudentIds(new Set())
      setSyncedStudentPresenceCount(0)
      return
    }

    let active = true
    const syncedStudentIds = new Set<string>()
    setOnlineStudentIds(new Set())
    setSyncedStudentPresenceCount(0)
    setStudentPresenceError('')

    const channels = profiles.filter(profile => profile.role === 'student').map(profile => {
      const channel = client.channel(`student-presence:${profile.id}`, {
        config: { private: true, presence: { key: profile.id } },
      })
      channel.on('presence', { event: 'sync' }, () => {
        if (!active) return
        const isOnline = Object.values(channel.presenceState()).some(presences => presences.length > 0)
        setOnlineStudentIds(current => {
          if (current.has(profile.id) === isOnline) return current
          const next = new Set(current)
          if (isOnline) next.add(profile.id)
          else next.delete(profile.id)
          return next
        })
        if (!syncedStudentIds.has(profile.id)) {
          syncedStudentIds.add(profile.id)
          setSyncedStudentPresenceCount(syncedStudentIds.size)
        }
      }).subscribe((status, error) => {
        if (active && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          setStudentPresenceError(error?.message ?? `Presence channel ${status.toLowerCase()}.`)
        }
      })
      return channel
    })

    return () => {
      active = false
      setOnlineStudentIds(new Set())
      setSyncedStudentPresenceCount(0)
      channels.forEach(channel => { void client.removeChannel(channel) })
    }
  }, [profiles, tab])
  useEffect(() => {
    const client = supabase
    if (tab !== 'Drivers' || !client) {
      setOnlineDriverIds(new Set())
      setDriverLocationsLoaded(false)
      return
    }

    let active = true
    const driverIds = new Set(profiles.filter(profile => profile.role === 'driver').map(profile => profile.id))
    const updatesDuringLoad = new Map<string, boolean>()
    setOnlineDriverIds(new Set())
    setDriverLocationsLoaded(false)
    setDriverLocationsError('')

    const applyDriverStatus = (driverId: string, isOnline: boolean) => {
      setOnlineDriverIds(current => {
        if (current.has(driverId) === isOnline) return current
        const next = new Set(current)
        if (isOnline) next.add(driverId)
        else next.delete(driverId)
        return next
      })
    }
    const channel = client.channel('admin-driver-online-status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_locations' }, payload => {
        const record = payload.eventType === 'DELETE' ? payload.old : payload.new
        const driverId = typeof record.driver_id === 'string' ? record.driver_id : ''
        if (!active || !driverIds.has(driverId)) return
        const isOnline = payload.eventType !== 'DELETE' && record.online === true
        updatesDuringLoad.set(driverId, isOnline)
        applyDriverStatus(driverId, isOnline)
      })
      .subscribe((status, error) => {
        if (!active) return
        if (status === 'SUBSCRIBED') {
          updatesDuringLoad.clear()
          void client.from('driver_locations').select('driver_id,online').then(({ data, error: queryError }) => {
            if (!active) return
            if (queryError) {
              setDriverLocationsError(queryError.message)
              return
            }
            const onlineIds = new Set((data ?? [])
              .filter(location => driverIds.has(location.driver_id) && location.online)
              .map(location => location.driver_id))
            for (const [driverId, isOnline] of updatesDuringLoad) {
              if (isOnline) onlineIds.add(driverId)
              else onlineIds.delete(driverId)
            }
            setOnlineDriverIds(onlineIds)
            setDriverLocationsLoaded(true)
            setDriverLocationsError('')
          })
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setDriverLocationsError(error?.message ?? `Driver status channel ${status.toLowerCase()}.`)
        }
      })

    return () => {
      active = false
      setOnlineDriverIds(new Set())
      setDriverLocationsLoaded(false)
      void client.removeChannel(channel)
    }
  }, [profiles, tab])

  async function addStop() {
    if (!supabase || !stopName.trim() || !Number.isFinite(Number(stopLat)) || !Number.isFinite(Number(stopLng))) return
    setBusy(true)
    const { error } = await supabase.from('stops').insert({
      name: stopName.trim(),
      lat: Number(stopLat),
      lng: Number(stopLng),
      enabled: true,
    })
    setBusy(false)
    setNotice(error?.message ?? 'Campus stop added.')
    if (!error) {
      setStopName('')
      setStopLat('')
      setStopLng('')
      await refresh()
    }
  }

  async function toggleStop(stop: Stop) {
    if (!supabase) return
    const { error } = await supabase.from('stops').update({ enabled: !stop.enabled }).eq('id', stop.id)
    setNotice(error?.message ?? `${stop.name} ${stop.enabled ? 'disabled' : 'enabled'}.`)
    if (!error) await refresh()
  }

  async function removeStop(stop: Stop) {
    if (!supabase || !window.confirm(`Delete ${stop.name}? Stops used in rides may be protected.`)) return
    const { error } = await supabase.from('stops').delete().eq('id', stop.id)
    setNotice(error?.message ?? 'Stop deleted.')
    if (!error) await refresh()
  }

  async function addVehicle() {
    if (!supabase || !vehicleName.trim() || !vehicleDriver) return
    const seats = Number(vehicleSeats)
    if (!Number.isInteger(seats) || seats < 1) {
      setNotice('Seat capacity must be a whole number greater than zero.')
      return
    }
    setBusy(true)
    const { error } = await supabase.from('vehicles').insert({
      name: vehicleName.trim(),
      seats_total: seats,
      driver_id: vehicleDriver,
      enabled: true,
    })
    setBusy(false)
    setNotice(error?.message ?? 'Shuttle assigned.')
    if (!error) {
      setVehicleName('')
      setVehicleDriver('')
      await refresh()
    }
  }

  async function updateVehicle(vehicle: Vehicle, patch: Partial<Vehicle>) {
    if (!supabase) return
    const { error } = await supabase.from('vehicles').update(patch).eq('id', vehicle.id)
    setNotice(error?.message ?? 'Shuttle updated.')
    if (!error) await refresh()
  }

  async function updateTrip(trip: Trip, status: string) {
    if (!supabase) return
    const { error } = await supabase.from('trips').update({ status }).eq('id', trip.id)
    setNotice(error?.message ?? 'Trip status updated.')
    if (!error) await refresh()
  }

  async function signOut() { await supabase?.auth.signOut() }

  const drivers = profiles.filter(profile => profile.role === 'driver')
  const students = profiles.filter(profile => profile.role === 'student')
  const tabs: { name: AdminTab; icon: typeof LayoutDashboard }[] = [
    { name: 'Overview', icon: LayoutDashboard },
    { name: 'Students', icon: Users },
    { name: 'Drivers', icon: BusFront },
    { name: 'Admins', icon: Shield },
    { name: 'Drivers & shuttles', icon: BusFront },
    { name: 'Campus stops', icon: MapPin },
    { name: 'Trips', icon: Activity },
    { name: 'Ride history', icon: History },
    { name: 'Email users', icon: Mail },
    { name: 'Withdrawals', icon: Banknote },
  ]

  return <div className="admin-app">
    <header className="admin-header">
      <Brand/>
      <span className="admin-badge"><Shield size={14}/> Admin</span>
      <div className="admin-header-actions">
        <ThemeToggle darkMode={darkMode} onToggle={onToggleTheme}/>
        <button className="button button-outline admin-logout" onClick={signOut}><span>Sign out</span><LogOut size={15}/></button>
      </div>
    </header>

    <div className="admin-layout">
      <aside className="admin-sidebar">
        <small>OPERATIONS</small>
        <nav>
          {tabs.map(({ name, icon: Icon }) => <button key={name} className={tab === name ? 'selected' : ''} onClick={() => setTab(name)}>
            <Icon size={17}/>{name}
          </button>)}
        </nav>
        <div className="admin-user"><Users size={17}/><span>{displayName || session.user.email}</span></div>
      </aside>

      <main className="admin-main">
        <div className="admin-page-top">
          <div><span className="section-kicker">LMUSHUTTLES OPERATIONS</span><h1>{tab === 'Overview' ? 'Control room' : tab}</h1><p>Manage the campus ride service from one place.</p></div>
          <button className="button button-outline" onClick={() => void refresh()}><RefreshCw size={15}/> Refresh</button>
        </div>
        {!!notice && <div className="admin-notice" role="status">{notice}<button onClick={() => setNotice('')}>Dismiss</button></div>}

        {loading ? <div className="admin-empty">Loading operations data…</div> : tab === 'Overview' ? <>
          <div className="admin-revenue">
            <div>
              <span>AVAILABLE SERVICE FEES</span>
              <strong>{naira(feeSummary?.available ?? 0)}</strong>
              <small>{naira(feeSummary?.gross_collected ?? 0)} collected · {naira(feeSummary?.refunded ?? 0)} refunded · {naira(feeSummary?.withdrawn ?? 0)} withdrawn</small>
            </div>
            <div className="admin-revenue-mark">₦</div>
          </div>
          <div className="admin-stats">
            <article><span>Students</span><strong>{students.length}</strong><small>Registered campus riders</small></article>
            <article><span>Drivers</span><strong>{drivers.length}</strong><small>Driver accounts</small></article>
            <article><span>Shuttles</span><strong>{vehicles.filter(vehicle => vehicle.enabled).length}</strong><small>Enabled vehicles</small></article>
            <article><span>Campus stops</span><strong>{stops.filter(stop => stop.enabled).length}</strong><small>Available for booking</small></article>
          </div>
          <div className="admin-overview-grid">
            <section className="admin-card">
              <div className="admin-card-head"><div><span>FLEET</span><h2>Driver assignments</h2></div><button className="admin-inline-link" onClick={() => setTab('Drivers & shuttles')}>Manage fleet</button></div>
              {vehicles.slice(0, 5).map(vehicle => <div className="admin-list-row" key={vehicle.id}>
                <BusFront size={17}/><div><strong>{vehicle.name}</strong><small>{profiles.find(profile => profile.id === vehicle.driver_id)?.display_name || 'No driver assigned'} · {vehicle.seats_total} seats</small></div><i className={vehicle.enabled ? 'is-on' : ''}/>
              </div>)}
            </section>
            <section className="admin-card">
              <div className="admin-card-head"><div><span>RECENT SERVICE</span><h2>Latest trips</h2></div><button className="admin-inline-link" onClick={() => setTab('Trips')}>View all</button></div>
              {trips.slice(0, 5).map(trip => <div className="admin-list-row" key={trip.id}>
                <Activity size={16}/><div><strong>{trip.vehicle?.name || 'Shuttle'} · {trip.status}</strong><small>{trip.departs_at ? new Date(trip.departs_at).toLocaleString() : 'On demand'}</small></div>
              </div>)}
            </section>
            <section className="admin-card admin-wide">
              <div className="admin-card-head"><div><span>PAYMENTS</span><h2>Recent service fees</h2></div><button className="admin-inline-link" onClick={() => setTab('Withdrawals')}>Withdraw</button></div>
              {fees.slice(0, 8).map(fee => <div className="admin-list-row" key={fee.id}>
                <Check size={16}/><div><strong>{fee.refunded_at ? 'Service fee refunded' : 'Ride service fee collected'}</strong><small>{new Date(fee.collected_at).toLocaleString()} · ride {fee.booking_id.slice(0, 8)}</small></div><b>{fee.refunded_at ? 'Refunded' : naira(fee.amount)}</b>
              </div>)}
              {fees.length === 0 && <div className="admin-empty">No service fees collected yet.</div>}
            </section>
          </div>
        </> : tab === 'Drivers & shuttles' ? <div className="admin-two-col">
          <section className="admin-card">
            <div className="admin-card-head"><div><span>FLEET SETUP</span><h2>Assign a shuttle</h2></div></div>
            <div className="admin-form">
              <label>Shuttle name<input value={vehicleName} onChange={event => setVehicleName(event.target.value)} placeholder="Campus Shuttle 01"/></label>
              <label>Seats<input type="number" min="1" value={vehicleSeats} onChange={event => setVehicleSeats(event.target.value)}/></label>
              <label>Driver account<select value={vehicleDriver} onChange={event => setVehicleDriver(event.target.value)}>
                <option value="">Choose driver</option>{drivers.map(driver => <option key={driver.id} value={driver.id}>{driver.display_name || driver.id.slice(0, 8)}</option>)}
              </select></label>
              <p className="admin-form-hint">The first accepted booking on each trip costs ₦1,000 minimum (or ₦200 per seat for bookings over five seats). Later bookings cost ₦200 per seat. A ₦50 service fee is charged on every booking.</p>
              <button className="button button-primary" disabled={busy || !vehicleName.trim() || !vehicleDriver} onClick={() => void addVehicle()}><Plus size={16}/> Assign shuttle</button>
            </div>
          </section>
          <section className="admin-card">
            <div className="admin-card-head"><div><span>DRIVER ACCOUNTS</span><h2>{drivers.length} drivers</h2></div></div>
            {drivers.map(driver => <div className="admin-list-row" key={driver.id}>
              <Users size={16}/><div><strong>{driver.display_name || 'Driver'}</strong><small>{vehicles.find(vehicle => vehicle.driver_id === driver.id)?.name || 'No shuttle assigned'}</small></div>
            </div>)}
          </section>
          <section className="admin-card admin-wide">
            <div className="admin-card-head"><div><span>VEHICLES</span><h2>Shuttle fleet</h2></div></div>
            {vehicles.map(vehicle => <div className="admin-list-row" key={vehicle.id}>
              <BusFront size={17}/><div className="admin-vehicle-main"><strong>{vehicle.name}</strong><small>{profiles.find(profile => profile.id === vehicle.driver_id)?.display_name || 'Unassigned'} · {vehicle.seats_total} seats</small>
              </div>
              <button className={`admin-toggle ${vehicle.enabled ? 'enabled' : ''}`} onClick={() => void updateVehicle(vehicle, { enabled: !vehicle.enabled })}>{vehicle.enabled ? 'Enabled' : 'Disabled'}</button>
            </div>)}
          </section>
        </div> : tab === 'Campus stops' ? <div className="admin-two-col">
          <section className="admin-card">
            <div className="admin-card-head"><div><span>NEW LOCATION</span><h2>Add campus stop</h2></div></div>
            <div className="admin-form">
              <label>Stop name<input value={stopName} onChange={event => setStopName(event.target.value)} placeholder="Main Academic Block"/></label>
              <div className="admin-coordinates">
                <label>Latitude<input inputMode="decimal" value={stopLat} onChange={event => setStopLat(event.target.value)} placeholder="8.12"/></label>
                <label>Longitude<input inputMode="decimal" value={stopLng} onChange={event => setStopLng(event.target.value)} placeholder="5.09"/></label>
              </div>
              <button className="button button-primary" disabled={busy || !stopName.trim() || !stopLat || !stopLng} onClick={() => void addStop()}><Plus size={16}/> Add stop</button>
            </div>
          </section>
          <section className="admin-card">
            <div className="admin-card-head"><div><span>BOOKING LOCATIONS</span><h2>{stops.length} stops</h2></div></div>
            {stops.map(stop => <div className="admin-list-row" key={stop.id}>
              <MapPin size={17}/><div><strong>{stop.name}</strong><small>{stop.lat.toFixed(5)}, {stop.lng.toFixed(5)}</small></div>
              <button className={`admin-toggle ${stop.enabled ? 'enabled' : ''}`} onClick={() => void toggleStop(stop)}>{stop.enabled ? 'Active' : 'Hidden'}</button>
              <button className="admin-icon-danger" onClick={() => void removeStop(stop)} aria-label={`Delete ${stop.name}`}><Trash2 size={15}/></button>
            </div>)}
          </section>
        </div> : tab === 'Trips' ? <section className="admin-card">
          <div className="admin-card-head"><div><span>TRIP OVERSIGHT</span><h2>Recent shuttle trips</h2></div></div>
          {trips.length ? trips.map(trip => <div className="admin-list-row" key={trip.id}>
            <Activity size={17}/><div><strong>{trip.vehicle?.name || 'Shuttle'} · {trip.status}</strong><small>{trip.departs_at ? new Date(trip.departs_at).toLocaleString() : 'On demand'} · {trip.id.slice(0, 8)}</small></div>
            {['scheduled', 'active'].includes(trip.status) && <select className="admin-status-select" value={trip.status} onChange={event => void updateTrip(trip, event.target.value)}>
              <option value="scheduled">Scheduled</option><option value="active">Active</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
            </select>}
          </div>) : <div className="admin-empty">No trips have been opened yet.</div>}
        </section> : tab === 'Students' ? <>
          {studentMetricsError && <div className="dashboard-error" role="alert">Couldn’t load student metrics: {studentMetricsError}</div>}
          {studentPresenceError && <div className="dashboard-error" role="alert">Couldn’t load live student presence: {studentPresenceError}</div>}
          <div className="admin-stats admin-stats-three">
            <article><span>Students online</span><strong>{syncedStudentPresenceCount === students.length ? onlineStudentIds.size : '…'}</strong><small>Live now</small></article>
            <article><span>Students registered</span><strong>{studentMetrics ? studentMetrics.registered_students : '—'}</strong><small>Registered campus riders</small></article>
            <article><span>Shuttle fares paid</span><strong>{studentMetrics ? naira(Number(studentMetrics.shuttle_fares_collected)) : '—'}</strong><small>Excludes refunds and service fees</small></article>
          </div>
          <AdminUsers profiles={profiles} role="student" title="Students" kicker="STUDENT DIRECTORY"/>
        </> : tab === 'Drivers' ? <>
          {driverMetricsError && <div className="dashboard-error" role="alert">Couldn’t load driver metrics: {driverMetricsError}</div>}
          {driverLocationsError && <div className="dashboard-error" role="alert">Couldn’t load live driver status: {driverLocationsError}</div>}
          <div className="admin-stats admin-stats-three">
            <article><span>Drivers online</span><strong>{driverLocationsLoaded ? onlineDriverIds.size : '…'}</strong><small>Live driver status</small></article>
            <article><span>Drivers registered</span><strong>{driverMetrics ? driverMetrics.registered_drivers : '—'}</strong><small>Driver accounts</small></article>
            <article><span>Shuttle earnings</span><strong>{driverMetrics ? naira(Number(driverMetrics.shuttle_earnings)) : '—'}</strong><small>Excludes refunded rides</small></article>
          </div>
          <AdminUsers profiles={profiles} role="driver" title="Drivers" kicker="DRIVER DIRECTORY"/>
        </> : tab === 'Admins' ? <AdminUsers profiles={profiles} role="admin" title="Admins" kicker="ADMIN DIRECTORY"/> : tab === 'Ride history' ? <AdminRideHistory/> : tab === 'Email users' ? <AdminEmailCampaign/> : <AdminWithdrawals/>}
      </main>
    </div>
  </div>
}
