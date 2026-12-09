import { AlertTriangle, Terminal, Cpu, Zap, CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'

export default function FailureRCACards({ data }) {
  const handleAutoFix = () => {
    toast.promise(
      new Promise(resolve => setTimeout(resolve, 2000)),
      {
        loading: 'AI Agent analyzing root cause and applying schema patch...',
        success: 'Patch applied successfully. Resuming migration.',
        error: 'Manual intervention required.'
      }
    )
  }

  return (
    <div className="p-5 bg-[#0c0c0e] border border-[#202024] rounded-lg w-full flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
      <div className="flex items-center justify-between mb-4 shrink-0">
        <div>
          <h2 className="text-sm font-medium text-[#f4f4f5]">Failure RCA &amp; Auto-Fix</h2>
          <p className="font-sans text-xs text-[#71717a] mt-0.5">
            Detected execution anomalies requiring review
          </p>
        </div>
        <span className="font-mono text-[11px] text-[#71717a]">
          {data.length} issues
        </span>
      </div>

      {data.length === 0 ? (
        <div className="py-10 flex flex-col items-center justify-center text-center gap-2 border border-dashed border-[#202024] rounded-md bg-[#09090b]">
          <CheckCircle2 className="w-5 h-5 text-[#10b981]" />
          <p className="text-xs font-mono text-[#71717a]">Zero active critical anomalies.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.map((issue) => (
            <div
              key={issue.id}
              className="p-4 bg-[#09090b] border border-[#202024] hover:border-[#2e2e34] rounded-md transition-colors"
            >
              <div className="flex justify-between items-start mb-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span className="font-sans text-xs font-medium text-[#f4f4f5]">{issue.errorType}</span>
                </div>
                <span className="font-mono text-[11px] text-[#71717a] bg-[#141417] px-2 py-0.5 rounded border border-[#202024]">
                  {issue.time}
                </span>
              </div>

              <p className="text-xs text-[#a1a1aa] mb-3 line-clamp-2">{issue.message}</p>

              <div className="bg-[#0c0c0e] p-2 rounded border border-[#1c1c20] flex items-start gap-2 mb-3">
                <Terminal className="w-3 h-3 text-[#71717a] mt-0.5 shrink-0" />
                <code className="text-[11px] font-mono text-rose-400 break-all">{issue.querySnippet}</code>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#10b981] bg-[#10b981]/10 border border-[#10b981]/20 px-2 py-0.5 rounded">
                  <Cpu className="w-3 h-3" />
                  <span>Patch Available</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleAutoFix(issue.id)}
                  className="flex items-center gap-1.5 text-[11px] font-mono text-[#f4f4f5] bg-[#141417] hover:bg-[#1c1c21] border border-[#27272a] transition-colors px-2.5 py-1 rounded cursor-pointer"
                >
                  <Zap className="w-3 h-3 text-[#a1a1aa]" />
                  <span>Auto-Fix</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
