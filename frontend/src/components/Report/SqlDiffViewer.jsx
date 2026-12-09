import { useState, useMemo } from 'react'
import { FileCode2, Copy, Check, Filter, ArrowRight } from 'lucide-react'

const KNOWN_COERCIONS = [
  {
    sourcePattern: /SERIAL/i,
    targetPattern: /BIGINT\s+AUTO_INCREMENT/i,
    label: 'PostgreSQL SERIAL maps to MySQL BIGINT AUTO_INCREMENT',
    severity: 'lossless',
  },
  {
    sourcePattern: /TIMESTAMP\s+WITH\s+TIME\s+ZONE/i,
    targetPattern: /TIMESTAMP/i,
    label: 'Timezone info removed — MySQL TIMESTAMP is UTC-normalized',
    severity: 'check',
  },
  {
    sourcePattern: /JSONB/i,
    targetPattern: /JSON(?!B)/i,
    label: 'JSONB binary storage → MySQL JSON text type',
    severity: 'lossless',
  },
]

export default function SqlDiffViewer({
  sourceSql = '',
  targetSql = '',
  sourceDialect = 'Source',
  targetDialect = 'Target',
}) {
  const [copiedSource, setCopiedSource] = useState(false)
  const [copiedTarget, setCopiedTarget] = useState(false)
  const [filter, setFilter] = useState('All')

  const handleCopy = (text, setCopied) => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const { diffLines, summary } = useMemo(() => {
    const sLines = sourceSql.split('\n')
    const tLines = targetSql.split('\n')

    const lines = []
    let losslessCount = 0
    let checkCount = 0
    let issuesCount = 0

    const maxLen = Math.max(sLines.length, tLines.length)

    for (let i = 0; i < maxLen; i++) {
      const sLine = sLines[i]
      const tLine = tLines[i]

      const sLineStr = sLine !== undefined ? sLine : ''
      const tLineStr = tLine !== undefined ? tLine : ''

      if (sLineStr === tLineStr) {
        if (sLine !== undefined) {
          lines.push({ type: 'unchanged', sLine: sLineStr, tLine: tLineStr, sLineNum: i + 1, tLineNum: i + 1 })
        }
      } else {
        let matchedCoercion = null
        for (const coercion of KNOWN_COERCIONS) {
          if (
            sLineStr &&
            tLineStr &&
            coercion.sourcePattern.test(sLineStr) &&
            coercion.targetPattern.test(tLineStr)
          ) {
            matchedCoercion = coercion
            break
          }
        }

        if (matchedCoercion) {
          if (matchedCoercion.severity === 'lossless') losslessCount++
          else if (matchedCoercion.severity === 'check') checkCount++

          lines.push({
            type: 'coercion',
            sLine: sLineStr,
            tLine: tLineStr,
            sLineNum: i + 1,
            tLineNum: i + 1,
            coercion: matchedCoercion,
          })
        } else {
          issuesCount++
          if (sLine !== undefined) {
            lines.push({ type: 'removed', sLine: sLineStr, tLine: null, sLineNum: i + 1, tLineNum: null })
          }
          if (tLine !== undefined) {
            lines.push({ type: 'added', sLine: null, tLine: tLineStr, sLineNum: null, tLineNum: i + 1 })
          }
        }
      }
    }

    return { diffLines: lines, summary: { losslessCount, checkCount, issuesCount } }
  }, [sourceSql, targetSql])

  const filteredLines = useMemo(() => {
    if (filter === 'All') return diffLines
    if (filter === 'Coercions Only') return diffLines.filter((l) => l.type === 'coercion')
    if (filter === 'Issues Only') return diffLines.filter((l) => l.type === 'added' || l.type === 'removed')
    return diffLines
  }, [diffLines, filter])

  return (
    <div className="flex flex-col bg-[#0c0c0e] border border-[#202024] rounded-lg h-[480px] overflow-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center px-4 py-3 border-b border-[#1c1c20] shrink-0 gap-3">
        <div className="flex items-center gap-2.5">
          <FileCode2 className="w-4 h-4 text-[#71717a]" />
          <h2 className="text-sm font-medium text-[#f4f4f5]">DDL Schema Equivalence Diff</h2>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 bg-[#111114] rounded-md px-2.5 py-1 border border-[#222226]">
            <span className="font-mono text-[11px] font-medium text-[#d4d4d8]">{sourceDialect}</span>
            <button
              type="button"
              onClick={() => handleCopy(sourceSql, setCopiedSource)}
              className="p-0.5 hover:bg-[#18181b] rounded transition-colors text-[#71717a] hover:text-[#f4f4f5] cursor-pointer"
              title="Copy Source DDL"
            >
              {copiedSource ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
          <ArrowRight className="w-3.5 h-3.5 text-[#52525b]" />
          <div className="flex items-center gap-1.5 bg-[#111114] rounded-md px-2.5 py-1 border border-[#222226]">
            <span className="font-mono text-[11px] font-medium text-emerald-400">{targetDialect}</span>
            <button
              type="button"
              onClick={() => handleCopy(targetSql, setCopiedTarget)}
              className="p-0.5 hover:bg-[#18181b] rounded transition-colors text-[#71717a] hover:text-[#f4f4f5] cursor-pointer"
              title="Copy Target DDL"
            >
              {copiedTarget ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
        </div>
      </div>

      {/* Subheader: Summary & Filter */}
      <div className="px-4 py-2.5 border-b border-[#1c1c20] bg-[#09090b]/60 shrink-0 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3 font-mono text-xs">
          <span className="text-[#71717a]">Summary:</span>
          {summary.losslessCount > 0 && <span className="text-emerald-400">{summary.losslessCount} lossless</span>}
          {summary.checkCount > 0 && <span className="text-amber-400">{summary.checkCount} to review</span>}
          {summary.issuesCount > 0 && <span className="text-[#a1a1aa]">{summary.issuesCount} diff lines</span>}
          {summary.losslessCount === 0 && summary.checkCount === 0 && summary.issuesCount === 0 && (
            <span className="text-[#71717a]">No differences</span>
          )}
        </div>

        <div className="flex items-center gap-1 bg-[#111114] p-1 rounded-md border border-[#222226]">
          <Filter className="w-3 h-3 text-[#71717a] ml-1.5 mr-0.5" />
          {['All', 'Coercions Only', 'Issues Only'].map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setFilter(opt)}
              className={`px-2.5 py-1 font-mono text-[11px] rounded transition-colors cursor-pointer ${
                filter === opt
                  ? 'bg-[#1c1c21] text-[#f4f4f5]'
                  : 'text-[#71717a] hover:text-[#d4d4d8]'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      {/* Diff Code Area */}
      <div className="flex-1 overflow-auto bg-[#09090b] font-mono text-xs py-2 custom-scrollbar">
        {filteredLines.map((line, idx) => {
          if (line.type === 'unchanged') {
            return (
              <div key={idx} className="flex hover:bg-[#141417]/60 px-2 leading-6">
                <div className="w-11 text-right pr-4 text-[#52525b] select-none shrink-0 tabular-nums">{line.sLineNum}</div>
                <div className="flex-1 text-[#a1a1aa] whitespace-pre">{line.sLine}</div>
              </div>
            )
          }

          if (line.type === 'coercion') {
            const severityLabel = line.coercion.severity === 'lossless' ? 'LOSSLESS' : 'CHECK'
            return (
              <div key={idx} className="flex flex-col bg-amber-500/[0.06] border-l-2 border-amber-500/60 my-1 py-1 leading-6">
                <div className="flex px-2">
                  <div className="w-11 text-right pr-4 text-amber-500/50 select-none shrink-0 tabular-nums">{line.sLineNum}</div>
                  <div className="flex-1 text-red-300/80 whitespace-pre line-through">{line.sLine}</div>
                </div>
                <div className="flex px-2">
                  <div className="w-11 text-right pr-4 text-amber-500/50 select-none shrink-0 tabular-nums">{line.tLineNum}</div>
                  <div className="flex-1 text-emerald-300 whitespace-pre">{line.tLine}</div>
                </div>
                <div className="flex px-2 mt-0.5">
                  <div className="w-11 pr-4 shrink-0" />
                  <div className="flex-1 text-[11px] font-mono text-amber-400">
                    [COERCION] {severityLabel} — {line.coercion.label}
                  </div>
                </div>
              </div>
            )
          }

          if (line.type === 'removed') {
            return (
              <div key={idx} className="flex bg-red-500/[0.08] border-l-2 border-red-500/60 px-2 my-px leading-6">
                <div className="w-11 text-right pr-4 text-red-400/50 select-none shrink-0 tabular-nums">{line.sLineNum}</div>
                <div className="flex-1 text-red-300 whitespace-pre">{line.sLine}</div>
              </div>
            )
          }

          if (line.type === 'added') {
            return (
              <div key={idx} className="flex bg-emerald-500/[0.08] border-l-2 border-emerald-500/60 px-2 my-px leading-6">
                <div className="w-11 text-right pr-4 text-emerald-400/50 select-none shrink-0 tabular-nums">{line.tLineNum}</div>
                <div className="flex-1 text-emerald-300 whitespace-pre">{line.tLine}</div>
              </div>
            )
          }

          return null
        })}

        {filteredLines.length === 0 && (
          <div className="text-center text-[#52525b] py-10 text-xs font-mono">
            No lines matching the current filter.
          </div>
        )}
      </div>
    </div>
  )
}
