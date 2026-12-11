import { lazy, Suspense } from 'react'
import { Spin } from 'antd'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthProvider'
import { AuthGuard } from './components/AuthGuard'
import { AppLayout } from './components/AppLayout'

const LoginPage = lazy(() => import('./modules/auth/LoginPage').then((module) => ({ default: module.LoginPage })))
const DashboardPage = lazy(() => import('./modules/dashboard/DashboardPage').then((module) => ({ default: module.DashboardPage })))
const TournamentListPage = lazy(() => import('./modules/tournaments/TournamentListPage').then((module) => ({ default: module.TournamentListPage })))
const RegistrationsPage = lazy(() => import('./modules/registrations/RegistrationsPage').then((module) => ({ default: module.RegistrationsPage })))
const UsersPage = lazy(() => import('./modules/users/UsersPage').then((module) => ({ default: module.UsersPage })))
const TournamentEditPage = lazy(() => import('./modules/tournaments/TournamentEditPage').then((module) => ({ default: module.TournamentEditPage })))
const TeamsPage = lazy(() => import('./modules/teams/TeamsPage').then((module) => ({ default: module.TeamsPage })))
const MatchesPage = lazy(() => import('./modules/matches/MatchesPage').then((module) => ({ default: module.MatchesPage })))
const ReplaysPage = lazy(() => import('./modules/replays/ReplaysPage').then((module) => ({ default: module.ReplaysPage })))
const AuctionsPage = lazy(() => import('./modules/auctions/AuctionsPage').then((module) => ({ default: module.AuctionsPage })))
const AuctionControlPage = lazy(() => import('./modules/auctions/AuctionControlPage').then((module) => ({ default: module.AuctionControlPage })))

export default function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <Suspense fallback={<div className="state-view"><Spin size="large" /></div>}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<AuthGuard />}>
              <Route element={<AppLayout />}>
                <Route index element={<DashboardPage />} />
                <Route path="/tournaments" element={<TournamentListPage />} />
                <Route path="/registrations" element={<RegistrationsPage />} />
                <Route path="/users" element={<UsersPage />} />
                <Route path="/teams" element={<TeamsPage />} />
                <Route path="/matches" element={<MatchesPage />} />
                <Route path="/replays" element={<ReplaysPage />} />
                <Route path="/auctions" element={<AuctionsPage />} />
                <Route path="/auctions/:sessionId/control" element={<AuctionControlPage />} />
                <Route path="/tournaments/new" element={<TournamentEditPage />} />
                <Route path="/tournaments/:id/edit" element={<TournamentEditPage />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </HashRouter>
    </AuthProvider>
  )
}
