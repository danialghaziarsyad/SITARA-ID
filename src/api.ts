import { useCallback, useEffect, useState } from 'react'

export type Customer = {
  id: number; code: string; name: string; contact: string | null
  status: string; card_status: string; qr: string; qr_image: string; balance: number
}
export type Category = { id: number; label: string; price_per_kg: number; active: number }
export type Item = {
  id: string; ai_label: string; confidence: number; category: string | null
  grams: number; price_per_kg: number | null; amount: number | null
  review_state: string; status: string
}
export type Deposit = {
  id: string; status: string; revision: number; platform_cleared: number
  items: Item[]; total_amount: number; total_grams: number
  receipt: { receipt_code: string; total_amount: number; total_grams: number; completed_at: string } | null
}
export type Capture = {
  id: string; label: string; confidence: number; grams: number; stable: number
  raw_counts: number; filtered_counts: number
}

const tokenKey = 'sitara-session'
const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
export const apiUrl = (path: string) => path.startsWith('/api') ? apiBaseUrl + path : path
export const getToken = () => sessionStorage.getItem(tokenKey)
export const setToken = (token: string | null) => token ? sessionStorage.setItem(tokenKey, token) : sessionStorage.removeItem(tokenKey)

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch(apiUrl(path), { ...options, headers, cache: 'no-store', signal: options.signal ?? AbortSignal.timeout(10_000) })
  } catch {
    throw new Error('Backend belum dapat dijangkau. Periksa koneksi lalu coba lagi.')
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    const detail = result?.detail
    if (response.status === 401 && path !== '/api/auth/customer/login' && path !== '/api/auth/staff/login') {
      setToken(null)
      window.dispatchEvent(new Event('sitara-session-expired'))
    }
    throw new Error(typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((e: { msg: string }) => e.msg).join(', ') : `Permintaan gagal (HTTP ${response.status}).`)
  }
  return response.json()
}

export function post<T>(path: string, body?: unknown, key?: string): Promise<T> {
  return api(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: key ? { 'Idempotency-Key': key } : undefined,
  })
}

export function useRemote<T>(path: string | null, refreshEvery = 3000) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    if (!path) return
    try {
      const value = await api<T>(path)
      setData(value)
      setError('')
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Koneksi gagal.')
    } finally {
      setLoading(false)
    }
  }, [path])
  useEffect(() => {
    void refresh()
    if (!path || !refreshEvery) return
    const timer = setInterval(() => void refresh(), refreshEvery)
    const onChange = () => void refresh()
    window.addEventListener('sitara-data-change', onChange)
    return () => {
      clearInterval(timer)
      window.removeEventListener('sitara-data-change', onChange)
    }
  }, [path, refresh, refreshEvery])
  return { data, error, loading, refresh }
}

export const rupiah = (value: number) => 'Rp' + new Intl.NumberFormat('id-ID').format(value)
export const grams = (value: number) => new Intl.NumberFormat('id-ID').format(value) + ' g'
