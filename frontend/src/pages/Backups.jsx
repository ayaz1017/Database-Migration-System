import { useState, useEffect, useMemo, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Archive,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Download,
  Trash2,
  RefreshCw,
  Search,
  ExternalLink,
  Loader2,
  Server,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  X
} from 'lucide-react'
import apiClient from '../apiClient'
import { API_BASE_URL } from '../config'
import toast from 'react-hot-toast'
import { formatRows } from '../utils/formatRows'

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

function formatDate(isoStr) {
  if (!isoStr) return '—'
  try {
    const d = new Date(isoStr)
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })
  } catch {
    return isoStr
  }
}

function timeAgo(isoStr) {
  if (!isoStr) return 'Never'
  try {
    const diff = (Date.now() - new Date(isoStr).getTime()) / 1000
    if (diff < 60) return 'Just now'
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
    return `${Math.floor(diff / 86400)}d ago`
  } catch {
    return isoStr
  }
}

function formatDialectLabel(dialect) {
  const key = (dialect || '').toLowerCase()
  const map = {
    mysql: 'MySQL',
    postgres: 'PostgreSQL',
    postgresql: 'PostgreSQL',
    mssql: 'MSSQL',
    oracle: 'Oracle',
  }
  return map[key] || (dialect ? dialect.toUpperCase() : 'Database')
}

function getDefaultPort(dialect) {
  const key = (dialect || '').toLowerCase()
  if (key === 'mysql') return '3306'
  if (key === 'mssql') return '1433'
  if (key === 'oracle') return '1521'
  return '5432'
}

export default function Backups() {
  const [activeTab, setActiveTab] = useState('snapshots')
  const [backups, setBackups] = useState([])
  const [backupTotal, setBackupTotal] = useState(0)
  const [snapshotGroups, setSnapshotGroups] = useState([])
  const [restores, setRestores] = useState([])
  const [storageStats, setStorageStats] = useState({
    total_size_bytes: 0,
    backup_count: 0,
    oldest_backup: null,
    largest_backup: null
  })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  // Filters
  const [searchTerm, setSearchTerm] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [dbTypeFilter, setDbTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('active')

  // Modals
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [restoreModalOpen, setRestoreModalOpen] = useState(false)
  const [selectedBackupForRestore, setSelectedBackupForRestore] = useState(null)
  const [verifyingId, setVerifyingId] = useState(null)
  const [verificationResults, setVerificationResults] = useState({})
  const [deletingId, setDeletingId] = useState(null)

  const [hasRunningOperations, setHasRunningOperations] = useState(false)

  const fetchData = useCallback(async (isSilent = false) => {
    if (!isSilent) setRefreshing(true)
    try {
      const [bRes, rRes, sRes] = await Promise.all([
        apiClient.fetchWithAuth(`${API_BASE_URL}/api/backups?group_by=job_id&limit=100&status=${statusFilter}`),
        apiClient.fetchWithAuth(`${API_BASE_URL}/api/restores`),
        apiClient.fetchWithAuth(`${API_BASE_URL}/api/backups/storage`)
      ])

      let running = false
      if (bRes.ok) {
        const bData = await bRes.json()
        const items = bData.items || []
        const groups = bData.groups || []
        setBackups(items)
        setBackupTotal(typeof bData.total === 'number' ? bData.total : items.length)
        setSnapshotGroups(groups)
        if (items.some(b => b.status === 'running')) running = true
      }

      if (rRes.ok) {
        const rData = await rRes.json()
        const items = Array.isArray(rData) ? rData : []
        setRestores(items)
        if (items.some(r => r.status === 'running')) running = true
      }

      if (sRes.ok) {
        const sData = await sRes.json()
        setStorageStats(sData)
      }

      setHasRunningOperations(running)
    } catch (e) {
      console.error('Error fetching backup data:', e)
      if (!isSilent) toast.error('Failed to load backup data')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [statusFilter])

  useEffect(() => {
    let isCancelled = false
    const loadInitial = async () => {
      await Promise.resolve()
      if (!isCancelled) {
        await fetchData(false)
      }
    }
    loadInitial()
    return () => {
      isCancelled = true
    }
  }, [fetchData])

  useEffect(() => {
    let intervalId = null
    if (hasRunningOperations) {
      intervalId = setInterval(() => {
        fetchData(true)
      }, 3000)
    }
    return () => {
      if (intervalId) clearInterval(intervalId)
    }
  }, [hasRunningOperations, fetchData])

  const filteredBackups = useMemo(() => {
    return backups.filter(b => {
      const stage = b.stage || b.backup_type
      const dialect = (b.dialect || b.db_type || '').toLowerCase()
      if (typeFilter !== 'all' && stage !== typeFilter) return false
      if (dbTypeFilter !== 'all') {
        const want = dbTypeFilter.toLowerCase()
        const isPgWant = want === 'postgres' || want === 'postgresql'
        const isPgHave = dialect === 'postgres' || dialect === 'postgresql'
        if (isPgWant ? !isPgHave : dialect !== want) return false
      }
      if (searchTerm) {
        const q = searchTerm.toLowerCase()
        const matchName = (b.database_name || b.db_name || '').toLowerCase().includes(q)
        const matchHost = (b.db_host || '').toLowerCase().includes(q)
        const matchNotes = (b.notes || '').toLowerCase().includes(q)
        const matchJob = (b.job_id || '').toLowerCase().includes(q)
        if (!matchName && !matchHost && !matchNotes && !matchJob) return false
      }
      return true
    })
  }, [backups, typeFilter, dbTypeFilter, searchTerm])

  const filteredSnapshotGroups = useMemo(() => {
    return snapshotGroups.filter(group => {
      const pre = group.pre_migration
      const post = group.post_migration
      const entries = [pre, post].filter(Boolean)
      if (entries.length === 0) return false

      if (typeFilter === 'pre_migration' && !pre) return false
      if (typeFilter === 'post_migration' && !post) return false

      if (dbTypeFilter !== 'all') {
        const want = dbTypeFilter.toLowerCase()
        const matchDialect = entries.some(b => {
          const d = (b.dialect || b.db_type || '').toLowerCase()
          if (want === 'postgres' || want === 'postgresql') {
            return d === 'postgres' || d === 'postgresql'
          }
          return d === want
        })
        if (!matchDialect) return false
      }

      if (searchTerm) {
        const q = searchTerm.toLowerCase()
        const matchGroup =
          (group.job_id || '').toLowerCase().includes(q) ||
          (group.direction || '').toLowerCase().includes(q) ||
          entries.some(b =>
            (b.database_name || b.db_name || '').toLowerCase().includes(q) ||
            (b.db_host || '').toLowerCase().includes(q)
          )
        if (!matchGroup) return false
      }
      return true
    })
  }, [snapshotGroups, typeFilter, dbTypeFilter, searchTerm])

  const protectedJobsCount = useMemo(() => {
    const setOfJobs = new Set()
    backups.forEach(b => {
      if (b.job_id && b.status === 'completed') setOfJobs.add(b.job_id)
    })
    return setOfJobs.size
  }, [backups])

  const totalBackupsMetric = statusFilter === 'active'
    ? (storageStats.backup_count || backupTotal || backups.length)
    : backupTotal

  const totalStorageMetric = storageStats.total_size_bytes || backups.reduce(
    (sum, b) => sum + (b.size_bytes ?? b.backup_size_bytes ?? 0),
    0
  )

  const latestBackup = useMemo(() => {
    if (backups.length > 0) return backups[0]
    const allGrouped = snapshotGroups.flatMap(g => [g.post_migration, g.pre_migration]).filter(Boolean)
    allGrouped.sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''))
    return allGrouped[0] || null
  }, [backups, snapshotGroups])

  const handleVerify = async (backup) => {
    setVerifyingId(backup.id)
    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/backups/${backup.id}/verify`)
      const data = await res.json()
      setVerificationResults(prev => ({
        ...prev,
        [backup.id]: data.valid ? 'verified' : 'corrupted'
      }))
      if (data.valid) {
        toast.success(`Integrity verified! Checksum: ${data.actual?.slice(0, 12)}...`)
      } else {
        toast.error(`Checksum mismatch! Expected: ${data.expected?.slice(0, 8)}... Actual: ${data.actual?.slice(0, 8)}...`)
      }
    } catch {
      toast.error('Integrity verification failed')
    } finally {
      setVerifyingId(null)
    }
  }

  const handleDownload = async (backup) => {
    try {
      toast.loading('Preparing download...', { id: `dl-${backup.id}` })
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/backups/${backup.id}/download`)
      if (!res.ok) {
        throw new Error('Download request failed')
      }
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const filename = backup.backup_path ? backup.backup_path.split(/[\\/]/).pop() : `backup_${backup.id}.gz`
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
      toast.success('Download complete', { id: `dl-${backup.id}` })
    } catch {
      toast.error('Failed to download backup file', { id: `dl-${backup.id}` })
    }
  }

  const handleDelete = async (backup) => {
    if (!window.confirm(`Are you sure you want to delete backup for '${backup.db_name}'? The file will be removed permanently.`)) {
      return
    }
    setDeletingId(backup.id)
    try {
      await apiClient.delete(`${API_BASE_URL}/api/backups/${backup.id}?confirm=true`)
      toast.success('Backup deleted')
      fetchData(true)
    } catch {
      toast.error('Failed to delete backup')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full flex flex-col min-h-full selection:bg-zinc-800 selection:text-white">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-sans text-2xl font-semibold tracking-[-0.02em] text-[#f4f4f5]">
              Backup &amp; Restore
            </h1>
            <span className="font-mono text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
              Autonomous Agent
            </span>
          </div>
          <p className="text-sm text-[#a1a1aa] mt-1">
            Manage database snapshots, SHA-256 verification, and point-in-time restore jobs.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => fetchData()}
            disabled={refreshing}
            className="h-9 w-9 rounded-md bg-[#111114] border border-[#222226] hover:bg-[#18181b] text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center justify-center transition-colors disabled:opacity-50 cursor-pointer"
            title="Refresh backups list"
            aria-label="Refresh backups list"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="h-9 px-4 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all duration-150 flex items-center gap-1.5 cursor-pointer"
          >
            <span>+ Create Backup</span>
          </button>
        </div>
      </div>

      {/* 2. Unified 4-Column Metric Bar */}
      <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1c1c20] border border-[#202024] rounded-lg bg-[#0c0c0e] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
        <div className="p-5">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#71717a] block">
            Total Backups
          </span>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {totalBackupsMetric}
          </div>
          <span className="text-xs text-[#71717a] mt-1 block">
            {filteredBackups.length} currently shown
          </span>
        </div>

        <div className="p-5">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#71717a] block">
            Storage Used
          </span>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {formatBytes(totalStorageMetric)}
          </div>
          <span className="text-xs text-[#71717a] mt-1 block">
            {storageStats.largest_backup ? `Largest: ${formatBytes(storageStats.largest_backup.size)}` : '50 GB cap'}
          </span>
        </div>

        <div className="p-5">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#71717a] block">
            Latest Backup
          </span>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {latestBackup ? timeAgo(latestBackup.created_at || latestBackup.started_at) : 'None'}
          </div>
          <span className="text-xs text-[#71717a] mt-1 block">
            {latestBackup ? formatDate(latestBackup.created_at || latestBackup.started_at) : 'No backups yet'}
          </span>
        </div>

        <div className="p-5">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#71717a] block">
            Protected Jobs
          </span>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {protectedJobsCount}
          </div>
          <span className="text-xs text-[#71717a] mt-1 block">
            Recoverable migration runs
          </span>
        </div>
      </div>

      {/* 3. Underline Navigation Tabs */}
      <div className="mt-8 border-b border-[#1c1c20] flex items-center justify-between">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('snapshots')}
            className={`pb-3 text-sm transition-colors flex items-center gap-2 cursor-pointer border-b-2 -mb-px ${
              activeTab === 'snapshots'
                ? 'font-medium text-[#f4f4f5] border-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Migration Snapshots</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-[#18181b] font-mono text-[11px] text-[#a1a1aa] tabular-nums">
              {filteredSnapshotGroups.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('backups')}
            className={`pb-3 text-sm transition-colors flex items-center gap-2 cursor-pointer border-b-2 -mb-px ${
              activeTab === 'backups'
                ? 'font-medium text-[#f4f4f5] border-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'
            }`}
          >
            <Archive className="w-4 h-4" />
            <span>All Backups</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-[#18181b] font-mono text-[11px] text-[#a1a1aa] tabular-nums">
              {filteredBackups.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('restores')}
            className={`pb-3 text-sm transition-colors flex items-center gap-2 cursor-pointer border-b-2 -mb-px ${
              activeTab === 'restores'
                ? 'font-medium text-[#f4f4f5] border-[#f4f4f5]'
                : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'
            }`}
          >
            <RotateCcw className="w-4 h-4" />
            <span>Restore Jobs</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-[#18181b] font-mono text-[11px] text-[#a1a1aa] tabular-nums">
              {restores.length}
            </span>
          </button>
        </div>

        {hasRunningOperations && (
          <div className="pb-2 flex items-center gap-2 text-xs font-mono text-[#10b981]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
            <span>Polling active tasks</span>
          </div>
        )}
      </div>

      {/* 4. Filter Bar & Tab Content for Migration Snapshots / All Backups */}
      {(activeTab === 'snapshots' || activeTab === 'backups') && (
        <div>
          {/* Filter Bar */}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[#71717a] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Search by database, host, job id, direction..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full h-9 rounded-md bg-[#0c0c0e] border border-[#222226] focus:border-[#52525b] pl-9 pr-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors"
              />
            </div>

            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="h-9 rounded-md bg-[#0c0c0e] border border-[#222226] focus:border-[#52525b] px-3 text-xs text-[#e4e4e7] focus:outline-none focus-visible:outline-none cursor-pointer"
            >
              <option value="all">All Stages</option>
              <option value="pre_migration">Pre-Migration (Source)</option>
              <option value="post_migration">Post-Migration (Target)</option>
              {activeTab === 'backups' && <option value="manual">Manual</option>}
            </select>

            <select
              value={dbTypeFilter}
              onChange={e => setDbTypeFilter(e.target.value)}
              className="h-9 rounded-md bg-[#0c0c0e] border border-[#222226] focus:border-[#52525b] px-3 text-xs text-[#e4e4e7] focus:outline-none focus-visible:outline-none cursor-pointer"
            >
              <option value="all">All Dialects</option>
              <option value="postgres">PostgreSQL</option>
              <option value="mysql">MySQL</option>
              <option value="mssql">MSSQL</option>
              <option value="oracle">Oracle</option>
            </select>

            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="h-9 rounded-md bg-[#0c0c0e] border border-[#222226] focus:border-[#52525b] px-3 text-xs text-[#e4e4e7] focus:outline-none focus-visible:outline-none cursor-pointer"
            >
              <option value="active">Active Backups</option>
              <option value="all">All (including deleted)</option>
              <option value="completed">Completed Only</option>
              <option value="running">Running Only</option>
              <option value="failed">Failed Only</option>
            </select>

            {(searchTerm || typeFilter !== 'all' || dbTypeFilter !== 'all' || statusFilter !== 'active') && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('')
                  setTypeFilter('all')
                  setDbTypeFilter('all')
                  setStatusFilter('active')
                }}
                className="h-9 px-3 rounded-md bg-[#141417] border border-[#27272a] hover:bg-[#1c1c21] text-xs font-mono text-[#e4e4e7] flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5 text-[#a1a1aa]" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center text-[#71717a] space-y-3">
              <Loader2 className="w-6 h-6 animate-spin text-[#a1a1aa]" />
              <span className="text-xs font-mono">Loading backups catalog...</span>
            </div>
          ) : activeTab === 'snapshots' ? (
            filteredSnapshotGroups.length === 0 ? (
              <div className="mt-5 border border-dashed border-[#242429] rounded-lg bg-[#0b0b0d] py-16 px-6 flex flex-col items-center text-center">
                <div className="w-10 h-10 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#a1a1aa]">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="mt-4 text-base font-medium text-[#f4f4f5]">No paired migration snapshots yet</h3>
                <p className="mt-1 text-sm text-[#71717a] max-w-md">
                  Run a migration with Auto-Backup enabled to automatically capture pre-migration source and post-migration target snapshots under the same job.
                </p>
              </div>
            ) : (
              <div className="mt-5 border border-[#202024] rounded-lg bg-[#0c0c0e] divide-y divide-[#1c1c20] overflow-hidden">
                {filteredSnapshotGroups.map(group => {
                  const pre = group.pre_migration
                  const post = group.post_migration

                  const renderSlot = (label, item, roleLabel) => {
                    if (!item) {
                      return (
                        <div className="rounded-md border border-dashed border-[#222226] bg-[#09090b] p-3.5 flex items-center justify-between text-xs font-mono text-[#52525b]">
                          <span>{label}</span>
                          <span>Not recorded</span>
                        </div>
                      )
                    }
                    const isOk = item.status === 'completed'
                    const isFailed = item.status === 'failed'
                    const dialectText = formatDialectLabel(item.dialect || item.db_type)
                    const sizeVal = item.size_bytes ?? item.backup_size_bytes ?? 0
                    const sha = item.sha256 || item.checksum

                    return (
                      <div className="rounded-md border border-[#202024] bg-[#09090b] p-3.5 flex flex-col justify-between gap-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-[#141417] border border-[#222226] text-[#e4e4e7]">
                                {label}
                              </span>
                              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#111114] border border-[#1f1f24] text-[#a1a1aa]">
                                {dialectText}
                              </span>
                            </div>
                            <div className="mt-2 flex items-center gap-2 text-xs font-mono text-[#a1a1aa]">
                              <span className="text-[#f4f4f5] truncate">{item.database_name || item.db_name}</span>
                              <span>·</span>
                              <span className="tabular-nums text-[#e4e4e7]">{formatBytes(sizeVal)}</span>
                            </div>
                            {sha && (
                              <div className="mt-1 font-mono text-[10px] text-[#71717a]">
                                sha256:{sha.slice(0, 12)}...
                              </div>
                            )}
                            {isFailed && item.error_detail && (
                              <div className="mt-1.5 text-[10px] font-mono text-rose-400 truncate" title={item.error_detail}>
                                {item.error_detail}
                              </div>
                            )}
                          </div>

                          <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono border ${
                            isOk
                              ? 'bg-[#10b981]/10 text-[#10b981] border-[#10b981]/20'
                              : isFailed
                              ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                              : 'bg-[#141417] text-[#a1a1aa] border-[#27272a]'
                          }`}>
                            {(item.status || 'unknown').toUpperCase()}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 pt-2 border-t border-[#18181b]">
                          <button
                            type="button"
                            onClick={() => handleDownload(item)}
                            disabled={!isOk}
                            className="h-7 px-2.5 rounded border border-[#222226] bg-[#111114] hover:bg-[#18181b] text-[#a1a1aa] hover:text-[#f4f4f5] text-[11px] font-medium flex items-center gap-1.5 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBackupForRestore(item)
                              setRestoreModalOpen(true)
                            }}
                            disabled={!isOk}
                            className="h-7 px-2.5 rounded bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] text-[11px] font-medium flex items-center gap-1.5 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                            title={`Restore ${roleLabel} snapshot`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                        </div>
                      </div>
                    )
                  }

                  return (
                    <div key={group.job_id} className="p-5 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="font-mono text-xs font-medium text-[#f4f4f5]">
                            {group.job_id}
                          </span>
                          <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#141417] border border-[#222226] text-[#d4d4d8]">
                            {group.direction}
                          </span>
                          <span className="font-mono text-[11px] text-[#71717a]">
                            {formatDate(group.created_at)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-[#71717a] tabular-nums">
                            Total {formatBytes(group.total_size_bytes)}
                          </span>
                          {group.verified ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/20 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Verified</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#141417] text-[#a1a1aa] border border-[#222226]">
                              Partial
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {renderSlot('Pre-Migration (Source)', pre, 'source')}
                        {renderSlot('Post-Migration (Target)', post, 'target')}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          ) : filteredBackups.length === 0 ? (
            <div className="mt-5 border border-dashed border-[#242429] rounded-lg bg-[#0b0b0d] py-16 px-6 flex flex-col items-center text-center">
              <div className="w-10 h-10 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#a1a1aa]">
                <Archive className="w-5 h-5" />
              </div>
              <h3 className="mt-4 text-base font-medium text-[#f4f4f5]">No backups found</h3>
              <p className="mt-1 text-sm text-[#71717a] max-w-sm">
                {searchTerm || typeFilter !== 'all' || dbTypeFilter !== 'all'
                  ? 'No backups match your current search or filters.'
                  : 'Create your first manual backup or enable pre-migration snapshots.'}
              </p>
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="mt-5 h-9 px-4 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all duration-150 cursor-pointer"
              >
                + Create Backup
              </button>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredBackups.map(backup => {
                const isRunning = backup.status === 'running'
                const isFailed = backup.status === 'failed'
                const isDeleted = backup.status === 'deleted'
                const verifiedStatus = verificationResults[backup.id]
                const isVerified = verifiedStatus === 'verified' || (!verifiedStatus && backup.status === 'completed' && backup.checksum)

                return (
                  <div
                    key={backup.id}
                    className={`rounded-lg bg-[#0c0c0e] border p-5 flex flex-col justify-between gap-4 transition-colors ${
                      isFailed
                        ? 'border-rose-500/30'
                        : isDeleted
                        ? 'border-[#202024] opacity-60'
                        : 'border-[#202024] hover:border-[#2e2e34]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-medium text-[#f4f4f5] truncate max-w-[170px]" title={backup.db_name}>
                              {backup.db_name}
                            </h3>
                            <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-[#141417] border border-[#222226] text-[#a1a1aa]">
                              {backup.db_type}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono text-[#71717a] truncate block max-w-[200px] mt-0.5" title={backup.db_host}>
                            {backup.db_host}
                          </span>
                        </div>

                        <div>
                          {isRunning ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#141417] text-[#e4e4e7] border border-[#27272a] inline-flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>RUNNING</span>
                            </span>
                          ) : isFailed ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-rose-500/10 text-rose-400 border border-rose-500/20 inline-flex items-center gap-1">
                              <XCircle className="w-3 h-3" />
                              <span>FAILED</span>
                            </span>
                          ) : isDeleted ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#141417] text-[#71717a] border border-[#222226]">
                              DELETED
                            </span>
                          ) : verifiedStatus === 'corrupted' ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-rose-500/10 text-rose-400 border border-rose-500/20 inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              <span>CORRUPTED</span>
                            </span>
                          ) : isVerified ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/20 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>VERIFIED</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-amber-500/10 text-amber-400 border border-amber-500/20">
                              UNVERIFIED
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 text-[11px] font-mono text-[#71717a] mt-2">
                        <span className="px-2 py-0.5 rounded bg-[#141417] border border-[#202024] text-[#a1a1aa]">
                          {backup.backup_type === 'pre_migration'
                            ? 'Pre-migration'
                            : backup.backup_type === 'post_migration'
                            ? 'Post-migration'
                            : 'Manual'}
                        </span>
                        <span>·</span>
                        <span>{formatDate(backup.started_at)}</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 mt-3.5 pt-3 border-t border-[#18181b] text-center">
                        <div className="bg-[#09090b] rounded-md p-2 border border-[#1c1c20]">
                          <span className="text-[10px] font-mono uppercase text-[#71717a] block">Size</span>
                          <span className="text-xs font-mono font-medium text-[#f4f4f5] mt-0.5 block tabular-nums">
                            {formatBytes(backup.backup_size_bytes)}
                          </span>
                        </div>
                        <div className="bg-[#09090b] rounded-md p-2 border border-[#1c1c20]">
                          <span className="text-[10px] font-mono uppercase text-[#71717a] block">Rows</span>
                          <span className="text-xs font-mono font-medium text-[#f4f4f5] mt-0.5 block tabular-nums">
                            {backup.rows_count != null ? formatRows(backup.rows_count) : '—'}
                          </span>
                        </div>
                        <div className="bg-[#09090b] rounded-md p-2 border border-[#1c1c20]">
                          <span className="text-[10px] font-mono uppercase text-[#71717a] block">Duration</span>
                          <span className="text-xs font-mono font-medium text-[#f4f4f5] mt-0.5 block tabular-nums">
                            {backup.duration_seconds != null ? `${backup.duration_seconds.toFixed(1)}s` : '—'}
                          </span>
                        </div>
                      </div>

                      {backup.job_id && (
                        <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-mono text-[#71717a] bg-[#09090b] px-2.5 py-1 rounded border border-[#1c1c20]">
                          <ExternalLink className="w-3 h-3 text-[#a1a1aa] shrink-0" />
                          <span>Job:</span>
                          <span className="text-[#e4e4e7] truncate" title={backup.job_id}>
                            {backup.job_id}
                          </span>
                        </div>
                      )}

                      {backup.notes && (
                        <p className="mt-2 text-[11px] text-[#71717a] truncate" title={backup.notes}>
                          {backup.notes}
                        </p>
                      )}

                      {isFailed && backup.error_detail && (
                        <div className="mt-2 p-2 bg-rose-500/10 border border-rose-500/20 rounded text-[10px] font-mono text-rose-300 leading-tight">
                          {backup.error_detail}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="pt-3 border-t border-[#18181b] flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDownload(backup)}
                          disabled={isRunning || isDeleted || isFailed}
                          className="h-8 px-2.5 rounded-md border border-[#222226] bg-[#111114] hover:bg-[#18181b] text-[#a1a1aa] hover:text-[#f4f4f5] text-xs font-medium flex items-center gap-1.5 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                          title="Download backup archive"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleVerify(backup)}
                          disabled={isRunning || isDeleted || isFailed || verifyingId === backup.id}
                          className="h-8 px-2.5 rounded-md border border-[#222226] bg-[#111114] hover:bg-[#18181b] text-[#a1a1aa] hover:text-[#f4f4f5] text-xs font-medium flex items-center gap-1.5 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                          title="Re-verify SHA256 integrity"
                        >
                          {verifyingId === backup.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          )}
                          <span>Verify</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBackupForRestore(backup)
                            setRestoreModalOpen(true)
                          }}
                          disabled={isRunning || isDeleted || isFailed}
                          className="h-8 px-3 rounded-md bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] text-xs font-medium flex items-center gap-1.5 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                          title="Restore this backup"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>

                        {!isDeleted && (
                          <button
                            type="button"
                            onClick={() => handleDelete(backup)}
                            disabled={isRunning || deletingId === backup.id}
                            className="h-8 w-8 rounded-md border border-transparent hover:border-rose-500/25 text-[#71717a] hover:text-rose-400 flex items-center justify-center transition-colors cursor-pointer"
                            title="Delete backup"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* 5. Tab 2: Restore Jobs History */}
      {activeTab === 'restores' && (
        <div className="mt-5 border border-[#202024] rounded-lg bg-[#0c0c0e] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1c1c20] flex items-center justify-between">
            <h2 className="text-sm font-medium text-[#f4f4f5] flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-[#a1a1aa]" />
              <span>Restore Execution History</span>
            </h2>
            <span className="text-xs font-mono text-[#71717a]">
              {restores.length} total operations
            </span>
          </div>

          {restores.length === 0 ? (
            <div className="py-16 px-6 text-center text-[#71717a] space-y-2 bg-[#0b0b0d]">
              <RotateCcw className="w-6 h-6 mx-auto text-[#52525b]" />
              <p className="text-xs font-mono">No restore operations have been performed yet.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-xs">
                <thead>
                  <tr className="border-b border-[#1c1c20] bg-[#0b0b0d] text-[#71717a] uppercase text-[11px] tracking-wider">
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Backup ID / Source</th>
                    <th className="py-3 px-4 font-medium">Target Database</th>
                    <th className="py-3 px-4 font-medium">Rows Restored</th>
                    <th className="py-3 px-4 font-medium">Tables</th>
                    <th className="py-3 px-4 font-medium">Duration</th>
                    <th className="py-3 px-4 font-medium">Date &amp; Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18181b]">
                  {restores.map(job => {
                    const isRunning = job.status === 'running'
                    const isCompleted = job.status === 'completed'

                    return (
                      <tr key={job.id} className="hover:bg-[#111114] transition-colors">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {isRunning ? (
                            <span className="px-2 py-0.5 rounded text-[10px] bg-[#141417] text-[#e4e4e7] border border-[#27272a] inline-flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>RUNNING</span>
                            </span>
                          ) : isCompleted ? (
                            <span className="px-2 py-0.5 rounded text-[10px] bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/20 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>COMPLETED</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] bg-rose-500/10 text-rose-400 border border-rose-500/20 inline-flex items-center gap-1">
                              <XCircle className="w-3 h-3" />
                              <span>FAILED</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-[#f4f4f5] truncate max-w-[150px]" title={job.backup_id}>
                            {job.backup_id?.slice(0, 8)}...
                          </div>
                          <span className="text-[11px] text-[#71717a]">
                            {job.source_db_type || 'Source DB'} · {job.source_db_name || ''}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-[#f4f4f5] flex items-center gap-1.5">
                            <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-[#141417] border border-[#222226] text-[#a1a1aa]">
                              {job.target_db_type}
                            </span>
                            <span>{job.target_db_name}</span>
                          </div>
                          <span className="text-[11px] text-[#71717a]">{job.target_db_host}</span>
                        </td>
                        <td className="py-3.5 px-4 text-[#f4f4f5] tabular-nums">
                          {job.rows_restored != null ? formatRows(job.rows_restored) : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-[#f4f4f5] tabular-nums">
                          {job.tables_restored != null ? job.tables_restored : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-[#a1a1aa] tabular-nums">
                          {job.duration_seconds != null ? `${job.duration_seconds.toFixed(1)}s` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-[#71717a] whitespace-nowrap">
                          {formatDate(job.started_at)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Create Backup Modal */}
      <AnimatePresence>
        {createModalOpen && (
          <CreateBackupModal
            onClose={() => setCreateModalOpen(false)}
            onSuccess={() => {
              setCreateModalOpen(false)
              fetchData()
            }}
          />
        )}
      </AnimatePresence>

      {/* Restore Modal */}
      <AnimatePresence>
        {restoreModalOpen && selectedBackupForRestore && (
          <RestoreModal
            backup={selectedBackupForRestore}
            onClose={() => {
              setRestoreModalOpen(false)
              setSelectedBackupForRestore(null)
            }}
            onSuccess={() => {
              setRestoreModalOpen(false)
              setSelectedBackupForRestore(null)
              setActiveTab('restores')
              fetchData()
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function CreateBackupModal({ onClose, onSuccess }) {
  const [dbType, setDbType] = useState('postgres')
  const [host, setHost] = useState('localhost')
  const [port, setPort] = useState('5432')
  const [database, setDatabase] = useState('')
  const [username, setUsername] = useState('postgres')
  const [password, setPassword] = useState('')
  const [notes, setNotes] = useState('')

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  const handleDbTypeChange = (type) => {
    setDbType(type)
    setTestResult(null)
    if (type === 'postgres') {
      setPort('5432')
      setUsername('postgres')
    } else if (type === 'mysql') {
      setPort('3306')
      setUsername('root')
    } else if (type === 'mssql') {
      setPort('1433')
      setUsername('sa')
    } else if (type === 'oracle') {
      setPort('1521')
      setUsername('SYSTEM')
    }
  }

  const handleTestConnection = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/discover`, {
        method: 'POST',
        body: JSON.stringify({
          db_type: dbType,
          host,
          port: parseInt(port, 10) || parseInt(getDefaultPort(dbType), 10),
          database,
          username,
          password
        })
      })
      if (res.ok) {
        setTestResult({ status: 'ok', msg: 'Connection verified successfully!' })
        toast.success('Connection test passed!')
      } else {
        const err = await res.json()
        setTestResult({ status: 'error', msg: err.detail || 'Connection failed' })
        toast.error('Connection test failed')
      }
    } catch {
      setTestResult({ status: 'error', msg: 'Unable to reach backend connection service' })
    } finally {
      setTesting(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!database.trim()) {
      toast.error('Database name is required')
      return
    }

    setSubmitting(true)
    try {
      const res = await apiClient.post(`${API_BASE_URL}/api/backups`, {
        db_config: {
          db_type: dbType,
          host,
          port: parseInt(port) || (dbType === 'postgres' ? 5432 : dbType === 'mysql' ? 3306 : dbType === 'mssql' ? 1433 : 1521),
          database: database.trim(),
          username: username.trim(),
          password
        },
        notes: notes.trim() || undefined,
        backup_type: 'manual'
      })

      toast.success(`Backup initiated (ID: ${res.backup_id?.slice(0, 8)}...)`)
      onSuccess()
    } catch (err) {
      toast.error(err.data?.detail || 'Failed to initiate backup')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.15 }}
        className="w-full max-w-lg bg-[#0f0f12] border border-[#222226] rounded-lg shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[#1c1c20] bg-[#0b0b0d] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#f4f4f5]">Create Manual Backup</h2>
            <p className="text-xs text-[#71717a] mt-0.5">Snapshot a live database using native engines</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-md hover:bg-[#18181b] flex items-center justify-center text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1.5">Engine Dialect</label>
            <div className="grid grid-cols-4 gap-1 p-1 rounded-md bg-[#09090b] border border-[#1c1c20]">
              {[
                { id: 'postgres', label: 'POSTGRES' },
                { id: 'mysql', label: 'MYSQL' },
                { id: 'mssql', label: 'MSSQL' },
                { id: 'oracle', label: 'ORACLE' }
              ].map(item => {
                const isSelected = dbType === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleDbTypeChange(item.id)}
                    className={`py-1.5 rounded font-mono text-[11px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#18181b] text-[#f4f4f5] border border-[#2e2e34] font-medium'
                        : 'text-[#71717a] hover:text-[#d4d4d8] border border-transparent'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Host</label>
              <input
                type="text"
                value={host}
                onChange={e => setHost(e.target.value)}
                required
                placeholder="localhost"
                className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Port</label>
              <input
                type="number"
                value={port}
                onChange={e => setPort(e.target.value)}
                required
                className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
              {dbType === 'oracle' ? 'Service Name / PDB' : 'Database Name'}
            </label>
            <input
              type="text"
              value={database}
              onChange={e => setDatabase(e.target.value)}
              required
              placeholder={dbType === 'oracle' ? 'XEPDB1' : 'production_db'}
              className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Username</label>
              <input
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                required
                className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Notes (Optional)</label>
            <textarea
              rows="2"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="e.g. Pre-upgrade baseline snapshot"
              className="w-full bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md p-2.5 text-xs text-[#f4f4f5] focus:outline-none resize-none"
            />
          </div>

          {testResult && (
            <div className={`p-2.5 rounded-md text-xs font-mono flex items-center gap-2 border ${
              testResult.status === 'ok'
                ? 'bg-[#10b981]/10 border-[#10b981]/25 text-[#10b981]'
                : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
            }`}>
              {testResult.status === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span className="truncate">{testResult.msg}</span>
            </div>
          )}

          <div className="pt-3 border-t border-[#1c1c20] flex items-center justify-between">
            <button
              type="button"
              disabled={testing || !database.trim()}
              onClick={handleTestConnection}
              className="h-9 px-3 rounded-md border border-[#27272a] bg-[#141417] hover:bg-[#1c1c21] text-[#e4e4e7] text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Server className="w-3.5 h-3.5 text-[#a1a1aa]" />}
              <span>Test Connection</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3 rounded-md text-xs text-[#a1a1aa] hover:text-[#f4f4f5] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !database.trim()}
                className="h-9 px-4 rounded-md text-xs font-medium bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] flex items-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                <span>Create Backup</span>
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  )
}

function RestoreModal({ backup, onClose, onSuccess }) {
  const [targetMode, setTargetMode] = useState('same')
  const [dropExisting, setDropExisting] = useState(true)

  const [dbType, setDbType] = useState(backup.db_type || 'postgres')
  const [host, setHost] = useState(backup.db_host || 'localhost')
  const [port, setPort] = useState(dbType === 'postgres' ? '5432' : dbType === 'mysql' ? '3306' : dbType === 'mssql' ? '1433' : '1521')
  const [database, setDatabase] = useState(backup.db_name || '')
  const [username, setUsername] = useState(backup.db_username || '')
  const [password, setPassword] = useState('')

  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (dropExisting) {
      const confirmed = window.confirm(`WARNING: You have selected 'Drop existing tables'. This will OVERWRITE or truncate data in database '${database}'. Are you certain you want to proceed?`)
      if (!confirmed) return
    }

    setSubmitting(true)
    try {
      const targetConfig = {
        db_type: dbType,
        host: host.trim(),
        port: parseInt(port, 10) || parseInt(getDefaultPort(dbType), 10),
        database: database.trim(),
        username: username.trim(),
        password
      }

      const res = await apiClient.post(`${API_BASE_URL}/api/backups/${backup.id}/restore`, {
        target_config: targetConfig,
        drop_existing: dropExisting
      })

      toast.success(`Restore operation queued! (Job ID: ${res.restore_id?.slice(0, 8)}...)`)
      onSuccess()
    } catch (err) {
      toast.error(err.data?.detail || 'Failed to trigger restore operation')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.15 }}
        className="w-full max-w-lg bg-[#0f0f12] border border-[#222226] rounded-lg shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[#1c1c20] bg-[#0b0b0d] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#f4f4f5]">Restore Database</h2>
            <p className="text-xs text-[#71717a] mt-0.5">Recover state from snapshot</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-md hover:bg-[#18181b] flex items-center justify-center text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="bg-[#09090b] border border-[#202024] rounded-md p-3.5 space-y-1.5 text-xs">
            <span className="text-[10px] font-mono uppercase text-[#71717a] tracking-wider block">Backup Snapshot</span>
            <div className="flex items-center justify-between text-[#f4f4f5] font-medium">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#141417] border border-[#222226] text-[#a1a1aa]">
                  {backup.db_type}
                </span>
                <span>{backup.db_name}</span>
                <span className="text-[#71717a] text-[11px] font-mono">({backup.db_host})</span>
              </div>
              <span className="font-mono text-[#e4e4e7]">{formatBytes(backup.backup_size_bytes)}</span>
            </div>
            <div className="text-[11px] font-mono text-[#71717a] flex items-center justify-between pt-1.5 border-t border-[#18181b]">
              <span>Created {formatDate(backup.started_at)}</span>
              <span>{backup.rows_count != null ? `${formatRows(backup.rows_count)} rows` : ''}</span>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1.5">Restore Destination</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setTargetMode('same')
                  setDbType(backup.db_type)
                  setHost(backup.db_host)
                  setPort(getDefaultPort(backup.db_type))
                  setDatabase(backup.db_name)
                  setUsername(backup.db_username)
                }}
                className={`py-2 px-3 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                  targetMode === 'same'
                    ? 'bg-[#18181b] border-[#52525b] text-[#f4f4f5]'
                    : 'bg-[#09090b] border-[#222226] text-[#71717a] hover:text-[#e4e4e7]'
                }`}
              >
                Same Database
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('different')}
                className={`py-2 px-3 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                  targetMode === 'different'
                    ? 'bg-[#18181b] border-[#52525b] text-[#f4f4f5]'
                    : 'bg-[#09090b] border-[#222226] text-[#71717a] hover:text-[#e4e4e7]'
                }`}
              >
                Different Database
              </button>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            {targetMode === 'different' && (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Target Engine</label>
                  <select
                    value={dbType}
                    onChange={e => {
                      const next = e.target.value
                      setDbType(next)
                      setPort(getDefaultPort(next))
                    }}
                    className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] focus:outline-none"
                  >
                    <option value="postgres">PostgreSQL</option>
                    <option value="mysql">MySQL</option>
                    <option value="mssql">MSSQL</option>
                    <option value="oracle">Oracle</option>
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Host</label>
                    <input
                      type="text"
                      value={host}
                      onChange={e => setHost(e.target.value)}
                      required
                      className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Port</label>
                    <input
                      type="number"
                      value={port}
                      onChange={e => setPort(e.target.value)}
                      required
                      className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Database Name</label>
                  <input
                    type="text"
                    value={database}
                    onChange={e => setDatabase(e.target.value)}
                    required
                    className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] focus:outline-none"
                  />
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  required
                  className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Target DB password"
                  className="w-full h-9 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md px-3 text-xs text-[#f4f4f5] font-mono focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#1c1c20]">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={dropExisting}
                onChange={e => setDropExisting(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 bg-[#09090b] border border-[#27272a] rounded accent-zinc-200 cursor-pointer"
              />
              <span className="text-xs text-[#e4e4e7]">
                Drop existing tables before restore (Clean restore)
              </span>
            </label>

            {dropExisting && (
              <div className="p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-md flex items-start gap-2 text-amber-300 text-xs leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Existing tables in the target database will be overwritten before restoring snapshot contents.
                </span>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[#1c1c20] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-md text-xs text-[#a1a1aa] hover:text-[#f4f4f5] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 px-4 rounded-md text-xs font-medium bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] flex items-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              <span>Restore Database</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  )
}
