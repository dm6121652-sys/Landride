import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Activity, Banknote, BusFront, Check, History, LayoutDashboard, LogOut, MapPin, Plus, RefreshCw, Shield, Trash2, Users } from 'lucide-react'
import Brand from './Brand'
import ThemeToggle from './ThemeToggle'
import AdminRideHistory from './AdminRideHistory'
import AdminWithdrawals from './AdminWithdrawals'
import AdminUsers from './AdminUsers'
import { supabase } from './lib/supabase'

type AdminTab = 'Overview' | 'Students' | 'Drivers' | 'Admins' | 'Drivers & shuttles' | 'Campus stops' | 'Trips' | 'Ride history' | 'Withdrawals'
type Profile = { id: string; display_name: string | null; matric_number: string | null; role: string }
type Vehicle = { id: string; name: string; driver_id: string | null; seats_total: number; fare_per_seat: number | null; solo_fare: number | null; enabled: boolean }
type Stop = { id: string; name: string; lat: number; lng: number; enabled: boolean }
type Trip = { id: string; status: string; departs_at: string | null; vehicle: { name: string } | null }
type Fee = { id: string; amount: number; booking_id: string; collected_at: string; refunded_at: string | null }
type FeeSummary = { gross_collected: number; refunded: number; withdrawn: number; reserved: number; available: number }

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
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [stopName, setStopName] = useState('')
  const [stopLat, setStopLat] = useState('')
  const [stopLng, setStopLng] = useState('')
  const [vehicleName, setVehicleName] = useState('')
  const [vehicleSeats, setVehicleSeats] = useState('4')
  const [vehicleDriver, setVehicleDriver] = useState('')
  const [vehicleFarePerSeat, setVehicleFarePerSeat] = useState('')
  const [vehicleSoloFare, setVehicleSoloFare] = useState('')
  const [fareEdits, setFareEdits] = useState<Record<string, { fare_per_seat: string; solo_fare: string }>>({})
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    if (!supabase) {
      setLoading(false)
      return
    }
    setLoading(true)
    const [profilesResult, vehiclesResult, stopsResult, tripsResult, feesResult, summaryResult] = await Promise.all([
      supabase.from('profiles').select('id,display_name,matric_number,role').order('display_name'),
      supabase.from('vehicles').select('id,name,driver_id,seats_total,fare_per_seat,solo_fare,enabled').order('name'),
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
    setFareEdits(Object.fromEntries(loadedVehicles.map(vehicle => [vehicle.id, {
      fare_per_seat: vehicle.fare_per_seat == null ? '' : String(vehicle.fare_per_seat),
      solo_fare: vehicle.solo_fare == null ? '' : String(vehicle.solo_fare),
    }])))
    setStops((stopsResult.data ?? []) as Stop[])
    setTrips((tripsResult.data ?? []) as unknown as Trip[])
    setFees((feesResult.data ?? []) as Fee[])
    setFeeSummary((summaryResult.data?.[0] ?? null) as FeeSummary | null)
    setLoading(false)
  }, [])

  useEffect(() => { void refresh() }, [refresh])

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
    const farePerSeat = Number(vehicleFarePerSeat)
    const soloFare = Number(vehicleSoloFare)
    if (!vehicleFarePerSeat.trim() || !vehicleSoloFare.trim()
      || !Number.isFinite(farePerSeat) || farePerSeat < 0
      || !Number.isFinite(soloFare) || soloFare < 0) {
      setNotice('Set a valid fare per seat and private-ride fare before assigning the shuttle.')
      return
    }
    setBusy(true)
    const { error } = await supabase.from('vehicles').insert({
      name: vehicleName.trim(),
      seats_total: seats,
      driver_id: vehicleDriver,
      fare_per_seat: farePerSeat,
      solo_fare: soloFare,
      enabled: true,
    })
    setBusy(false)
    setNotice(error?.message ?? 'Shuttle assigned.')
    if (!error) {
      setVehicleName('')
      setVehicleDriver('')
      setVehicleFarePerSeat('')
      setVehicleSoloFare('')
      await refresh()
    }
  }

  async function saveVehicleFares(vehicle: Vehicle) {
    if (!supabase) return
    const draft = fareEdits[vehicle.id]
    const farePerSeat = draft?.fare_per_seat.trim() ? Number(draft.fare_per_seat) : null
    const soloFare = draft?.solo_fare.trim() ? Number(draft.solo_fare) : null
    if ((farePerSeat !== null && (!Number.isFinite(farePerSeat) || farePerSeat < 0))
      || (soloFare !== null && (!Number.isFinite(soloFare) || soloFare < 0))) {
      setNotice('Fares must be valid amounts of ₦0 or more.')
      return
    }
    await updateVehicle(vehicle, { fare_per_seat: farePerSeat, solo_fare: soloFare })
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
          <div><span className="section-kicker">LANDRIDE OPERATIONS</span><h1>{tab === 'Overview' ? 'Control room' : tab}</h1><p>Manage the campus ride service from one place.</p></div>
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
              <label>Shared fare per seat (₦)<input type="number" min="0" step="0.01" value={vehicleFarePerSeat} onChange={event => setVehicleFarePerSeat(event.target.value)} placeholder="e.g. 200"/></label>
              <label>Private-ride fare (₦)<input type="number" min="0" step="0.01" value={vehicleSoloFare} onChange={event => setVehicleSoloFare(event.target.value)} placeholder="e.g. 1000"/></label>
              <p className="admin-form-hint">These fares are charged to the student wallet when the driver accepts. The ₦50 service fee is separate.</p>
              <button className="button button-primary" disabled={busy || !vehicleName.trim() || !vehicleDriver || !vehicleFarePerSeat.trim() || !vehicleSoloFare.trim()} onClick={() => void addVehicle()}><Plus size={16}/> Assign shuttle</button>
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
                <div className="admin-fare-editor">
                  <label>Shared fare<input type="number" min="0" step="0.01" value={fareEdits[vehicle.id]?.fare_per_seat ?? ''} onChange={event => setFareEdits(current => ({ ...current, [vehicle.id]: { ...current[vehicle.id], fare_per_seat: event.target.value, solo_fare: current[vehicle.id]?.solo_fare ?? '' } }))}/></label>
                  <label>Private fare<input type="number" min="0" step="0.01" value={fareEdits[vehicle.id]?.solo_fare ?? ''} onChange={event => setFareEdits(current => ({ ...current, [vehicle.id]: { ...current[vehicle.id], solo_fare: event.target.value, fare_per_seat: current[vehicle.id]?.fare_per_seat ?? '' } }))}/></label>
                  <button className="button button-outline button-small" disabled={busy} onClick={() => void saveVehicleFares(vehicle)}>Save fares</button>
                </div>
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
        </section> : tab === 'Students' ? <AdminUsers profiles={profiles} role="student" title="Students" kicker="STUDENT DIRECTORY"/> : tab === 'Drivers' ? <AdminUsers profiles={profiles} role="driver" title="Drivers" kicker="DRIVER DIRECTORY"/> : tab === 'Admins' ? <AdminUsers profiles={profiles} role="admin" title="Admins" kicker="ADMIN DIRECTORY"/> : tab === 'Ride history' ? <AdminRideHistory/> : <AdminWithdrawals/>}
      </main>
    </div>
  </div>
}
