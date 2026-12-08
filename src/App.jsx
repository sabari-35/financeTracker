import React, { useEffect, useState, Suspense, lazy } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { useAuthStore } from './store/authStore'
import { useThemeStore } from './store/themeStore'
import { hasPinEnabled } from './lib/pinLock'
import ProtectedRoute from './components/ProtectedRoute'
import PinLockScreen from './components/ui/PinLockScreen'
import Dashboard from './pages/Dashboard'

function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      return await importer()
    } catch (err) {
      // Retry once in case a transient dev HMR or stale chunk cache occurred
      return await importer()
    }
  })
}

const loadLogin = () => import('./pages/Login')
const loadBudget = () => import('./pages/Budget')
const loadInsights = () => import('./pages/Insights')
const loadReports = () => import('./pages/Reports')
const loadTransactions = () => import('./pages/Transactions')
const loadDebts = () => import('./pages/Debts')

const Login = lazyWithRetry(loadLogin)
const Budget = lazyWithRetry(loadBudget)
const Insights = lazyWithRetry(loadInsights)
const Reports = lazyWithRetry(loadReports)
const Transactions = lazyWithRetry(loadTransactions)
const Debts = lazyWithRetry(loadDebts)

export const prefetchRouteByPath = (path) => {
  if (path === '/budget') loadBudget().catch(() => {})
  else if (path === '/insights') loadInsights().catch(() => {})
  else if (path === '/reports') loadReports().catch(() => {})
  else if (path === '/transactions') loadTransactions().catch(() => {})
  else if (path === '/debts') loadDebts().catch(() => {})
}

function FullScreenLoader() {
  return (
    <div className="flex items-center justify-center min-h-screen" style={{ background: 'var(--bg)' }}>
      <div className="flex flex-col items-center gap-4">
        <div className="w-16 h-16 rounded-2xl neu-card flex items-center justify-center text-3xl animate-pulse-soft">💰</div>
        <div className="text-primary font-bold text-xl">FinanceTracker</div>
        <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    </div>
  )
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected error occurred' }
  }

  componentDidCatch(error, info) {
    console.error('App ErrorBoundary caught:', error, info)
  }

  handleHardReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations()
        await Promise.all(regs.map(r => r.unregister()))
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys()
        await Promise.all(keys.map(k => caches.delete(k)))
      }
    } catch {
      // ignore cleanup errors
    }
    window.location.reload()
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--bg)' }}>
          <div className="neu-card p-6 max-w-sm w-full text-center">
            <div className="text-4xl mb-3">⚠️</div>
            <div className="text-base font-bold mb-2" style={{ color: 'var(--text)' }}>Something went wrong</div>
            <div className="text-xs mb-5 break-words" style={{ color: 'var(--sub)' }}>{this.state.message}</div>
            <button
              onClick={this.handleHardReload}
              className="btn-primary w-full py-3 text-sm"
            >
              Reload App
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  const initialize = useAuthStore(s => s.initialize)
  const loading = useAuthStore(s => s.loading)
  const user = useAuthStore(s => s.user)
  const profile = useAuthStore(s => s.profile)
  const signOut = useAuthStore(s => s.signOut)
  const apply = useThemeStore(s => s.apply)
  const [unlocked, setUnlocked] = useState(false)

  useEffect(() => {
    apply()
    initialize()
  }, [apply, initialize])

  useEffect(() => {
    if (!user) {
      setUnlocked(false)
    } else if (profile && !hasPinEnabled(profile)) {
      setUnlocked(true)
    }
  }, [user?.id, profile?.pin_enabled])

  // Idle-prefetch secondary routes after initial render so tab switches are 0ms instant
  useEffect(() => {
    if (!user || !unlocked) return
    const runPrefetch = () => {
      loadBudget().catch(() => {})
      loadTransactions().catch(() => {})
      loadInsights().catch(() => {})
      loadReports().catch(() => {})
      loadDebts().catch(() => {})
    }
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = window.requestIdleCallback(runPrefetch, { timeout: 1500 })
      return () => window.cancelIdleCallback(id)
    }
    const timer = setTimeout(runPrefetch, 400)
    return () => clearTimeout(timer)
  }, [user?.id, unlocked])

  if (loading || (user && !profile)) {
    return <FullScreenLoader />
  }

  if (user && hasPinEnabled(profile) && !unlocked) {
    return (
      <>
        <Toaster position="top-center" />
        <PinLockScreen
          user={user}
          onUnlock={() => setUnlocked(true)}
          onSignOut={async () => {
            await signOut()
            setUnlocked(false)
          }}
        />
      </>
    )
  }

  return (
    <ErrorBoundary>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Toaster
          position="top-center"
          toastOptions={{
            style: { background: 'var(--card)', color: 'var(--text)', borderRadius: '12px', boxShadow: '0 4px 20px rgba(0,0,0,0.15)' },
            success: { iconTheme: { primary: '#22C55E', secondary: 'white' } },
            error: { iconTheme: { primary: '#EF4444', secondary: 'white' } },
          }}
        />
        <Suspense fallback={<FullScreenLoader />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
            <Route path="/budget" element={<ProtectedRoute><Budget /></ProtectedRoute>} />
            <Route path="/insights" element={<ProtectedRoute><Insights /></ProtectedRoute>} />
            <Route path="/reports" element={<ProtectedRoute><Reports /></ProtectedRoute>} />
            <Route path="/transactions" element={<ProtectedRoute><Transactions /></ProtectedRoute>} />
            <Route path="/debts" element={<ProtectedRoute><Debts /></ProtectedRoute>} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
