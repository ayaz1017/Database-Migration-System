import { create } from 'zustand'

const DEFAULT_STAGES = [
  { id: 'connect', label: 'Connect Source', status: 'pending' },
  { id: 'discovery', label: 'Extract Schema', status: 'pending' },
  { id: 'schema', label: 'Transform DDL', status: 'pending' },
  { id: 'data', label: 'Migrate Data', status: 'pending' },
  { id: 'validation', label: 'Data Verification', status: 'pending' },
  { id: 'objects', label: 'Migrate Objects', status: 'pending' },
]

export const useMigrationStore = create((set) => ({
  tables: {},
  migrationStatus: 'connecting', // connecting | running | completed | failed
  pipelineStages: DEFAULT_STAGES,
  logs: [],
  totalRows: 0,
  completedRows: 0,
  overallProgress: 0,
  rowsPerSec: 0,
  durationSeconds: null,
  startedAt: null,
  completedAt: null,

  // Actions
  setTables: (updater) => set((state) => {
    const nextTables = typeof updater === 'function' ? updater(state.tables) : updater
    const tableList = Object.values(nextTables)
    const totalRows = tableList.reduce((sum, t) => sum + (t.rows_total || 0), 0)
    const completedRows = tableList.reduce((sum, t) => sum + (t.rows_done || 0), 0)

    let overallProgress
    if (state.migrationStatus === 'completed') {
      overallProgress = 100
    } else {
      overallProgress = totalRows > 0 ? (completedRows / totalRows) * 100 : 0
      if (overallProgress >= 100) {
        overallProgress = 99
      }
      overallProgress = Math.round(overallProgress * 10) / 10
    }

    return {
      tables: nextTables,
      totalRows: Math.max(totalRows, completedRows),
      completedRows,
      overallProgress,
    }
  }),

  setMigrationStatus: (status) => set((state) => {
    const nextStatus = typeof status === 'function' ? status(state.migrationStatus) : status
    const now = Date.now()
    const startedAt = state.startedAt ?? (nextStatus === 'running' ? now : null)
    const completedAt = nextStatus === 'completed' || nextStatus === 'failed' ? (state.completedAt ?? now) : state.completedAt
    const overallProgress = nextStatus === 'completed' ? 100 : state.overallProgress

    return {
      migrationStatus: nextStatus,
      overallProgress,
      startedAt,
      completedAt,
    }
  }),

  completeJob: ({ durationSeconds = null, totalRows = null } = {}) => set((state) => {
    const now = Date.now()
    const nextTables = { ...state.tables }
    let reconciled = false

    for (const [key, tbl] of Object.entries(nextTables)) {
      if (tbl.status === 'running' || tbl.status === 'pending') {
        nextTables[key] = {
          ...tbl,
          status: 'completed',
          rows_done: tbl.rows_total > 0 ? tbl.rows_total : tbl.rows_done,
        }
        reconciled = true
      }
    }

    const tableList = Object.values(nextTables)
    const tableTotalRows = tableList.reduce((sum, t) => sum + (t.rows_total || 0), 0)
    const tableCompletedRows = tableList.reduce((sum, t) => sum + (t.rows_done || 0), 0)

    const finalCompletedRows =
      typeof totalRows === 'number' && totalRows > 0
        ? Math.max(totalRows, tableCompletedRows)
        : Math.max(tableCompletedRows, state.completedRows)
    const finalTotalRows = Math.max(tableTotalRows, finalCompletedRows, state.totalRows)

    return {
      tables: reconciled ? nextTables : state.tables,
      migrationStatus: 'completed',
      overallProgress: 100,
      completedRows: finalCompletedRows,
      totalRows: finalTotalRows,
      durationSeconds: typeof durationSeconds === 'number' ? durationSeconds : state.durationSeconds,
      completedAt: state.completedAt ?? now,
    }
  }),

  setPipelineStages: (updater) => set((state) => ({
    pipelineStages: typeof updater === 'function' ? updater(state.pipelineStages) : updater
  })),

  addLogsBatch: (newLogEntries) => set((state) => {
    if (!newLogEntries || newLogEntries.length === 0) return state

    const nonDuplicates = []
    let lastMsg = state.logs.length > 0 ? state.logs[state.logs.length - 1].msg : null
    let lastLevel = state.logs.length > 0 ? state.logs[state.logs.length - 1].level : null

    for (let i = 0; i < newLogEntries.length; i++) {
      const entry = newLogEntries[i]
      if (entry.msg === lastMsg && entry.level === lastLevel) {
        continue
      }
      nonDuplicates.push(entry)
      lastMsg = entry.msg
      lastLevel = entry.level
    }

    if (nonDuplicates.length === 0) return state

    const combined = state.logs.concat(nonDuplicates)
    const cappedLogs = combined.length > 500 ? combined.slice(-500) : combined
    return { logs: cappedLogs }
  }),

  setRowsPerSec: (val) => set({ rowsPerSec: val }),

  resetStore: () => set({
    tables: {},
    migrationStatus: 'connecting',
    pipelineStages: DEFAULT_STAGES,
    logs: [],
    totalRows: 0,
    completedRows: 0,
    overallProgress: 0,
    rowsPerSec: 0,
    durationSeconds: null,
    startedAt: null,
    completedAt: null,
  })
}))
