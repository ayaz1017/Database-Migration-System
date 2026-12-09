import { memo, useState, useEffect } from 'react'
import { LineChart, Line, ResponsiveContainer, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts'
import { useMigrationStore } from '../../store/useMigrationStore'

const formatNumber = (num) => new Intl.NumberFormat('en-US').format(Math.floor(num || 0))

const CustomTooltip = memo(function CustomTooltip({ active, payload }) {
  if (active && payload && payload.length) {
    return (
      <div className="bg-[#09090b] border border-[#202024] p-2.5 rounded-md shadow-xl text-xs font-mono space-y-1">
        <div className="text-emerald-400 flex items-center justify-between gap-4">
          <span>CPU</span>
          <span className="font-semibold tabular-nums">{payload[0].value.toFixed(1)}%</span>
        </div>
        <div className="text-[#a1a1aa] flex items-center justify-between gap-4">
          <span>Memory</span>
          <span className="font-semibold tabular-nums">{payload[1].value.toFixed(1)}%</span>
        </div>
      </div>
    )
  }
  return null
})

// Subscribes directly to store if rowsPerSec is not explicitly provided,
// isolating the rest of ResourceMonitor from high-frequency render cycles.
const RowsSecMetricCell = memo(function RowsSecMetricCell({ rowsPerSec }) {
  const storeRowsPerSec = useMigrationStore((state) => state.rowsPerSec)
  const liveRowsPerSec = rowsPerSec !== undefined ? rowsPerSec : storeRowsPerSec

  return (
    <div className="px-3.5 py-3 flex flex-col justify-center">
      <span className="font-mono text-base font-semibold text-[#f4f4f5] tabular-nums leading-tight">
        {formatNumber(liveRowsPerSec)}
      </span>
      <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717a] mt-1">
        ROWS/SEC
      </span>
    </div>
  )
})

const TelemetryChart = memo(function TelemetryChart({ data, current }) {
  return (
    <div className="flex-1 w-full min-h-0 flex flex-col p-4">
      <div className="flex items-center gap-4 mb-2 shrink-0">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#a1a1aa]">
          <span className="w-2 h-0.5 bg-[#10b981] inline-block" />
          CPU
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#71717a]">
          <span className="w-2 h-0.5 bg-[#71717a] inline-block" />
          MEMORY
        </span>
      </div>
      <div className="flex-1 w-full min-h-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 14, right: 10, left: -12, bottom: 4 }}>
            <CartesianGrid stroke="#1c1c20" vertical={false} />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 50, 100]}
              stroke="#27272a"
              tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
              width={36}
            />
            <Tooltip content={<CustomTooltip />} />
            <ReferenceLine
              x={current.time}
              stroke="#3f3f46"
              strokeDasharray="3 3"
              label={{ value: 'NOW', fill: '#71717a', fontSize: 9, position: 'top', fontFamily: 'monospace' }}
            />
            <Line
              type="monotone"
              dataKey="cpu"
              stroke="#10b981"
              strokeWidth={1.75}
              dot={false}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="ram"
              stroke="#71717a"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
})

function ResourceMonitor({ rowsPerSec }) {
  const [data, setData] = useState(() =>
    Array.from({ length: 25 }, (_, i) => ({
      time: i,
      cpu: 92 + Math.random() * 8,
      ram: 60 + Math.random() * 10,
      net: 400 + Math.random() * 67,
    }))
  )

  useEffect(() => {
    const interval = setInterval(() => {
      setData((prev) => {
        const last = prev[prev.length - 1]
        const newCpu = Math.min(100, Math.max(40, last.cpu + (Math.random() * 14 - 7)))
        const newRam = Math.min(100, Math.max(0, last.ram + (Math.random() * 4 - 2)))
        const newNet = Math.max(0, last.net + (Math.random() * 40 - 20))

        const next = prev.length >= 25 ? prev.slice(1) : [...prev]
        next.push({
          time: last.time + 1,
          cpu: newCpu,
          ram: newRam,
          net: newNet,
        })
        return next
      })
    }, 1000)

    return () => clearInterval(interval)
  }, [])

  const current = data[data.length - 1] || { cpu: 0, ram: 0, net: 0, time: 0 }

  return (
    <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] overflow-hidden flex flex-col h-[420px]">
      <div className="h-10 px-4 flex items-center justify-between shrink-0">
        <h3 className="font-mono text-[11px] font-medium text-[#d4d4d8] uppercase tracking-wider">
          Resource Telemetry
        </h3>
        <span className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider">
          Real-Time
        </span>
      </div>

      {/* Unified Monochrome Metric Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-[#1c1c20] border-y border-[#1c1c20] shrink-0">
        <div className="px-3.5 py-3 flex flex-col justify-center">
          <span className="font-mono text-base font-semibold text-[#f4f4f5] tabular-nums leading-tight">
            {current.cpu.toFixed(1)}%
          </span>
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717a] mt-1">
            CPU
          </span>
        </div>

        <div className="px-3.5 py-3 flex flex-col justify-center">
          <span className="font-mono text-base font-semibold text-[#f4f4f5] tabular-nums leading-tight">
            {current.ram.toFixed(1)}%
          </span>
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717a] mt-1">
            MEMORY
          </span>
        </div>

        <div className="px-3.5 py-3 flex flex-col justify-center">
          <span className="font-mono text-base font-semibold text-[#f4f4f5] tabular-nums leading-tight">
            {current.net.toFixed(0)}
          </span>
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717a] mt-1">
            MB/S
          </span>
        </div>

        <RowsSecMetricCell rowsPerSec={rowsPerSec} />
      </div>

      {/* Chart Section */}
      <TelemetryChart data={data} current={current} />
    </div>
  )
}

export default memo(ResourceMonitor)
