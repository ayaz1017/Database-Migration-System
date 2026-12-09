import { useState, useEffect, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { GitCompare, ArrowLeft, CheckCircle2, AlertCircle, ArrowUpRight, ArrowDownRight, Equal, Table } from 'lucide-react'
import apiClient from '../apiClient'
import { API_BASE_URL } from '../config'
import { formatRows } from '../utils/formatRows'
import toast from 'react-hot-toast'

export default function MigrationCompare() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const initialJobA = searchParams.get('jobA') || ''
  const initialJobB = searchParams.get('jobB') || ''

  const [jobIdA, setJobIdA] = useState(initialJobA)
  const [jobIdB, setJobIdB] = useState(initialJobB)

  const [historyJobs, setHistoryJobs] = useState([])
  const [comparisonData, setComparisonData] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetchHistory = useCallback(async () => {
    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/migrations/history`)
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : (data.items || [])
        setHistoryJobs(list)

        if (!initialJobA && !initialJobB && list.length >= 2) {
          setJobIdA(list[1].id)
          setJobIdB(list[0].id)
          setSearchParams({ jobA: list[1].id, jobB: list[0].id })
        } else if (!initialJobA && list.length >= 1) {
          setJobIdA(list[0].id)
        }
      }
    } catch (e) {
      console.error(e)
    }
  }, [initialJobA, initialJobB, setSearchParams])

  const fetchComparison = useCallback(async (idA, idB) => {
    setLoading(true)
    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/migrations/compare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id_a: idA, job_id_b: idB })
      })

      if (res.ok) {
        const data = await res.json()
        setComparisonData(data)
      } else {
        toast.error('Failed to fetch migration comparison data')
      }
    } catch {
      toast.error('Error fetching comparison')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let isCancelled = false
    const loadHistory = async () => {
      await Promise.resolve()
      if (!isCancelled) {
        await fetchHistory()
      }
    }
    loadHistory()
    return () => {
      isCancelled = true
    }
  }, [fetchHistory])

  useEffect(() => {
    if (!jobIdA || !jobIdB) return
    let isCancelled = false
    const loadComparison = async () => {
      await Promise.resolve()
      if (!isCancelled) {
        await fetchComparison(jobIdA, jobIdB)
      }
    }
    loadComparison()
    return () => {
      isCancelled = true
    }
  }, [jobIdA, jobIdB, fetchComparison])

  const handleSelectJobA = (id) => {
    setJobIdA(id)
    setSearchParams({ jobA: id, jobB: jobIdB })
  }

  const handleSelectJobB = (id) => {
    setJobIdB(id)
    setSearchParams({ jobA: jobIdA, jobB: id })
  }

  const getStatusBadge = (status) => {
    const s = (status || '').toUpperCase()
    if (s.includes('SUCCESS') || s.includes('COMPLETED') || s === 'VERIFIED') {
      return (
        <span className="px-2 py-0.5 rounded bg-[#10b981]/10 border border-[#10b981]/20 text-[#10b981] font-mono text-[10px]">
          SUCCESS
        </span>
      )
    }
    if (s.includes('FAIL')) {
      return (
        <span className="px-2 py-0.5 rounded bg-rose-500/10 border border-rose-500/20 text-rose-400 font-mono text-[10px]">
          FAILED
        </span>
      )
    }
    return (
      <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-400 font-mono text-[10px]">
        {s}
      </span>
    )
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full flex flex-col min-h-full selection:bg-zinc-800 selection:text-white">
      {/* Header */}
      <div className="flex items-start gap-3.5 shrink-0">
        <button
          type="button"
          onClick={() => navigate('/app/history')}
          className="mt-0.5 h-8 w-8 rounded-md bg-[#111114] border border-[#222226] hover:bg-[#18181b] text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center justify-center active:scale-[0.98] transition-all duration-150 shrink-0 cursor-pointer"
          title="Back to Migration History"
          aria-label="Back to Migration History"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div>
          <h1 className="font-sans text-2xl font-semibold tracking-[-0.02em] text-[#f4f4f5]">
            Migration Job Comparison
          </h1>
          <p className="text-sm text-[#a1a1aa] mt-1">
            Side-by-side diff matrix comparing tables, row counts, performance, and SHA-256 parity across migration runs.
          </p>
        </div>
      </div>

      {/* Selector Bar */}
      <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4 p-4 border border-[#202024] rounded-lg bg-[#0c0c0e] shrink-0">
        <div>
          <label className="block font-mono text-[11px] uppercase tracking-wider text-[#71717a] mb-1.5">
            Job A (Baseline)
          </label>
          <select
            value={jobIdA}
            onChange={(e) => handleSelectJobA(e.target.value)}
            className="h-9 w-full rounded-md bg-[#09090b] border border-[#222226] focus:border-[#52525b] px-3 text-xs font-mono text-[#f4f4f5] focus:outline-none focus-visible:outline-none cursor-pointer"
          >
            <option value="">-- Select Job A --</option>
            {historyJobs.map(j => (
              <option key={j.id} value={j.id}>
                {j.id} ({j.source_db || 'DB'} &rarr; {j.target_db || 'DB'}) - {j.timestamp || ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-mono text-[11px] uppercase tracking-wider text-[#71717a] mb-1.5">
            Job B (Comparison)
          </label>
          <select
            value={jobIdB}
            onChange={(e) => handleSelectJobB(e.target.value)}
            className="h-9 w-full rounded-md bg-[#09090b] border border-[#222226] focus:border-[#52525b] px-3 text-xs font-mono text-[#f4f4f5] focus:outline-none focus-visible:outline-none cursor-pointer"
          >
            <option value="">-- Select Job B --</option>
            {historyJobs.map(j => (
              <option key={j.id} value={j.id}>
                {j.id} ({j.source_db || 'DB'} &rarr; {j.target_db || 'DB'}) - {j.timestamp || ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Comparison Body or Empty State */}
      {loading ? (
        <div className="mt-6 border border-[#202024] rounded-lg bg-[#0c0c0e] py-20 px-6 text-center font-mono text-xs text-[#71717a]">
          Calculating side-by-side migration comparison diff...
        </div>
      ) : !comparisonData ? (
        <div className="mt-6 border border-dashed border-[#242429] rounded-lg bg-[#0b0b0d] py-20 px-6 flex flex-col items-center justify-center text-center">
          <div className="w-10 h-10 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#a1a1aa] mb-3">
            <GitCompare className="w-5 h-5" />
          </div>
          <p className="text-xs font-mono text-[#71717a]">
            Select two migration jobs above to compare tables, row counts, and SHA-256 parity.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {/* Side-by-Side Job Headers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] p-5">
              <div className="flex items-center justify-between border-b border-[#1c1c20] pb-3 mb-3">
                <span className="text-[11px] font-mono text-[#a1a1aa] uppercase tracking-wider">Baseline · Job A</span>
                {getStatusBadge(comparisonData.job_a.status)}
              </div>
              <h3 className="text-sm font-medium text-[#f4f4f5] font-mono">{comparisonData.job_a.id}</h3>
              <div className="grid grid-cols-2 gap-3 font-mono text-xs mt-3">
                <div>
                  <span className="text-[#71717a] block">Tables</span>
                  <span className="text-[#f4f4f5] tabular-nums">{comparisonData.job_a.tables_migrated || 0}</span>
                </div>
                <div>
                  <span className="text-[#71717a] block">Total Rows</span>
                  <span className="text-[#10b981] tabular-nums">{formatRows(comparisonData.job_a.rows_migrated || 0)}</span>
                </div>
                <div>
                  <span className="text-[#71717a] block">Duration</span>
                  <span className="text-[#f4f4f5] tabular-nums">{comparisonData.job_a.duration || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-[#71717a] block">Date</span>
                  <span className="text-[#f4f4f5] tabular-nums">{comparisonData.job_a.timestamp?.slice(0, 10) || 'N/A'}</span>
                </div>
              </div>
            </div>

            <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] p-5">
              <div className="flex items-center justify-between border-b border-[#1c1c20] pb-3 mb-3">
                <span className="text-[11px] font-mono text-[#10b981] uppercase tracking-wider">Comparison · Job B</span>
                {getStatusBadge(comparisonData.job_b.status)}
              </div>
              <h3 className="text-sm font-medium text-[#f4f4f5] font-mono">{comparisonData.job_b.id}</h3>
              <div className="grid grid-cols-2 gap-3 font-mono text-xs mt-3">
                <div>
                  <span className="text-[#71717a] block">Tables</span>
                  <span className="text-[#f4f4f5] tabular-nums">{comparisonData.job_b.tables_migrated || 0}</span>
                </div>
                <div>
                  <span className="text-[#71717a] block">Total Rows</span>
                  <span className="text-[#10b981] tabular-nums">{formatRows(comparisonData.job_b.rows_migrated || 0)}</span>
                </div>
                <div>
                  <span className="text-[#71717a] block">Duration</span>
                  <span className="text-[#f4f4f5] tabular-nums">{comparisonData.job_b.duration || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-[#71717a] block">Date</span>
                  <span className="text-[#f4f4f5] tabular-nums">{comparisonData.job_b.timestamp?.slice(0, 10) || 'N/A'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Metric Summary Diff Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1c1c20] border border-[#202024] rounded-lg bg-[#0c0c0e]">
            <div className="p-5 flex items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-mono text-[#71717a] uppercase">Rows Diff (B vs A)</span>
                <div className="text-lg font-medium font-mono mt-1 text-[#f4f4f5] flex items-center tabular-nums">
                  {comparisonData.summary_diff.rows_diff > 0 ? (
                    <span className="text-[#10b981] flex items-center">
                      <ArrowUpRight className="w-4 h-4 mr-1" /> +{formatRows(comparisonData.summary_diff.rows_diff)}
                    </span>
                  ) : comparisonData.summary_diff.rows_diff < 0 ? (
                    <span className="text-rose-400 flex items-center">
                      <ArrowDownRight className="w-4 h-4 mr-1" /> -{formatRows(Math.abs(comparisonData.summary_diff.rows_diff))}
                    </span>
                  ) : (
                    <span className="text-[#d4d4d8] flex items-center">
                      <Equal className="w-4 h-4 mr-1" /> 0 (Identical)
                    </span>
                  )}
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-[#141417] border border-[#222226] text-xs font-mono text-[#e4e4e7]">
                {comparisonData.summary_diff.rows_pct_change}% diff
              </span>
            </div>

            <div className="p-5 flex items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-mono text-[#71717a] uppercase">Tables Diff</span>
                <div className="text-lg font-medium font-mono mt-1 text-[#f4f4f5] tabular-nums">
                  {comparisonData.summary_diff.tables_diff >= 0 ? `+${comparisonData.summary_diff.tables_diff}` : comparisonData.summary_diff.tables_diff} tables
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-[#141417] border border-[#222226] text-xs font-mono text-[#a1a1aa]">
                Tables Count
              </span>
            </div>

            <div className="p-5">
              <span className="text-[11px] font-mono text-[#71717a] uppercase">Status Parity</span>
              <div className="text-lg font-medium font-mono mt-1">
                {comparisonData.summary_diff.status_match ? (
                  <span className="text-[#10b981] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Matched
                  </span>
                ) : (
                  <span className="text-amber-400 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4" /> Mismatched
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Per-Table Matrix */}
          <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#1c1c20] flex items-center gap-2">
              <Table className="w-4 h-4 text-[#a1a1aa]" />
              <h3 className="text-sm font-medium text-[#f4f4f5]">
                Per-Table Comparison Matrix ({comparisonData.matrix.length} Tables)
              </h3>
            </div>

            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-[#1c1c20] bg-[#0b0b0d] text-[#71717a] uppercase text-[11px] tracking-wider">
                    <th className="py-3 px-4 font-medium">Table Name</th>
                    <th className="py-3 px-4 font-medium">Job A Rows</th>
                    <th className="py-3 px-4 font-medium">Job B Rows</th>
                    <th className="py-3 px-4 font-medium">Difference</th>
                    <th className="py-3 px-4 font-medium">% Change</th>
                    <th className="py-3 px-4 font-medium">Checksum Integrity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18181b]">
                  {comparisonData.matrix.map(row => (
                    <tr key={row.table} className="hover:bg-[#111114] transition-colors">
                      <td className="py-3.5 px-4 font-medium text-[#f4f4f5]">{row.table}</td>
                      <td className="py-3.5 px-4 text-[#d4d4d8] tabular-nums">
                        {row.in_job_a ? formatRows(row.job_a_rows) : <span className="text-rose-400">N/A</span>}
                      </td>
                      <td className="py-3.5 px-4 text-[#d4d4d8] tabular-nums">
                        {row.in_job_b ? formatRows(row.job_b_rows) : <span className="text-rose-400">N/A</span>}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums">
                        {row.diff_rows > 0 ? (
                          <span className="text-[#10b981]">+{formatRows(row.diff_rows)}</span>
                        ) : row.diff_rows < 0 ? (
                          <span className="text-rose-400">-{formatRows(Math.abs(row.diff_rows))}</span>
                        ) : (
                          <span className="text-[#71717a]">0</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2 py-0.5 rounded text-[11px] ${
                          row.pct_diff > 0
                            ? 'bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/20'
                            : row.pct_diff < 0
                            ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                            : 'bg-[#141417] text-[#a1a1aa] border border-[#222226]'
                        }`}>
                          {row.pct_diff > 0 ? `+${row.pct_diff}%` : `${row.pct_diff}%`}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        {row.checksum_match ? (
                          <span className="text-[#10b981] inline-flex items-center gap-1.5 text-[11px]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Checksum Matched
                          </span>
                        ) : (
                          <span className="text-amber-400 inline-flex items-center gap-1.5 text-[11px]">
                            <AlertCircle className="w-3.5 h-3.5" /> Checksum Changed
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
