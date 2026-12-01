import { useEffect, useRef, useState } from 'react'
import { Camera, Focus, VideoOff } from 'lucide-react'
import { apiUrl, sourceIsLive, type Telemetry } from './telemetry'
import { Badge, PanelHeading, usePageVisibility } from './ui'

export function CameraPanel({ telemetry }: { telemetry: Telemetry }) {
  const cameraPath = sourceIsLive(telemetry, telemetry.data?.sources.camera) ? telemetry.data?.cameraPreviewPath : null
  const visible = usePageVisibility()
  const [mode, setMode] = useState<'auto' | 'local' | 'paused'>('auto')
  const [local, setLocal] = useState(false)
  const [backendFrame, setBackendFrame] = useState<{ path: string; loaded: boolean } | null>(null)
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const backendPreview = mode === 'auto' && visible && cameraPath
  const backendLoaded = backendFrame?.path === cameraPath && backendFrame?.loaded === true
  const backendFailed = backendFrame?.path === cameraPath && backendFrame?.loaded === false
  const isPreviewing = (backendPreview && backendLoaded && !backendFailed) || (mode === 'local' && visible && local)

  useEffect(() => {
    if (mode !== 'local' || !visible) return
    let active = true
    let stream: MediaStream | undefined
    const videoElement = video.current

    async function openCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera lokal memerlukan localhost atau HTTPS.')
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
        if (!active || !videoElement) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        videoElement.srcObject = stream
        for (const track of stream.getVideoTracks()) {
          track.addEventListener('ended', () => {
            if (!active) return
            setError('Akses kamera lokal berhenti.')
            setMode('paused')
          })
        }
        await videoElement.play()
        if (active) setLocal(true)
      } catch (error) {
        if (!active) return
        const message = error instanceof DOMException
          ? error.name === 'NotAllowedError' ? 'Izin kamera belum diberikan.' : 'Kamera tidak tersedia atau sedang digunakan.'
          : error instanceof Error ? error.message : 'Kamera tidak dapat dibuka.'
        setError(message)
        setMode('paused')
      }
    }

    void openCamera()
    return () => {
      active = false
      stream?.getTracks().forEach((track) => track.stop())
      if (videoElement) videoElement.srcObject = null
      setLocal(false)
    }
  }, [mode, visible])

  function toggle() {
    setError('')
    if (mode === 'local' || (backendPreview && !backendFailed)) {
      setMode('paused')
    } else if (cameraPath && !backendFailed) {
      setMode('auto')
    } else {
      setMode('local')
    }
  }

  const button = mode === 'local' || (backendPreview && !backendFailed) ? 'Hentikan pratinjau' : 'Tampilkan kamera'

  return <section className="panel camera-panel">
    <PanelHeading icon={Camera} title="Kamera & identifikasi" detail="Google Teachable Machine · inferensi di laptop"
      aside={<Badge label={isPreviewing ? 'Pratinjau aktif' : 'Pratinjau tidak aktif'} tone={isPreviewing ? 'success' : 'neutral'} />} />
    <div className="camera-viewport">
      <span className="camera-label"><span className={`camera-dot${isPreviewing ? ' camera-dot-live' : ''}`} /> UMPAN KAMERA</span>
      <Focus size={18} className="camera-focus" aria-hidden="true" />
      <div className="camera-frame" aria-hidden="true"><i /><i /><i /><i /></div>
      {backendPreview && <img key={cameraPath} src={apiUrl(cameraPath)} alt="Pratinjau kamera dari backend laptop"
        className={backendLoaded ? '' : 'invisible'}
        onLoad={() => setBackendFrame({ path: cameraPath, loaded: true })}
        onError={() => setBackendFrame({ path: cameraPath, loaded: false })} />}
      {mode === 'local' && visible && <video ref={video} autoPlay muted playsInline aria-label="Pratinjau kamera lokal" />}
      {!isPreviewing && <div className="camera-empty">
        <span><VideoOff size={24} strokeWidth={1.7} aria-hidden="true" /></span>
        <strong>{mode === 'local' || (backendPreview && !backendFailed) ? 'Membuka kamera…' : 'Pratinjau kamera tidak aktif'}</strong>
        <p>{backendFailed ? 'Umpan backend tidak dapat dibuka.' : 'Arahkan kamera ke objek yang akan diidentifikasi.'}</p>
      </div>}
    </div>
    <div className="camera-controls">
      <div className="min-w-0"><p className="small-copy">{mode === 'local' && (local || visible) ? 'Kamera lokal · inferensi menggunakan backend Python' : 'Sumber video · webcam laptop'}</p>
      {error && <p className="inline-error" role="alert">{error}</p>}</div>
      <button className="button button-outline shrink-0" onClick={toggle}><Camera size={16} aria-hidden="true" />{button}</button>
    </div>
  </section>
}
