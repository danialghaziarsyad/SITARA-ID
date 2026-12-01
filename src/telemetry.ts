import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod/mini'

const timestamp = z.iso.datetime({ offset: true })
const source = z.object({
  state: z.enum(['online', 'offline', 'fault', 'waiting']),
  updatedAt: z.nullable(timestamp),
  detail: z.optional(z.string()),
})

const prediction = z.object({
  at: timestamp,
  label: z.string().check(z.minLength(1)),
  confidence: z.number().check(z.minimum(0), z.maximum(1)),
})

const weight = z.object({ at: timestamp, grams: z.number() })

const snapshot = z.object({
  sources: z.object({ camera: source, inference: source, serial: source, sensor: source }),
  cameraPreviewPath: z.nullable(z.string().check(z.regex(/^\/(?![\/\\])/))),
  classification: z.nullable(prediction),
  reading: z.nullable(z.object({
    at: timestamp,
    raw: z.nullable(z.number()),
    filtered: z.nullable(z.number()),
    grams: z.nullable(z.number()),
  })),
  calibration: z.object({
    stage: z.enum(['required', 'zeroed', 'verification', 'calibrated']),
    referenceGrams: z.nullable(z.number().check(z.positive())),
  }),
  history: z.object({
    weights: z.array(weight),
    classifications: z.array(prediction),
  }),
})

export type Snapshot = z.infer<typeof snapshot>
export type Source = z.infer<typeof source>
export type Connection = 'checking' | 'online' | 'offline' | 'invalid'
export type CalibrationAction =
  | { action: 'tare' }
  | { action: 'reference'; grams: number }
  | { action: 'verify' }

const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
export const apiUrl = (path: string) => `${base}${path}`
const staleAfterMs = 10_000

export function isFresh(at: string | null | undefined, now: number) {
  if (!at) return false
  const age = now - Date.parse(at)
  return age >= -staleAfterMs && age <= staleAfterMs
}

export function useTelemetry() {
  const [data, setData] = useState<Snapshot | null>(null)
  const [connection, setConnection] = useState<Connection>('checking')
  const [now, setNow] = useState(Date.now)
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    const lifecycle = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    async function poll() {
      try {
        const response = await fetch(apiUrl('/api/snapshot'), {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(3000)]),
        })
        if (lifecycle.signal.aborted) return
        if (!response.ok) {
          setConnection(response.status === 404 ? 'invalid' : 'offline')
          return
        }
        const parsed = snapshot.safeParse(await response.json())
        if (lifecycle.signal.aborted) return
        if (parsed.success) setData(parsed.data)
        setConnection(parsed.success ? 'online' : 'invalid')
      } catch (error) {
        if (!lifecycle.signal.aborted) {
          setConnection(error instanceof SyntaxError ? 'invalid' : 'offline')
        }
      } finally {
        if (!lifecycle.signal.aborted) {
          setNow(Date.now())
          timer = setTimeout(poll, 2500)
        }
      }
    }

    void poll()
    return () => {
      lifecycle.abort()
      clearTimeout(timer)
    }
  }, [revision])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return { data, connection, now, refresh }
}

export type Telemetry = ReturnType<typeof useTelemetry>

const calibrationError = z.object({ detail: z.string() })

export async function sendCalibration(action: CalibrationAction) {
  const response = await fetch(apiUrl('/api/calibration'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(action),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) {
    const parsed = calibrationError.safeParse(await response.json().catch(() => null))
    throw new Error(parsed.success ? parsed.data.detail : `Kalibrasi gagal (HTTP ${response.status}).`)
  }
}

export function getSourceStatus(telemetry: Telemetry, source?: Source) {
  if (telemetry.connection !== 'online' || !source) return { label: 'Belum terverifikasi', tone: 'neutral' } as const
  if (source.state === 'fault') return { label: 'Gangguan', tone: 'danger' } as const
  if (source.state === 'offline') return { label: 'Terputus', tone: 'danger' } as const
  if (source.state === 'waiting') return { label: 'Menunggu', tone: 'neutral' } as const
  if (!isFresh(source.updatedAt, telemetry.now)) return { label: 'Data terlambat', tone: 'warning' } as const
  return { label: 'Terhubung', tone: 'success' } as const
}

export function sourceIsLive(telemetry: Telemetry, source?: Source) {
  return getSourceStatus(telemetry, source).tone === 'success'
}

export const backendStatus = {
  checking: { label: 'Memeriksa backend', tone: 'neutral' },
  online: { label: 'Backend terhubung', tone: 'success' },
  offline: { label: 'Backend belum terhubung', tone: 'neutral' },
  invalid: { label: 'Respons backend tidak valid', tone: 'warning' },
} as const

const numberFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 })
const timeFormat = new Intl.DateTimeFormat('id-ID', { timeStyle: 'medium' })
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'medium' })

export const numberLabel = (value: number | null | undefined) => value == null ? '—' : numberFormat.format(value)
export const timeLabel = (value: string) => timeFormat.format(new Date(value))
export const dateLabel = (value: string) => dateFormat.format(new Date(value))
