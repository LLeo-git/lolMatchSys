import { Spin } from 'antd'
import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'

export function AuthGuard() {
  const { loading, profile } = useAuth()
  if (loading) return <div className="state-view"><Spin size="large" /></div>
  if (!profile) return <Navigate to="/login" replace />
  return <Outlet />
}
