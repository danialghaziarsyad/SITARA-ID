import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleAlert, Scale, ScanSearch, History, Wallet, CreditCard, Tag, ShieldCheck, Camera, ChevronLeft, ChevronRight } from 'lucide-react'
import { api, grams, post, rupiah, useRemote, type Capture, type Category, type Customer, type Deposit } from './api'
import { Portal, PortalHeader, useLogout } from './Portal'
import { categoryAsset } from './categoryAssets'

export function KioskPortal() {
  const logout = useLogout()
  return <Portal role="customer">{(user, reload) => <KioskHome customer={user.customer!} reload={reload} logout={logout} />}</Portal>
}

function KioskHome({ customer, reload, logout }: { customer: Customer; reload: () => Promise<void>; logout: () => Promise<void> }) {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [capture, setCapture] = useState<Capture | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const session = useRemote<Deposit>(sessionId ? '/api/deposits/' + sessionId : null)
  const device = useRemote<{ simulator_connected: boolean; platform_empty: boolean; stable: boolean; mode: string }>('/api/devices/status')
  const [showQr, setShowQr] = useState(false)
  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const cameraRef = useRef<HTMLVideoElement>(null)
  const [view, setView] = useState<'home' | 'history' | 'prices' | 'card'>('home')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const history = useRemote<Deposit[]>('/api/deposits', 10000)
  const categories = useRemote<Category[]>('/api/categories', 30000)
  const lastActivity = useRef(Date.now())

  useEffect(() => {
    if (!cameraOn || !sessionId || !navigator.mediaDevices?.getUserMedia) return
    let stream: MediaStream | null = null
    let stopped = false
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(media => {
      if (stopped) { media.getTracks().forEach(track => track.stop()); return }
      stream = media
      if (cameraRef.current) { cameraRef.current.srcObject = media; void cameraRef.current.play().catch(() => setCameraError('Pratinjau kamera gagal dimulai.')) }
      setCameraError('')
    }).catch(() => { setCameraError('Kamera tidak tersedia atau izin ditolak. Periksa izin browser dan akses HTTPS.'); setCameraOn(false) })
    return () => { stopped = true; stream?.getTracks().forEach(track => track.stop()); if (cameraRef.current) cameraRef.current.srcObject = null }
  }, [cameraOn, sessionId])

  useEffect(() => {
    const touch = () => { lastActivity.current = Date.now() }
    window.addEventListener('pointerdown', touch)
    window.addEventListener('keydown', touch)
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > 10 * 60_000) void logout()
    }, 30_000)
    return () => { clearInterval(timer); window.removeEventListener('pointerdown', touch); window.removeEventListener('keydown', touch) }
  }, [logout])

  useEffect(() => {
    void api<Deposit[]>('/api/deposits').then(rows => {
      const open = rows.find(row => ['DRAFT', 'READY_CONFIRM', 'NEEDS_REVIEW'].includes(row.status))
      if (open) setSessionId(open.id)
    }).catch(() => {})
  }, [])

  async function act(action: () => Promise<unknown>, success?: string) {
    setBusy(true); setError(''); setNotice('')
    try {
      await action()
      if (success) setNotice(success)
      await session.refresh()
      await reload()
      await device.refresh()
      await history.refresh()
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Aksi gagal. Coba lagi.') }
    finally { setBusy(false) }
  }
  async function start() {
    await act(async () => {
      const result = await post<Deposit>('/api/deposits')
      setSessionId(result.id)
    })
  }
  async function captureNow() {
    await act(async () => {
      const result = await post<Capture>(`/api/deposits/${sessionId}/capture`)
      setCapture(result)
    })
  }
  async function add() {
    if (!capture || !sessionId) return
    await act(async () => {
      await post<Deposit>(`/api/deposits/${sessionId}/items?capture_id=${capture.id}`, undefined, capture.id)
      setCapture(null)
    }, 'Item ditambahkan. Angkat objek dan kosongkan platform sebelum siklus berikutnya.')
  }
  async function clear() {
    await act(() => post(`/api/deposits/${sessionId}/platform-clear`), 'Platform siap untuk siklus berikutnya.')
  }
  async function confirm() {
    const current = session.data
    if (!current || !sessionId) return
    const key = pendingKey ?? crypto.randomUUID()
    setPendingKey(key)
    await act(async () => {
      const result = await post<Deposit>(`/api/deposits/${sessionId}/confirm`, { revision: current.revision }, key)
      if (result.status !== 'COMPLETED') throw new Error('Konfirmasi belum selesai. Periksa kembali status sesi.')
      setPendingKey(null)
    })
  }
  async function cancel() {
    await act(async () => {
      await post(`/api/deposits/${sessionId}/cancel`)
      setCapture(null)
    })
  }
  const deposit = session.data
  const completed = deposit?.status === 'COMPLETED'
  const closed = deposit?.status === 'CANCELLED' || deposit?.status === 'REJECTED'
  return <div className="kiosk-shell"><PortalHeader title={completed ? 'Setoran berhasil' : closed ? 'Sesi setoran ditutup' : sessionId ? 'Setor sampah' : 'Halo, ' + customer.name} subtitle="KIOSK NASABAH · SITARA" userName={customer.code} onLogout={() => void logout()} />
    <main className="kiosk-main">
      <aside className={`kiosk-sidebar ${sidebarOpen ? 'is-expanded' : 'is-collapsed'}`} aria-label="Navigasi nasabah"><div className="kiosk-sidebar-brand"><img src="/sitara-mark.png" alt=""/>{sidebarOpen && <strong>Menu nasabah</strong>}<button aria-label={sidebarOpen ? 'Ciutkan menu' : 'Perluas menu'} onClick={() => setSidebarOpen(!sidebarOpen)}>{sidebarOpen ? <ChevronLeft size={20}/> : <ChevronRight size={20}/>}</button></div>{([['home', 'Beranda', Wallet], ['history', 'Riwayat', History], ['prices', 'Katalog sampah', Tag], ['card', 'Kartu anggota', CreditCard]] as const).map(([key, label, Icon]) => <button key={key} type="button" aria-current={view === key ? 'page' : undefined} aria-label={label} title={!sidebarOpen ? label : undefined} onClick={() => { setView(key); if (key === 'home') setNotice(''); }}><Icon size={19} aria-hidden="true" /><span>{sidebarOpen ? label : <span className="sidebar-tooltip">{label}</span>}</span></button>)}</aside>
      {error && <div className="portal-alert portal-error" role="alert">{error} <button onClick={() => { void session.refresh(); void device.refresh() }}>Periksa ulang</button></div>}
      {session.error && <div className="portal-alert portal-error" role="alert">{session.error} <button onClick={() => void session.refresh()}>Coba lagi</button></div>}
      {notice && <div className="portal-alert" role="status">{notice}</div>}
      {view === 'history' ? <section className="portal-card kiosk-detail"><span className="portal-eyebrow">AKTIVITAS NASABAH</span><h2>Riwayat setoran</h2><p className="muted">Transaksi yang tersimpan di akunmu. Semua nilai dalam tahap pengembangan.</p>{history.error && <p role="alert" className="portal-error">{history.error}</p>}{history.loading ? <p>Memuat riwayat…</p> : history.data?.length ? <div className="kiosk-list">{history.data.map(row => <div key={row.id}><div><strong>{row.receipt?.receipt_code ?? `Sesi ${row.id.slice(0, 8)}`}</strong><span>{row.items.length} item · {grams(row.total_grams)} · {row.status === 'COMPLETED' ? 'Selesai' : row.status === 'CANCELLED' ? 'Dibatalkan' : row.status === 'NEEDS_REVIEW' ? 'Perlu review petugas' : 'Dalam proses'}</span></div><b>{rupiah(row.total_amount)}</b></div>)}</div> : <p className="kiosk-empty">Belum ada setoran. Mulai dari beranda untuk mencatat setoran pertama.</p>}</section> : view === 'prices' ? <section className="portal-card kiosk-detail"><span className="portal-eyebrow">INFORMASI KATEGORI</span><h2>Katalog sampah</h2><p className="muted">Jenis sampah yang diterima dan harga per kilogram.</p>{categories.error && <p role="alert" className="portal-error">{categories.error}</p>}{categories.loading ? <p>Memuat kategori…</p> : categories.data?.length ? <div className="category-catalog">{categories.data.map(row => <article className="category-card" key={row.id}>{categoryAsset(row.label) ? <img src={categoryAsset(row.label)!} alt={row.label} loading="lazy" /> : <div className="category-image-placeholder"><Tag size={28} aria-hidden="true" /></div>}<div><h3>{row.label}</h3><span>Harga per kg</span><strong>{rupiah(row.price_per_kg)}</strong></div></article>)}</div> : <p className="kiosk-empty">Belum ada kategori aktif.</p>}</section> : view === 'card' ? <section className="portal-card kiosk-detail kiosk-card-page"><span className="portal-eyebrow">IDENTITAS NASABAH</span><h2>Kartu anggota digital</h2><p className="muted">Tunjukkan QR ini saat masuk. PIN tetap diperlukan untuk menjaga akunmu.</p><div className="member-identity"><span>SITARA · NASABAH</span><strong>{customer.name}</strong><small>{customer.code}</small><img src={customer.qr_image} alt={`QR anggota ${customer.code}`} width="190" height="190" /><small>Kartu fisik: {customer.card_status === 'PRINTED' ? 'sudah dicetak' : 'belum dicetak'}</small></div></section> : closed ? <section className="portal-card receipt"><CircleAlert size={45} /><h2>{deposit?.status === 'CANCELLED' ? 'Setoran dibatalkan' : 'Setoran ditolak'}</h2><p>Tidak ada saldo tercatat yang dikreditkan.</p><button className="portal-primary" onClick={() => void logout()}>Selesai dan keluar</button></section> : completed ? <div className="portal-card receipt">
        <CheckCircle2 size={50} /><span className="portal-eyebrow">PERANGKAT FISIK BELUM TERHUBUNG</span><h2>Setoran tersimpan</h2>
        <p>Bukti {deposit.receipt?.receipt_code}</p><strong>{rupiah(deposit.receipt?.total_amount ?? 0)}</strong>
        <p>Total berat {grams(deposit.receipt?.total_grams ?? 0)} · Saldo tercatat {rupiah(customer.balance)}</p>
        <button className="portal-primary" onClick={() => void logout()}>Selesai dan keluar</button>
      </div> : !sessionId ? <><section className="kiosk-welcome"><div><span className="portal-eyebrow">BERANDA NASABAH · SITARA</span><h2>Halo, {customer.name}.</h2><p>Setor sampah dengan alur yang jelas: identifikasi objek, timbang, lalu periksa hasilnya.</p><button className="portal-primary" disabled={busy} onClick={() => void start()}>Mulai setor sekarang <ArrowRight size={19} /></button></div><div className="kiosk-balance"><span><Wallet size={20} aria-hidden="true" /> Saldo tercatat</span><strong>{rupiah(customer.balance)}</strong><small>Perangkat penimbang belum terhubung</small></div></section><div className="kiosk-steps"><div><ScanSearch size={25} aria-hidden="true" /><strong>01 · Identifikasi</strong><span>Kenali kategori sampah melalui identifikasi objek.</span></div><div><Scale size={25} aria-hidden="true" /><strong>02 · Timbang</strong><span>Periksa berat dan kestabilan pengukuran.</span></div><div><ShieldCheck size={25} aria-hidden="true" /><strong>03 · Konfirmasi</strong><span>Tinjau nilai sebelum transaksi disimpan.</span></div></div><div className="kiosk-grid">
        <section className="portal-card"><span className="portal-eyebrow">AKTIVITAS TERBARU</span><h2>Riwayat singkat</h2>{history.data?.length ? <div className="kiosk-list">{history.data.slice(0, 2).map(row => <div key={row.id}><div><strong>{row.receipt?.receipt_code ?? `Sesi ${row.id.slice(0, 8)}`}</strong><span>{row.status === 'COMPLETED' ? 'Selesai' : 'Dalam proses'} · {row.items.length} item</span></div><b>{rupiah(row.total_amount)}</b></div>)}</div> : <p className="muted">Belum ada setoran yang tercatat.</p>}<button className="portal-secondary" onClick={() => setView('history')}>Lihat semua riwayat <ArrowRight size={17} /></button></section>
        <section className="portal-card"><h2>Kartu digital</h2><p>ID nasabah <strong>{customer.code}</strong></p><button className="portal-secondary" type="button" onClick={() => void navigator.clipboard?.writeText(customer.code).then(() => setNotice('ID anggota disalin. Simpan bersama PIN untuk masuk kembali.'))}>Salin ID anggota</button>
          <p className="muted">Status kartu fisik {customer.card_status === 'PRINTED' ? 'sudah dicetak' : 'belum dicetak'}. Akun bisa langsung digunakan.</p>
          <button className="portal-secondary" onClick={() => setShowQr(!showQr)}>{showQr ? 'Sembunyikan QR' : 'Tampilkan kartu anggota'}</button>
          {showQr && <div className="qr-box"><img src={customer.qr_image} alt="QR digital identifikasi nasabah" width="180" height="180" /><p>Login berikutnya tetap memerlukan PIN.</p></div>}
        </section></div></> : <div className="kiosk-grid">
        <section className="portal-card kiosk-work"><span className="portal-eyebrow">SESI {sessionId.slice(0, 10).toUpperCase()}</span>
          <h2>{deposit?.status === 'NEEDS_REVIEW' ? 'Menunggu review petugas' : capture ? 'Periksa hasil identifikasi' : deposit?.platform_cleared ? 'Identifikasi dan timbang' : 'Angkat objek dari timbangan'}</h2>
          <div className="kiosk-camera"><div className="kiosk-camera-screen">{cameraOn ? <video ref={cameraRef} autoPlay playsInline muted aria-label="Pratinjau kamera objek" /> : <div><Camera size={36} aria-hidden="true" /><span>Pratinjau kamera belum aktif</span></div>}</div><div className="kiosk-camera-foot"><span>Kamera untuk melihat posisi objek. Identifikasi dan berat diperoleh dari sistem pengukuran.</span><button type="button" className="portal-secondary" onClick={() => { setCameraError(''); setCameraOn(!cameraOn) }}>{cameraOn ? 'Matikan kamera' : 'Nyalakan kamera'}</button></div>{cameraError && <p className="portal-error" role="alert">{cameraError}</p>}</div>
          {deposit?.status === 'NEEDS_REVIEW' ? <div className="portal-alert"><CircleAlert size={22} /><span>Hasil AI di bawah 90% atau kategori belum dikenal. Petugas dapat memverifikasi atau mengoreksi kategori. Berat tetap harus valid.</span></div> :
            capture ? <div className="capture-result">{categoryAsset(capture.label) && <img className="category-result-image" src={categoryAsset(capture.label)!} alt="" />}<div><small>HASIL IDENTIFIKASI · PENGATURAN PETUGAS</small><strong>{capture.label}</strong><span>Keyakinan {Math.round(capture.confidence * 100)}%</span></div>
              <div><Scale size={33} /><strong>{grams(capture.grams)}</strong><span>{capture.stable ? 'Berat stabil' : 'Berat belum stabil'}</span></div></div> :
            !deposit?.platform_cleared ? <p className="muted">Angkat seluruh objek. Petugas dapat menandai platform kosong pada simulator, lalu tekan tombol di bawah.</p> :
            <p className="muted">Petugas menyiapkan kategori, confidence, dan berat di simulator. Pastikan satu kategori berada di platform sebelum menekan tombol identifikasi.</p>}
          <div className="portal-actions">
            {deposit?.status === 'NEEDS_REVIEW' ? <button className="portal-secondary" onClick={() => void session.refresh()}>Periksa status review</button> :
              capture ? <><button className="portal-primary" disabled={busy} onClick={() => void add()}>Tambahkan item <ArrowRight size={18} /></button><button className="portal-secondary" onClick={() => setCapture(null)}>Ukur ulang</button></> :
              !deposit?.platform_cleared ? <button className="portal-primary" disabled={busy || !device.data?.platform_empty} onClick={() => void clear()}>Platform sudah kosong</button> :
              <button className="portal-primary" disabled={busy || !device.data?.simulator_connected || device.data?.platform_empty} onClick={() => void captureNow()}><ScanSearch size={18} /> Identifikasi & timbang</button>}
            {deposit?.status !== 'NEEDS_REVIEW' && <button className="portal-danger" disabled={busy} onClick={() => void cancel()}>Batalkan setoran</button>}
          </div>
          {!device.data?.simulator_connected && <p className="portal-error">Simulator belum siap. Hubungi petugas.</p>}
        </section>
        <section className="portal-card kiosk-summary"><span className="portal-eyebrow">RINGKASAN SETORAN</span><h2>{deposit?.items.length ?? 0} item</h2>
          {deposit?.items.length ? <div className="summary-items">{deposit.items.map(item => <div key={item.id}>
            {categoryAsset(item.category ?? item.ai_label) && <img src={categoryAsset(item.category ?? item.ai_label)!} alt="" loading="lazy" />}<strong>{item.category ?? item.ai_label}</strong><span>{grams(item.grams)} · {item.status === 'NEEDS_REVIEW' ? 'Menunggu review' : rupiah(item.amount ?? 0)}</span>
            {item.review_state === 'STAFF_CORRECTED' && <small>Dikoreksi petugas · konfirmasi ulang diperlukan</small>}
          </div>)}</div> : <p className="muted">Belum ada item dalam sesi ini.</p>}
          <div className="summary-total"><span>Nilai setoran</span><strong>{rupiah(deposit?.total_amount ?? 0)}</strong></div>
          {deposit?.status === 'READY_CONFIRM' && <button className="portal-primary" disabled={busy || !deposit.items.length} onClick={() => void confirm()}>
            {busy ? 'Menyimpan…' : 'Setujui ringkasan & selesaikan'} <ArrowRight size={18} /></button>}
          {deposit?.status === 'CANCELLED' || deposit?.status === 'REJECTED' ? <button className="portal-secondary" onClick={() => void logout()}>Selesai dan keluar</button> : null}
          <small className="muted">Harga dibekukan saat item dikunci. Sukses tampil setelah backend menyimpan transaksi.</small>
        </section></div>}
    </main>
  </div>
}
