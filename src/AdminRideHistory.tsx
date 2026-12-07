import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays } from 'lucide-react'
import { supabase } from './lib/supabase'

type AdminRide = {
  booking_id: string
  student_name: string
  matric_number: string | null
  pickup_name: string
  dropoff_name: string
  vehicle_name: string
  booking_status: string
  seats: number
  requested_at: string
  departs_at: string | null
  service_fee: number | null
  fee_refunded_at: string | null
}

const PAGE_SIZE = 25
const naira = (value: number) => `₦${Number(value).toLocaleString('en-NG')}`

export default function AdminRideHistory() {
  const [rides, setRides] = useState<AdminRide[]>([])
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadPage = useCallback(async (nextOffset: number) => {
    if (!supabase) return
    setLoading(true)
    setError('')
    const { data, error: queryError } = await supabase.rpc('admin_ride_history', {
      p_limit: PAGE_SIZE,
      p_offset: nextOffset,
    })
    if (queryError) setError(queryError.message)
    else {
      setRides((data ?? []) as AdminRide[])
      setOffset(nextOffset)
    }
    setLoading(false)
  }, [])

  useEffect(() => { void loadPage(0) }, [loadPage])

  return <section className="admin-card admin-history-card">
    <div className="admin-card-head">
      <div><span>ALL BOOKINGS</span><h2>Ride history</h2></div>
      <span className="admin-history-count">{rides.length ? `${offset + 1}–${offset + rides.length}` : '0 rides'}</span>
    </div>
    {error && <div className="dashboard-error" role="alert">Couldn’t load ride history: {error}</div>}
    {loading ? <div className="admin-empty">Loading ride history…</div> : !rides.length
      ? <div className="admin-empty">No rides have been requested yet.</div>
      : <div className="admin-history-list">{rides.map(ride => <article className="admin-history-row" key={ride.booking_id}>
        <span className="admin-history-icon"><CalendarDays size={17}/></span>
        <div className="admin-history-main">
          <div className="admin-history-route"><strong>{ride.pickup_name}</strong><ArrowRight size={13}/><strong>{ride.dropoff_name}</strong></div>
          <div className="admin-history-meta">
            <span>{ride.student_name}{ride.matric_number ? ` · ${ride.matric_number}` : ''}</span>
            <span>{ride.vehicle_name}</span>
            <span>{ride.seats} {ride.seats === 1 ? 'seat' : 'seats'}</span>
            <span>Requested {new Date(ride.requested_at).toLocaleString()}</span>
          </div>
        </div>
        <div className="admin-history-side">
          <span className={`ride-status status-${ride.booking_status}`}>{ride.booking_status.replace('_', ' ')}</span>
          {ride.service_fee != null && <small>{ride.fee_refunded_at ? `Refunded ${naira(ride.service_fee)}` : `Fee ${naira(ride.service_fee)}`}</small>}
        </div>
      </article>)}</div>}
    <div className="admin-history-pagination">
      <button className="button button-outline button-small" onClick={() => void loadPage(Math.max(0, offset - PAGE_SIZE))} disabled={loading || offset === 0}>
        <ArrowLeft size={14}/> Previous
      </button>
      <button className="button button-outline button-small" onClick={() => void loadPage(offset + PAGE_SIZE)} disabled={loading || rides.length < PAGE_SIZE}>
        Next <ArrowRight size={14}/>
      </button>
    </div>
  </section>
}
