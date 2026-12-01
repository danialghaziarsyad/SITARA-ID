import { Navigate, Route, Routes } from 'react-router'
import { StaffPortal } from './StaffPortal'
import { KioskPortal } from './KioskPortal'

export function App() {
  return <Routes>
    <Route path="/staff" element={<StaffPortal />} />
    <Route path="/staff/:section" element={<StaffPortal />} />
    <Route path="/kiosk" element={<KioskPortal />} />
    <Route path="*" element={<Navigate to="/kiosk" replace />} />
  </Routes>
}
