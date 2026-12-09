import { memo, useMemo } from 'react'
import { CheckCircle2, Loader2, AlertCircle, Clock, MinusCircle } from 'lucide-react'
import { useMigrationStore } from '../../store/useMigrationStore'

const formatNumber = (num) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', compactDisplay: 'short' }).format(Math.floor(num || 0))

const getStatusIcon = (status) => {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
    case 'running':
      return <Loader2 className="w-3.5 h-3.5 text-[#f4f4f5] animate-spin shrink-0" />
    case 'failed':
      return <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
    case 'skipped':
      return <MinusCircle className="w-3.5 h-3.5 text-[#71717a] shrink-0" />
    case 'pending':
    default:
      return <Clock className="w-3.5 h-3.5 text-[#52525b] shrink-0" />
  }
}

const getStatusBadge = (status) => {
  switch (status) {
    case 'completed':
      return <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-1.5 py-0.5 rounded text-[10px] font-mono uppercase">Done</span>
    case 'running':
      return <span className="bg-[#18181b] text-[#f4f4f5] border border-[#27272a] px-1.5 py-0.5 rounded text-[10px] font-mono uppercase">Running</span>
    case 'failed':
      return <span className="bg-red-500/10 text-red-400 border border-red-500/20 px-1.5 py-0.5 rounded text-[10px] font-mono uppercase">Failed</span>
    case 'skipped':
      return <span className="bg-[#18181b] text-[#71717a] border border-[#222226] px-1.5 py-0.5 rounded text-[10px] font-mono uppercase">Skipped</span>
    case 'pending':
    default:
      return <span className="bg-[#111114] text-[#71717a] border border-[#222226] px-1.5 py-0.5 rounded text-[10px] font-mono uppercase">Pending</span>
  }
}

const getTypeBadge = (objectType) => {
  if (!objectType || objectType === 'table') return null
  const labelMap = {
    view: 'VIEW',
    procedure: 'PROC',
    trigger: 'TRIG',
  }
  const label = labelMap[objectType] || objectType.toUpperCase()
  return (
    <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#18181b] text-[#a1a1aa] border border-[#27272a]">
      {label}
    </span>
  )
}

const getBarColor = (status) => {
  switch (status) {
    case 'completed':
      return 'bg-emerald-500'
    case 'running':
      return 'bg-emerald-500/80'
    case 'failed':
      return 'bg-red-500'
    case 'skipped':
    case 'pending':
    default:
      return 'bg-[#3f3f46]'
  }
}

const TableProgressRow = memo(function TableProgressRow({ table }) {
  const percent = useMemo(() => {
    if (table.status === 'completed' && table.rows_total > 0) return 100
    return table.rows_total > 0 ? Math.min(100, (table.rows_done / table.rows_total) * 100) : 0
  }, [table.rows_done, table.rows_total, table.status])

  return (
    <div className="bg-[#09090b] border border-[#1c1c20] hover:border-[#27272a] p-3 rounded-md transition-colors">
      <div className="flex justify-between items-center gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          {getStatusIcon(table.status)}
          <div className="flex items-center min-w-0">
            <span className="font-mono font-medium text-[#f4f4f5] text-xs truncate">{table.name}</span>
            {getTypeBadge(table.object_type)}
          </div>
          {getStatusBadge(table.status)}
        </div>
        <div className="font-mono text-[11px] text-[#a1a1aa] tabular-nums text-right shrink-0">
          {table.rows_total > 0 ? (
            <>
              {formatNumber(table.rows_done)} / {formatNumber(table.rows_total)}
              <span className="ml-1.5 text-[#71717a]">({percent.toFixed(0)}%)</span>
            </>
          ) : (
            <span className="text-[#71717a] text-[10px] font-mono uppercase">
              {table.status === 'completed' ? 'Done' : 'Queued'}
            </span>
          )}
        </div>
      </div>

      <div className="w-full h-1 bg-[#18181b] rounded-full overflow-hidden">
        <div
          style={{ width: `${percent}%`, transition: 'width 0.3s ease-out' }}
          className={`h-full rounded-full ${getBarColor(table.status)}`}
        />
      </div>
    </div>
  )
})

function TableProgressGrid({ tables }) {
  const storeTablesDict = useMigrationStore((state) => state.tables)

  const tableList = useMemo(() => {
    if (tables && Array.isArray(tables)) return tables
    return Object.values(storeTablesDict)
  }, [tables, storeTablesDict])

  const sortedTables = useMemo(() => {
    const statusOrder = { running: 0, pending: 1, skipped: 2, completed: 3, failed: 4 }
    return [...tableList].sort((a, b) => (statusOrder[a.status] ?? 4) - (statusOrder[b.status] ?? 4))
  }, [tableList])

  return (
    <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] flex flex-col h-[380px] overflow-hidden">
      <div className="h-10 px-4 border-b border-[#1c1c20] flex items-center justify-between shrink-0">
        <h3 className="font-mono text-[11px] font-medium text-[#d4d4d8] uppercase tracking-wider">
          Table Worker Progress
        </h3>
        <span className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider">
          {sortedTables.length} {sortedTables.length === 1 ? 'object' : 'objects'}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
        {sortedTables.length === 0 ? (
          <div className="text-[#52525b] font-mono text-xs text-center py-8">
            Waiting for table discovery...
          </div>
        ) : (
          sortedTables.map((table) => (
            <TableProgressRow key={table.name} table={table} />
          ))
        )}
      </div>
    </div>
  )
}

export default memo(TableProgressGrid)
