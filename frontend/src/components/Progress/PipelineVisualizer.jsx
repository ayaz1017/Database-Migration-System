import { Fragment, memo, useState, useEffect } from 'react'
import { Check, Loader2, AlertCircle, X } from 'lucide-react'
import { useMigrationStore } from '../../store/useMigrationStore'

const DEFAULT_STAGES = [
  { id: 'connect', label: 'Connect Source', status: 'pending' },
  { id: 'discovery', label: 'Extract Schema', status: 'pending' },
  { id: 'schema', label: 'Transform DDL', status: 'pending' },
  { id: 'data', label: 'Migrate Data', status: 'pending' },
  { id: 'validation', label: 'Data Verification', status: 'pending' },
  { id: 'objects', label: 'Migrate Objects', status: 'pending' },
]

function PipelineVisualizer({ stages }) {
  const storeStages = useMigrationStore((state) => state.pipelineStages)
  const pipelineStages = stages || storeStages || DEFAULT_STAGES
  const [isTimedOut, setIsTimedOut] = useState(false)

  const hasActivity = pipelineStages.some((s) => s.status !== 'pending')

  useEffect(() => {
    if (hasActivity) return

    const timer = setTimeout(() => {
      setIsTimedOut(true)
    }, 90000)

    return () => clearTimeout(timer)
  }, [hasActivity])

  const showTimeout = isTimedOut && !hasActivity

  return (
    <div className="flex flex-col w-full space-y-3">
      {showTimeout && (
        <div className="w-full bg-red-500/10 border border-red-500/20 text-red-400 px-4 py-2.5 rounded-lg flex items-center justify-center font-mono text-xs">
          <AlertCircle className="w-3.5 h-3.5 mr-2 shrink-0 text-red-400" />
          <span>No response from pipeline after 90 seconds — check backend logs or database connectivity.</span>
        </div>
      )}

      <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] px-5 py-4 w-full flex items-start justify-between overflow-x-auto custom-scrollbar">
        {pipelineStages.map((stage, idx) => {
          const isLast = idx === pipelineStages.length - 1
          const isRunning = stage.status === 'running' || stage.status === 'in_progress'
          const isCompleted = stage.status === 'completed' || stage.status === 'done'
          const isFailed = stage.status === 'failed'

          const circleClass = isCompleted
            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
            : isRunning
            ? 'bg-[#18181b] border-[#f4f4f5] text-[#f4f4f5]'
            : isFailed
            ? 'bg-red-500/15 border-red-500/40 text-red-400'
            : 'bg-[#111114] border-[#222226] text-[#52525b]'

          const statusText = isCompleted
            ? 'Done'
            : isRunning
            ? 'Running'
            : isFailed
            ? 'Failed'
            : 'Pending'

          return (
            <Fragment key={stage.id}>
              <div className="flex flex-col items-center shrink-0 min-w-[96px]">
                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors duration-200 ${circleClass}`}
                >
                  {isCompleted && <Check className="w-3 h-3 stroke-[2.5]" />}
                  {isRunning && <Loader2 className="w-3 h-3 animate-spin" />}
                  {isFailed && <X className="w-3 h-3 stroke-[2.5]" />}
                  {!isCompleted && !isRunning && !isFailed && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#3f3f46]" />
                  )}
                </div>

                <span
                  className={`mt-2 text-xs font-medium text-center leading-tight whitespace-nowrap ${
                    isFailed ? 'text-red-400' : isCompleted || isRunning ? 'text-[#e4e4e7]' : 'text-[#a1a1aa]'
                  }`}
                >
                  {stage.label}
                </span>

                <span
                  className={`mt-0.5 font-mono text-[10px] ${
                    isCompleted
                      ? 'text-emerald-400/80'
                      : isFailed
                      ? 'text-red-400/80'
                      : isRunning
                      ? 'text-[#d4d4d8]'
                      : 'text-[#71717a]'
                  }`}
                >
                  {statusText}
                </span>
              </div>

              {!isLast && (
                <div className="flex-1 h-5 flex items-center px-2 min-w-[20px]">
                  <div
                    className={`w-full h-px transition-colors duration-300 ${
                      isCompleted
                        ? 'bg-emerald-500/50'
                        : isFailed
                        ? 'bg-red-500/40'
                        : 'bg-[#27272a]'
                    }`}
                  />
                </div>
              )}
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}

export default memo(PipelineVisualizer)
