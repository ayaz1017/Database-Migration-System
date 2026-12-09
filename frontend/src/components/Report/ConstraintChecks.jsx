import { Key, Link as LinkIcon, Layers, Eye } from 'lucide-react'

export default function ConstraintChecks({ data }) {
  const cards = [
    {
      id: 'pk',
      label: 'Primary Keys',
      icon: Key,
      stat: data.pk,
    },
    {
      id: 'fk',
      label: 'Foreign Keys',
      icon: LinkIcon,
      stat: data.fk,
    },
    {
      id: 'idx',
      label: 'Indexes',
      icon: Layers,
      stat: data.idx,
    },
    {
      id: 'view',
      label: 'Views & Objects',
      icon: Eye,
      stat: data.view,
    },
  ]

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1c1c20]">
      {cards.map((card) => {
        const total = card.stat?.total ?? 0
        const passed = card.stat?.passed ?? 0
        const failed = card.stat?.failed ?? 0
        const passPercent = total > 0 ? Math.round((passed / total) * 100) : 100
        const isAllPassed = failed === 0
        const Icon = card.icon

        return (
          <div key={card.id} className="p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Icon className="w-3.5 h-3.5 text-[#71717a] shrink-0" />
                <h4 className="font-mono text-[11px] font-medium text-[#a1a1aa] uppercase tracking-wider truncate">
                  {card.label}
                </h4>
              </div>

              {isAllPassed ? (
                <span className="font-mono text-[11px] text-emerald-400 tabular-nums shrink-0">
                  {passPercent}%
                </span>
              ) : (
                <span className="font-mono text-[11px] text-red-400 tabular-nums shrink-0">
                  {failed} failed
                </span>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2 font-mono">
                <div className="tabular-nums">
                  <span className="text-lg font-semibold text-[#f4f4f5]">{passed}</span>
                  <span className="text-xs text-[#71717a] ml-1">/ {total} verified</span>
                </div>
              </div>

              <div className="w-full h-1 bg-[#18181b] rounded-full overflow-hidden">
                <div
                  style={{ width: `${passPercent}%`, transition: 'width 0.4s ease-out' }}
                  className={`h-full rounded-full ${isAllPassed ? 'bg-emerald-500' : 'bg-red-500'}`}
                />
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
