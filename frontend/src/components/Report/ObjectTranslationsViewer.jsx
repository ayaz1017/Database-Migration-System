import { useState } from 'react'
import { Eye, Code, Zap, CheckCircle2, AlertTriangle, XCircle, ChevronDown, ChevronUp, Copy, Check } from 'lucide-react'

export default function ObjectTranslationsViewer({ objectTranslations = [] }) {
  const [expandedIndex, setExpandedIndex] = useState(null)
  const [copiedIndex, setCopiedIndex] = useState(null)

  if (!objectTranslations || objectTranslations.length === 0) {
    return (
      <div className="rounded-lg p-8 bg-[#0c0c0e] border border-[#202024] text-center text-[#71717a] font-mono text-xs">
        No non-table database objects (views, procedures, triggers) were selected for this migration.
      </div>
    )
  }

  const handleCopy = (text, idx) => {
    navigator.clipboard.writeText(text)
    setCopiedIndex(idx)
    setTimeout(() => setCopiedIndex(null), 1200)
  }

  const getTypeIcon = (type) => {
    switch ((type || '').toLowerCase()) {
      case 'view':
        return <Eye className="w-4 h-4 text-[#a1a1aa]" />
      case 'procedure':
      case 'function':
        return <Code className="w-4 h-4 text-[#a1a1aa]" />
      case 'trigger':
        return <Zap className="w-4 h-4 text-[#a1a1aa]" />
      default:
        return <Code className="w-4 h-4 text-[#a1a1aa]" />
    }
  }

  const getStatusBadge = (item) => {
    const status = (item.status || item.compile_status || '').toLowerCase()
    const error = item.translation_error || item.error_detail

    if (status.includes('applied') || status.includes('compiled') || item.approved_by_user) {
      return (
        <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-mono font-medium inline-flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" />
          APPLIED
        </span>
      )
    }
    if (status.includes('warning') || item.needs_human_review) {
      return (
        <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[10px] font-mono font-medium inline-flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />
          NEEDS REVIEW
        </span>
      )
    }
    if (status.includes('fail') || error) {
      return (
        <span className="px-2 py-0.5 rounded bg-red-500/10 border border-red-500/20 text-red-400 text-[10px] font-mono font-medium inline-flex items-center gap-1">
          <XCircle className="w-3 h-3" />
          FAILED
        </span>
      )
    }
    return (
      <span className="px-2 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-[#a1a1aa] text-[10px] font-mono font-medium inline-flex items-center gap-1">
        TRANSLATED
      </span>
    )
  }

  const readyCount = objectTranslations.filter(
    (o) => o.status === 'applied' || o.approved_by_user || o.compile_status === 'Compiled successfully'
  ).length

  return (
    <div className="rounded-lg bg-[#0c0c0e] border border-[#202024] overflow-hidden flex flex-col">
      <div className="px-5 py-4 border-b border-[#1c1c20] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#f4f4f5] font-sans">Database Objects Migration</h2>
          <p className="text-xs font-mono text-[#71717a] mt-0.5">
            {objectTranslations.length} views, procedures, & triggers transpiled and executed
          </p>
        </div>
        <span className="text-[11px] font-mono text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded border border-emerald-500/20">
          {readyCount} / {objectTranslations.length} Ready
        </span>
      </div>

      <div className="divide-y divide-[#1c1c20] bg-[#09090b]">
        {objectTranslations.map((item, idx) => {
          const isExpanded = expandedIndex === idx
          const error = item.translation_error || item.error_detail

          return (
            <div key={idx} className="flex flex-col">
              <div
                onClick={() => setExpandedIndex(isExpanded ? null : idx)}
                className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-[#141417]/60 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center shrink-0">
                    {getTypeIcon(item.object_type)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-medium text-[#f4f4f5]">
                        {item.name || item.object_name}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-[#a1a1aa]">
                        {item.object_type}
                      </span>
                    </div>
                    {error && (
                      <p className="text-xs font-mono text-red-400 mt-0.5 truncate max-w-md">{error}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {getStatusBadge(item)}
                  <button
                    type="button"
                    className="text-[#71717a] hover:text-[#f4f4f5] transition-colors cursor-pointer"
                    aria-label={isExpanded ? 'Collapse object DDL' : 'Expand object DDL'}
                  >
                    {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="border-t border-[#1c1c20] bg-[#0c0c0e] p-4 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="flex flex-col space-y-2">
                      <span className="text-[11px] font-mono text-[#71717a] uppercase tracking-wider">
                        Source DDL (Original)
                      </span>
                      {item.source_definition ? (
                        <pre className="p-3.5 rounded-md bg-[#09090b] border border-[#202024] font-mono text-xs text-[#d4d4d8] overflow-x-auto whitespace-pre-wrap leading-relaxed">
                          {item.source_definition}
                        </pre>
                      ) : (
                        <div className="p-3 rounded-md bg-[#09090b] border border-[#202024] text-[#71717a] font-mono text-xs">
                          No source definition available.
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono text-[#71717a] uppercase tracking-wider">
                          Target SQL / DDL Definition
                        </span>
                        {item.translated_definition && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleCopy(item.translated_definition, idx)
                            }}
                            className="px-2 py-0.5 rounded bg-[#111114] hover:bg-[#18181b] text-[11px] font-mono text-[#d4d4d8] border border-[#222226] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            {copiedIndex === idx ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3 text-[#71717a]" />
                            )}
                            <span>{copiedIndex === idx ? 'Copied' : 'Copy DDL'}</span>
                          </button>
                        )}
                      </div>
                      {item.translated_definition ? (
                        <pre className="p-3.5 rounded-md bg-[#09090b] border border-[#202024] font-mono text-xs text-emerald-300/90 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                          {item.translated_definition}
                        </pre>
                      ) : (
                        <div className="p-3 rounded-md bg-red-500/10 border border-red-500/20 text-red-400 font-mono text-xs">
                          No target DDL generated. {error ? `Error: ${error}` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
