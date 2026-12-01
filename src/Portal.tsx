import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, LogOut, Camera, ScanSearch, Scale, Wallet, ShieldCheck } from 'lucide-react'
import { Link, Navigate } from 'react-router'
import jsQR from 'jsqr'
import { api, apiUrl, getToken, post, setToken, type Customer } from './api'

export function Portal({ role, children }: { role: 'staff' | 'customer'; children: (user: { role: string; customer?: Customer; username?: string }, reload: () => Promise<void>) => ReactNode }) {
  const [user, setUser] = useState<{ role: string; customer?: Customer; username?: string } | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  async function reload() {
    if (!getToken()) { setUser(null); setLoading(false); return }
    try {
      const result = await api<{ role: string; customer?: Customer; username?: string }>('/api/auth/me')
      if (role === 'customer' && result.role !== 'customer' || role === 'staff' && result.role !== 'staff') {
        setToken(null)
        setUser(null)
      } else setUser(result)
    } catch {
      setToken(null)
      setUser(null)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void reload()
    const expire = () => { setUser(null); setLoading(false) }
    window.addEventListener('sitara-session-expired', expire)
    const timer = setInterval(() => { if (getToken()) void reload() }, 5000)
    return () => {
      window.removeEventListener('sitara-session-expired', expire)
      clearInterval(timer)
    }
  }, [role])
  useEffect(() => {
    if (!user) return
    const controller = new AbortController()
    async function listen() {
      let after = 0
      while (!controller.signal.aborted && getToken()) {
        try {
          const response = await fetch(apiUrl('/api/events?after=' + after), {
            headers: { Authorization: 'Bearer ' + getToken() },
            signal: controller.signal,
          })
          if (!response.ok || !response.body) throw new Error('Event stream tidak tersedia.')
          window.dispatchEvent(new Event('sitara-data-change'))
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          while (!controller.signal.aborted) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const messages = buffer.split('\n\n')
            buffer = messages.pop() ?? ''
            for (const message of messages) {
              if (message.includes('event: change')) {
                const id = message.match(/(?:^|\n)id: (\d+)/)?.[1]
                if (id) after = Number(id)
                window.dispatchEvent(new Event('sitara-data-change'))
              }
            }
          }
        } catch {
          if (controller.signal.aborted) break
        }
        if (!controller.signal.aborted) await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
    void listen()
    return () => controller.abort()
  }, [user?.role])
  if (loading) return <div className="portal-center">Memeriksa sesi…</div>
  if (!user) return <LoginPage role={role} onLogin={reload} />
  if (user.role !== role) return <Navigate to={user.role === 'staff' ? '/staff' : '/kiosk'} replace />
  return <>{children(user, reload)}</>
}

function LoginPage({ role, onLogin }: { role: 'staff' | 'customer'; onLogin: () => Promise<void> }) {
  const [newCustomer, setNewCustomer] = useState(false)
  const [customerStep, setCustomerStep] = useState<'landing' | 'login' | 'register'>('landing')
  const [loginMode, setLoginMode] = useState<'qr' | 'id'>('id')
  const [scanning, setScanning] = useState(false)
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [pin, setPin] = useState('')
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [registrationKey] = useState(() => crypto.randomUUID())
  useEffect(() => {
    if (!scanning) return
    const video = document.querySelector<HTMLVideoElement>('#sitara-qr-video')
    const Detector = (window as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector
    if (!video) return
    let stream: MediaStream | undefined
    let stopped = false
    let frame = 0
    const detector = Detector ? new Detector({ formats: ['qr_code'] }) : null
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    async function tick() {
      if (stopped || !video) return
      try {
        if (video.readyState >= 2) {
          let value = detector ? (await detector.detect(video)).find(item => item.rawValue.startsWith('SITARA:'))?.rawValue : undefined
          if (!value && context && video.videoWidth && video.videoHeight) {
            canvas.width = video.videoWidth
            canvas.height = video.videoHeight
            context.drawImage(video, 0, 0, canvas.width, canvas.height)
            value = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data
          }
          if (value?.startsWith('SITARA:')) { setIdentifier(value); setScanning(false); return }
        }
      } catch { /* baca frame berikutnya */ }
      frame = requestAnimationFrame(tick)
    }
    if (!navigator.mediaDevices?.getUserMedia) { setError('Kamera tidak tersedia. Gunakan ID nasabah + PIN.'); setScanning(false); return }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(media => {
      if (stopped) { media.getTracks().forEach(track => track.stop()); return }
      stream = media
      video.srcObject = media
      void video.play().then(tick)
    }).catch(() => { setError('Kamera tidak tersedia atau izin ditolak. Gunakan ID nasabah + PIN.'); setScanning(false) })
    return () => { stopped = true; cancelAnimationFrame(frame); stream?.getTracks().forEach(track => track.stop()); if (video) video.srcObject = null }
  }, [scanning])
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = role === 'staff'
        ? await post<{ token: string }>('/api/auth/staff/login', { username: identifier, password: pin })
        : newCustomer
          ? await post<{ token: string }>('/api/customers/register', { name, contact: contact || null, pin, consent }, registrationKey)
          : await post<{ token: string }>('/api/auth/customer/login', { identifier, pin })
      setToken(result.token)
      await onLogin()
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Gagal masuk.')
    } finally { setBusy(false) }
  }
  if (role === 'customer' && customerStep === 'landing') return <div className="customer-landing"><header className="landing-header"><div className="landing-brand"><img src="/sitara-mark.png" alt="Logo SITARA" /><div><strong>SITARA</strong><small>Sistem Timbang dan Tabungan Sampah Terintegrasi</small></div></div></header><main><section className="landing-hero"><div className="landing-copy"><span className="portal-eyebrow">SISTEM TIMBANG DAN TABUNGAN SAMPAH TERINTEGRASI</span><h1>Sampahmu punya <em>nilai.</em><br />Mulai dari sini.</h1><p>Kenali jenis sampah, pantau hasil penimbangan, dan lihat catatan tabunganmu dalam satu tempat.</p><div className="landing-actions"><button className="portal-primary" onClick={() => { setCustomerStep('login'); setNewCustomer(false) }}>Saya sudah terdaftar <ArrowRight size={19} /></button><button className="portal-secondary" onClick={() => { setCustomerStep('register'); setNewCustomer(true) }}>Saya belum terdaftar</button></div><small><ShieldCheck size={16} aria-hidden="true" /> Informasi setoran tercatat pada akunmu</small></div><div className="landing-art landing-art-logo" aria-label="Video logo reveal SITARA"><div className="landing-orbit landing-orbit-one" /><div className="landing-orbit landing-orbit-two" /><img src="/logo-reveal.gif" alt="Animasi logo SITARA" /></div></section><section className="landing-features" aria-label="Cara kerja SITARA"><article><ScanSearch size={25} aria-hidden="true" /><span>01</span><h2>Identifikasi objek</h2><p>Hasil pengenalan kategori ditampilkan agar kamu bisa memeriksanya.</p></article><article><Scale size={25} aria-hidden="true" /><span>02</span><h2>Pantau berat</h2><p>Lihat hasil penimbangan dan statusnya sebelum melanjutkan.</p></article><article><Wallet size={25} aria-hidden="true" /><span>03</span><h2>Catat setoran</h2><p>Tinjau nilai setoran dan buka kembali riwayat setoranmu.</p></article></section></main><footer className="landing-footer">SITARA — Sistem Timbang dan Tabungan Sampah Terintegrasi</footer></div>
  return <div className="login-layout">
    <aside className="login-aside"><img src="/logo-reveal.gif" alt="SITARA — Sistem Timbang dan Tabungan Sampah Terintegrasi" /></aside>
    <main className="login-main"><form className="portal-card login-card" onSubmit={submit}>
      <span className="portal-eyebrow">{role === 'staff' ? 'PORTAL PETUGAS' : 'KIOSK NASABAH'}</span>
      <h2>{role === 'staff' ? 'Masuk sebagai petugas' : newCustomer ? 'Daftar nasabah baru' : 'Selamat datang'}</h2>
      <p className="muted">{role === 'staff' ? 'Kelola operasional bank sampah.' : newCustomer ? 'Setelah daftar, simpan ID anggota dan PIN untuk masuk kembali.' : 'Masukkan ID anggota dan PIN, atau pindai QR anggota.'}</p>
      {newCustomer && role === 'customer' && <><label>Nama lengkap<input required minLength={2} maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Kontak (opsional)<input maxLength={100} value={contact} onChange={e => setContact(e.target.value)} /></label></>}
      {role === 'customer' && !newCustomer && <div className="tabs"><button type="button" className={loginMode === 'id' ? 'active' : ''} onClick={() => { setScanning(false); setLoginMode('id'); setIdentifier('') }}>ID + PIN</button><button type="button" className={loginMode === 'qr' ? 'active' : ''} onClick={() => { setLoginMode('qr'); setIdentifier('') }}>Scan QR</button></div>}
      {role === 'customer' && !newCustomer && loginMode === 'qr' && <div className="scan-box"><Camera size={40} /><p>{identifier.startsWith('SITARA:') ? 'QR terbaca. Masukkan PIN anggota.' : 'Arahkan QR anggota ke kamera.'}</p>{scanning && <video id="sitara-qr-video" autoPlay playsInline muted aria-label="Pratinjau kamera pemindai QR" style={{ width: '100%', borderRadius: 12 }} />}<button type="button" className="portal-secondary" onClick={() => setScanning(!scanning)}>{scanning ? 'Hentikan kamera' : 'Aktifkan kamera'}</button></div>}
      {!newCustomer && (role === 'staff' || loginMode === 'id') && <label>{role === 'staff' ? 'User ID petugas' : 'ID anggota (contoh: ST-XXXXXXXXXX)'}<input required value={identifier} onChange={e => setIdentifier(role === 'staff' ? e.target.value : e.target.value.toUpperCase())} autoComplete="username" /></label>}
      <label>{role === 'staff' ? 'Password' : 'PIN 6 digit'}<input required type="password" inputMode={role === 'customer' ? 'numeric' : undefined} pattern={role === 'customer' ? '[0-9]{6}' : undefined} maxLength={role === 'customer' ? 6 : undefined} value={pin} onChange={e => setPin(e.target.value)} autoComplete={newCustomer ? 'new-password' : 'current-password'} /></label>
      {newCustomer && <label className="check-label"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} required /> Saya setuju data digunakan untuk operasional awal SITARA.</label>}
      {error && <p role="alert" className="portal-error">{error}</p>}
      <button className="portal-primary" disabled={busy || (role === 'customer' && !newCustomer && loginMode === 'qr' && !identifier.startsWith('SITARA:'))}>{busy ? 'Memproses…' : newCustomer ? 'Daftar dan lanjutkan' : 'Masuk'} <ArrowRight size={18} /></button>
      {role === 'customer' && <button type="button" className="portal-text-button" onClick={() => { setScanning(false); setCustomerStep('landing'); setIdentifier(''); setError('') }}>← Kembali ke pilihan awal</button>}
      {role === 'staff' && <Link className="portal-text-button" to="/kiosk">Buka portal nasabah</Link>}
    </form></main>
  </div>
}

export function PortalHeader({ title, subtitle, userName, onLogout }: { title: string; subtitle: string; userName: string; onLogout: () => void }) {
  return <header className="portal-header"><div className="portal-brand"><img src="/sitara-mark.png" alt="" /><div><strong>SITARA</strong><small>{subtitle}</small></div></div>
    <div className="portal-header-right"><span>{userName}</span><button onClick={onLogout} aria-label="Keluar"><LogOut size={18} /> Keluar</button></div>
    <div className="portal-header-title"><span className="portal-eyebrow">{subtitle}</span><h1>{title}</h1></div>
  </header>
}

export function useLogout() {
  return async () => {
    try { await post('/api/auth/logout') } catch { /* sesi lokal tetap ditutup */ }
    setToken(null)
    window.dispatchEvent(new Event('sitara-session-expired'))
  }
}
