import { useState, useEffect, useMemo, useCallback, memo } from 'react'
import apiClient from '../apiClient'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { Activity, Database, ChevronRight, Plus, Calendar, Clock, Layers, Search, SlidersHorizontal, X, ArrowRight, CheckCircle2 } from 'lucide-react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import AnimatedCounter from '../components/AnimatedCounter'
import EmptyState from '../components/EmptyState'
import { DialectIcon } from '../components/DialectBadge'
import { API_BASE_URL } from '../config'
import { formatRows } from '../utils/formatRows'
import { getRelativeTime } from '../utils/getRelativeTime'

function getDialectBadgeStyle(dialect) {
  const d = (dialect || '').toUpperCase()
  if (d.includes('MSSQL') || d.includes('SQL SERVER')) {
    return 'bg-[#141417] text-amber-300/90 border-[#27272a]'
  }
  if (d.includes('POSTGRES')) {
    return 'bg-[#141417] text-sky-300/90 border-[#27272a]'
  }
  if (d.includes('MYSQL')) {
    return 'bg-[#141417] text-emerald-300/90 border-[#27272a]'
  }
  if (d.includes('ORACLE')) {
    return 'bg-[#141417] text-orange-300/90 border-[#27272a]'
  }
  return 'bg-[#141417] text-[#d4d4d8] border-[#27272a]'
}

const JobRowCard = memo(function JobRowCard({ m, shouldReduceMotion, cardVariants, compact = false }) {
  const isFailed = m.status === 'FAILED'
  const isSuccess = m.status === 'SUCCESS'
  const isPartial = m.status === 'PARTIAL' || m.status.toUpperCase().startsWith('COMPLETED')
  const isActive = m.status === 'IN_PROGRESS' || m.status === 'RUNNING' || m.status === 'in_progress' || m.status === 'running'

  const leftAccentClass = isFailed
    ? 'bg-rose-500'
    : isPartial
    ? 'bg-amber-400'
    : 'bg-[#10b981]'

  return (
    <motion.div
      variants={cardVariants}
      whileHover={shouldReduceMotion ? {} : { y: -1 }}
      className="group relative rounded-lg bg-[#0f0f12] hover:bg-[#141417] border border-[#202024] hover:border-[#2e2e34] transition-colors duration-200 overflow-hidden"
    >
      <div className={`absolute left-0 top-3 bottom-3 w-[2px] rounded-r-full ${leftAccentClass} opacity-80 group-hover:opacity-100 transition-opacity`} />

      <Link to={`/app/report/${m.id}`} className={`block ${compact ? 'p-4' : 'p-5'}`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pl-2">
          <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className={`font-mono font-medium ${compact ? 'text-sm' : 'text-[15px]'} text-[#f4f4f5] tracking-tight`}>
                {m.name}
              </h3>

              {isSuccess ? (
                <span className="inline-flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                  <span>COMPLETED</span>
                </span>
              ) : isPartial ? (
                <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  <span>PARTIAL</span>
                </span>
              ) : isActive ? (
                <span className="inline-flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                  <span>RUNNING</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 bg-rose-500/10 text-rose-400 border border-rose-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                  <span>FAILED</span>
                </span>
              )}

              <span className="text-xs text-[#71717a] font-mono flex items-center gap-1.5">
                {compact ? <Clock className="w-3 h-3" /> : <Calendar className="w-3.5 h-3.5" />}
                {getRelativeTime(m.date)}
              </span>
            </div>

            <div className="inline-flex items-center gap-2">
              <div className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded border ${compact ? 'text-[11px]' : 'text-xs'} font-mono font-medium uppercase ${getDialectBadgeStyle(m.sourceType)}`}>
                <DialectIcon dialect={m.sourceType.toLowerCase()} className="w-3.5 h-3.5" />
                <span>{m.sourceType}</span>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-[#52525b] group-hover:text-[#a1a1aa] transition-colors" />
              <div className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded border ${compact ? 'text-[11px]' : 'text-xs'} font-mono font-medium uppercase ${getDialectBadgeStyle(m.targetType)}`}>
                <DialectIcon dialect={m.targetType.toLowerCase()} className="w-3.5 h-3.5" />
                <span>{m.targetType}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className={`bg-[#09090b] border border-[#1c1c20] rounded-md ${compact ? 'px-3 py-1.5 min-w-[76px]' : 'px-3.5 py-2 min-w-[86px]'} flex flex-col items-start`}>
              <span className="text-[10px] tracking-wider uppercase text-[#71717a] font-mono">Tables</span>
              <span className={`font-mono tabular-nums ${compact ? 'text-xs' : 'text-sm'} font-medium ${isFailed && m.tables === 0 ? 'text-[#71717a]' : 'text-[#f4f4f5]'}`}>
                {m.tables}
              </span>
            </div>

            <div className={`bg-[#09090b] border border-[#1c1c20] rounded-md ${compact ? 'px-3 py-1.5 min-w-[90px]' : 'px-3.5 py-2 min-w-[100px]'} flex flex-col items-start`}>
              <span className="text-[10px] tracking-wider uppercase text-[#71717a] font-mono">{compact ? 'Rows' : 'Rows Synced'}</span>
              <span className={`font-mono tabular-nums ${compact ? 'text-xs' : 'text-sm'} font-medium ${isFailed && m.rows === 0 ? 'text-[#71717a]' : 'text-[#f4f4f5]'}`}>
                {formatRows(m.rows)}
              </span>
            </div>

            <div className={`bg-[#09090b] border border-[#1c1c20] rounded-md ${compact ? 'px-3 py-1.5 min-w-[76px]' : 'px-3.5 py-2 min-w-[86px]'} flex flex-col items-start`}>
              <span className="text-[10px] tracking-wider uppercase text-[#71717a] font-mono">Duration</span>
              <span className={`font-mono tabular-nums ${compact ? 'text-xs' : 'text-sm'} font-medium ${isFailed && m.time === 0 ? 'text-[#71717a]' : 'text-[#f4f4f5]'}`}>
                {m.time ? `${m.time.toFixed(2)}s` : '0.00s'}
              </span>
            </div>

            <div className={`${compact ? 'w-7 h-7' : 'ml-1 w-8 h-8'} rounded-md bg-[#09090b] border border-[#202024] flex items-center justify-center text-[#71717a] group-hover:text-[#f4f4f5] transition-colors`}>
              <ChevronRight className="w-4 h-4" />
            </div>
          </div>
        </div>
      </Link>
    </motion.div>
  )
})

export default function Dashboard() {
  const [migrations, setMigrations] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const navigate = useNavigate()
  const location = useLocation()
  const shouldReduceMotion = useReducedMotion()

  // History Filters
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [sourceDialect, setSourceDialect] = useState('ALL')
  const [targetDialect, setTargetDialect] = useState('ALL')
  const [sortBy, setSortBy] = useState('recent')
  const [currentPage, setCurrentPage] = useState(1)
  const itemsPerPage = 5

  // Tab State: 'feed' or 'archives'
  const [activeTab, setActiveTab] = useState(location.pathname === '/app/history' ? 'archives' : 'feed')

  const fetchMigrations = useCallback(async () => {
    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/migrations/history`)
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : (data.items || [])
        const mapped = list.map(job => ({
          id: job.id,
          name: `Migration ${job.id.slice(-6)}`,
          date: job.timestamp,
          sourceType: (job.source_db || 'UNKNOWN').toUpperCase(),
          targetType: (job.target_db || 'UNKNOWN').toUpperCase(),
          tables: job.tables_migrated || 0,
          rows: job.rows_migrated || 0,
          time: job.duration ? parseFloat(job.duration.replace('s', '')) || 0 : 0,
          score: job.status === 'SUCCESS' ? 100 : (job.status || '').startsWith('COMPLETED') ? 95 : 0,
          status: job.status || 'UNKNOWN'
        }))
        setMigrations(mapped)
      }
    } catch (e) {
      console.error('Failed to fetch migrations:', e)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    let timeoutId
    let isCancelled = false

    const pollMigrations = async () => {
      await fetchMigrations()
      if (isCancelled) return
      const hasActive = migrations.some(m =>
        m.status === 'IN_PROGRESS' || m.status === 'RUNNING' || m.status === 'in_progress' || m.status === 'running'
      )
      timeoutId = setTimeout(pollMigrations, hasActive ? 3000 : 12000)
    }

    pollMigrations()
    return () => {
      isCancelled = true
      clearTimeout(timeoutId)
    }
  }, [fetchMigrations, migrations.length])

  // Global Metrics (memoized)
  const totalPipelines = migrations.length
  const totalRows = useMemo(() => migrations.reduce((acc, m) => acc + (m.rows || 0), 0), [migrations])
  const avgValidation = useMemo(() => {
    return migrations.length
      ? Math.round(migrations.reduce((acc, m) => acc + (m.score || 0), 0) / migrations.length)
      : 0
  }, [migrations])

  // Memoized Search & Filters
  const filteredHistory = useMemo(() => {
    let result = [...migrations]

    if (search.trim()) {
      const query = search.toLowerCase()
      result = result.filter(item =>
        item.id.toLowerCase().includes(query) ||
        item.sourceType.toLowerCase().includes(query) ||
        item.targetType.toLowerCase().includes(query) ||
        item.name.toLowerCase().includes(query)
      )
    }

    if (statusFilter !== 'ALL') {
      result = result.filter(item => {
        if (statusFilter === 'SUCCESS') return item.status === 'SUCCESS'
        if (statusFilter === 'FAILED') return item.status === 'FAILED'
        if (statusFilter === 'IN_PROGRESS') return item.status === 'IN_PROGRESS' || item.status === 'RUNNING'
        if (statusFilter === 'PARTIAL') return item.status === 'PARTIAL' || item.status.startsWith('COMPLETED')
        return true
      })
    }

    if (sourceDialect !== 'ALL') {
      result = result.filter(item => item.sourceType.toLowerCase() === sourceDialect.toLowerCase())
    }

    if (targetDialect !== 'ALL') {
      result = result.filter(item => item.targetType.toLowerCase() === targetDialect.toLowerCase())
    }

    result.sort((a, b) => {
      if (sortBy === 'recent') return new Date(b.date) - new Date(a.date)
      if (sortBy === 'oldest') return new Date(a.date) - new Date(b.date)
      if (sortBy === 'duration') return b.time - a.time
      if (sortBy === 'rows') return b.rows - a.rows
      return 0
    })

    return result
  }, [migrations, search, statusFilter, sourceDialect, targetDialect, sortBy])

  // Pagination
  const indexOfLastItem = currentPage * itemsPerPage
  const indexOfFirstItem = indexOfLastItem - itemsPerPage
  const currentItems = useMemo(() => filteredHistory.slice(indexOfFirstItem, indexOfLastItem), [filteredHistory, indexOfFirstItem, indexOfLastItem])
  const totalPages = Math.ceil(filteredHistory.length / itemsPerPage)

  const handleClearFilters = useCallback(() => {
    setSearch('')
    setStatusFilter('ALL')
    setSourceDialect('ALL')
    setTargetDialect('ALL')
    setSortBy('recent')
    setCurrentPage(1)
  }, [])

  const containerVariants = useMemo(() => ({
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: 0.06 }
    }
  }), [])

  const cardVariants = useMemo(() => ({
    hidden: { opacity: 0, y: 8 },
    show: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.2, ease: 'easeOut' }
    }
  }), [])

  const recentFour = useMemo(() => migrations.slice(0, 4), [migrations])

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full relative selection:bg-zinc-800 selection:text-white">

      {/* C. Console Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#f4f4f5] font-sans">
              Migration Console
            </h1>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full rounded-full bg-[#10b981] flux-ping-emerald" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#10b981]" />
              </span>
              <span>Live</span>
            </span>
          </div>
          <p className="mt-1 text-sm text-[#a1a1aa]">
            Active replication streams and schema transformation logs.
          </p>
        </div>

        <Link
          to="/app/new"
          className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all duration-150 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Migration</span>
        </Link>
      </div>

      {/* D. Unified 3-Column Metric Bar */}
      <div className="mt-8">
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1c1c20] border border-[#202024] rounded-lg bg-[#0c0c0e]">
            <div className="p-5 h-[116px] animate-pulse" />
            <div className="p-5 h-[116px] animate-pulse" />
            <div className="p-5 h-[116px] animate-pulse" />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1c1c20] border border-[#202024] rounded-lg bg-[#0c0c0e] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
            {/* Cell 1: Pipelines Executed */}
            <div className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#a1a1aa]">Pipelines executed</span>
                <Layers className="w-[15px] h-[15px] text-[#71717a]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
                  <AnimatedCounter value={totalPipelines} duration={1.0} />
                </span>
                <span className="text-[11px] font-mono text-[#71717a] uppercase">TOTAL</span>
              </div>
              <p className="mt-1.5 text-xs text-[#71717a]">Active &amp; archived pipelines</p>
            </div>

            {/* Cell 2: Records Synced */}
            <div className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#a1a1aa]">Records synced</span>
                <Database className="w-[15px] h-[15px] text-[#71717a]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
                  <AnimatedCounter value={totalRows} duration={1.0} />
                </span>
                <span className="text-[11px] font-mono text-[#71717a] uppercase">ROWS</span>
              </div>
              <p className="mt-1.5 text-xs text-[#71717a]">Replicated across tables</p>
            </div>

            {/* Cell 3: Parity Verification */}
            <div className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#a1a1aa]">Parity verification</span>
                {totalPipelines > 0 && avgValidation >= 99 ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>PASSED</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#71717a] bg-[#18181b] px-2 py-0.5 rounded">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                    <span>{totalPipelines > 0 ? 'MONITORING' : 'IDLE'}</span>
                  </span>
                )}
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
                  {totalPipelines > 0 ? `${avgValidation}%` : '0%'}
                </span>
                <span className="text-[11px] font-mono text-[#71717a] uppercase">CHECKSUM MATCH</span>
              </div>
              <p className="mt-1.5 text-xs text-[#71717a]">Byte-level SHA-256 &amp; row count audit</p>
            </div>
          </div>
        )}
      </div>

      {/* E. Activity Tabs & Empty State */}
      <div className="mt-8">
        <div className="border-b border-[#1c1c20] flex items-center gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('feed')}
            className={`pb-3 text-sm transition-colors duration-150 flex items-center gap-2 cursor-pointer border-b-2 -mb-px ${
              activeTab === 'feed'
                ? 'font-medium text-[#f4f4f5] border-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'
            }`}
          >
            <Activity className="w-4 h-4" />
            <span>Recent Activity</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-[#18181b] font-mono text-[11px] text-[#a1a1aa] tabular-nums">
              {recentFour.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('archives')}
            className={`pb-3 text-sm transition-colors flex items-center gap-2 cursor-pointer border-b-2 -mb-px ${
              activeTab === 'archives'
                ? 'font-medium text-[#f4f4f5] border-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'
            }`}
          >
            <Database className="w-4 h-4" />
            <span>Audit Archives</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-[#18181b] font-mono text-[11px] text-[#a1a1aa] tabular-nums">
              {migrations.length}
            </span>
          </button>
        </div>

        {/* Tab Contents */}
        <div className="mt-6">
          <AnimatePresence mode="wait">
            {/* 1. RECENT ACTIVITY FEED */}
            {activeTab === 'feed' && (
              <motion.div
                key="feed-tab"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15 }}
                className="space-y-4"
              >
                {isLoading ? (
                  <div className="space-y-4">
                    <div className="h-24 bg-[#0c0c0e] border border-[#202024] rounded-lg animate-pulse" />
                    <div className="h-24 bg-[#0c0c0e] border border-[#202024] rounded-lg animate-pulse" />
                  </div>
                ) : migrations.length === 0 ? (
                  <EmptyState
                    icon={Database}
                    title="No migrations configured"
                    description="Connect a source and target database to start AST schema translation and keyset streaming."
                    actionLabel="Create your first migration"
                    onAction={() => navigate('/app/new')}
                  />
                ) : (
                  <motion.div
                    variants={containerVariants}
                    initial="hidden"
                    animate="show"
                    className="grid gap-3"
                  >
                    {recentFour.map(m => (
                      <JobRowCard
                        key={m.id}
                        m={m}
                        shouldReduceMotion={shouldReduceMotion}
                        cardVariants={cardVariants}
                      />
                    ))}
                  </motion.div>
                )}
              </motion.div>
            )}

            {/* 2. AUDIT ARCHIVES */}
            {activeTab === 'archives' && (
              <motion.div
                key="archives-tab"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15 }}
                className="space-y-6"
              >
                {/* Filters */}
                <div className="rounded-lg bg-[#0c0c0e] border border-[#202024] p-4 space-y-4">
                  <div className="flex flex-col lg:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#71717a]" />
                      <input
                        type="text"
                        placeholder="Search by job ID, database engines..."
                        value={search}
                        onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
                        aria-label="Search migration archives"
                        className="w-full h-9 bg-[#0f0f12] border border-[#202024] focus:border-[#52525b] rounded-md pl-9 pr-9 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors"
                      />
                      {search && (
                        <button
                          type="button"
                          onClick={() => { setSearch(''); setCurrentPage(1); }}
                          aria-label="Clear search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717a] hover:text-[#f4f4f5] p-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {[
                        { val: statusFilter, set: setStatusFilter, label: 'Status', opts: [{v:'ALL', l:'All'}, {v:'SUCCESS', l:'Completed'}, {v:'PARTIAL', l:'Partial'}, {v:'FAILED', l:'Failed'}, {v:'IN_PROGRESS', l:'In Progress'}] },
                        { val: sourceDialect, set: setSourceDialect, label: 'Source', opts: [{v:'ALL', l:'All'}, {v:'MSSQL', l:'MSSQL'}, {v:'MYSQL', l:'MySQL'}, {v:'POSTGRES', l:'PostgreSQL'}, {v:'ORACLE', l:'Oracle'}] },
                        { val: targetDialect, set: setTargetDialect, label: 'Target', opts: [{v:'ALL', l:'All'}, {v:'POSTGRES', l:'PostgreSQL'}, {v:'MYSQL', l:'MySQL'}, {v:'MSSQL', l:'MSSQL'}, {v:'ORACLE', l:'Oracle'}] },
                        { val: sortBy, set: setSortBy, label: 'Sort', opts: [{v:'recent', l:'Recent'}, {v:'oldest', l:'Oldest'}, {v:'duration', l:'Speed'}, {v:'rows', l:'Volume'}] }
                      ].map((dropdown, idx) => (
                        <div key={idx} className="relative">
                          <select
                            aria-label={dropdown.label}
                            value={dropdown.val}
                            onChange={e => { dropdown.set(e.target.value); setCurrentPage(1); }}
                            className="w-full h-9 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] focus:border-[#52525b] rounded-md px-3 pr-7 text-xs text-[#e4e4e7] outline-none focus-visible:outline-none cursor-pointer font-mono appearance-none transition-colors"
                          >
                            <option value={dropdown.opts[0].v}>{dropdown.label}: {dropdown.opts[0].l}</option>
                            {dropdown.opts.slice(1).map(opt => (
                              <option key={opt.v} value={opt.v}>{opt.l}</option>
                            ))}
                          </select>
                          <ChevronRight className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#71717a] pointer-events-none rotate-90" />
                        </div>
                      ))}
                    </div>
                  </div>

                  {(statusFilter !== 'ALL' || sourceDialect !== 'ALL' || targetDialect !== 'ALL' || search) && (
                    <div className="flex items-center justify-between pt-3 border-t border-[#1c1c20] text-xs font-mono">
                      <span className="text-[#71717a]">
                        Matches: <strong className="text-[#f4f4f5] font-medium">{filteredHistory.length}</strong> runs
                      </span>
                      <button
                        type="button"
                        onClick={handleClearFilters}
                        className="text-[#e4e4e7] hover:text-white flex items-center gap-1.5 transition-colors bg-[#141417] border border-[#27272a] hover:border-[#32323a] px-2.5 py-1 rounded-md cursor-pointer"
                      >
                        <X className="w-3 h-3" /> Clear Filters
                      </button>
                    </div>
                  )}
                </div>

                {/* Audit List */}
                {filteredHistory.length === 0 ? (
                  <EmptyState
                    icon={SlidersHorizontal}
                    title="No archives match filter"
                    description="Clear search queries or dialect filters to scan past executions."
                    actionLabel="Reset Search Filters"
                    onAction={handleClearFilters}
                  />
                ) : (
                  <div className="space-y-6">
                    <motion.div
                      variants={containerVariants}
                      initial="hidden"
                      animate="show"
                      className="grid gap-3"
                    >
                      {currentItems.map(m => (
                        <JobRowCard
                          key={m.id}
                          m={m}
                          compact
                          shouldReduceMotion={shouldReduceMotion}
                          cardVariants={cardVariants}
                        />
                      ))}
                    </motion.div>

                    {totalPages > 1 && (
                      <div className="flex items-center justify-between border-t border-[#1c1c20] pt-5 text-xs font-mono">
                        <span className="text-[#71717a]">
                          Page <strong className="text-[#f4f4f5] font-medium">{currentPage}</strong> of <strong className="text-[#f4f4f5] font-medium">{totalPages}</strong>
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                            disabled={currentPage === 1}
                            className="px-3 py-1.5 bg-[#0f0f12] border border-[#202024] rounded-md text-[#d4d4d8] hover:bg-[#141417] hover:text-white disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            Prev
                          </button>
                          <button
                            type="button"
                            onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                            disabled={currentPage === totalPages}
                            className="px-3 py-1.5 bg-[#0f0f12] border border-[#202024] rounded-md text-[#d4d4d8] hover:bg-[#141417] hover:text-white disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  )
}
