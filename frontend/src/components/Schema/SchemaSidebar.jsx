import { useState } from 'react'
import { motion } from 'framer-motion'
import { X, CheckCircle2, Database, Key, Link as LinkIcon, Code2, ArrowRight, Layers } from 'lucide-react'

export default function SchemaSidebar({ activeNode, edges = [], onClose }) {
  const [ddlTab, setDdlTab] = useState('target')

  if (!activeNode) return null

  const { tableName, dialect, columns = [], ddlOriginal, ddlTarget } = activeNode.data || {}

  const upstream = edges
    .filter(e => e.target === activeNode.id)
    .map(e => e.source)
  const downstream = edges
    .filter(e => e.source === activeNode.id)
    .map(e => e.target)

  return (
    <motion.aside
      initial={{ x: '100%' }}
      animate={{ x: 0 }}
      exit={{ x: '100%' }}
      transition={{ duration: 0.18 }}
      className="fixed top-14 right-0 bottom-0 w-96 bg-[#0b0b0d] border-l border-[#18181b] shadow-2xl z-40 flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="p-4 border-b border-[#18181b] flex items-center justify-between bg-[#0f0f12]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-[#141417] border border-[#222226] flex items-center justify-center">
            <Database className="w-4 h-4 text-[#a1a1aa]" />
          </div>
          <div>
            <h2 className="font-mono text-sm font-medium text-[#f4f4f5]">{tableName}</h2>
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#71717a]">{dialect || 'Database Table'}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 text-[#71717a] hover:text-[#f4f4f5] hover:bg-[#18181b] rounded-md transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-6 custom-scrollbar">
        <div className="space-y-2">
          <span className="font-mono text-[11px] text-[#71717a] uppercase tracking-wider block">
            Migration Status
          </span>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#10b981]/10 border border-[#10b981]/20 text-[#10b981] font-mono text-xs">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Ready for Migration</span>
          </div>
        </div>

        <div className="space-y-2.5">
          <span className="font-mono text-[11px] text-[#71717a] uppercase tracking-wider block">
            Dependencies
          </span>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 bg-[#0c0c0e] border border-[#202024] rounded-md space-y-1.5">
              <span className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider block">Upstream</span>
              {upstream.length === 0 ? (
                <span className="font-mono text-xs text-[#52525b]">None</span>
              ) : (
                upstream.map(tbl => (
                  <div key={tbl} className="font-mono text-xs text-[#e4e4e7] flex items-center gap-1.5">
                    <Layers className="w-3 h-3 text-[#71717a]" /> {tbl}
                  </div>
                ))
              )}
            </div>

            <div className="p-3 bg-[#0c0c0e] border border-[#202024] rounded-md space-y-1.5">
              <span className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider block">Downstream</span>
              {downstream.length === 0 ? (
                <span className="font-mono text-xs text-[#52525b]">None</span>
              ) : (
                downstream.map(tbl => (
                  <div key={tbl} className="font-mono text-xs text-[#e4e4e7] flex items-center gap-1.5">
                    <ArrowRight className="w-3 h-3 text-[#71717a]" /> {tbl}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <span className="font-mono text-[11px] text-[#71717a] uppercase tracking-wider block">
            Columns ({columns.length})
          </span>
          <div className="bg-[#0c0c0e] border border-[#202024] rounded-md overflow-hidden divide-y divide-[#18181b]">
            {columns.map((col, i) => (
              <div key={i} className="px-3 py-2 flex items-center justify-between font-mono text-xs">
                <div className="flex items-center gap-2">
                  {col.isPrimary ? (
                    <Key className="w-3 h-3 text-amber-400/80 shrink-0" title="Primary Key" />
                  ) : col.isForeign ? (
                    <LinkIcon className="w-3 h-3 text-[#71717a] shrink-0" title="Foreign Key" />
                  ) : (
                    <span className="w-3 h-3" />
                  )}
                  <span className={col.isPrimary ? 'text-[#f4f4f5] font-medium' : 'text-[#d4d4d8]'}>
                    {col.name}
                  </span>
                </div>
                <span className="text-[#71717a] text-[11px]">{col.type}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] text-[#71717a] uppercase tracking-wider flex items-center gap-1.5">
              <Code2 className="w-3.5 h-3.5 text-[#a1a1aa]" /> Compiled DDL
            </span>
            <div className="inline-flex bg-[#09090b] border border-[#1c1c20] rounded-md p-0.5 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => setDdlTab('target')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  ddlTab === 'target' ? 'bg-[#18181b] text-[#f4f4f5] border border-[#2e2e34]' : 'text-[#71717a] hover:text-[#e4e4e7]'
                }`}
              >
                Target
              </button>
              <button
                type="button"
                onClick={() => setDdlTab('original')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  ddlTab === 'original' ? 'bg-[#18181b] text-[#f4f4f5] border border-[#2e2e34]' : 'text-[#71717a] hover:text-[#e4e4e7]'
                }`}
              >
                Source
              </button>
            </div>
          </div>

          <div className="p-3 bg-[#09090b] border border-[#202024] rounded-md overflow-x-auto">
            <pre className="text-[11px] font-mono text-[#d4d4d8] whitespace-pre leading-relaxed">
              {ddlTab === 'target' ? ddlTarget : ddlOriginal}
            </pre>
          </div>
        </div>
      </div>
    </motion.aside>
  )
}
