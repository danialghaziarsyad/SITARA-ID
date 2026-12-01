import { useEffect, useState, type ReactNode } from 'react'
import { Activity, Cable, Camera, ChevronRight, Cpu, Server, Waves, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { backendStatus, dateLabel, getSourceStatus, type Snapshot, type Telemetry } from './telemetry'

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'success' | 'warning' | 'danger' }) {
  return <span className={`badge badge-${tone}`}><span aria-hidden="true" className="badge-dot" />{label}</span>
}

export function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return <span className="icon-tile"><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>
}

export function PanelHeading({ icon, title, detail, aside }: { icon: LucideIcon; title: string; detail?: string; aside?: ReactNode }) {
  return <div className="panel-heading">
    <IconTile icon={icon} />
    <div className="min-w-0 flex-1"><h2>{title}</h2>{detail && <p>{detail}</p>}</div>
    {aside}
  </div>
}

export function Empty({ icon: Icon = Activity, title, detail }: { icon?: LucideIcon; title: string; detail: string }) {
  return <div className="empty">
    <IconTile icon={Icon} /><strong>{title}</strong><p>{detail}</p>
  </div>
}

export function usePageVisibility() {
  const [visible, setVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

const devices: { key: keyof Snapshot['sources']; label: string; detail: string; icon: LucideIcon }[] = [
  { key: 'camera', label: 'Kamera laptop', detail: 'Sumber gambar untuk identifikasi', icon: Camera },
  { key: 'inference', label: 'Model AI', detail: 'Google Teachable Machine · laptop', icon: Cpu },
  { key: 'serial', label: 'ESP32', detail: 'Jalur komunikasi USB serial', icon: Cable },
  { key: 'sensor', label: 'Sensor berat', detail: 'Load cell melalui modul HX711', icon: Waves },
]

export function DeviceRows({ telemetry, diagnostics = false }: { telemetry: Telemetry; diagnostics?: boolean }) {
  const rows = devices.map(({ key, label, detail, icon }) => {
    const source = telemetry.data?.sources[key]
    return { key, label, detail: source?.detail || detail, icon, at: source?.updatedAt, status: getSourceStatus(telemetry, source) }
  })

  return <ul className="device-list">
    {diagnostics && <li className="device-row">
      <IconTile icon={Server} /><div className="min-w-0 flex-1"><strong>Backend Python</strong><p>Layanan data lokal</p></div>
      <Badge {...backendStatus[telemetry.connection]} />
    </li>}
    {rows.map(({ key, label, detail, icon, at, status }) => <li className="device-row" key={key}>
      <IconTile icon={icon} />
      <div className="min-w-0 flex-1"><strong>{label}</strong>{diagnostics && <>
        <p>{detail}</p><p>{at ? `Pembaruan terakhir ${dateLabel(at)}` : 'Belum ada pembaruan'}</p>
      </>}</div>
      <Badge {...status} />
    </li>)}
  </ul>
}

export function SystemPanel({ telemetry }: { telemetry: Telemetry }) {
  return <section className="panel">
    <PanelHeading icon={Activity} title="Status perangkat" detail="Koneksi sistem SITARA" />
    <DeviceRows telemetry={telemetry} />
    <Link className="text-action panel-link" to="/monitoring">Buka monitoring alat <ChevronRight size={16} aria-hidden="true" /></Link>
  </section>
}
