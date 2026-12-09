import { memo } from 'react'
import { Handle, Position } from '@xyflow/react'
import { Key, Link as LinkIcon } from 'lucide-react'

const TableNode = memo(({ data, selected }) => {
  const { tableName, dialect, columns = [] } = data

  return (
    <div
      className={`bg-[#0f0f12] border rounded-lg min-w-[230px] shadow-lg overflow-hidden transition-colors ${
        selected
          ? 'border-[#52525b]'
          : 'border-[#242429] hover:border-[#32323a]'
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2 !h-2 !bg-[#52525b] !border-none opacity-0"
      />

      {/* Node Header */}
      <div className="bg-[#141418] border-b border-[#202024] px-3 py-2 flex items-center justify-between gap-3">
        <span className="font-mono text-xs font-medium text-[#f4f4f5] truncate max-w-[140px]">
          {tableName}
        </span>
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1c1c21] text-[#a1a1aa] border border-[#2a2a30] uppercase shrink-0">
          {dialect || 'SQL'}
        </span>
      </div>

      {/* Column List */}
      <div className="p-2.5 space-y-1 bg-[#0f0f12]">
        {columns.map((col, i) => (
          <div
            key={i}
            className="flex items-center justify-between gap-4 py-1 px-1.5 rounded hover:bg-[#141418] transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              {col.isPrimary ? (
                <Key className="w-3 h-3 text-amber-400/80 shrink-0" title="Primary Key" />
              ) : col.isForeign ? (
                <LinkIcon className="w-3 h-3 text-[#71717a] shrink-0" title="Foreign Key" />
              ) : (
                <span className="w-3 h-3 inline-block shrink-0" />
              )}
              <span className={`font-mono text-[11px] truncate ${col.isPrimary ? 'font-medium text-[#f4f4f5]' : 'text-[#d4d4d8]'}`}>
                {col.name}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[#71717a] shrink-0">
              {col.type}
            </span>
          </div>
        ))}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2 !h-2 !bg-[#52525b] !border-none opacity-0"
      />
    </div>
  )
})

TableNode.displayName = 'TableNode'
export default TableNode
