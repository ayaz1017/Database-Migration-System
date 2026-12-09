import { useState, useEffect, useMemo, useCallback } from 'react'
import apiClient from '../apiClient'
import { Link, useNavigate } from 'react-router-dom'
import { Search, SlidersHorizontal, ChevronRight, ArrowRight, Calendar, Database, RefreshCw, X, Plus, Zap, GitCompare } from 'lucide-react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { DialectIcon } from '../components/DialectBadge'
import EmptyState from '../components/EmptyState'
import { getRelativeTime } from '../utils/getRelativeTime'
import { API_BASE_URL } from '../config'
import { formatRows } from '../utils/formatRows'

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

export default function MigrationHistory() {
  const [history, setHistory] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [sourceDialect, setSourceDialect] = useState('ALL')
  const [targetDialect, setTargetDialect] = useState('ALL')
  const [sortBy, setSortBy] = useState('recent')
  const [selectedJobs, setSelectedJobs] = useState([])

  // Pagination
  const [currentPage, setCurrentPage] = useState(1)
  const itemsPerPage = 8

  const navigate = useNavigate()
  const shouldReduceMotion = useReducedMotion()

  const mapJobs = useCallback((data) => {
    const items = Array.isArray(data) ? data : (data?.items || [])
    return items.map(job => ({
      id: job.id,
      name: job.id,
      date: job.timestamp,
      sourceType: (job.source_db || 'UNKNOWN').toUpperCase(),
      targetType: (job.target_db || 'UNKNOWN').toUpperCase(),
      tables: job.tables_migrated || 0,
      rows: job.rows_migrated || 0,
      time: job.duration ? parseFloat(job.duration.replace('s', '')) || 0 : 0,
      score: job.status === 'SUCCESS' ? 100 : (job.status || '').startsWith('COMPLETED') ? 95 : 0,
      status: job.status || 'UNKNOWN'
    }))
  }, [])

  const fetchHistory = useCallback(async () => {
    setIsLoading(true)
    try {
      const data = await apiClient.get(`${API_BASE_URL}/api/migrations/history?page=1&page_size=200`)
      setHistory(mapJobs(data))
    } catch (e) {
      console.error('Failed to fetch migration history:', e)
    } finally {
      setIsLoading(false)
    }
  }, [mapJobs])

  useEffect(() => {
    let isCancelled = false
    apiClient
      .get(`${API_BASE_URL}/api/migrations/history?page=1&page_size=200`)
      .then((data) => {
        if (!isCancelled) setHistory(mapJobs(data))
      })
      .catch((e) => {
        if (!isCancelled) console.error('Failed to fetch migration history:', e)
      })
      .finally(() => {
        if (!isCancelled) setIsLoading(false)
      })
    return () => {
      isCancelled = true
    }
  }, [mapJobs])

  const filteredHistory = useMemo(() => {
    let result = [...history]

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
  }, [history, search, statusFilter, sourceDialect, targetDialect, sortBy])

  const indexOfLastItem = currentPage * itemsPerPage
  const indexOfFirstItem = indexOfLastItem - itemsPerPage
  const currentItems = filteredHistory.slice(indexOfFirstItem, indexOfLastItem)
  const totalPages = Math.ceil(filteredHistory.length / itemsPerPage)

  const handleClearFilters = () => {
    setSearch('')
    setStatusFilter('ALL')
    setSourceDialect('ALL')
    setTargetDialect('ALL')
    setSortBy('recent')
    setCurrentPage(1)
  }

  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: 0.04 }
    }
  }

  const cardVariants = {
    hidden: { opacity: 0, y: 10 },
    show: {
      opacity: 1,
      y: 0,
      transition: { type: 'spring', stiffness: 260, damping: 24 }
    },
    exit: {
      opacity: 0,
      scale: 0.98,
      transition: { duration: 0.15 }
    }
  }

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6 relative min-h-[calc(100vh-4rem)] pb-24">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#1c1c20] pb-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-[#71717a] mb-2">
            <Link to="/app" className="hover:text-[#f4f4f5] transition-colors">Dashboard</Link>
            <span>/</span>
            <span className="text-[#f4f4f5] font-medium">History</span>
          </div>
          <h1 className="font-sans text-2xl font-semibold text-[#f4f4f5] tracking-tight">
            Migration History
          </h1>
          <p className="text-sm text-[#71717a] mt-1">
            Browse and filter through all past database migration execution results.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={fetchHistory}
            className="h-9 w-9 flex items-center justify-center bg-[#111114] hover:bg-[#18181b] border border-[#222226] hover:border-[#2e2e34] text-[#a1a1aa] hover:text-[#f4f4f5] rounded-md transition-colors cursor-pointer"
            title="Refresh History"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-emerald-400' : ''}`} />
          </button>

          <Link
            to="/app/new"
            className="h-9 px-4 inline-flex items-center gap-2 bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] text-sm font-medium rounded-md transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>New Migration</span>
          </Link>
        </div>
      </div>

      {/* Filter and Search Panel */}
      <div className="rounded-lg bg-[#0c0c0e] border border-[#202024] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          {/* Search box */}
          <div className="relative flex-1 h-9">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#71717a]" />
            <input
              type="text"
              placeholder="Search by job ID, database type..."
              value={search}
              onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
              className="block w-full h-9 bg-[#0f0f12] border border-[#202024] focus:border-[#52525b] rounded-md pl-9 pr-9 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => { setSearch(''); setCurrentPage(1); }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717a] hover:text-[#f4f4f5] p-1 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Quick Filters */}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 shrink-0">
            <select
              value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setCurrentPage(1); }}
              aria-label="Filter by status"
              className="w-full sm:w-auto h-9 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] focus:border-[#52525b] rounded-md px-3 text-xs text-[#e4e4e7] font-mono whitespace-nowrap focus:outline-none transition-colors cursor-pointer"
            >
              <option value="ALL">Status: All</option>
              <option value="SUCCESS">Completed</option>
              <option value="PARTIAL">Partial</option>
              <option value="FAILED">Failed</option>
              <option value="IN_PROGRESS">In Progress</option>
            </select>

            <select
              value={sourceDialect}
              onChange={e => { setSourceDialect(e.target.value); setCurrentPage(1); }}
              aria-label="Filter by source dialect"
              className="w-full sm:w-auto h-9 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] focus:border-[#52525b] rounded-md px-3 text-xs text-[#e4e4e7] font-mono whitespace-nowrap focus:outline-none transition-colors cursor-pointer"
            >
              <option value="ALL">Source: All</option>
              <option value="MSSQL">MSSQL</option>
              <option value="MYSQL">MySQL</option>
              <option value="POSTGRES">PostgreSQL</option>
              <option value="ORACLE">Oracle</option>
            </select>

            <select
              value={targetDialect}
              onChange={e => { setTargetDialect(e.target.value); setCurrentPage(1); }}
              aria-label="Filter by target dialect"
              className="w-full sm:w-auto h-9 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] focus:border-[#52525b] rounded-md px-3 text-xs text-[#e4e4e7] font-mono whitespace-nowrap focus:outline-none transition-colors cursor-pointer"
            >
              <option value="ALL">Target: All</option>
              <option value="POSTGRES">PostgreSQL</option>
              <option value="MYSQL">MySQL</option>
              <option value="MSSQL">MSSQL</option>
              <option value="ORACLE">Oracle</option>
            </select>

            <select
              value={sortBy}
              onChange={e => { setSortBy(e.target.value); setCurrentPage(1); }}
              aria-label="Sort results"
              className="w-full sm:w-auto h-9 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] focus:border-[#52525b] rounded-md px-3 text-xs text-[#e4e4e7] font-mono whitespace-nowrap focus:outline-none transition-colors cursor-pointer"
            >
              <option value="recent">Sort: Most Recent</option>
              <option value="oldest">Sort: Oldest First</option>
              <option value="duration">Sort: Duration</option>
              <option value="rows">Sort: Row Count</option>
            </select>
          </div>
        </div>

        {(statusFilter !== 'ALL' || sourceDialect !== 'ALL' || targetDialect !== 'ALL' || search || sortBy !== 'recent') && (
          <div className="flex items-center justify-between pt-3 border-t border-[#1c1c20] text-xs font-mono">
            <span className="text-[#71717a]">
              Found <strong className="text-[#f4f4f5] font-medium">{filteredHistory.length}</strong> matches in history
            </span>
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-[#e4e4e7] hover:text-white flex items-center gap-1.5 transition-colors bg-[#141417] border border-[#27272a] hover:border-[#32323a] px-2.5 py-1 rounded-md cursor-pointer"
            >
              <X className="w-3 h-3" /> Clear all filters
            </button>
          </div>
        )}
      </div>

      {/* Main Grid View */}
      {isLoading ? (
        <div className="space-y-3">
          <div className="h-24 bg-[#0c0c0e] border border-[#202024] rounded-lg animate-pulse" />
          <div className="h-24 bg-[#0c0c0e] border border-[#202024] rounded-lg animate-pulse" />
          <div className="h-24 bg-[#0c0c0e] border border-[#202024] rounded-lg animate-pulse" />
        </div>
      ) : history.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No migrations found"
          description="It looks like you haven't run any database replication sessions yet. Build a new pipeline config and start the replication engine."
          actionLabel="Start a migration"
          onAction={() => navigate('/app/new')}
        />
      ) : filteredHistory.length === 0 ? (
        <EmptyState
          icon={SlidersHorizontal}
          title="No results match your filters"
          description="Try broadening your criteria, clearing your search query, or checking for other database dialect flows."
          actionLabel="Clear Filters"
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
            <AnimatePresence mode="popLayout">
              {currentItems.map(m => {
                const isFailed = m.status === 'FAILED'
                const isSuccess = m.status === 'SUCCESS'
                const isAutoApprove = m.status.toUpperCase().includes('AUTO-APPROVE')
                const isPartial = m.status === 'PARTIAL' || m.status.toUpperCase().startsWith('COMPLETED')
                const isActive = m.status === 'IN_PROGRESS' || m.status === 'RUNNING'

                const leftAccentClass = isFailed
                  ? 'bg-rose-500'
                  : isPartial || isAutoApprove
                  ? 'bg-amber-400'
                  : 'bg-[#10b981]'

                return (
                  <motion.div
                    key={m.id}
                    layout={!shouldReduceMotion}
                    variants={cardVariants}
                    whileHover={shouldReduceMotion ? {} : { y: -1 }}
                    className="group relative rounded-lg bg-[#0f0f12] hover:bg-[#141417] border border-[#202024] hover:border-[#2e2e34] transition-colors duration-200 overflow-hidden"
                  >
                    <div className={`absolute left-0 top-3 bottom-3 w-[2px] rounded-r-full ${leftAccentClass} opacity-80 group-hover:opacity-100 transition-opacity`} />

                    <Link to={`/app/report/${m.id}`} className="block p-5">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pl-2">
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={selectedJobs.includes(m.id)}
                              onChange={(e) => {
                                e.stopPropagation()
                                if (selectedJobs.includes(m.id)) {
                                  setSelectedJobs(selectedJobs.filter(j => j !== m.id))
                                } else if (selectedJobs.length >= 2) {
                                  setSelectedJobs([selectedJobs[1], m.id])
                                } else {
                                  setSelectedJobs([...selectedJobs, m.id])
                                }
                              }}
                              onClick={(e) => e.stopPropagation()}
                              className="w-4 h-4 rounded border-[#27272a] bg-[#09090b] accent-emerald-500 cursor-pointer shrink-0"
                              title="Select for comparison"
                            />

                            <h3 className="font-mono font-medium text-[15px] text-[#f4f4f5] tracking-tight">
                              {m.name}
                            </h3>

                            {isSuccess ? (
                              <span className="inline-flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                                <span>COMPLETED</span>
                              </span>
                            ) : isAutoApprove ? (
                              <>
                                <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                                  <span>PARTIAL</span>
                                </span>
                                <span className="inline-flex items-center gap-1 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide uppercase">
                                  <Zap className="w-3 h-3" />
                                  <span>AUTO</span>
                                </span>
                              </>
                            ) : isPartial ? (
                              <span className="inline-flex items-center gap-1.5 bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                                <span>PARTIAL</span>
                              </span>
                            ) : isActive ? (
                              <span className="inline-flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse" />
                                <span>RUNNING</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 bg-rose-500/10 text-rose-400 border border-rose-500/20 px-2 py-0.5 rounded text-[10px] font-mono font-medium tracking-wide">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                <span>FAILED</span>
                              </span>
                            )}

                            <span className="text-xs text-[#71717a] font-mono flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5" />
                              {getRelativeTime(m.date)}
                            </span>
                          </div>

                          <div className="inline-flex items-center gap-2">
                            <div className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded border text-xs font-mono font-medium uppercase ${getDialectBadgeStyle(m.sourceType)}`}>
                              <DialectIcon dialect={m.sourceType.toLowerCase()} className="w-3.5 h-3.5" />
                              <span>{m.sourceType}</span>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-[#52525b] group-hover:text-[#a1a1aa] transition-colors" />
                            <div className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded border text-xs font-mono font-medium uppercase ${getDialectBadgeStyle(m.targetType)}`}>
                              <DialectIcon dialect={m.targetType.toLowerCase()} className="w-3.5 h-3.5" />
                              <span>{m.targetType}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <div className="bg-[#09090b] border border-[#1c1c20] rounded-md px-3.5 py-2 min-w-[86px] flex flex-col items-start">
                            <span className="text-[10px] tracking-wider uppercase text-[#71717a] font-mono">Tables</span>
                            <span className={`font-mono tabular-nums text-sm font-medium ${isFailed && m.tables === 0 ? 'text-[#71717a]' : 'text-[#f4f4f5]'}`}>
                              {m.tables}
                            </span>
                          </div>

                          <div className="bg-[#09090b] border border-[#1c1c20] rounded-md px-3.5 py-2 min-w-[100px] flex flex-col items-start">
                            <span className="text-[10px] tracking-wider uppercase text-[#71717a] font-mono">Rows Synced</span>
                            <span className={`font-mono tabular-nums text-sm font-medium ${isFailed && m.rows === 0 ? 'text-[#71717a]' : 'text-[#f4f4f5]'}`}>
                              {formatRows(m.rows)}
                            </span>
                          </div>

                          <div className="bg-[#09090b] border border-[#1c1c20] rounded-md px-3.5 py-2 min-w-[86px] flex flex-col items-start">
                            <span className="text-[10px] tracking-wider uppercase text-[#71717a] font-mono">Duration</span>
                            <span className={`font-mono tabular-nums text-sm font-medium ${isFailed && m.time === 0 ? 'text-[#71717a]' : 'text-[#f4f4f5]'}`}>
                              {m.time ? `${m.time.toFixed(2)}s` : '0.00s'}
                            </span>
                          </div>

                          <div className="ml-1 w-8 h-8 rounded-md bg-[#09090b] border border-[#202024] flex items-center justify-center text-[#71717a] group-hover:text-[#f4f4f5] transition-colors">
                            <ChevronRight className="w-4 h-4" />
                          </div>
                        </div>
                      </div>
                    </Link>
                  </motion.div>
                )
              })}
            </AnimatePresence>
          </motion.div>

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-[#1c1c20] pt-6">
              <span className="text-xs text-[#71717a] font-mono">
                Page <span className="text-[#f4f4f5]">{currentPage}</span> of <span className="text-[#f4f4f5]">{totalPages}</span> ({filteredHistory.length} total items)
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="h-8 px-3.5 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] rounded-md text-xs font-mono text-[#a1a1aa] hover:text-[#f4f4f5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="h-8 px-3.5 bg-[#0f0f12] border border-[#202024] hover:border-[#2e2e34] rounded-md text-xs font-mono text-[#a1a1aa] hover:text-[#f4f4f5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}

          {/* Floating Action Bar for Comparing 2 Selected Jobs */}
          <AnimatePresence>
            {selectedJobs.length === 2 && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 20 }}
                className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-[#0c0c0e] border border-[#27272a] rounded-lg px-5 py-3 shadow-2xl flex items-center gap-5"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-md bg-[#141417] border border-[#27272a] flex items-center justify-center text-emerald-400">
                    <GitCompare className="w-4 h-4" />
                  </div>
                  <span className="font-mono text-xs text-[#f4f4f5] font-medium">
                    2 Migration Jobs Selected
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSelectedJobs([])}
                    className="h-8 text-xs font-mono text-[#a1a1aa] hover:text-[#f4f4f5] px-3 rounded-md border border-[#222226] hover:bg-[#18181b] transition-colors cursor-pointer"
                  >
                    Clear Selection
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/app/compare?jobA=${selectedJobs[0]}&jobB=${selectedJobs[1]}`)}
                    className="h-8 bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] font-sans text-xs font-medium px-3.5 rounded-md transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <GitCompare className="w-3.5 h-3.5" />
                    <span>Compare Selected</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}
