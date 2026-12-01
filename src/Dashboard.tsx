import { lazy, Suspense, useState } from 'react'
import { Activity, ArrowRight, Box, ChartNoAxesCombined, ChevronRight, CircleAlert, Crosshair, Scale, SlidersHorizontal } from 'lucide-react'
import { Link } from 'react-router'
import { CameraPanel } from './CameraPanel'
import { dateLabel, isFresh, numberLabel, sourceIsLive, type Snapshot, type Telemetry } from './telemetry'
import { Badge, Empty, IconTile, PanelHeading, SystemPanel } from './ui'

const Chart = lazy(() => import('./WeightChart'))

function Identification({ telemetry }: { telemetry: Telemetry }) {
  const result = telemetry.data?.classification
  const live = sourceIsLive(telemetry, telemetry.data?.sources.inference) && isFresh(result?.at, telemetry.now)
  const confidence = result ? Math.round(result.confidence * 100) : null

  return <section className="panel reading-panel">
    <PanelHeading icon={Box} title="Hasil identifikasi" aside={<Badge label={live ? 'Terbaru' : result ? 'Data terakhir' : 'Menunggu'} tone={live ? 'success' : result ? 'warning' : 'neutral'} />} />
    <div className="reading-content">
      <p className="field-label">OBJEK TERDETEKSI</p>
      <p className="result-value">{result?.label ?? '—'}</p>
      <div className="confidence">
        <div><span>Keyakinan model</span><strong>{confidence == null ? '—' : `${confidence}%`}</strong></div>
        {confidence == null ? <div className="confidence-empty" aria-hidden="true" /> : <meter min={0} max={100} value={confidence} aria-label="Keyakinan model" />}
      </div>
      {result && <p className="small-copy mt-2">Hasil diterima {dateLabel(result.at)}</p>}
    </div>
  </section>
}

function Weight({ telemetry }: { telemetry: Telemetry }) {
  const data = telemetry.data
  const reading = data?.reading
  const calibrated = data?.calibration.stage === 'calibrated'
  const live = sourceIsLive(telemetry, data?.sources.serial)
    && sourceIsLive(telemetry, data?.sources.sensor)
    && isFresh(reading?.at, telemetry.now)
  const showReading = live ? reading : null
  const grams = calibrated ? showReading?.grams : null

  return <section className="panel reading-panel weight-panel">
    <PanelHeading icon={Scale} title="Pengukuran berat" aside={<Badge label={!calibrated ? 'Perlu kalibrasi' : grams == null ? 'Menunggu data' : 'Terukur'} tone={!calibrated ? 'warning' : grams == null ? 'neutral' : 'success'} />} />
    <div className="reading-content">
      <p className="field-label">BERAT SAAT INI</p>
      <p className="weight-value">{numberLabel(grams)}{grams != null && <span> g</span>}</p>
      <div className="sensor-grid">
        <div><span>RAW</span><strong>{numberLabel(showReading?.raw)}</strong></div>
        <div><span>FILTERED</span><strong>{numberLabel(showReading?.filtered)}</strong></div>
      </div>
      {reading && <p className="small-copy mt-2">Pembacaan terakhir {dateLabel(reading.at)}</p>}
    </div>
    {!calibrated && <Link className="text-action panel-link" to="/kalibrasi"><SlidersHorizontal size={15} aria-hidden="true" /> Buka kalibrasi <ChevronRight size={15} aria-hidden="true" /></Link>}
  </section>
}

export function WeightChart({ weights, intervalMs }: { weights: Snapshot['history']['weights']; intervalMs: number }) {
  return <Suspense fallback={<div className="weight-chart h-[220px] small-copy" role="status">Memuat grafik…</div>}>
    <Chart weights={weights} intervalMs={intervalMs} />
  </Suspense>
}

function Trend({ telemetry }: { telemetry: Telemetry }) {
  const [paused, setPaused] = useState<Snapshot['history']['weights'] | null>(null)
  const weights = (telemetry.data?.history.weights ?? [])
    .filter(({ at }) => Date.parse(at) >= telemetry.now - 300_000 && Date.parse(at) <= telemetry.now + 10_000)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-300)
  const chartWeights = paused ?? weights
  const calibrated = telemetry.data?.calibration.stage === 'calibrated'

  return <section className="panel trend-panel">
    <PanelHeading icon={ChartNoAxesCombined} title="Tren berat" detail="Pengukuran dalam 5 menit terakhir"
      aside={calibrated && chartWeights.length >= 2 && <button className="button button-outline" onClick={() => setPaused(paused ? null : weights)}>{paused ? 'Lanjutkan' : 'Jeda grafik'}</button>} />
    {!calibrated || chartWeights.length < 2
      ? <Empty icon={ChartNoAxesCombined} title={calibrated ? 'Belum cukup pengukuran' : 'Grafik tersedia setelah kalibrasi'}
        detail={calibrated ? 'Grafik muncul setelah dua pengukuran tercatat.' : 'Kalibrasi timbangan untuk mulai memantau perubahan berat.'} />
      : <WeightChart weights={chartWeights} intervalMs={10_000} />}
    {paused && calibrated && <p className="small-copy mt-2">Grafik dijeda untuk pemeriksaan.</p>}
    <Link className="text-action panel-link" to="/riwayat">Lihat riwayat pengukuran <ArrowRight size={15} aria-hidden="true" /></Link>
  </section>
}

export function Dashboard({ telemetry }: { telemetry: Telemetry }) {
  return <>
    <section className="overview-banner">
      <div className="overview-copy">
        <span className="eyebrow"><span /> OPERASIONAL SITARA</span>
        <h1>Dashboard Petugas</h1>
        <p>Identifikasi objek dan pantau pengukuran berat dalam satu tempat.</p>
      </div>
      <div className="workflow" aria-label="Alur kerja">
        <a href="#identifikasi"><Crosshair aria-hidden="true" size={16} /> Identifikasi</a>
        <ChevronRight size={13} aria-hidden="true" />
        <a href="#pengukuran"><Scale aria-hidden="true" size={16} /> Timbang</a>
        <ChevronRight size={13} aria-hidden="true" />
        <Link to="/riwayat"><Activity aria-hidden="true" size={16} /> Tinjau</Link>
      </div>
    </section>
    {telemetry.data?.calibration.stage !== 'calibrated' && <div className="notice">
      <IconTile icon={CircleAlert} />
      <div><strong>Timbangan memerlukan kalibrasi</strong><p>Berat dalam gram akan tersedia setelah kalibrasi selesai.</p></div>
      <Link to="/kalibrasi" className="text-action">Mulai kalibrasi <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>}
    <div className="operation-grid">
      <div id="identifikasi" className="min-w-0"><CameraPanel telemetry={telemetry} /></div>
      <div className="readings-stack">
        <Identification telemetry={telemetry} />
        <div id="pengukuran" className="min-w-0"><Weight telemetry={telemetry} /></div>
      </div>
    </div>
    <div className="operation-grid">
      <Trend telemetry={telemetry} /><SystemPanel telemetry={telemetry} />
    </div>
  </>
}
