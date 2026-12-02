import { useEffect, useRef, useState } from 'react'
import * as tmImage from '@teachablemachine/image'
import { Camera } from 'lucide-react'
import { categoryAsset } from './categoryAssets'

// Versioned local URL avoids stale browser-cached weights after a model export.
const MODEL_URL = '/model/model.json?v=20261201-110932'
const METADATA_URL = '/model/metadata.json?v=20261201-110932'
type Prediction = { className: string; probability: number }
export type AiResult = { label: string; confidence: number; valid: boolean }

export function AiCameraTest({ onResult }: { onResult?: (result: AiResult) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const model = useRef<tmImage.CustomMobileNet | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [running, setRunning] = useState(false)
  const [loading, setLoading] = useState(false)
  const [predictions, setPredictions] = useState<Prediction[]>([])
  const [rawPredictions, setRawPredictions] = useState<Prediction[]>([])
  const [consistency, setConsistency] = useState(0)
  const [error, setError] = useState('')
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult

  useEffect(() => {
    let active = true
    let stream: MediaStream | undefined
    let timer = 0
    const recent: Prediction[][] = []
    async function start() {
      setLoading(true); setError('')
      try {
        const classifier = await tmImage.load(MODEL_URL, METADATA_URL)
        if (!active) return
        model.current = classifier
        stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : true, audio: false })
        if (!active || !video.current) { stream.getTracks().forEach(track => track.stop()); return }
        video.current.srcObject = stream
        await video.current.play()
        const inputs = await navigator.mediaDevices.enumerateDevices()
        if (active) setDevices(inputs.filter(input => input.kind === 'videoinput'))
        setRunning(true)
        const predict = async () => {
          if (!active || !video.current || !model.current) return
          try {
            const frame = await model.current.predict(video.current)
            setRawPredictions(frame)
            recent.push(frame)
            if (recent.length > 7) recent.shift()
            // Average recent frame probabilities to suppress webcam flicker.
            const averaged = frame.map(item => ({
              className: item.className,
              probability: recent.reduce((sum, sample) => sum + (sample.find(value => value.className === item.className)?.probability ?? 0), 0) / recent.length,
            }))
            setPredictions(averaged)
            const winner = [...averaged].sort((a, b) => b.probability - a.probability)[0]?.className
            const consistent = winner ? recent.filter(sample => [...sample].sort((a, b) => b.probability - a.probability)[0]?.className === winner).length : 0
            setConsistency(consistent)
            if (winner) {
              const confidence = averaged.find(item => item.className === winner)?.probability ?? 0
              onResultRef.current?.({ label: winner, confidence, valid: confidence >= .9 && consistent >= 5 })
            }
          } catch { /* wait for next frame */ }
          timer = window.setTimeout(() => void predict(), 350)
        }
        void predict()
      } catch (cause) {
        if (active) setError(cause instanceof Error ? `${cause.message}. Pastikan akses kamera diizinkan dan situs memakai localhost/HTTPS.` : 'Model atau kamera tidak dapat dibuka.')
      } finally { if (active) setLoading(false) }
    }
    void start()
    return () => { active = false; window.clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); model.current = null }
  }, [deviceId])

  const best = [...predictions].sort((a, b) => b.probability - a.probability)[0]
  const valid = !!best && best.probability >= 0.9 && consistency >= 5
  const rawBest = [...rawPredictions].sort((a, b) => b.probability - a.probability)[0]
  return <section className="portal-card ai-camera-test"><div className="section-top"><div><span className="portal-eyebrow">UJI MODEL LOKAL</span><h2>Identifikasi kamera</h2><p className="muted">Teachable Machine · validasi ≥ 90% · tanpa transaksi</p></div><Camera size={22}/></div>
    <div className="ai-camera-preview"><video ref={video} autoPlay muted playsInline aria-label="Pratinjau kamera untuk identifikasi AI" /><div className="ai-roi-frame" aria-hidden="true"><span>AREA SCAN · POSISIKAN OBJEK DI DALAM</span></div></div>
    {devices.length > 1 && <label>Pilih kamera<select value={deviceId} onChange={event => { setRunning(false); setDeviceId(event.target.value) }}><option value="">Kamera bawaan (default)</option>{devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Webcam ${index + 1}`}</option>)}</select></label>}
    {loading && <p role="status">Memuat model lokal dan kamera…</p>}{error && <p className="portal-error" role="alert">{error}</p>}
    {best && <div className="ai-camera-result">{categoryAsset(best.className) && <img src={categoryAsset(best.className)!} alt=""/>}<div><strong>{valid ? best.className : 'Belum yakin'}</strong><span>{(best.probability * 100).toFixed(1)}% confidence · {valid ? 'memenuhi ambang' : 'perlu perbaiki posisi/pencahayaan'}</span></div></div>}
    {best && <p>Raw confidence {((rawBest?.probability ?? 0) * 100).toFixed(1)}% · Filtered {(best.probability * 100).toFixed(1)}% · konsistensi {consistency}/7 frame. Ambang tetap 90%; validasi perlu 5/7 frame.</p>}
    {running && <div className="ai-class-list">{[...predictions].sort((a,b)=>b.probability-a.probability).map(item=><div key={item.className}><span>{item.className}</span><strong>{(item.probability*100).toFixed(1)}%</strong></div>)}</div>}
  </section>
}
