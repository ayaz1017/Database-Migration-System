import { useEffect } from 'react'
import { Cpu, Database, Server } from 'lucide-react'
import { Link } from 'react-router-dom'

const AUDIT_LINES = [
  { tag: 'AST', message: 'Schema validated (0 collisions)', metric: '0.12ms' },
  { tag: 'CDC', message: 'Keyset stream active', metric: '34.2k r/s' },
  { tag: 'HASH', message: 'Bi-directional parity matched', metric: '0 delta' },
]

function FluxlineMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="1.5" y="1.5" width="15" height="15" rx="3" stroke="#27272a" fill="#0f0f12" />
      <path d="M5 6.25H13M5 9H10.5M5 11.75H8.5" stroke="#f4f4f5" strokeWidth="1.4" strokeLinecap="square" />
      <circle cx="12.75" cy="11.75" r="1.25" fill="#10b981" />
    </svg>
  )
}

export default function AuthLayout({ children, footer }) {
  useEffect(() => {
    const origBg = document.body.style.backgroundColor
    const origColor = document.body.style.color

    document.body.style.backgroundColor = '#09090b'
    document.body.style.color = '#f4f4f5'

    return () => {
      document.body.style.backgroundColor = origBg
      document.body.style.color = origColor
    }
  }, [])

  return (
    <div className="w-full min-h-screen lg:h-screen lg:max-h-screen bg-[#09090b] text-[#f4f4f5] flex flex-col lg:flex-row font-sans selection:bg-zinc-800 selection:text-white overflow-x-hidden lg:overflow-hidden">
      {/* LEFT PANEL: Architectural Pipeline Showcase (Desktop Only) */}
      <div className="hidden lg:flex lg:w-1/2 flex-col justify-between p-10 bg-[#0b0b0d] border-r border-[#18181b] relative overflow-hidden">
        {/* Subtle Dot Grid */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(#1f1f24 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        />

        {/* Top Bar */}
        <div className="relative z-10 shrink-0">
          <Link to="/" className="inline-flex items-center gap-2.5 text-[#f4f4f5] hover:text-white transition-colors">
            <FluxlineMark />
            <span className="font-sans text-[15px] font-semibold tracking-[-0.02em]">Fluxline</span>
          </Link>
        </div>

        {/* Center Visual: Single-Focus Card */}
        <div className="relative z-10 my-auto w-full">
          <div className="max-w-md w-full mx-auto bg-[#0f0f12] border border-[#222226] rounded-lg p-6 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]">
            {/* Header Row */}
            <div className="flex items-center justify-between pb-4 border-b border-[#1c1c20]">
              <span className="font-mono text-[11px] tracking-wider text-[#71717a]">
                PIPELINE PREVIEW
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#10b981]">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-[#10b981] flux-ping-emerald" />
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#10b981]" />
                </span>
                <span>SHA-256 VERIFIED</span>
              </span>
            </div>

            {/* Clean 3-Node Horizontal Flow */}
            <div className="py-6 flex items-center justify-between w-full gap-2 overflow-hidden">
              <div className="shrink-0 flex flex-col items-center">
                <div className="w-10 h-10 rounded-md bg-[#09090b] border border-[#222226] flex items-center justify-center text-[#d4d4d8]">
                  <Server className="w-4 h-4" />
                </div>
                <span className="font-mono text-[11px] text-[#a1a1aa] mt-2">Source</span>
              </div>

              <div className="flex-1 min-w-[24px] -mt-5 overflow-hidden flex items-center">
                <svg
                  className="w-full h-2 block"
                  preserveAspectRatio="none"
                  viewBox="0 0 100 2"
                  aria-hidden="true"
                >
                  <path d="M0 1 H100" stroke="#27272a" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none" />
                  <path
                    d="M0 1 H100"
                    stroke="#10b981"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    className="flux-stream-path"
                  />
                </svg>
              </div>

              <div className="shrink-0 flex flex-col items-center">
                <div className="w-10 h-10 rounded-md bg-[#09090b] border border-[#27272a] flex items-center justify-center text-[#f4f4f5]">
                  <Cpu className="w-4 h-4" />
                </div>
                <span className="font-mono text-[11px] text-[#e4e4e7] mt-2">AST</span>
              </div>

              <div className="flex-1 min-w-[24px] -mt-5 overflow-hidden flex items-center">
                <svg
                  className="w-full h-2 block"
                  preserveAspectRatio="none"
                  viewBox="0 0 100 2"
                  aria-hidden="true"
                >
                  <path d="M0 1 H100" stroke="#27272a" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none" />
                  <path
                    d="M0 1 H100"
                    stroke="#10b981"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    className="flux-stream-path"
                    style={{ animationDelay: '0.8s' }}
                  />
                </svg>
              </div>

              <div className="shrink-0 flex flex-col items-center">
                <div className="w-10 h-10 rounded-md bg-[#09090b] border border-[#222226] flex items-center justify-center text-[#d4d4d8]">
                  <Database className="w-4 h-4" />
                </div>
                <span className="font-mono text-[11px] text-[#a1a1aa] mt-2">Target</span>
              </div>
            </div>

            {/* 3 Monospace Audit Lines */}
            <div className="border-t border-[#1c1c20] pt-4 space-y-2 text-xs font-mono text-[#a1a1aa]">
              {AUDIT_LINES.map((line) => (
                <div key={line.tag} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-[#71717a] w-10 shrink-0">{line.tag}</span>
                    <span className="truncate">{line.message}</span>
                  </div>
                  <span className="text-[#e4e4e7] tabular-nums shrink-0">{line.metric}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="relative z-10 shrink-0">
          <p className="text-xs font-mono text-[#52525b]">
            PostgreSQL · MySQL · SQL Server · Oracle
          </p>
        </div>
      </div>

      {/* RIGHT PANEL: Form Container */}
      <div className="w-full lg:w-1/2 flex flex-col justify-between p-6 sm:p-10 bg-[#09090b] min-h-screen lg:min-h-0 lg:h-full overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {/* Top Row */}
        <div className="w-full flex items-center justify-between shrink-0">
          <Link to="/" className="lg:hidden inline-flex items-center gap-2 text-[#f4f4f5]">
            <FluxlineMark />
            <span className="font-sans text-sm font-semibold tracking-[-0.02em]">Fluxline</span>
          </Link>

          <Link
            to="/"
            className="text-xs text-[#71717a] hover:text-[#f4f4f5] transition-colors ml-auto"
          >
            ← Back to website
          </Link>
        </div>

        {/* Centered Form Container */}
        <div className="max-w-sm w-full mx-auto my-auto py-4">
          {children}
        </div>

        {/* Bottom Legal Note */}
        <div className="shrink-0">
          {footer || null}
        </div>
      </div>
    </div>
  )
}
