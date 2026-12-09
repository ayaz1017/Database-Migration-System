import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts'

const PIE_COLORS = ['#10b981', '#e4e4e7', '#71717a', '#3f3f46', '#a1a1aa', '#52525b']

function CustomTooltip({ active, payload }) {
  if (active && payload && payload.length) {
    return (
      <div className="bg-[#0f0f12] border border-[#222226] p-3 rounded-md shadow-xl space-y-1 text-xs font-mono">
        <div className="text-[#f4f4f5] font-medium">{payload[0].payload.name}</div>
        <div className="text-[#a1a1aa]">
          Migrations: <span className="text-[#f4f4f5]">{payload[0].value}</span>
        </div>
        {payload[0].payload.failureRate !== undefined && (
          <div className="text-rose-400">Fail Rate: {payload[0].payload.failureRate}%</div>
        )}
      </div>
    )
  }
  return null
}

export default function DialectDistribution({ data }) {
  const totalPipes = data.reduce((a, b) => a + b.value, 0)

  return (
    <div className="p-5 bg-[#0c0c0e] border border-[#202024] rounded-lg w-full h-[380px] flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
      <div className="mb-4 shrink-0">
        <h2 className="text-sm font-medium text-[#f4f4f5]">Dialect Distribution</h2>
        <p className="font-sans text-xs text-[#71717a] mt-0.5">
          Source-to-target mappings
        </p>
      </div>

      <div className={`flex-1 w-full min-h-0 flex ${data.length > 0 ? 'flex-col sm:flex-row gap-4' : 'items-center justify-center'}`}>
        <div className="flex-1 w-full h-full relative min-h-[180px]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                innerRadius="62%"
                outerRadius="88%"
                paddingAngle={4}
                dataKey="value"
                stroke="none"
              >
                {data.map((_, index) => (
                  <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip content={<CustomTooltip />} />
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none flex-col">
            <span className="font-mono text-2xl font-semibold text-[#f4f4f5] tabular-nums">
              {totalPipes}
            </span>
            <span className="font-mono text-[11px] text-[#71717a] mt-1">
              Total Pipelines
            </span>
          </div>
        </div>

        {data.length > 0 && (
          <div className="flex-1 w-full space-y-2 overflow-y-auto pr-1 custom-scrollbar">
            {data.map((item, index) => (
              <div
                key={item.name}
                className="p-2.5 bg-[#09090b] border border-[#202024] rounded-md flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: PIE_COLORS[index % PIE_COLORS.length] }}
                  />
                  <span className="font-mono text-xs text-[#e4e4e7] truncate" title={item.name}>
                    {item.name.replace(' -> ', ' \u2192 ')}
                  </span>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-xs font-medium text-[#f4f4f5] tabular-nums">{item.value}</div>
                  <div className="font-mono text-[10px] text-[#71717a]">{item.failureRate}% fail</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
