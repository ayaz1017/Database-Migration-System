import { useEffect, useState, useMemo, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Copy, Check } from 'lucide-react'
import StreamingTerminal from '../components/Progress/StreamingTerminal'
import PipelineVisualizer from '../components/Progress/PipelineVisualizer'
import TableProgressGrid from '../components/Progress/TableProgressGrid'
import ResourceMonitor from '../components/Progress/ResourceMonitor'
import useMigrationSocket from '../hooks/useMigrationSocket'
import { useMigrationStore } from '../store/useMigrationStore'

const formatNumber = (num) => new Intl.NumberFormat('en-US').format(Math.floor(num || 0))

export default function MigrationProgress() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)

  const jobIdDisplay = id || 'mig_1785226553330'

  // Initialize WebSocket streaming connection (streams directly to Zustand)
  useMigrationSocket(id)

  // Subscribe to granular state slices
  const migrationStatus = useMigrationStore((state) => state.migrationStatus)
  const pipelineStages = useMigrationStore((state) => state.pipelineStages)
  const overallProgress = useMigrationStore((state) => state.overallProgress)
  const totalRows = useMigrationStore((state) => state.totalRows)
  const completedRows = useMigrationStore((state) => state.completedRows)
  const rowsPerSec = useMigrationStore((state) => state.rowsPerSec)
  const durationSeconds = useMigrationStore((state) => state.durationSeconds)
  const startedAt = useMigrationStore((state) => state.startedAt)
  const completedAt = useMigrationStore((state) => state.completedAt)

  const allStagesDone = useMemo(
    () =>
      pipelineStages.length > 0 &&
      pipelineStages.every((s) => s.status === 'completed' || s.status === 'done'),
    [pipelineStages]
  )

  const isFailed = migrationStatus === 'failed'
  const isCompleted = migrationStatus === 'completed' || (allStagesDone && !isFailed)
  const isRunning = !isCompleted && !isFailed && (migrationStatus === 'running' || migrationStatus === 'connecting')

  const displayedProgress = isCompleted ? 100 : overallProgress

  // Keydown listener for Esc key navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        navigate('/app')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [navigate])

  // Copy Job ID to clipboard
  const handleCopyJobId = useCallback(() => {
    navigator.clipboard.writeText(jobIdDisplay)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }, [jobIdDisplay])

  // Timing label: Elapsed when completed, ETA while running
  const timingLabel = useMemo(() => {
    if (isCompleted) {
      if (typeof durationSeconds === 'number') {
        return `Elapsed: ${durationSeconds.toFixed(1)}s`
      }
      if (startedAt && completedAt && completedAt >= startedAt) {
        return `Elapsed: ${((completedAt - startedAt) / 1000).toFixed(1)}s`
      }
      return 'Completed'
    }
    if (isFailed) {
      if (typeof durationSeconds === 'number') {
        return `Elapsed: ${durationSeconds.toFixed(1)}s`
      }
      return 'Failed'
    }
    if (completedRows >= totalRows && totalRows > 0) return 'ETA: 0s'
    if (rowsPerSec <= 0 || totalRows === 0) return 'ETA: --'
    const remainingRows = totalRows - completedRows
    if (remainingRows <= 0) return 'ETA: 0s'
    const sec = Math.ceil(remainingRows / rowsPerSec)
    if (sec < 60) return `ETA: ~${sec}s remaining`
    const mins = Math.floor(sec / 60)
    const remSec = sec % 60
    return `ETA: ~${mins}m ${remSec}s remaining`
  }, [isCompleted, isFailed, durationSeconds, startedAt, completedAt, completedRows, totalRows, rowsPerSec])

  const formattedCompletedRows = useMemo(() => formatNumber(completedRows), [completedRows])
  const formattedTotalRows = useMemo(() => formatNumber(totalRows), [totalRows])
  const formattedRowsPerSec = useMemo(() => formatNumber(rowsPerSec), [rowsPerSec])

  return (
    <div className="p-6 max-w-[1600px] mx-auto w-full flex flex-col gap-5 min-h-full relative pb-24">
      {/* Top Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => navigate('/app')}
            className="h-8 w-8 flex items-center justify-center rounded-md bg-[#111114] border border-[#222226] hover:bg-[#18181b] hover:border-[#2e2e34] text-[#a1a1aa] hover:text-[#f4f4f5] transition-colors cursor-pointer shrink-0"
            title="Back to Dashboard (Esc)"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-[#71717a]">Job ID:</span>
            <span className="font-mono text-sm text-[#f4f4f5] select-all">{jobIdDisplay}</span>
            <button
              type="button"
              onClick={handleCopyJobId}
              className="p-1.5 hover:bg-[#18181b] rounded transition-colors text-[#71717a] hover:text-[#f4f4f5] relative cursor-pointer"
              title="Copy Job ID"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied && (
                <span className="absolute -top-7 left-1/2 -translate-x-1/2 bg-[#18181b] border border-[#27272a] text-[#f4f4f5] font-mono text-[10px] px-2 py-0.5 rounded whitespace-nowrap">
                  Copied
                </span>
              )}
            </button>

            {isCompleted && (
              <span className="font-mono text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                COMPLETED
              </span>
            )}
            {isRunning && (
              <span className="font-mono text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                RUNNING
              </span>
            )}
            {isFailed && (
              <span className="font-mono text-[11px] text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                FAILED
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
          {isCompleted ? (
            <button
              type="button"
              onClick={() => navigate(`/app/report/${jobIdDisplay}`)}
              className="h-9 px-4 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all inline-flex items-center justify-center cursor-pointer"
            >
              View Validation Report
            </button>
          ) : isFailed ? (
            <button
              type="button"
              onClick={() => navigate('/app')}
              className="h-9 px-4 rounded-md bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-sm font-medium transition-colors inline-flex items-center justify-center cursor-pointer"
            >
              Back to Dashboard
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/app')}
              className="h-9 px-4 rounded-md bg-[#111114] hover:bg-[#18181b] text-red-400 border border-[#222226] hover:border-red-500/30 text-sm font-medium transition-colors inline-flex items-center justify-center cursor-pointer"
            >
              Abort Job
            </button>
          )}
          <span className="text-[11px] font-mono text-[#52525b]">Press Esc to go back</span>
        </div>
      </div>

      {/* Overall Progress Bar */}
      <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] p-4 shrink-0">
        <div className="flex flex-wrap justify-between items-center gap-3 mb-3">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#71717a]">
            Overall Progress
          </span>
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-[#a1a1aa] tabular-nums">
            <span>
              {formattedCompletedRows} / {formattedTotalRows} rows
            </span>
            <span className="text-[#3f3f46]">·</span>
            <span>{formattedRowsPerSec} rows/sec</span>
            <span className="text-[#3f3f46]">·</span>
            <span>{timingLabel}</span>
            <span className="text-[#3f3f46]">·</span>
            <span className="text-[#f4f4f5] font-semibold">{displayedProgress}%</span>
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[#18181b] overflow-hidden">
          <div
            style={{
              width: `${displayedProgress}%`,
              transition: 'width 0.4s ease-out',
            }}
            className={`h-full rounded-full ${
              isFailed ? 'bg-red-500' : 'bg-emerald-500'
            }`}
          />
        </div>
      </div>

      {/* 6-Stage Pipeline Stepper */}
      <div className="shrink-0">
        <PipelineVisualizer />
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Live Output Console (Left Pane) */}
        <div className="xl:col-span-2 flex flex-col">
          <StreamingTerminal />
        </div>

        {/* Resource Telemetry & Table Worker Progress (Right Pane) */}
        <div className="xl:col-span-1 flex flex-col gap-5">
          <ResourceMonitor />
          <TableProgressGrid />
        </div>
      </div>
    </div>
  )
}
