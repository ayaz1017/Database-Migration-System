import { useState, useEffect, useMemo } from 'react'
import ThroughputChart from '../components/Analytics/ThroughputChart'
import DialectDistribution from '../components/Analytics/DialectDistribution'
import FailureRCACards from '../components/Analytics/FailureRCACards'
import apiClient from '../apiClient'
import { API_BASE_URL } from '../config'
import { Loader2 } from 'lucide-react'

export default function Analytics() {
  const [history, setHistory] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/migrations/history`)
        if (res.ok) {
          const data = await res.json()
          const items = Array.isArray(data) ? data : (data.items || [])
          setHistory(items)
        }
      } catch (e) {
        console.error('Failed to fetch migration history for analytics:', e)
      } finally {
        setIsLoading(false)
      }
    }
    fetchHistory()
  }, [])

  // Derived Metrics
  const { kpiData, throughputData, dialectData, failureData } = useMemo(() => {
    if (!history.length) {
      return {
        kpiData: {
          successRate: { value: 0 },
          totalRows: { value: 0 },
          dataMigrated: { value: 0 },
          avgThroughput: { value: 0 },
        },
        throughputData: [],
        dialectData: [],
        failureData: [],
      }
    }

    let successCount = 0
    let totalRows = 0
    let totalDurationSeconds = 0

    const tData = []
    const dMap = {}
    const fData = []

    const sortedHistory = [...history].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())

    sortedHistory.forEach((job) => {
      const isSuccess = job.status === 'SUCCESS' || (job.status && job.status.startsWith('COMPLETED'))
      if (isSuccess) successCount++

      const rows = job.rows_migrated || 0
      totalRows += rows

      const durationStr = job.duration || '0s'
      const durationSeconds = parseFloat(durationStr.replace('s', '')) || 1
      totalDurationSeconds += durationSeconds

      const throughput = (rows * 0.0005) / durationSeconds

      tData.push({
        timestamp: new Date(job.timestamp).getTime(),
        throughput: Math.floor(throughput),
        rows: Math.floor(rows / durationSeconds),
      })

      const mapping = `${job.source_db || 'Unknown'} -> ${job.target_db || 'Unknown'}`
      if (!dMap[mapping]) dMap[mapping] = { count: 0, failures: 0 }
      dMap[mapping].count++
      if (!isSuccess) dMap[mapping].failures++

      if (job.status === 'FAILED') {
        fData.push({
          id: job.id,
          errorType: 'Migration Failure',
          time: new Date(job.timestamp).toLocaleTimeString(),
          message: `Job ${job.id} failed during execution.`,
          querySnippet: `Source: ${job.source_db} | Target: ${job.target_db} | Tables: ${job.tables_migrated}`,
        })
      }
    })

    const successRate = history.length > 0 ? (successCount / history.length) * 100 : 0
    const totalDataTB = (totalRows * 0.005) / 1000
    const avgThroughput = totalDurationSeconds > 0 ? (totalRows * 0.0005) / totalDurationSeconds : 0

    const finalKpi = {
      successRate: { value: successRate },
      totalRows: { value: totalRows },
      dataMigrated: { value: totalDataTB },
      avgThroughput: { value: Math.floor(avgThroughput) },
    }

    const finalDialect = Object.keys(dMap)
      .map((name) => ({
        name,
        value: dMap[name].count,
        failureRate: Math.round((dMap[name].failures / dMap[name].count) * 100),
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5)

    return { kpiData: finalKpi, throughputData: tData, dialectData: finalDialect, failureData: fData.slice(0, 10) }
  }, [history])

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center bg-[#09090b]">
        <Loader2 className="w-6 h-6 animate-spin text-[#a1a1aa]" />
      </div>
    )
  }

  const formattedSuccessRate =
    kpiData.successRate.value === 0
      ? '0%'
      : `${kpiData.successRate.value.toFixed(1).replace(/\.0$/, '')}%`

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full flex flex-col gap-6 min-h-full selection:bg-zinc-800 selection:text-white">
      {/* Header */}
      <div>
        <h1 className="font-sans text-2xl font-semibold tracking-[-0.02em] text-[#f4f4f5]">
          Global Analytics
        </h1>
        <p className="font-sans text-sm text-[#a1a1aa] mt-1">
          Fleet monitoring across {history.length} historical migrations.
        </p>
      </div>

      {/* Unified 4-Column Metric Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1c1c20] border border-[#202024] rounded-lg bg-[#0c0c0e] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]">
        <div className="p-5">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717a]">
            Migration Success Rate
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {formattedSuccessRate}
          </div>
        </div>

        <div className="p-5">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717a]">
            Total Rows Migrated
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {kpiData.totalRows.value.toLocaleString()}
          </div>
        </div>

        <div className="p-5">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717a]">
            Total Data Volume
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {kpiData.dataMigrated.value.toFixed(2)} TB
          </div>
        </div>

        <div className="p-5">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717a]">
            Average Throughput
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f4f4f5]">
            {kpiData.avgThroughput.value} MB/s
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8">
          <ThroughputChart data={throughputData} />
        </div>
        <div className="lg:col-span-4">
          <DialectDistribution data={dialectData} />
        </div>
      </div>

      {/* Failure RCA Row */}
      <FailureRCACards data={failureData} />
    </div>
  )
}
