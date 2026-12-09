import { useState } from 'react'
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts'
import { format } from 'date-fns'

function CustomTooltip({ active, payload, label }) {
  if (active && payload && payload.length) {
    return (
      <div className="bg-[#0f0f12] border border-[#222226] p-3 rounded-md shadow-xl">
        <p className="text-[#71717a] text-xs font-mono mb-1.5">
          {label ? format(new Date(label), 'HH:mm:ss') : ''}
        </p>
        {payload.map((entry, index) => (
          <div key={index} className="flex items-center gap-2 text-xs font-mono">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
            <span className="text-[#f4f4f5] tabular-nums">
              {entry.value} {entry.name === 'throughput' ? 'MB/s' : 'Rows/s'}
            </span>
          </div>
        ))}
      </div>
    )
  }
  return null
}

export default function ThroughputChart({ data }) {
  const [timeRange, setTimeRange] = useState('1H')

  return (
    <div className="p-5 bg-[#0c0c0e] border border-[#202024] rounded-lg w-full h-[380px] flex flex-col shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 shrink-0">
        <div>
          <h2 className="text-sm font-medium text-[#f4f4f5]">
            Live Execution Throughput
          </h2>
          <p className="font-sans text-xs text-[#71717a] mt-0.5">
            Ingestion speed and row processing rate
          </p>
        </div>

        <div className="inline-flex bg-[#09090b] border border-[#1c1c20] rounded-md p-0.5 font-mono text-[11px]">
          {['15M', '1H', '12H', '24H'].map((range) => (
            <button
              key={range}
              type="button"
              onClick={() => setTimeRange(range)}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer ${
                timeRange === range
                  ? 'bg-[#18181b] text-[#f4f4f5] border border-[#2e2e34]'
                  : 'text-[#71717a] hover:text-[#e4e4e7] border border-transparent'
              }`}
            >
              {range}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 w-full min-h-0 pb-1">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 12 }}>
            <defs>
              <linearGradient id="colorThroughput" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="colorRows" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#a1a1aa" stopOpacity={0.2} />
                <stop offset="95%" stopColor="#a1a1aa" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
            <XAxis
              dataKey="timestamp"
              tickFormatter={(tick) => (tick ? format(new Date(tick), 'HH:mm') : '')}
              stroke="rgba(255,255,255,0.12)"
              tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
              dy={8}
            />
            <YAxis
              yAxisId="left"
              stroke="rgba(255,255,255,0.12)"
              tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
              dx={-6}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              stroke="rgba(255,255,255,0.12)"
              tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
              dx={6}
            />
            <Tooltip content={<CustomTooltip />} />
            <Legend
              verticalAlign="bottom"
              height={28}
              wrapperStyle={{ fontSize: '11px', fontFamily: 'monospace', paddingTop: '8px', color: '#a1a1aa' }}
            />
            <Area
              yAxisId="left"
              type="monotone"
              dataKey="throughput"
              name="throughput"
              stroke="#10b981"
              strokeWidth={1.75}
              fillOpacity={1}
              fill="url(#colorThroughput)"
              activeDot={{ r: 4, fill: '#10b981', stroke: '#09090b', strokeWidth: 2 }}
            />
            <Area
              yAxisId="right"
              type="monotone"
              dataKey="rows"
              name="rows"
              stroke="#a1a1aa"
              strokeWidth={1.5}
              fillOpacity={1}
              fill="url(#colorRows)"
              activeDot={{ r: 4, fill: '#f4f4f5', stroke: '#09090b', strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
