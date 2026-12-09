import { memo, useEffect, useState, useRef, useMemo, useCallback } from 'react'
import { Terminal, Maximize2, Minimize2, Pause, Play, Copy, Check, ArrowDown } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useMigrationStore } from '../../store/useMigrationStore'

const getTagStyle = (level) => {
  switch (level) {
    case 'SUCCESS':
      return 'bg-emerald-500/10 text-emerald-400'
    case 'INFO':
      return 'bg-[#18181b] text-[#a1a1aa]'
    case 'WARN':
      return 'bg-amber-500/10 text-amber-400'
    case 'ERROR':
      return 'bg-red-500/10 text-red-400'
    default:
      return 'bg-[#18181b] text-[#71717a]'
  }
}

const LogLine = memo(function LogLine({ log }) {
  const parsedMsg = useMemo(() => {
    if (!log.msg) return ''
    return log.msg.split(/(['"].+?['"])/g).map((part, i) =>
      /^['"].+?['"]$/.test(part) ? <span key={i} className="text-[#f4f4f5] font-mono">{part}</span> : part
    )
  }, [log.msg])

  return (
    <div className="flex items-baseline gap-2.5 hover:bg-[#141417]/60 px-2 py-0.5 rounded transition-colors min-h-[24px] leading-6">
      <span className="text-[#52525b] font-mono text-[11px] shrink-0 tabular-nums">{log.timestamp}</span>
      <span
        className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-medium tracking-wider uppercase shrink-0 leading-none ${getTagStyle(
          log.level
        )}`}
      >
        {log.level}
      </span>
      <span className="text-[#d4d4d8] text-xs break-all font-mono leading-6">
        {parsedMsg}
      </span>
    </div>
  )
})

function StreamingTerminal({ throughputMBs = 467, cpuUsage = 100 }) {
  const logs = useMigrationStore((state) => state.logs)

  const [isPaused, setIsPaused] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)
  const [isReceiving, setIsReceiving] = useState(false)
  const [isUserScrolledUp, setIsUserScrolledUp] = useState(false)
  const [copiedLogs, setCopiedLogs] = useState(false)

  const containerRef = useRef(null)
  const receivingTimerRef = useRef(null)

  const rowVirtualizer = useVirtualizer({
    count: logs.length,
    getScrollElement: () => containerRef.current,
    estimateSize: () => 28,
    overscan: 10,
  })

  useEffect(() => {
    if (logs.length > 0) {
      setIsReceiving(true)
      if (receivingTimerRef.current) clearTimeout(receivingTimerRef.current)
      receivingTimerRef.current = setTimeout(() => {
        setIsReceiving(false)
      }, 3000)
    }
    return () => {
      if (receivingTimerRef.current) clearTimeout(receivingTimerRef.current)
    }
  }, [logs.length])

  useEffect(() => {
    if (!isPaused && !isUserScrolledUp && logs.length > 0) {
      rowVirtualizer.scrollToIndex(logs.length - 1, { align: 'end' })
    }
  }, [logs.length, isPaused, isUserScrolledUp, rowVirtualizer])

  const handleScroll = useCallback(() => {
    if (!containerRef.current) return
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 40
    setIsUserScrolledUp(!isAtBottom)
  }, [])

  const scrollToBottom = useCallback(() => {
    if (logs.length > 0) {
      rowVirtualizer.scrollToIndex(logs.length - 1, { align: 'end' })
    }
    setIsUserScrolledUp(false)
  }, [logs.length, rowVirtualizer])

  const handleCopyLogs = useCallback(() => {
    if (!logs.length) return
    const text = logs.map((l) => `[${l.timestamp}] [${l.level}] ${l.msg}`).join('\n')
    navigator.clipboard.writeText(text)
    setCopiedLogs(true)
    setTimeout(() => setCopiedLogs(false), 1500)
  }, [logs])

  return (
    <div
      className={`border border-[#202024] rounded-lg bg-[#09090b] flex flex-col overflow-hidden transition-all duration-200 ${
        isExpanded ? 'fixed inset-4 z-50 shadow-2xl' : 'h-[420px] xl:h-[820px] relative'
      }`}
    >
      {/* Header */}
      <div className="h-10 px-4 border-b border-[#1c1c20] bg-[#0c0c0e] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-[#71717a] shrink-0" />
          <div className="flex items-center gap-2">
            {isReceiving && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
            )}
            <h3 className="font-mono text-[11px] font-medium tracking-wider uppercase text-[#d4d4d8] whitespace-nowrap">
              Live Output Console
            </h3>
          </div>

          <span className="hidden sm:inline font-mono text-[11px] text-[#71717a] tabular-nums truncate">
            {logs.length} events · {throughputMBs} MB/s · {cpuUsage}% CPU
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setIsPaused((prev) => !prev)}
            className="p-1.5 rounded hover:bg-[#18181b] text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
            title={isPaused ? 'Resume Auto-Scroll' : 'Pause Auto-Scroll'}
          >
            {isPaused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleCopyLogs}
            className="p-1.5 rounded hover:bg-[#18181b] text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
            title="Copy Console Logs"
          >
            {copiedLogs ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="p-1.5 rounded hover:bg-[#18181b] text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
            title={isExpanded ? 'Exit Fullscreen' : 'Expand Console'}
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Virtualized Terminal Body */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-6 bg-[#09090b] custom-scrollbar relative"
      >
        {logs.length === 0 ? (
          <div className="text-[#52525b] text-xs py-6 text-center font-mono">
            Waiting for live WebSocket messages...
          </div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const log = logs[virtualRow.index]
              if (!log) return null
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <LogLine log={log} />
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Scroll to bottom button */}
      {isUserScrolledUp && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 right-5 bg-[#141417] hover:bg-[#1c1c21] text-[#f4f4f5] font-mono text-xs px-3 py-1.5 rounded-md border border-[#27272a] shadow-lg flex items-center gap-1.5 z-20 cursor-pointer transition-colors"
        >
          <ArrowDown className="w-3.5 h-3.5 text-[#a1a1aa]" />
          <span>Scroll to bottom</span>
        </button>
      )}
    </div>
  )
}

export default memo(StreamingTerminal)
