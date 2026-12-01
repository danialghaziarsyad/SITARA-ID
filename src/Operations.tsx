import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowUpRight, Cable, Check, CircleAlert, History, RefreshCw, Scale, Server, SlidersHorizontal, Waves } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { WeightChart } from './Dashboard'
import { backendStatus, dateLabel, isFresh, numberLabel, sendCalibration, sourceIsLive, type CalibrationAction, type Telemetry } from './telemetry'
import { Badge, DeviceRows, Empty, IconTile, PanelHeading } from './ui'

export function PageTitle({ title, detail }: { title: string; detail: string }) {
  return <header className="page-heading"><h1>{title}</h1><p>{detail}</p></header>
}

const dayMs = 86_400_000
const windows = { day: dayMs, week: dayMs * 7, all: Infinity }
const byNewest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at)

export function HistoryPage({ telemetry }: { telemetry: Telemetry }) {
  const [params, setParams] = useSearchParams()
  const view = params.get('jenis') === 'identifikasi' ? 'identifikasi' : 'berat'
  const [range, setRange] = useState<keyof typeof windows>('all')
  const [query, setQuery] = useState('')
  const after = telemetry.now - windows[range]
  const weights = (telemetry.data?.history.weights ?? []).filter(({ at }) => Date.parse(at) >= after).sort(byNewest)
  const classifications = (telemetry.data?.history.classifications ?? [])
    .filter(({ at, label }) => Date.parse(at) >= after && label.toLocaleLowerCase('id').includes(query.trim().toLocaleLowerCase('id')))
    .sort(byNewest)
  const isWeight = view === 'berat'
  const rows = isWeight ? weights : classifications

  return <>
    <PageTitle title="Riwayat hasil" detail="Tinjau kembali pengukuran berat dan hasil identifikasi objek." />
    <section className="panel">
      <PanelHeading icon={History} title="Catatan operasional" aside={<Badge {...backendStatus[telemetry.connection]} />} />
      <div className="history-controls">
        <div className="segment" aria-label="Jenis riwayat">
          <button aria-pressed={isWeight} onClick={() => setParams({ jenis: 'berat' })}>Berat</button>
          <button aria-pressed={!isWeight} onClick={() => setParams({ jenis: 'identifikasi' })}>Identifikasi</button>
        </div>
        <div className="history-filters">
          {!isWeight && <label>Cari objek<input type="search" placeholder="Nama objek" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
          <label>Periode<select value={range} onChange={(event) => setRange(event.target.value as keyof typeof windows)}>
            <option value="all">Semua waktu</option><option value="day">24 jam terakhir</option><option value="week">7 hari terakhir</option>
          </select></label>
        </div>
      </div>
      {rows.length === 0 ? <Empty icon={History} title="Belum ada hasil" detail={telemetry.data ? 'Tidak ada catatan pada filter ini.' : 'Catatan dari backend Python akan muncul di sini.'} /> : <>
        {isWeight && weights.length >= 2 && <WeightChart weights={weights.slice(0, 300)} intervalMs={10_000} />}
        <table><caption className="sr-only">{isWeight ? 'Riwayat berat' : 'Riwayat identifikasi'}</caption>
          <thead><tr><th scope="col">Waktu</th>{isWeight ? <th scope="col">Berat</th> : <><th scope="col">Objek</th><th scope="col">Keyakinan</th></>}</tr></thead>
          <tbody>{isWeight ? weights.map(({ at, grams }, index) =>
            <tr key={`${at}-${index}`}><td>{dateLabel(at)}</td><td className="numeric">{numberLabel(grams)} g</td></tr>,
          ) : classifications.map(({ at, label, confidence }, index) =>
            <tr key={`${at}-${index}`}><td>{dateLabel(at)}</td><td>{label}</td><td className="numeric">{numberLabel(confidence * 100)}%</td></tr>,
          )}</tbody>
        </table>
      </>}
    </section>
  </>
}

const calibrationSteps = [
  { title: 'Atur titik nol', detail: 'Kosongkan permukaan timbangan dan tunggu hingga stabil.' },
  { title: 'Pasang beban acuan', detail: 'Letakkan beban dengan massa yang diketahui di tengah timbangan.' },
  { title: 'Verifikasi pembacaan', detail: 'Biarkan beban acuan pada timbangan agar backend dapat memeriksa hasilnya.' },
]

export function CalibrationPage({ telemetry }: { telemetry: Telemetry }) {
  const data = telemetry.data
  const reading = data?.reading
  const stage = data?.calibration.stage ?? 'required'
  const current = ['required', 'zeroed', 'verification', 'calibrated'].indexOf(stage)
  const ready = sourceIsLive(telemetry, data?.sources.serial)
    && sourceIsLive(telemetry, data?.sources.sensor)
    && isFresh(reading?.at, telemetry.now)
    && (reading?.raw != null || reading?.filtered != null)
  const [mass, setMass] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [pending, setPending] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const input = useRef<HTMLInputElement>(null)

  async function perform(action: CalibrationAction, target: number) {
    if (!ready || busy) return
    setMessage('')
    setPending(target)
    try {
      await sendCalibration(action)
      telemetry.refresh()
    } catch (error) {
      setPending(null)
      setMessage(error instanceof Error ? error.message : 'Kalibrasi tidak dapat dilanjutkan.')
    }
  }

  // Keep the action locked until telemetry confirms the corresponding stage.
  const busy = pending != null && current < pending
  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => {
      setPending(null)
      setMessage('Perubahan kalibrasi belum dikonfirmasi. Periksa koneksi sebelum mencoba lagi.')
    }, 15_000)
    return () => clearTimeout(timer)
  }, [busy])

  function submitReference(event: FormEvent) {
    event.preventDefault()
    const grams = Number(mass)
    if (!Number.isFinite(grams) || grams <= 0) {
      setInvalid(true)
      input.current?.focus()
      return
    }
    void perform({ action: 'reference', grams }, 2)
  }

  return <>
    <PageTitle title="Kalibrasi timbangan" detail="Atur titik nol, masukkan berat acuan, lalu verifikasi hasilnya." />
    <div className="operation-grid detail-grid">
      <section className="panel">
        <PanelHeading icon={SlidersHorizontal} title="Langkah kalibrasi" aside={<Badge label={current === 3 ? 'Terkalibrasi' : 'Perlu kalibrasi'} tone={current === 3 ? 'success' : 'warning'} />} />
        {!ready && <div className="inline-notice"><CircleAlert size={18} aria-hidden="true" /><p>Hubungkan backend Python, ESP32, dan sensor untuk menjalankan kalibrasi.</p></div>}
        <ol className="calibration-list">
          {calibrationSteps.map(({ title, detail }, index) => <li className={index === current ? 'calibration-step current-step' : 'calibration-step'} key={title} aria-current={index === current ? 'step' : undefined}>
            <span className="step-index">{index < current ? <Check size={17} aria-label="Selesai" /> : index + 1}</span>
            <div className="min-w-0"><h3>{title}</h3><p>{detail}</p>
              {index === 0 && current === 0 && <button className="button button-primary mt-3" disabled={!ready || busy} onClick={() => void perform({ action: 'tare' }, 1)}>Atur titik nol</button>}
              {index === 1 && current === 1 && <form className="calibration-form" onSubmit={submitReference} noValidate>
                <label htmlFor="mass">Berat acuan (g)</label>
                <input ref={input} id="mass" type="number" inputMode="decimal" min="0" step="any" value={mass}
                  aria-invalid={invalid} aria-describedby={invalid ? 'mass-error' : undefined} onChange={(event) => {
                    setMass(event.target.value)
                    setInvalid(false)
                  }} onBlur={() => setInvalid(mass !== '' && !(Number(mass) > 0))} />
                {invalid && <p id="mass-error" className="inline-error">Masukkan berat acuan lebih dari 0 g.</p>}
                <button type="submit" className="button button-primary" disabled={!ready || busy}>Terapkan beban acuan</button>
              </form>}
              {index === 2 && current === 2 && <button className="button button-primary mt-3" disabled={!ready || busy} onClick={() => void perform({ action: 'verify' }, 3)}>Verifikasi berat</button>}
            </div>
          </li>)}
        </ol>
        {busy && <p className="small-copy" role="status">Menunggu konfirmasi backend…</p>}
        {message && <p className="inline-error" role="alert">{message}</p>}
        {current === 3 && <Link className="text-action panel-link" to="/">Kembali ke dashboard <ArrowUpRight size={15} aria-hidden="true" /></Link>}
      </section>
      <section className="panel">
        <PanelHeading icon={Scale} title="Pembacaan saat kalibrasi" detail="Data yang diterima dari backend" />
        <dl className="detail-list">
          <div><dt>HX711 RAW</dt><dd>{numberLabel(ready ? reading?.raw : null)}</dd></div>
          <div><dt>HX711 FILTERED</dt><dd>{numberLabel(ready ? reading?.filtered : null)}</dd></div>
          <div><dt>Berat acuan</dt><dd>{data?.calibration.referenceGrams == null ? '—' : `${numberLabel(data.calibration.referenceGrams)} g`}</dd></div>
          <div><dt>Berat terkalibrasi</dt><dd>{current !== 3 || !ready || reading?.grams == null ? '—' : `${numberLabel(reading.grams)} g`}</dd></div>
        </dl>
        <Link className="text-action panel-link" to="/monitoring">Periksa koneksi alat <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </section>
    </div>
  </>
}

export function MonitoringPage({ telemetry }: { telemetry: Telemetry }) {
  const data = telemetry.data
  const ready = sourceIsLive(telemetry, data?.sources.serial) && sourceIsLive(telemetry, data?.sources.sensor) && isFresh(data?.reading?.at, telemetry.now)
  return <>
    <PageTitle title="Monitoring alat" detail="Periksa sumber data, koneksi serial, dan pembacaan sensor." />
    <div className="operation-grid detail-grid">
      <section className="panel">
        <PanelHeading icon={Activity} title="Status koneksi" detail="Pemeriksaan otomatis setiap beberapa detik" aside={<button className="button button-outline" onClick={telemetry.refresh}><RefreshCw size={16} aria-hidden="true" /> Periksa ulang</button>} />
        <DeviceRows telemetry={telemetry} diagnostics />
      </section>
      <div className="readings-stack">
        <section className="panel">
          <PanelHeading icon={Waves} title="Diagnostik HX711" detail="Pembacaan sensor dalam hitungan digital" />
          <dl className="detail-list">
            <div><dt>RAW</dt><dd>{numberLabel(ready ? data?.reading?.raw : null)}</dd></div>
            <div><dt>FILTERED</dt><dd>{numberLabel(ready ? data?.reading?.filtered : null)}</dd></div>
            <div><dt>Sampel terakhir</dt><dd>{data?.reading ? dateLabel(data.reading.at) : '—'}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <PanelHeading icon={Cable} title="Jalur data" />
          <ul className="signal-list">
            <li><IconTile icon={Waves} /><span>Load cell → HX711 → ESP32 → USB serial</span></li>
            <li><IconTile icon={Server} /><span>Kamera laptop → Teachable Machine (Python)</span></li>
            {telemetry.connection !== 'online' && <li><IconTile icon={CircleAlert} /><span>{telemetry.connection === 'invalid' ? 'Backend merespons di luar kontrak API. Periksa rute dan format data.' : 'Jalankan layanan Python lokal agar status alat dapat diverifikasi.'}</span></li>}
          </ul>
        </section>
      </div>
    </div>
  </>
}
