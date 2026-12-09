import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import apiClient from '../apiClient'
import { API_BASE_URL } from '../config'
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Copy,
  Check,
  ShieldCheck,
  Database,
  FileText,
  GitCompare,
  AlertTriangle,
  Loader2,
  RotateCcw,
  Archive,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import SqlDiffViewer from '../components/Report/SqlDiffViewer'
import ValidationMatrix from '../components/Report/ValidationMatrix'
import ConstraintChecks from '../components/Report/ConstraintChecks'
import ObjectTranslationsViewer from '../components/Report/ObjectTranslationsViewer'
import { formatRows } from '../utils/formatRows'

const formatBytes = (bytes) => {
  if (!bytes || bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`
}

export default function MigrationReport() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const [activeTab, setActiveTab] = useState('all') // 'all', 'diff', 'matrix', 'objects'

  const [jobData, setJobData] = useState(null)
  const [jobBackups, setJobBackups] = useState([])
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(null)

  const [showRestoreModal, setShowRestoreModal] = useState(false)
  const [restorePassword, setRestorePassword] = useState('')
  const [dropExisting, setDropExisting] = useState(true)
  const [submittingRestore, setSubmittingRestore] = useState(false)

  useEffect(() => {
    let isCancelled = false
    if (!id) return

    Promise.all([
      apiClient.get(`${API_BASE_URL}/api/migrations/${id}/details`),
      apiClient.get(`${API_BASE_URL}/api/backups?job_id=${id}&status=all`).catch(() => null),
    ])
      .then(([res, backupsRes]) => {
        if (isCancelled) return
        setJobData(res)
        if (backupsRes && Array.isArray(backupsRes.items)) {
          setJobBackups(backupsRes.items)
        }
        setFetchError(null)
      })
      .catch((e) => {
        if (isCancelled) return
        console.error('Failed to fetch migration details:', e)
        setFetchError(e.message || 'Failed to load report data')
      })
      .finally(() => {
        if (!isCancelled) setLoading(false)
      })

    return () => {
      isCancelled = true
    }
  }, [id])

  const statusStr = (jobData?.status || '').toLowerCase()
  const isFailed = statusStr === 'failed' || statusStr.includes('failed') || !!jobData?.error

  const validationReport = jobData?.validation_report || {}
  const matrixData = Array.isArray(validationReport.tables) ? validationReport.tables : []

  const rawScore =
    jobData?.validation_score ?? validationReport.validation_score ?? validationReport.summary?.overall_score
  const score = isFailed ? 0 : typeof rawScore === 'number' ? rawScore : 100

  const passedCount = isFailed
    ? 0
    : matrixData.filter((t) => t.row_count_match !== false && t.checksum_match !== false).length
  const failedCount = isFailed
    ? matrixData.length || 1
    : matrixData.filter((t) => t.row_count_match === false || t.checksum_match === false).length
  const warnCount = 0

  const totalVerifiedRows = isFailed
    ? 0
    : jobData?.total_rows ?? matrixData.reduce((s, r) => s + (r.target_row_count ?? r.targetRows ?? 0), 0)
  const matchedTablesCount = isFailed ? 0 : matrixData.filter((t) => t.row_count_match !== false).length
  const totalTablesCount = matrixData.length
  const checksumErrors = isFailed ? 0 : matrixData.filter((t) => t.checksum_match === false).length

  const sourceSql = jobData?.source_sql || ''
  const targetSql =
    jobData?.target_sql || (Array.isArray(jobData?.ddl_statements) ? jobData.ddl_statements.join('\n\n') : '')

  const constraintData = {
    pk: {
      passed: isFailed ? 0 : matrixData.filter((t) => t.pk_exists !== false).length,
      failed: isFailed ? matrixData.length : matrixData.filter((t) => t.pk_exists === false).length,
      total: matrixData.length,
    },
    fk: {
      passed: isFailed ? 0 : matrixData.filter((t) => t.fk_exists !== false).length,
      failed: isFailed ? matrixData.length : matrixData.filter((t) => t.fk_exists === false).length,
      total: matrixData.length,
    },
    idx: {
      passed: isFailed ? 0 : matrixData.filter((t) => t.indexes_match !== false).length,
      failed: isFailed ? matrixData.length : matrixData.filter((t) => t.indexes_match === false).length,
      total: matrixData.length,
    },
    view: {
      passed: isFailed ? 0 : matrixData.filter((t) => t.constraints_match !== false).length,
      failed: isFailed ? matrixData.length : matrixData.filter((t) => t.constraints_match === false).length,
      total: matrixData.length,
    },
  }

  const totalConstraints = Object.values(constraintData).reduce((s, c) => s + c.total, 0)
  const passedConstraints = Object.values(constraintData).reduce((s, c) => s + c.passed, 0)
  const schemaIntegrity =
    totalConstraints > 0 ? Math.round((passedConstraints / totalConstraints) * 100) : isFailed ? 0 : 100

  const jobIdDisplay = id || 'N/A'

  const handleCopyJobId = () => {
    navigator.clipboard.writeText(jobIdDisplay)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const handleExportPDF = () => {
    document.body.classList.add('printing-report')
    const originalTitle = document.title
    document.title = `Fluxline-Report-${jobIdDisplay}`
    window.print()
    document.title = originalTitle
    document.body.classList.remove('printing-report')
  }

  const preMigrationBackup = jobBackups.find((b) => b.backup_type === 'pre_migration')
  const postMigrationBackup = jobBackups.find((b) => b.backup_type === 'post_migration')

  const handleTriggerRestore = async (e) => {
    e?.preventDefault()
    if (!preMigrationBackup) return
    if (!restorePassword) {
      toast.error('Target database password is required to execute restore')
      return
    }
    setSubmittingRestore(true)
    try {
      const res = await apiClient.post(`${API_BASE_URL}/api/restores`, {
        backup_id: preMigrationBackup.id,
        target_config: {
          db_type: preMigrationBackup.db_type,
          host: preMigrationBackup.db_host,
          port:
            preMigrationBackup.db_type === 'postgres'
              ? 5432
              : preMigrationBackup.db_type === 'mysql'
              ? 3306
              : preMigrationBackup.db_type === 'mssql'
              ? 1433
              : 1521,
          database: preMigrationBackup.db_name,
          username: preMigrationBackup.db_username,
          password: restorePassword,
        },
        drop_existing: dropExisting,
      })
      toast.success(`Restore queued! Restore ID: ${res.restore_id?.slice(0, 8)}...`)
      setShowRestoreModal(false)
      setRestorePassword('')
    } catch (err) {
      toast.error(err.data?.detail || err.message || 'Failed to initiate database restore')
    } finally {
      setSubmittingRestore(false)
    }
  }

  const handleDownloadJSON = () => {
    const reportData = {
      job_id: jobIdDisplay,
      validation_score: score,
      status: isFailed ? 'FAILED' : 'VERIFIED',
      timestamp: jobData?.timestamp || new Date().toISOString(),
      error: jobData?.error || null,
      constraints: constraintData,
      matrix: matrixData,
      validation_report: validationReport,
      ddl_translation_log: jobData?.ddl_translation_log || [],
    }
    const blob = new Blob([JSON.stringify(reportData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `validation_report_${jobIdDisplay}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-8 w-full min-h-[600px] flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-7 h-7 text-[#a1a1aa] animate-spin" />
        <p className="font-mono text-xs text-[#71717a]">Loading migration report details...</p>
      </div>
    )
  }

  if (fetchError) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-8 w-full min-h-[500px] flex flex-col items-center justify-center space-y-5">
        <div className="w-12 h-12 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6 text-red-400" />
        </div>
        <div className="text-center">
          <h2 className="text-lg font-semibold text-[#f4f4f5]">Report Not Found</h2>
          <p className="text-xs font-mono text-[#71717a] mt-1">{fetchError}</p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/app/history')}
          className="h-9 px-4 rounded-md bg-[#111114] border border-[#222226] hover:bg-[#18181b] text-[#e4e4e7] text-xs font-medium transition-colors inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Migration History</span>
        </button>
      </div>
    )
  }

  const ringRadius = 26
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringStrokeDasharray = `${(score / 100) * ringCircumference} ${ringCircumference}`

  const scoreTitle = isFailed
    ? 'Migration Failed'
    : score > 90
    ? 'Schema Fully Preserved'
    : score >= 70
    ? 'Minor Coercions Applied'
    : score >= 50
    ? 'Review Recommended'
    : 'Manual Review Required'

  const scoreSubtitle = isFailed
    ? 'Execution halted before completion'
    : score > 90
    ? 'Zero data loss or constraint drift'
    : score >= 70
    ? 'Dialect type mappings verified'
    : 'Check matrix for table discrepancies'

  return (
    <div className="migration-report max-w-6xl mx-auto px-6 py-8 pb-24 w-full flex flex-col min-h-full relative">
      {/* Top Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/app/history')}
            className="h-8 w-8 flex items-center justify-center rounded-md bg-[#111114] border border-[#222226] text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-[#18181b] transition-colors cursor-pointer shrink-0"
            title="Back to Migration History"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="font-sans text-xl font-semibold tracking-tight text-[#f4f4f5]">
                Validation Report
              </h1>
              {isFailed ? (
                <span className="font-mono text-[11px] text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded">
                  FAILED
                </span>
              ) : (
                <span className="font-mono text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                  VERIFIED · {score}% PASS
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-xs text-[#71717a]">Job ID:</span>
              <span className="font-mono text-xs text-[#d4d4d8] select-all">{jobIdDisplay}</span>
              <button
                type="button"
                onClick={handleCopyJobId}
                className="p-1 rounded hover:bg-[#18181b] text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer relative"
                title="Copy Job ID"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied && (
                  <span className="absolute -top-7 left-1/2 -translate-x-1/2 bg-[#18181b] border border-[#27272a] text-[#f4f4f5] font-mono text-[10px] px-2 py-0.5 rounded whitespace-nowrap">
                    Copied
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Header Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => navigate(`/app/compare?jobA=${jobIdDisplay}`)}
            className="h-9 px-3 rounded-md bg-[#111114] border border-[#222226] text-xs font-medium text-[#e4e4e7] hover:bg-[#18181b] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <GitCompare className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>Compare Run</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadJSON}
            className="h-9 px-3 rounded-md bg-[#111114] border border-[#222226] text-xs font-medium text-[#e4e4e7] hover:bg-[#18181b] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>JSON Report</span>
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            className="h-9 px-4 rounded-md bg-[#ffffff] text-[#09090b] text-xs font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Report</span>
          </button>
        </div>
      </div>

      {/* Failure Banner if Migration Failed */}
      {isFailed && (
        <div className="mt-6 bg-[#0c0c0e] border border-red-500/30 rounded-lg p-5 flex items-start gap-4">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h3 className="font-sans font-semibold text-sm text-red-400">
              Migration Execution Failed
            </h3>
            <p className="font-mono text-xs text-[#d4d4d8] mt-2 bg-[#09090b] border border-[#202024] rounded-md p-3 whitespace-pre-wrap">
              {jobData?.error || 'An unexpected error halted the migration process. No tables or rows were migrated.'}
            </p>
          </div>
        </div>
      )}

      {/* Underline Tabs Bar */}
      <div className="mt-6 border-b border-[#1c1c20] flex items-center gap-6 overflow-x-auto overflow-y-hidden shrink-0">
        {[
          { id: 'all', label: 'All Overview' },
          { id: 'diff', label: 'DDL Schema Diff' },
          { id: 'matrix', label: 'Data Consistency Matrix' },
          { id: 'objects', label: `Views & Procedures (${jobData?.object_translations?.length || 0})` },
        ].map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`pb-3 text-sm whitespace-nowrap transition-colors cursor-pointer ${
                isActive
                  ? 'font-medium text-[#f4f4f5] border-b-2 border-[#f4f4f5]'
                  : 'text-[#71717a] hover:text-[#d4d4d8] border-b-2 border-transparent'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Unified Summary Container */}
      <div className="mt-6 border border-[#202024] rounded-lg bg-[#0c0c0e] overflow-hidden shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)] shrink-0">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#1c1c20]">
          {/* Left Score Cell */}
          <div className="lg:col-span-4 p-6 flex items-center gap-5">
            <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 64 64" className="w-16 h-16">
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  stroke="#1c1c20"
                  strokeWidth="4.5"
                />
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  stroke={isFailed ? '#ef4444' : score >= 80 ? '#10b981' : score >= 50 ? '#f59e0b' : '#ef4444'}
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={ringStrokeDasharray}
                  transform="rotate(-90 32 32)"
                  style={{ transition: 'stroke-dasharray 0.8s ease' }}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-mono text-sm font-semibold text-[#f4f4f5] tabular-nums">
                {score}%
              </span>
            </div>

            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#f4f4f5]">{scoreTitle}</div>
              <div className="text-xs text-[#a1a1aa] mt-0.5">{scoreSubtitle}</div>
            </div>
          </div>

          {/* Right 3-Column Metrics */}
          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#1c1c20]">
            <div className="p-6 flex flex-col justify-center">
              <span className="font-mono text-[10px] tracking-wider text-[#71717a] uppercase">
                Total Rows Verified
              </span>
              <span className="mt-1.5 font-mono text-2xl font-semibold text-[#f4f4f5] tabular-nums">
                {formatRows(totalVerifiedRows)}
              </span>
            </div>

            <div className="p-6 flex flex-col justify-center">
              <span className="font-mono text-[10px] tracking-wider text-[#71717a] uppercase">
                Tables Checked
              </span>
              <div className="mt-1.5 flex items-baseline">
                <span className="font-mono text-2xl font-semibold text-[#f4f4f5] tabular-nums">
                  {isFailed ? '0 / 0' : `${matchedTablesCount} / ${totalTablesCount}`}
                </span>
                <span
                  className={`text-xs font-mono ml-1.5 ${
                    isFailed
                      ? 'text-red-400'
                      : matchedTablesCount === totalTablesCount && totalTablesCount > 0
                      ? 'text-emerald-400'
                      : 'text-[#71717a]'
                  }`}
                >
                  Matched
                </span>
              </div>
            </div>

            <div className="p-6 flex flex-col justify-center">
              <span className="font-mono text-[10px] tracking-wider text-[#71717a] uppercase">
                Checksum Mismatch
              </span>
              <div className="mt-1.5 flex items-baseline">
                <span
                  className={`font-mono text-2xl font-semibold tabular-nums ${
                    isFailed || checksumErrors > 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {isFailed ? 0 : checksumErrors}
                </span>
                <span className="text-xs font-mono text-[#71717a] ml-1.5">Errors</span>
              </div>
            </div>
          </div>
        </div>

        {/* Integrated Bottom Status Strip */}
        <div className="px-6 py-3 border-t border-[#1c1c20] bg-[#09090b]/60 flex flex-wrap items-center gap-6 font-mono text-xs">
          <span className="text-emerald-400">✓ {passedCount} tables passed</span>
          <span className="text-[#71717a]">{warnCount} warnings</span>
          <span className={failedCount > 0 ? 'text-red-400' : 'text-[#71717a]'}>
            {failedCount} failed
          </span>
        </div>
      </div>

      {/* Schema Integrity Section */}
      {(activeTab === 'all' || activeTab === 'matrix') && (
        <div className="mt-6 border border-[#202024] rounded-lg bg-[#0c0c0e] overflow-hidden shrink-0">
          <div className="px-5 py-4 border-b border-[#1c1c20] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${isFailed ? 'text-red-400' : 'text-emerald-400'}`}
              />
              <h3 className="text-sm font-semibold text-[#f4f4f5]">
                Schema Integrity: {schemaIntegrity}%
              </h3>
              <span className="text-xs font-mono text-[#71717a]">
                {passedConstraints}/{totalConstraints} constraints verified · {formatRows(totalVerifiedRows)} rows validated
              </span>
            </div>

            {isFailed ? (
              <span className="font-mono text-[10px] text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded">
                FAILED
              </span>
            ) : (
              <span className="font-mono text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                {schemaIntegrity === 100 ? 'ALL PASSED' : `${schemaIntegrity}% PASSED`}
              </span>
            )}
          </div>

          <ConstraintChecks data={constraintData} />
        </div>
      )}

      {/* Main Content Area */}
      {activeTab === 'all' && (
        <div className="mt-6 flex flex-col gap-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <SqlDiffViewer
              sourceSql={sourceSql}
              targetSql={targetSql}
              sourceDialect={(jobData?.source_type || 'Source').toUpperCase()}
              targetDialect={(jobData?.target_type || 'Target').toUpperCase()}
            />
            <ValidationMatrix data={matrixData} />
          </div>

          {jobData?.object_translations?.length > 0 && (
            <ObjectTranslationsViewer objectTranslations={jobData.object_translations} />
          )}

          {/* Backups & Restore Points Section */}
          <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1c1c20] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Archive className="w-4 h-4 text-[#a1a1aa] shrink-0" />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-[#f4f4f5]">
                      Database Snapshots & Backups
                    </h3>
                    {jobBackups.length > 0 && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#18181b] text-[#a1a1aa] border border-[#27272a]">
                        {jobBackups.length} recorded
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#71717a] mt-0.5">
                    Pre-migration safety snapshots and post-migration state recovery points
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => navigate('/app/backups')}
                className="text-xs font-mono text-[#a1a1aa] hover:text-[#f4f4f5] transition-colors inline-flex items-center gap-1 self-start sm:self-auto cursor-pointer"
              >
                <span>View all backups</span>
                <span>→</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#1c1c20]">
              {/* Pre-migration Snapshot */}
              <div className="p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#a1a1aa] bg-[#18181b] px-2 py-0.5 rounded border border-[#27272a]">
                      Pre-Migration Backup (Source)
                    </span>
                    {preMigrationBackup?.checksum && (
                      <span className="text-[10px] font-mono text-emerald-400 inline-flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified
                      </span>
                    )}
                  </div>

                  {preMigrationBackup ? (
                    <div className="space-y-1.5 text-xs">
                      <div className="text-[#f4f4f5] font-medium flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5 text-[#71717a]" />
                        <span className="font-mono">{preMigrationBackup.db_name}</span>
                        <span className="text-[#71717a] text-[11px] font-mono">
                          ({preMigrationBackup.db_host})
                        </span>
                      </div>
                      <div className="text-[#71717a] text-[11px] font-mono flex items-center gap-4 pt-1">
                        <span>
                          Size: <strong className="text-[#e4e4e7] font-medium">{formatBytes(preMigrationBackup.backup_size_bytes)}</strong>
                        </span>
                        <span>
                          Rows: <strong className="text-[#e4e4e7] font-medium">{formatRows(preMigrationBackup.rows_count || 0)}</strong>
                        </span>
                        <span>
                          Tables: <strong className="text-[#e4e4e7] font-medium">{preMigrationBackup.tables_count ?? 'N/A'}</strong>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="py-2 text-xs text-[#71717a] font-mono">
                      No pre-migration snapshot was created for this migration run.
                    </div>
                  )}
                </div>

                {preMigrationBackup && preMigrationBackup.status === 'completed' && (
                  <div className="pt-3 border-t border-[#1c1c20] flex items-center justify-between gap-3">
                    <span className="text-[11px] font-mono text-[#71717a] truncate max-w-[160px]">
                      ID: {preMigrationBackup.id.slice(0, 8)}...
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowRestoreModal(true)}
                      className="h-8 px-3 rounded-md bg-[#111114] hover:bg-[#18181b] border border-[#222226] text-emerald-400 text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore to pre-migration state</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Post-migration Snapshot */}
              <div className="p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#a1a1aa] bg-[#18181b] px-2 py-0.5 rounded border border-[#27272a]">
                      Post-Migration Snapshot (Target)
                    </span>
                    {postMigrationBackup?.checksum && (
                      <span className="text-[10px] font-mono text-emerald-400 inline-flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified
                      </span>
                    )}
                  </div>

                  {postMigrationBackup ? (
                    <div className="space-y-1.5 text-xs">
                      <div className="text-[#f4f4f5] font-medium flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5 text-[#71717a]" />
                        <span className="font-mono">{postMigrationBackup.db_name}</span>
                        <span className="text-[#71717a] text-[11px] font-mono">
                          ({postMigrationBackup.db_host})
                        </span>
                      </div>
                      <div className="text-[#71717a] text-[11px] font-mono flex items-center gap-4 pt-1">
                        <span>
                          Size: <strong className="text-[#e4e4e7] font-medium">{formatBytes(postMigrationBackup.backup_size_bytes)}</strong>
                        </span>
                        <span>
                          Rows: <strong className="text-[#e4e4e7] font-medium">{formatRows(postMigrationBackup.rows_count || 0)}</strong>
                        </span>
                        <span>
                          Tables: <strong className="text-[#e4e4e7] font-medium">{postMigrationBackup.tables_count ?? 'N/A'}</strong>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="py-2 text-xs text-[#71717a] font-mono">
                      No post-migration snapshot was created for this migration run.
                    </div>
                  )}
                </div>

                {postMigrationBackup && postMigrationBackup.status === 'completed' && (
                  <div className="pt-3 border-t border-[#1c1c20] flex items-center justify-between gap-3">
                    <span className="text-[11px] font-mono text-[#71717a] truncate max-w-[160px]">
                      ID: {postMigrationBackup.id.slice(0, 8)}...
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate('/app/backups')}
                      className="h-8 px-3 rounded-md bg-[#111114] hover:bg-[#18181b] border border-[#222226] text-[#a1a1aa] hover:text-[#f4f4f5] text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Manage in Backups</span>
                      <span>→</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'diff' && (
        <div className="mt-6 w-full">
          <SqlDiffViewer
            sourceSql={sourceSql}
            targetSql={targetSql}
            sourceDialect={(jobData?.source_type || 'Source').toUpperCase()}
            targetDialect={(jobData?.target_type || 'Target').toUpperCase()}
          />
        </div>
      )}

      {activeTab === 'matrix' && (
        <div className="mt-6 w-full">
          <ValidationMatrix data={matrixData} />
        </div>
      )}

      {activeTab === 'objects' && (
        <div className="mt-6 w-full">
          <ObjectTranslationsViewer objectTranslations={jobData?.object_translations || []} />
        </div>
      )}

      {/* Restore Confirmation Modal */}
      {showRestoreModal && preMigrationBackup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#0c0c0e] border border-[#27272a] rounded-lg shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[#1c1c20] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#f4f4f5]">Restore Source Database</h3>
                  <p className="text-xs text-[#71717a]">Rollback source state to pre-migration snapshot</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRestoreModal(false)}
                className="w-8 h-8 rounded-md hover:bg-[#18181b] flex items-center justify-center text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleTriggerRestore} className="p-5 space-y-4">
              <div className="bg-[#09090b] border border-[#202024] rounded-md p-3.5 space-y-1 text-xs">
                <span className="text-[10px] font-mono uppercase text-[#71717a] block">
                  Target Restore Point
                </span>
                <div className="font-mono text-[#f4f4f5] font-medium">
                  {preMigrationBackup.db_name} ({preMigrationBackup.db_type.toUpperCase()} @ {preMigrationBackup.db_host})
                </div>
                <div className="text-[11px] font-mono text-[#71717a]">
                  Size: {formatBytes(preMigrationBackup.backup_size_bytes)} · Rows: {formatRows(preMigrationBackup.rows_count || 0)}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#a1a1aa] mb-1.5">
                  Database Password for <strong className="text-[#f4f4f5] font-mono">{preMigrationBackup.db_username}</strong>
                </label>
                <input
                  type="password"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder="Enter password..."
                  className="w-full h-9 px-3 rounded-md bg-[#0f0f12] border border-[#202024] text-[#f4f4f5] text-xs font-mono focus:outline-none focus:border-[#52525b]"
                  required
                  autoFocus
                />
              </div>

              <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-md space-y-2">
                <label className="flex items-start gap-2 text-xs text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dropExisting}
                    onChange={(e) => setDropExisting(e.target.checked)}
                    className="mt-0.5 rounded border-amber-500/40 accent-amber-500"
                  />
                  <span>Drop existing tables before restore (clean rollback)</span>
                </label>
                <p className="text-[11px] text-amber-400/80 leading-relaxed">
                  Warning: Dropping tables will remove all existing tables in the source database and restore from the snapshot cleanly.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRestoreModal(false)}
                  className="h-9 px-4 rounded-md bg-[#111114] border border-[#222226] text-[#a1a1aa] hover:text-[#f4f4f5] text-xs font-medium transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingRestore}
                  className="h-9 px-4 rounded-md bg-[#ffffff] hover:bg-[#e4e4e7] text-[#09090b] text-xs font-medium transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {submittingRestore ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Starting restore...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Confirm & Restore</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
