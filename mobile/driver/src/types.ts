export type DriverRide = {
  booking_id: string
  booking_status: 'pending' | 'confirmed' | 'picked_up' | 'completed' | 'cancelled' | 'no_show'
  seats: number
  sharing_ok: boolean
  requested_at: string
  trip_id: string
  trip_status: string
  departs_at: string | null
  vehicle_name: string
  pickup_name: string
  dropoff_name: string
}

export type Vehicle = {
  id: string
  name: string
  seats_total: number
}

export type DriverTab = 'overview' | 'wallet' | 'profile'

export type DriverEarningsSummary = {
  total_earned: number
  pending: number
  refunded: number
  withdrawn: number
  reserved: number
  available: number
}

export type DriverEarning = {
  booking_id: string
  amount: number
  status: 'pending' | 'available' | 'refunded'
  created_at: string
  available_at: string | null
  refunded_at: string | null
  pickup_name: string
  dropoff_name: string
  seats: number
}

export type DriverWithdrawal = {
  id: string
  amount: number
  reference: string
  recipient_name: string
  bank_name: string
  account_last4: string
  status: 'otp_required' | 'processing' | 'success' | 'failed' | 'reversed'
  failure_reason: string | null
  created_at: string
}

export type DriverPayoutAccount = {
  recipient_name: string
  bank_name: string
  account_last4: string
  updated_at: string
}

export type Bank = {
  name: string
  code: string
}
