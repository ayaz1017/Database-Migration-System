import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import apiClient from '../apiClient'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { LayoutDashboard, Plus, ShieldAlert, RefreshCw, Activity, PlayCircle, Sun, Moon, Menu, X, Terminal, Network, LogOut, Settings, Users, Search, Calendar, Webhook, ShieldCheck, GitCompare, Shield } from 'lucide-react'
import { useAuth } from '../context/useAuth'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { API_BASE_URL } from '../config'
import Demo from './Demo'
import CommandPalette from '../components/CommandPalette'
const AssistantChat = lazy(() => import('../components/AssistantChat'))

function FluxlineMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="1.5" y="1.5" width="15" height="15" rx="3" stroke="#27272a" fill="#0f0f12" />
      <path d="M5 6.25H13M5 9H10.5M5 11.75H8.5" stroke="#f4f4f5" strokeWidth="1.4" strokeLinecap="square" />
      <circle cx="12.75" cy="11.75" r="1.25" fill="#10b981" />
    </svg>
  )
}

export default function DashboardLayout() {
  const [health, setHealth] = useState({ status: 'checking', msg: '' })
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem('fluxline-theme')
    if (saved) return saved
    const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
    return systemPrefersDark ? 'dark' : 'light'
  })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [activeJob, setActiveJob] = useState(null)
  const [demoOpen, setDemoOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [healthOpen, setHealthOpen] = useState(false)
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false)
  const profileRef = useRef(null)
  const healthRef = useRef(null)

  const { user, logout } = useAuth()

  const location = useLocation()
  const navigate = useNavigate()
  const shouldReduceMotion = useReducedMotion()

  // Close popovers on outside click or Escape
  useEffect(() => {
    const handlePointerDown = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setProfileOpen(false)
      }
      if (healthRef.current && !healthRef.current.contains(e.target)) {
        setHealthOpen(false)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setProfileOpen(false)
        setHealthOpen(false)
        setMobileMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', theme)
    localStorage.setItem('fluxline-theme', theme)
  }, [theme])

  // System Health Check
  useEffect(() => {
    Promise.all([
      apiClient.fetchWithAuth(`${API_BASE_URL}/health`).then(r => r.json()).catch(() => null),
      apiClient.fetchWithAuth(`${API_BASE_URL}/api/health/llm`).then(r => r.json()).catch(() => null)
    ])
    .then(([healthData, llmData]) => {
      if (!healthData) {
        setHealth({ status: 'error', msg: 'Cannot connect to backend (port 8000).' })
        return
      }

      let msgParts = []
      let status = 'ok'

      if (!healthData.mssql_driver || !healthData.pgloader_available) {
        status = 'warning'
        msgParts.push('Missing MSSQL driver or pgloader.')
      }

      if (!llmData || !llmData.llm_available) {
        status = 'warning'
        const rawErr = llmData?.error || 'Unknown network error'
        const lowerErr = rawErr.toLowerCase()
        if (lowerErr.includes('not found')) {
          msgParts.push(`Ollama model ${llmData?.model || 'llama3.1:8b'} not installed. Run 'ollama run ${llmData?.model || 'llama3.1:8b'}'`)
        } else if (lowerErr.includes('connection refused') || lowerErr.includes('connect')) {
          msgParts.push(`Ollama service is not running on port 11434.`)
        } else {
          const shortErr = rawErr.length > 120 ? rawErr.slice(0, 120) + '…' : rawErr
          msgParts.push(`Ollama LLM unavailable: ${shortErr}`)
        }
      }

      if (status === 'warning') {
        setHealth({ status: 'warning', msg: 'Degraded: ' + msgParts.join(' ') })
      } else {
        setHealth({ status: 'ok', msg: '' })
      }
    })
  }, [])

  // Poll for active migration job
  useEffect(() => {
    let intervalId
    const checkActiveJob = async () => {
      try {
        const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/migrations/history`)
        if (res.ok) {
          const data = await res.json()
          const list = Array.isArray(data) ? data : (data.items || [])
          const active = list.find(job =>
            job.status === 'IN_PROGRESS' || job.status === 'RUNNING' || job.status === 'in_progress' || job.status === 'running'
          )
          if (active) {
            setActiveJob({
              id: active.id,
              status: active.status,
              tables: active.tables_migrated || 0,
              rows: active.rows_migrated || 0,
              timestamp: active.timestamp
            })
          } else {
            setActiveJob(null)
          }
        }
      } catch (e) {
        console.error('Active job check failed:', e)
      }
    }

    checkActiveJob()
    intervalId = setInterval(checkActiveJob, 4000)
    return () => clearInterval(intervalId)
  }, [])

  const navItems = [
    { to: '/app', icon: LayoutDashboard, label: 'Dashboard', tooltip: 'Dashboard', end: true },
    { to: '/app/analytics', icon: Activity, label: 'Analytics', tooltip: 'Analytics' },
    { to: '/app/schema', icon: Network, label: 'Schema', tooltip: 'Schema' },
    ...(import.meta.env.DEV ? [{ to: '/app/schedules', icon: Calendar, label: 'Schedules', tooltip: 'Schedules' }] : []),
    { to: '/app/webhooks', icon: Webhook, label: 'Webhooks', tooltip: 'Webhooks' },
    { to: '/app/masking', icon: ShieldCheck, label: 'Data Masking', tooltip: 'Data Masking' },
    { to: '/app/compare', icon: GitCompare, label: 'Compare Jobs', tooltip: 'Compare Jobs' },
    { to: '/app/backups', icon: Shield, label: 'Backups', tooltip: 'Backup & Restore' },
    { to: '/app/new', icon: Plus, label: 'New Migration', tooltip: 'New Migration' },
    { onClick: () => setDemoOpen(true), icon: PlayCircle, label: 'Monitor', tooltip: 'How It Works' }
  ]

  const breadcrumbSegment =
    location.pathname === '/app'
      ? 'Workspace'
      : location.pathname.substring(5).replace(/\//g, ' / ')

  return (
    <div className="flex h-screen w-screen bg-[#09090b] text-[#f4f4f5] overflow-hidden font-sans selection:bg-zinc-800 selection:text-white">

      {/* 1. Left Sidebar Icon Rail - Desktop (Hidden on mobile) */}
      <aside className="hidden md:flex flex-col w-14 shrink-0 border-r border-[#18181b] bg-[#0b0b0d] justify-between py-3 z-50">

        {/* Top Brand Mark */}
        <Link
          to="/"
          className="flex items-center justify-center h-9 w-9 mx-auto rounded-md hover:bg-[#141417] transition-colors shrink-0"
          aria-label="Fluxline Home"
          title="Fluxline Home"
        >
          <FluxlineMark />
        </Link>

        {/* Middle Navigation Icons */}
        <nav
          className="flex-1 min-h-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex flex-col items-center gap-1.5 py-2"
          role="navigation"
          aria-label="Main Navigation"
        >
          {navItems.map((item) => {
            if (item.to) {
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  aria-label={item.label}
                  title={item.tooltip}
                  className={({ isActive }) =>
                    `w-9 h-9 rounded-md flex items-center justify-center transition-colors shrink-0 border ${
                      isActive
                        ? 'bg-[#18181b] text-[#f4f4f5] border-[#27272a]'
                        : 'border-transparent text-[#71717a] hover:text-[#e4e4e7] hover:bg-[#141417]'
                    }`
                  }
                >
                  <item.icon className="w-4 h-4" />
                </NavLink>
              )
            }
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                aria-label={item.label}
                title={item.tooltip}
                className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors shrink-0 border cursor-pointer ${
                  demoOpen
                    ? 'bg-[#18181b] text-[#f4f4f5] border-[#27272a]'
                    : 'border-transparent text-[#71717a] hover:text-[#e4e4e7] hover:bg-[#141417]'
                }`}
              >
                <item.icon className="w-4 h-4" />
              </button>
            )
          })}

          {/* Active Job Quick Link */}
          {activeJob && (
            <NavLink
              to={`/app/progress/${activeJob.id}`}
              aria-label="Active Monitor"
              title="Active Monitor"
              className={({ isActive }) =>
                `relative w-9 h-9 rounded-md flex items-center justify-center transition-colors shrink-0 border ${
                  isActive
                    ? 'bg-[#18181b] text-[#10b981] border-[#27272a]'
                    : 'border-transparent text-[#71717a] hover:text-[#10b981] hover:bg-[#141417]'
                }`
              }
            >
              <Terminal className="w-4 h-4" />
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 bg-[#10b981] rounded-full" />
            </NavLink>
          )}
        </nav>

        {/* Bottom Utility Icons */}
        <div className="border-t border-[#18181b] pt-3 flex flex-col items-center gap-2 shrink-0">
          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() => setTheme(prev => prev === 'dark' ? 'light' : 'dark')}
            className="w-9 h-9 rounded-md bg-[#0f0f12] hover:bg-[#141417] border border-[#202024] hover:border-[#2e2e34] text-[#71717a] hover:text-[#e4e4e7] transition-colors cursor-pointer flex items-center justify-center"
            aria-label="Toggle theme mode"
            title="Toggle Theme"
          >
            {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-amber-400" />}
          </button>

          {/* System Health Indicator */}
          <div
            className="w-9 h-9 rounded-md bg-[#0f0f12] border border-[#202024] flex items-center justify-center cursor-help"
            role="status"
            aria-live="polite"
            title={health.status === 'ok' ? 'Connected' : health.status === 'checking' ? 'Checking status' : health.msg}
          >
            {health.status === 'checking' ? (
              <RefreshCw className="w-3.5 h-3.5 text-[#71717a] animate-spin" />
            ) : (
              <span
                className={`w-2 h-2 rounded-full ${
                  health.status === 'ok'
                    ? 'bg-[#10b981]'
                    : health.status === 'warning'
                    ? 'bg-amber-400'
                    : 'bg-rose-500'
                }`}
              />
            )}
          </div>

          {/* User Avatar & Account Menu */}
          <div className="relative" ref={profileRef}>
            <button
              type="button"
              onClick={() => setProfileOpen(prev => !prev)}
              aria-label="Account menu"
              aria-expanded={profileOpen}
              aria-haspopup="menu"
              title={user?.email || 'Account'}
              className="w-9 h-9 rounded-md bg-[#111114] hover:bg-[#18181b] border border-[#222226] hover:border-[#2e2e34] transition-colors flex items-center justify-center text-xs font-mono font-medium text-[#f4f4f5] cursor-pointer"
            >
              {user?.email?.charAt(0).toUpperCase() || 'A'}
            </button>

            <AnimatePresence>
              {profileOpen && (
                <motion.div
                  role="menu"
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -6 }}
                  transition={{ duration: 0.15 }}
                  className="absolute left-12 bottom-0 w-52 bg-[#0f0f12] border border-[#202024] rounded-md shadow-2xl overflow-hidden z-50 py-1"
                >
                  <div className="px-3 py-2 border-b border-[#1c1c20] mb-1">
                    <p className="text-xs font-medium text-[#f4f4f5] truncate">{user?.email}</p>
                    <p className="text-[11px] font-mono text-[#71717a]">{user?.role}</p>
                  </div>
                  {user?.role === 'Admin' && (
                    <Link
                      to="/app/settings/users"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center px-3 py-2 text-xs text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-[#141417] transition-colors"
                    >
                      <Users className="w-3.5 h-3.5 mr-2 text-[#71717a]" />
                      Manage Users
                    </Link>
                  )}
                  <Link
                    to="/app/settings/password"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center px-3 py-2 text-xs text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-[#141417] transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5 mr-2 text-[#71717a]" />
                    Password
                  </Link>
                  <button
                    type="button"
                    onClick={logout}
                    className="w-full flex items-center px-3 py-2 text-xs text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 mr-2" />
                    Sign out
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </aside>

      {/* 2. Mobile Header + Drawer + Main Workspace */}
      <div className="flex-1 flex flex-col h-full min-w-0 bg-[#09090b] relative">

        {/* Mobile Header (Hidden on md+) */}
        <header className="md:hidden h-14 shrink-0 border-b border-[#18181b] bg-[#0b0b0d] flex items-center justify-between px-4 z-50">
          <Link to="/" className="flex items-center gap-2.5" aria-label="Fluxline Home">
            <FluxlineMark />
            <span className="font-sans font-semibold text-sm tracking-[-0.02em] text-[#f4f4f5]">Fluxline</span>
          </Link>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdPaletteOpen(true)}
              className="p-2 rounded-md bg-[#0f0f12] border border-[#202024] text-[#a1a1aa] hover:text-[#f4f4f5] cursor-pointer"
              aria-label="Open command search"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setTheme(prev => prev === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-md bg-[#0f0f12] border border-[#202024] text-[#a1a1aa] hover:text-[#f4f4f5] cursor-pointer"
              aria-label="Toggle theme mode"
            >
              {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-amber-400" />}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(prev => !prev)}
              aria-expanded={mobileMenuOpen}
              className="p-2 rounded-md bg-[#0f0f12] border border-[#202024] text-[#a1a1aa] hover:text-[#f4f4f5] cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Menu Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="md:hidden fixed inset-0 top-14 bg-black/70 z-40"
              onClick={() => setMobileMenuOpen(false)}
            >
              <motion.div
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 220 }}
                className="absolute right-0 top-0 bottom-0 w-72 bg-[#0b0b0d] border-l border-[#18181b] p-5 flex flex-col gap-4"
                onClick={e => e.stopPropagation()}
              >
                <span className="font-mono text-[11px] text-[#71717a] uppercase tracking-wider">Console Menu</span>
                <nav className="flex flex-col gap-1 overflow-y-auto flex-1">
                  {navItems.map((item) => {
                    if (item.to) {
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          end={item.end}
                          onClick={() => setMobileMenuOpen(false)}
                          className={({ isActive }) =>
                            `flex items-center px-3 py-2.5 rounded-md text-xs font-medium transition-colors border ${
                              isActive
                                ? 'bg-[#18181b] text-[#f4f4f5] border-[#27272a]'
                                : 'border-transparent text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-[#141417]'
                            }`
                          }
                        >
                          <item.icon className="w-4 h-4 mr-3" />
                          <span>{item.label}</span>
                        </NavLink>
                      )
                    }
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false)
                          item.onClick()
                        }}
                        className="flex items-center w-full text-left px-3 py-2.5 rounded-md text-xs font-medium transition-colors text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-[#141417] cursor-pointer"
                      >
                        <item.icon className="w-4 h-4 mr-3" />
                        <span>{item.label}</span>
                      </button>
                    )
                  })}

                  {activeJob && (
                    <NavLink
                      to={`/app/progress/${activeJob.id}`}
                      onClick={() => setMobileMenuOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center px-3 py-2.5 rounded-md text-xs font-medium transition-colors border ${
                          isActive
                            ? 'bg-[#18181b] text-[#10b981] border-[#27272a]'
                            : 'border-transparent text-[#10b981] hover:bg-[#141417]'
                        }`
                      }
                    >
                      <Terminal className="w-4 h-4 mr-3" />
                      <span>Active Monitor</span>
                    </NavLink>
                  )}
                </nav>

                <div className="mt-auto border-t border-[#18181b] pt-4 flex flex-col gap-3">
                  <div className="flex items-center gap-3 px-1">
                    <div className="w-8 h-8 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-xs font-mono text-[#f4f4f5]">
                      {user?.email?.charAt(0).toUpperCase() || 'A'}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#f4f4f5] truncate">{user?.email}</p>
                      <p className="text-[11px] font-mono text-[#71717a]">{user?.role}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={logout}
                    className="flex items-center justify-center px-3 py-2 rounded-md text-xs font-medium bg-[#141417] border border-[#27272a] text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 mr-2" />
                    <span>Sign out</span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Top Header Bar (Desktop & Tablet) */}
        <header className="hidden md:flex h-14 shrink-0 border-b border-[#18181b] bg-[#09090b] px-6 items-center justify-between z-20 relative">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[#71717a] text-sm truncate">Fluxline Console</span>
            <span aria-hidden="true" className="text-[#3f3f46] text-sm">/</span>
            <span className="text-[#f4f4f5] font-medium text-sm truncate">{breadcrumbSegment}</span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setCmdPaletteOpen(true)}
              className="flex items-center gap-2 h-8 px-3 rounded-md bg-[#0f0f12] hover:bg-[#141417] border border-[#202024] hover:border-[#2e2e34] text-xs text-[#71717a] hover:text-[#e4e4e7] transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search...</span>
              <kbd className="bg-[#18181b] px-1.5 py-0.5 rounded text-[10px] font-mono text-[#a1a1aa]">Ctrl K</kbd>
            </button>

            <div className="relative" ref={healthRef}>
              {health.status === 'checking' && (
                <div className="h-8 px-3 rounded-md bg-[#0f0f12] border border-[#202024] text-xs font-mono text-[#a1a1aa] flex items-center gap-2">
                  <RefreshCw className="w-3 h-3 animate-spin text-[#71717a]" />
                  <span>Checking</span>
                </div>
              )}

              {health.status === 'ok' && (
                <div className="h-8 px-3 rounded-md bg-[#0f0f12] border border-[#202024] text-xs font-mono text-[#a1a1aa] flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                  <span className="text-[#e4e4e7]">Connected</span>
                </div>
              )}

              {(health.status === 'warning' || health.status === 'error') && (
                <button
                  type="button"
                  onClick={() => setHealthOpen(prev => !prev)}
                  aria-expanded={healthOpen}
                  aria-label="System health details"
                  className="h-8 px-3 rounded-md bg-[#0f0f12] hover:bg-[#141417] border border-[#202024] hover:border-[#2e2e34] text-xs font-mono text-amber-400 flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  <span>Degraded</span>
                </button>
              )}

              {healthOpen && health.status !== 'ok' && health.msg && (
                <div className="absolute right-0 top-full mt-2 w-80 p-3.5 bg-[#0f0f12] border border-[#202024] rounded-md shadow-2xl text-xs font-mono text-[#f4f4f5] z-50">
                  <div className="flex items-center gap-2 text-amber-400 font-medium mb-1.5">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>System Health Details</span>
                  </div>
                  <p className="text-[#a1a1aa] leading-relaxed">{health.msg}</p>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Dynamic Route Viewport */}
        <main
          className="flex-1 min-h-0 overflow-y-auto flex flex-col relative w-full bg-[#09090b] custom-scrollbar"
          id="main-content"
        >
          <div className="flex-1 flex flex-col relative w-full min-h-full">
            <AnimatePresence mode="wait">
              <motion.div
                key={location.pathname}
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="flex-1 flex flex-col w-full min-h-full"
              >
                <Outlet />
              </motion.div>
            </AnimatePresence>
          </div>
        </main>

        {/* 4. Persistent Global Bottom Status Bar */}
        <AnimatePresence>
          {activeJob && (
            <motion.footer
              initial={{ y: '100%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 220 }}
              className="h-12 border-t border-[#18181b] bg-[#0b0b0d] flex items-center justify-between px-6 z-30 shrink-0"
            >
              <div className="flex items-center gap-4">
                <span className="flex items-center text-xs font-mono font-medium text-[#10b981] uppercase tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] mr-2" />
                  <span>Pipeline Sync Running</span>
                </span>
                <span className="hidden sm:inline text-xs font-mono text-[#71717a]">
                  Job Ref: <strong className="text-[#f4f4f5] select-all font-medium">{activeJob.id.slice(-6)}…</strong>
                </span>
                <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded bg-[#0f0f12] border border-[#202024] text-xs font-mono text-[#e4e4e7]">
                  {activeJob.rows.toLocaleString()} rows synced
                </span>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate(`/app/progress/${activeJob.id}`)}
                  className="px-3.5 py-1.5 bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] font-sans text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>View Terminal</span>
                </button>
              </div>
            </motion.footer>
          )}
        </AnimatePresence>

        <Demo isOpen={demoOpen} onClose={() => setDemoOpen(false)} />

        <CommandPalette
          isOpen={cmdPaletteOpen}
          onClose={() => setCmdPaletteOpen(false)}
          currentTheme={theme}
          onToggleTheme={() => setTheme(p => p === 'dark' ? 'light' : 'dark')}
        />

        <Suspense fallback={null}>
          <AssistantChat />
        </Suspense>
      </div>
    </div>
  )
}
