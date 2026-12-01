import { useState, type FormEvent } from 'react'
import { Activity, ArrowRight, BarChart3, CreditCard, Download, LayoutDashboard, ListChecks, Package, Settings2, Users, ChevronLeft, ChevronRight } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { api, apiUrl, grams, post, rupiah, useRemote, type Category, type Customer } from './api'
import { Portal, PortalHeader, useLogout } from './Portal'
import { categoryAsset } from './categoryAssets'
import { AiCameraTest } from './AiCameraTest'

type Overview = { customers: number; cards_pending: number; reviews: number; transactions: number; total_grams: number; total_amount: number; mode: string }
type Review = { id: string; deposit_id: string; customer_code: string; ai_label: string; confidence: number; grams: number; category_id: number | null }
type Transaction = { id: string; receipt_code: string; customer_code: string; customer_name: string; total_grams: number; total_amount: number; completed_at: string }
type Simulation = { category_id: number | null; confidence: number; grams: number; stable: number; platform_empty: number; connected: number; raw_counts: number; filtered_counts: number; fail_next_confirm: number }
type Devices = { mode: string; simulator_connected: boolean; platform_empty: boolean; stable: boolean; raw_counts: number; filtered_counts: number; hardware: string; hardware_calibrated: boolean; ai_hardware: string; camera_hardware: string }

const nav = [
  { key: 'overview', title: 'Ringkasan', icon: LayoutDashboard },
  { key: 'simulation', title: 'Pengujian & alat', icon: Activity },
  { key: 'reviews', title: 'Perlu perhatian', icon: ListChecks },
  { key: 'customers', title: 'Nasabah & kartu', icon: Users },
  { key: 'transactions', title: 'Transaksi', icon: BarChart3 },
  { key: 'categories', title: 'Kategori & harga', icon: Package },
]

export function StaffPortal() {
  const { section = 'overview' } = useParams()
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const active = nav.find(item => item.key === section) ?? nav[0]
  const logout = useLogout()
  return <Portal role="staff">{user => <div className={`staff-shell${sidebarOpen ? ' staff-menu-open' : ''}`}>
    <aside className={`staff-sidebar${sidebarOpen ? ' is-expanded' : ' is-collapsed'}`}><div className="staff-brand"><img src="/sitara-mark.png" alt=""/>{sidebarOpen && <><strong>SITARA</strong><small>WORKSPACE PETUGAS</small></>}<button aria-label={sidebarOpen ? 'Ciutkan sidebar' : 'Perluas sidebar'} onClick={() => setSidebarOpen(!sidebarOpen)}>{sidebarOpen ? <ChevronLeft size={20}/> : <ChevronRight size={20}/>}</button></div><nav aria-label="Navigasi petugas">
      {nav.map(({ key, title, icon: Icon }) => <Link key={key} to={key === 'overview' ? '/staff' : '/staff/' + key} aria-current={active.key === key ? 'page' : undefined} aria-label={title} title={!sidebarOpen ? title : undefined}>
        <Icon size={19} aria-hidden="true" /><span>{sidebarOpen ? title : ''}</span><small className="sidebar-tooltip">{title}</small></Link>)}
    </nav><div className="staff-sidebar-foot">{sidebarOpen ? <>SITARA<br />Perangkat fisik belum terhubung</> : 'SITARA'}</div></aside>
    <div className="staff-body"><PortalHeader title={active.title} subtitle="PORTAL PETUGAS · SITARA" userName={user.username ?? 'Petugas'} onLogout={() => void logout()} />
      <main className="staff-main">{active.key === 'overview' ? <StaffOverview /> : active.key === 'simulation' ? <SimulationPanel /> :
        active.key === 'reviews' ? <ReviewsPanel /> : active.key === 'customers' ? <CustomersPanel /> :
        active.key === 'transactions' ? <TransactionsPanel /> : <CategoriesPanel />}</main>
    </div>
  </div>}</Portal>
}

function RemoteState({ error, loading, retry }: { error: string; loading: boolean; retry: () => void }) {
  if (loading) return <p className="muted" role="status">Memuat data…</p>
  if (error) return <div className="portal-alert" role="alert">{error} <button onClick={retry}>Coba lagi</button></div>
  return null
}

function StaffOverview() {
  const { data, error, loading, refresh } = useRemote<Overview>('/api/staff/overview')
  const transaction = useRemote<Transaction[]>('/api/staff/transactions')
  return <div className="portal-stack"><div className="portal-alert"><strong>Tahap pengembangan aktif.</strong> Harga, nilai setoran, saldo, dan bukti pada portal ini adalah data awal.</div>
    <RemoteState error={error} loading={loading} retry={() => void refresh()} />
    {data && <div className="metric-grid">
      {[[String(data.customers), 'Nasabah terdaftar'], [String(data.cards_pending), 'Kartu belum dicetak'], [String(data.reviews), 'Perlu perhatian'], [String(data.transactions), 'Setoran selesai']].map(([value, label]) =>
        <div className="portal-card metric" key={label}><small>{label}</small><strong>{value}</strong></div>)}
    </div>}
    <div className="staff-two-col"><section className="portal-card"><h2>Aktivitas terbaru</h2>
      {transaction.data?.length ? <div className="portal-table-wrap"><table><thead><tr><th>Bukti</th><th>Nasabah</th><th>Berat</th><th>Nilai setoran</th></tr></thead><tbody>
        {transaction.data.slice(0, 5).map(row => <tr key={row.id}><td>{row.receipt_code}</td><td>{row.customer_name}</td><td>{grams(row.total_grams)}</td><td>{rupiah(row.total_amount)}</td></tr>)}
      </tbody></table></div> : <p className="muted">Belum ada transaksi selesai.</p>}</section>
      <section className="portal-card"><h2>Perlu perhatian</h2><p className="muted">Kasus identifikasi meragukan masuk antrean review. Timbangan yang tidak stabil wajib diukur ulang.</p>
      <div className="portal-link-list"><Link to="/staff/reviews">Tinjau {data?.reviews ?? 0} pengecualian <ArrowRight size={16} /></Link>
        <Link to="/staff/customers">Siapkan {data?.cards_pending ?? 0} kartu nasabah <ArrowRight size={16} /></Link>
        <Link to="/staff/simulation">Buka kontrol simulator <ArrowRight size={16} /></Link></div></section></div>
  </div>
}

function CustomersPanel() {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Customer | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const { data, error, loading, refresh } = useRemote<Customer[]>('/api/staff/customers?q=' + encodeURIComponent(query))
  async function update(action: 'mark-printed' | 'rotate') {
    if (!selected) return
    setErrorMessage('')
    try {
      const result = await post<Customer>(`/api/staff/customers/${selected.id}/card/${action}`)
      setSelected(result)
      void refresh()
    } catch (issue) { setErrorMessage(issue instanceof Error ? issue.message : 'Aksi gagal.') }
  }
  return <div className="portal-stack"><section className="portal-card"><div className="section-top"><div><h2>Nasabah</h2><p className="muted">Akun aktif langsung setelah registrasi. Status cetak kartu terpisah.</p></div><label>Cari nama atau ID<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label></div>
    <RemoteState error={error} loading={loading} retry={() => void refresh()} />
    {data?.length ? <div className="portal-table-wrap"><table><thead><tr><th>ID</th><th>Nama</th><th>Status akun</th><th>Kartu</th><th>Saldo tercatat</th><th></th></tr></thead><tbody>
      {data.map(row => <tr key={row.id}><td>{row.code}</td><td>{row.name}</td><td>{row.status}</td><td>{row.card_status === 'PRINTED' ? 'Sudah dicetak' : 'Belum dicetak'}</td><td>{rupiah(row.balance)}</td><td><button className="portal-secondary" onClick={() => setSelected(row)}>Lihat kartu</button></td></tr>)}
    </tbody></table></div> : !loading && <p className="muted">Belum ada nasabah pada pencarian ini.</p>}</section>
    {selected && <section className="portal-card card-preview"><div className="section-top"><h2>Kartu {selected.code}</h2><button className="portal-secondary" onClick={() => setSelected(null)}>Tutup</button></div>
      <div className="print-card"><strong>SITARA</strong><p>{selected.name}</p><p>{selected.code}</p><img src={selected.qr_image} alt={'QR digital nasabah ' + selected.code} width="160" height="160" /><small>Identifikasi nasabah</small></div>
      <div className="portal-actions"><button className="portal-primary" onClick={() => window.print()}><CreditCard size={17} /> Cetak kartu</button>
        <button className="portal-secondary" onClick={() => void update('mark-printed')}>Tandai sudah dicetak</button>
        <button className="portal-secondary" onClick={() => void update('rotate')}>Ganti QR hilang</button></div>
      {errorMessage && <p className="portal-error" role="alert">{errorMessage}</p>}</section>}
  </div>
}

function ReviewsPanel() {
  const { data, error, loading, refresh } = useRemote<Review[]>('/api/staff/reviews')
  const categories = useRemote<Category[]>('/api/categories', 0)
  const [reason, setReason] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  async function resolve(item: Review, action: 'verify' | 'correct' | 'reject') {
    setBusy(item.id); setNotice('')
    try {
      await post(`/api/staff/reviews/${item.id}/resolve`, { action, category_id: action === 'correct' ? Number(categoryId) : null, reason })
      setReason(''); setCategoryId('')
      void refresh()
    } catch (issue) { setNotice(issue instanceof Error ? issue.message : 'Review gagal.') }
    finally { setBusy('') }
  }
  return <div className="portal-stack"><RemoteState error={error} loading={loading} retry={() => void refresh()} />
    {data?.length ? data.map(item => <section className="portal-card" key={item.id}>
      <div className="section-top"><div><h2>Item perlu review</h2><p className="muted">Nasabah {item.customer_code} · sesi {item.deposit_id.slice(0, 10)}</p></div><span className="portal-tag warn">AI {Math.round(item.confidence * 100)}%</span></div>
      <div className="review-facts"><span>Label AI <strong>{item.ai_label}</strong></span><span>Berat valid <strong>{grams(item.grams)}</strong></span></div>
      <label>Alasan keputusan<input minLength={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder="Jelaskan hasil pemeriksaan" /></label>
      <label>Kategori koreksi<select value={categoryId} onChange={e => setCategoryId(e.target.value)}><option value="">Pilih jika perlu koreksi</option>{categories.data?.map(cat => <option key={cat.id} value={cat.id}>{cat.label}</option>)}</select></label>
      <div className="portal-actions"><button className="portal-primary" disabled={busy === item.id || reason.trim().length < 3 || !item.category_id} onClick={() => void resolve(item, 'verify')}>Verifikasi kategori</button>
        <button className="portal-secondary" disabled={busy === item.id || reason.trim().length < 3 || !categoryId} onClick={() => void resolve(item, 'correct')}>Koreksi kategori</button>
        <button className="portal-danger" disabled={busy === item.id || reason.trim().length < 3} onClick={() => void resolve(item, 'reject')}>Tolak sesi</button></div>
      {notice && <p className="portal-error" role="alert">{notice}</p>}
    </section>) : !loading && <section className="portal-card empty-portal"><ListChecks size={30} /><h2>Antrean review kosong</h2><p className="muted">Item valid lanjut otomatis setelah konfirmasi nasabah.</p></section>}
  </div>
}

function TransactionsPanel() {
  const { data, error, loading, refresh } = useRemote<Transaction[]>('/api/staff/transactions')
  const [query, setQuery] = useState('')
  const filtered = data?.filter(row => `${row.customer_code} ${row.customer_name} ${row.receipt_code}`.toLowerCase().includes(query.toLowerCase()))
  return <section className="portal-card"><div className="section-top"><div><h2>Riwayat transaksi</h2><p className="muted">Riwayat transaksi yang tersimpan di sistem.</p></div><a className="portal-secondary" href="/api/staff/reports/export" onClick={async e => {
    e.preventDefault()
    try {
      const response = await fetch(apiUrl('/api/staff/reports/export'), { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('sitara-session') } })
      if (!response.ok) throw Error('Ekspor gagal.')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await response.blob())
      link.download = 'sitara-laporan-pengujian.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch { alert('Ekspor gagal. Periksa koneksi.') }
  }}><Download size={16} /> Unduh CSV</a></div>
    <label>Cari transaksi<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
    <RemoteState error={error} loading={loading} retry={() => void refresh()} />
    {filtered?.length ? <div className="portal-table-wrap"><table><thead><tr><th>Bukti</th><th>Nasabah</th><th>Berat</th><th>Nilai setoran</th><th>Waktu</th></tr></thead><tbody>
      {filtered.map(row => <tr key={row.id}><td>{row.receipt_code}</td><td>{row.customer_code}<br />{row.customer_name}</td><td>{grams(row.total_grams)}</td><td>{rupiah(row.total_amount)}</td><td>{new Date(row.completed_at).toLocaleString('id-ID')}</td></tr>)}
    </tbody></table></div> : !loading && <p className="muted">Belum ada transaksi pada pencarian ini.</p>}
  </section>
}

function CategoriesPanel() {
  const { data, error, loading, refresh } = useRemote<Category[]>('/api/staff/categories')
  const [label, setLabel] = useState('')
  const [price, setPrice] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editPrice, setEditPrice] = useState('')
  const [message, setMessage] = useState('')
  async function add(event: FormEvent) {
    event.preventDefault(); setMessage('')
    try {
      await post('/api/staff/categories', { label, price_per_kg: Number(price), active: true })
      setLabel(''); setPrice(''); void refresh()
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : 'Gagal menyimpan kategori.') }
  }
  async function edit(row: Category) {
    const value = Number(editPrice)
    if (editPrice.trim() === '' || !Number.isInteger(value) || value < 0 || value > 1_000_000) { setMessage('Masukkan harga bilangan bulat antara Rp0 dan Rp1.000.000.'); return }
    try {
      await api(`/api/staff/categories/${row.id}`, { method: 'PATCH', body: JSON.stringify({ label: row.label, price_per_kg: value, active: !!row.active }) })
      setEditingId(null)
      setMessage('')
      void refresh()
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : 'Gagal menyimpan harga.') }
  }
  return <div className="portal-stack"><div className="portal-alert">Kategori dan harga di sini adalah kategori awal. Perubahan harga tidak mengubah item yang sudah dikunci.</div>
    <section className="portal-card"><h2>Kategori aktif</h2><RemoteState error={error} loading={loading} retry={() => void refresh()} />
      {data?.length ? <div className="portal-table-wrap"><table><thead><tr><th>Kategori</th><th>Harga/kg</th><th>Status</th><th>Tindakan</th></tr></thead><tbody>{data.map(row => <tr key={row.id}><td className="category-table-cell">{categoryAsset(row.label) && <img src={categoryAsset(row.label)!} alt="" loading="lazy" />}{row.label}</td><td>{editingId === row.id ?
        <label className="inline-price">Harga baru (Rp)<input type="number" min="0" max="1000000" step="1" value={editPrice} onChange={event => setEditPrice(event.target.value)} /></label> : rupiah(row.price_per_kg)}</td><td>{row.active ? 'Aktif' : 'Nonaktif'}</td><td>{editingId === row.id ? <div className="portal-actions"><button className="portal-primary" onClick={() => void edit(row)}>Simpan</button><button className="portal-secondary" onClick={() => setEditingId(null)}>Batal</button></div> :
        <button className="portal-secondary" onClick={() => { setEditingId(row.id); setEditPrice(String(row.price_per_kg)); setMessage('') }}>Ubah harga</button>}</td></tr>)}</tbody></table></div> : <p className="muted">Belum ada kategori. Tambahkan kategori awal untuk mulai setor.</p>}
      {message && editingId != null && <p className="portal-error" role="alert">{message}</p>}</section>
    <form className="portal-card compact-form" onSubmit={add}><h2>Tambah kategori awal</h2><label>Nama kategori<input required minLength={2} value={label} onChange={e => setLabel(e.target.value)} /></label>
      <label>Harga per kg (Rp)<input required type="number" min="0" max="1000000" step="1" value={price} onChange={e => setPrice(e.target.value)} /></label>
      <button className="portal-primary">Simpan kategori</button>{message && <p className="portal-error">{message}</p>}</form>
  </div>
}

function SimulationPanel() {
  const { data, error, loading, refresh } = useRemote<Simulation>('/api/staff/simulation')
  const devices = useRemote<Devices>('/api/devices/status')
  const categories = useRemote<Category[]>('/api/categories', 0)
  const [draft, setDraft] = useState<Simulation | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const value = draft ?? data
  function set<K extends keyof Simulation>(key: K, val: Simulation[K]) {
    if (value) setDraft({ ...value, [key]: val })
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!value) return
    setBusy(true); setMessage('')
    try {
      await api('/api/staff/simulation', { method: 'PUT', body: JSON.stringify(value) })
      setDraft(null); setMessage('Skenario simulator diperbarui untuk semua perangkat.')
      void refresh(); void devices.refresh()
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : 'Gagal menyimpan skenario.') }
    finally { setBusy(false) }
  }
  return <div className="portal-stack"><AiCameraTest /><div className="portal-alert"><strong>Pengaturan pengukuran</strong> menghasilkan capture dari backend bersama. Status ESP32, webcam AI, dan timbangan fisik tetap belum terhubung.</div>
    <RemoteState error={error} loading={loading} retry={() => void refresh()} />
    <div className="staff-two-col"><form className="portal-card compact-form" onSubmit={save}><div className="section-top"><h2>Kontrol skenario</h2><Settings2 size={21} /></div>
      {value && <><label>Kategori hasil AI<select value={value.category_id ?? ''} onChange={e => set('category_id', e.target.value ? Number(e.target.value) : null)}>
        <option value="">UNKNOWN</option>{categories.data?.map(row => <option value={row.id} key={row.id}>{row.label}</option>)}</select></label>
        <label>Confidence AI (0–1)<input type="number" min="0" max="1" step="0.01" value={value.confidence} onChange={e => set('confidence', Number(e.target.value))} /></label>
        <label>Berat net (gram)<input type="number" min="-20000" max="20000" step="1" value={value.grams} onChange={e => set('grams', Number(e.target.value))} /></label>
        <label>RAW counts<input type="number" value={value.raw_counts} onChange={e => set('raw_counts', Number(e.target.value))} /></label>
        <label>FILTERED counts<input type="number" value={value.filtered_counts} onChange={e => set('filtered_counts', Number(e.target.value))} /></label>
        <label className="check-label"><input type="checkbox" checked={!!value.stable} onChange={e => set('stable', Number(e.target.checked))} /> Berat stabil</label>
        <label className="check-label"><input type="checkbox" checked={!!value.platform_empty} onChange={e => set('platform_empty', Number(e.target.checked))} /> Platform kosong</label>
        <label className="check-label"><input type="checkbox" checked={!!value.connected} onChange={e => set('connected', Number(e.target.checked))} /> Simulator siap</label>
        <label className="check-label"><input type="checkbox" checked={!!value.fail_next_confirm} onChange={e => set('fail_next_confirm', Number(e.target.checked))} /> Gagalkan konfirmasi berikutnya sebelum commit</label>
        <button className="portal-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Terapkan skenario'}</button></>}
      {message && <p role="status" className="muted">{message}</p>}</form>
      <section className="portal-card"><h2>Diagnostik perangkat</h2><div className="diagnostics">
        <div><span>Simulator backend</span><strong>{devices.data?.simulator_connected ? 'Siap' : 'Terputus'}</strong></div>
        <div><span>Platform</span><strong>{devices.data?.platform_empty ? 'Kosong' : 'Terisi'}</strong></div>
        <div><span>Stabilitas</span><strong>{devices.data?.stable ? 'Stabil' : 'Belum stabil'}</strong></div>
        <div><span>RAW / FILTERED</span><strong>{devices.data ? `${devices.data.raw_counts} / ${devices.data.filtered_counts}` : '—'}</strong></div>
        <div><span>ESP32 & HX711 fisik</span><strong>Belum terhubung</strong></div>
        <div><span>Kalibrasi fisik</span><strong>Belum dilakukan</strong></div>
        <div><span>Webcam & model AI</span><strong>Belum terhubung</strong></div>
      </div><div className="simulation-preview" role="img" aria-label="Kamera fisik belum terhubung"><Activity size={28} /><strong>Kamera AI laptop belum terhubung</strong><span>Hasil identifikasi saat ini berasal dari pengaturan petugas.</span></div></section></div>
  </div>
}
