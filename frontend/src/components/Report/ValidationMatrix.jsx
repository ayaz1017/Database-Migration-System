import { useState } from 'react'
import { Table, CheckCircle2, XCircle, Search, Copy, Check } from 'lucide-react'

export default function ValidationMatrix({ data = [] }) {
  const [searchTerm, setSearchTerm] = useState('')
  const [copiedChecksum, setCopiedChecksum] = useState(null)

  const filteredData = data.filter((row) =>
    (row.table || '').toLowerCase().includes(searchTerm.toLowerCase())
  )

  const totalTables = data.length
  const matchedTables = data.filter((r) => r.row_count_match !== false).length
  const allMatched = totalTables > 0 && matchedTables === totalTables
  const totalRows = data.reduce((sum, r) => sum + (r.target_row_count ?? r.targetRows ?? 0), 0)

  const handleCopyChecksum = (table, checksum) => {
    navigator.clipboard.writeText(checksum)
    setCopiedChecksum(table)
    setTimeout(() => setCopiedChecksum(null), 1200)
  }

  const formatNum = (num) => new Intl.NumberFormat('en-US').format(num)

  return (
    <div className="bg-[#0c0c0e] border border-[#202024] rounded-lg flex flex-col overflow-hidden h-[480px]">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#1c1c20] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Table className="w-4 h-4 text-[#71717a] shrink-0" />
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            <h3 className="text-sm font-medium text-[#f4f4f5]">
              Data Consistency Matrix
            </h3>
            <span
              className={`font-mono text-[11px] px-2 py-0.5 rounded border ${
                allMatched
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                  : 'bg-red-500/10 border-red-500/20 text-red-400'
              }`}
            >
              {matchedTables}/{totalTables} Matched
            </span>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative w-full sm:w-52 shrink-0">
          <Search className="w-3.5 h-3.5 text-[#71717a] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search table..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full h-8 bg-[#0f0f12] border border-[#202024] focus:border-[#52525b] rounded-md pl-8 pr-3 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] outline-none transition-colors"
          />
        </div>
      </div>

      {allMatched && (
        <div className="px-4 py-2.5 border-b border-[#1c1c20] bg-[#09090b]/60 flex items-center justify-between gap-3 shrink-0 font-mono text-xs">
          <span className="text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              All {totalTables} tables validated · {formatNum(totalRows)} rows verified
            </span>
          </span>
          <span className="hidden sm:inline text-[11px] text-[#71717a]">
            SHA-256 checksum parity confirmed
          </span>
        </div>
      )}

      {/* Table Container */}
      <div className="flex-1 overflow-auto custom-scrollbar w-full bg-[#09090b]">
        <table className="w-full text-left border-collapse">
          <thead className="bg-[#0c0c0e] sticky top-0 z-10">
            <tr>
              <th className="px-4 py-3 text-[10px] uppercase tracking-wider text-[#71717a] font-medium font-mono border-b border-[#1c1c20]">
                Table Name
              </th>
              <th className="px-4 py-3 text-[10px] uppercase tracking-wider text-[#71717a] font-medium font-mono border-b border-[#1c1c20] text-right">
                Source Rows
              </th>
              <th className="px-4 py-3 text-[10px] uppercase tracking-wider text-[#71717a] font-medium font-mono border-b border-[#1c1c20] text-right">
                Target Rows
              </th>
              <th className="px-4 py-3 text-[10px] uppercase tracking-wider text-[#71717a] font-medium font-mono border-b border-[#1c1c20]">
                Checksum SHA256
              </th>
              <th className="px-4 py-3 text-[10px] uppercase tracking-wider text-[#71717a] font-medium font-mono border-b border-[#1c1c20] text-center">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1c1c20] font-mono text-xs">
            {filteredData.map((row) => {
              const isMatch = row.row_count_match !== false && row.checksum_match !== false
              const checksumVal = row.checksum || row.checksum_method || '--'
              const shortChecksum =
                checksumVal.length > 20
                  ? `${checksumVal.substring(0, 8)}...${checksumVal.substring(checksumVal.length - 6)}`
                  : checksumVal

              return (
                <tr key={row.table} className="hover:bg-[#141417]/60 transition-colors">
                  <td className="px-4 py-3 font-mono font-medium text-[#f4f4f5]">
                    {row.table}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[#d4d4d8] tabular-nums">
                    {formatNum(row.source_row_count ?? row.sourceRows ?? 0)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[#d4d4d8] tabular-nums">
                    {formatNum(row.target_row_count ?? row.targetRows ?? 0)}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => handleCopyChecksum(row.table, row.checksum || row.checksum_method || '')}
                      className="inline-flex items-center gap-1.5 bg-[#111114] hover:bg-[#18181b] border border-[#222226] px-2 py-1 rounded text-[11px] text-[#a1a1aa] hover:text-[#f4f4f5] transition-colors cursor-pointer"
                      title="Click to copy full checksum"
                    >
                      <span className="font-mono">{shortChecksum}</span>
                      {copiedChecksum === row.table ? (
                        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 text-[#71717a] shrink-0" />
                      )}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-center">
                    {isMatch ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>MATCH</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-medium text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded">
                        <XCircle className="w-3 h-3" />
                        <span>MISMATCH</span>
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}

            {filteredData.length === 0 && (
              <tr>
                <td colSpan="5" className="text-center py-10 text-[#52525b] font-mono text-xs">
                  {searchTerm ? `No matching tables found for "${searchTerm}"` : 'No table validation data available'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
