export type OrderState = 'creating' | 'checking' | 'retryable' | 'pending' | 'paid' | 'closed' | 'review'
export type Order = {
  id: string
  units: number
  created: string
  fresh: boolean
  channel: string
  status: OrderState
  checkout?: { url?: string; qr?: string; demo?: boolean } | null
  paid?: string | null
}
