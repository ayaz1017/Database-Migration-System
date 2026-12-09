import { useEffect, useRef, useCallback } from 'react'
import { useMigrationStore } from '../store/useMigrationStore'

/**
 * Custom hook that connects to the backend WebSocket for a migration job
 * and streams real-time updates into the decoupled Zustand store.
 *
 * Performance Features:
 * - Throttles high-frequency log messages using requestAnimationFrame batching
 * - Decouples state updates into Zustand selectors so components only re-render for their slice
 * - Maintains auto-reconnect and heartbeat safety
 */
const stageAliasMap = {
  connect: 'connect',
  connect_source: 'connect',
  extract_schema: 'discovery',
  discovery: 'discovery',
  transform_ddl: 'schema',
  schema: 'schema',
  migrate_data: 'data',
  data: 'data',
  data_verification: 'validation',
  validation: 'validation',
  objects: 'objects',
  object_migration: 'objects',
}

const stageLabelMap = {
  connect: 'Connect Source',
  connect_source: 'Connect Source',
  extract_schema: 'Extract Schema',
  discovery: 'Extract Schema',
  transform_ddl: 'Transform DDL',
  schema: 'Transform DDL',
  migrate_data: 'Migrate Data',
  data: 'Migrate Data',
  data_verification: 'Data Verification',
  validation: 'Data Verification',
  objects: 'Migrate Objects',
  object_migration: 'Migrate Objects',
}

const stageOrder = ['connect', 'discovery', 'schema', 'data', 'validation', 'objects']

export default function useMigrationSocket(jobId) {
  const wsRef = useRef(null)
  const reconnectTimeoutRef = useRef(null)
  const incomingMessagesRef = useRef([])
  const animationFrameRef = useRef(null)
  const lastSampleRef = useRef({ time: 0, count: 0 })

  const {
    setTables,
    setMigrationStatus,
    completeJob,
    setPipelineStages,
    addLogsBatch,
    setRowsPerSec,
    resetStore
  } = useMigrationStore()

  const processMessageBatch = useCallback((batch) => {
    if (!batch || batch.length === 0) return

    const newLogs = []
    let updatedRowsPerSec = null
    let nextMigrationStatus = null
    const stageStatusMap = {} // stageId -> status
    const tableProgressUpdates = {} // tableName -> partial update
    let stageDetailsPayload = null

    for (let i = 0; i < batch.length; i++) {
      const data = batch[i]
      const step = data.step || ''
      const status = data.status || ''

      const level = data.level
        || (status === 'done' || status === 'completed' ? 'SUCCESS'
        : status === 'failed' || step === 'error' || data.type === 'error' ? 'ERROR'
        : 'INFO')

      const logMsg = data.message
        || (step === 'data' && data.table ? `Table "${data.table}": ${(data.rows_done || 0).toLocaleString()} / ${(data.rows_total || 0).toLocaleString()} rows` : null)
        || (step === 'discovery' && status === 'done' ? `Schema discovery complete — ${(data.tables || []).length} tables found` : null)
        || (step === 'schema' && status === 'done' ? `DDL generation complete — ${data.ddl_count || 0} statements` : null)
        || (step === 'validation' && status === 'done' ? `Validation complete — score: ${data.score ?? 'N/A'}` : null)
        || (step === 'completion' ? `Migration ${status}` : null)
        || (data.type === 'stage_update' && data.stage ? `${stageLabelMap[data.stage] || data.stage}: ${data.status || status}` : null)
        || (step ? `${stageLabelMap[step] || step}: ${status}` : null)
        || `Pipeline: ${status}`

      if (logMsg) {
        newLogs.push({
          id: `${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
          timestamp: new Date().toISOString().split('T')[1].slice(0, 12),
          level,
          msg: logMsg,
        })
      }

      // Track stage updates
      if (data.type === 'stage_update' && data.stage) {
        const normId = stageAliasMap[data.stage] || data.stage
        const targetStatus = data.status || status
        const finalStatus = targetStatus === 'in_progress' ? 'running' : targetStatus === 'done' ? 'completed' : targetStatus
        stageStatusMap[normId] = finalStatus
        if (data.stage === 'connect' || data.stage === 'connect_source') {
          nextMigrationStatus = 'running'
        }
      } else if (step) {
        const mappedStage = stageAliasMap[step]
        if (mappedStage) {
          if (status === 'running' || status === 'in_progress') {
            stageStatusMap[mappedStage] = 'running'
          } else if (status === 'done' || status === 'completed') {
            stageStatusMap[mappedStage] = 'completed'
          }
        }
      }

      // Track rows per second
      if (data.rows_per_second !== undefined && data.rows_per_second !== null && data.rows_per_second >= 0) {
        updatedRowsPerSec = Math.round(data.rows_per_second)
      } else if (data.rows_per_sec !== undefined && data.rows_per_sec !== null && data.rows_per_sec >= 0) {
        updatedRowsPerSec = Math.round(data.rows_per_sec)
      }

      // Track table progress
      if ((step === 'data' || data.type === 'table_progress' || data.table) && data.table) {
        tableProgressUpdates[data.table] = {
          name: data.table,
          rows_done: data.rows_done,
          rows_total: data.rows_total,
          status: data.status,
          level,
          message: data.message || data.error,
          object_type: data.object_type,
        }
      }

      // Track stage_details (discovery & validation report)
      if (data.type === 'stage_details' && (data.tables || data.table_details || data.report?.tables)) {
        stageDetailsPayload = data
      }

      // Track completion
      if (step === 'completion') {
        const finalStatus = (status || '').toLowerCase()
        if (finalStatus.includes('success') || finalStatus.includes('completed')) {
          nextMigrationStatus = 'completed'
        } else if (finalStatus.includes('fail')) {
          nextMigrationStatus = 'failed'
        } else {
          nextMigrationStatus = 'completed'
        }
      }

      if (step === 'error' || status === 'failed' || data.type === 'error') {
        nextMigrationStatus = 'failed'
      }
    }

    // 1. Commit accumulated logs
    if (newLogs.length > 0) {
      addLogsBatch(newLogs)
    }

    // 2. Commit stage updates in one shot
    const stageIdsUpdated = Object.keys(stageStatusMap)
    if (stageIdsUpdated.length > 0) {
      setPipelineStages(prev => prev.map((s) => {
        let currentStatus = s.status
        const sIdx = stageOrder.indexOf(s.id)

        for (const [stgId, stgStatus] of Object.entries(stageStatusMap)) {
          const targetIdx = stageOrder.indexOf(stgId)
          if (s.id === stgId) {
            currentStatus = stgStatus
          } else if (targetIdx >= 0 && sIdx < targetIdx && currentStatus !== 'completed') {
            currentStatus = 'completed'
          }
        }
        return currentStatus !== s.status ? { ...s, status: currentStatus } : s
      }))
    }

    // 3. Commit table updates in one shot
    const hasTableUpdates = Object.keys(tableProgressUpdates).length > 0 || stageDetailsPayload
    if (hasTableUpdates || nextMigrationStatus === 'completed') {
      setTables(prev => {
        const next = { ...prev }

        // Apply stage details if present
        if (stageDetailsPayload) {
          if (Array.isArray(stageDetailsPayload.table_details)) {
            for (const item of stageDetailsPayload.table_details) {
              if (!next[item.name]) {
                next[item.name] = { name: item.name, rows_done: 0, rows_total: item.rows_total || 0, status: 'pending', object_type: item.object_type || 'table' }
              } else if (!next[item.name].rows_total && item.rows_total) {
                next[item.name].rows_total = item.rows_total
              }
            }
          } else if (Array.isArray(stageDetailsPayload.tables)) {
            for (const name of stageDetailsPayload.tables) {
              if (!next[name]) {
                next[name] = { name, rows_done: 0, rows_total: 0, status: 'pending', object_type: 'table' }
              }
            }
          }
          if (Array.isArray(stageDetailsPayload.report?.tables)) {
            for (const item of stageDetailsPayload.report.tables) {
              const tName = item.table || item.name
              if (!tName) continue
              const prevTable = next[tName] || {}
              const srcRows = item.source_row_count ?? item.sourceRows ?? prevTable.rows_total ?? 0
              const tgtRows = item.target_row_count ?? item.targetRows ?? srcRows
              const matched = item.row_count_match !== false && item.checksum_match !== false
              next[tName] = {
                ...prevTable,
                name: tName,
                rows_total: Math.max(srcRows, tgtRows),
                rows_done: tgtRows,
                status: matched ? 'completed' : 'failed',
                object_type: prevTable.object_type || 'table',
              }
            }
          }
        }

        // Apply progress updates
        for (const [tableName, upd] of Object.entries(tableProgressUpdates)) {
          const prevTable = next[tableName] || {}
          const rows_done = upd.rows_done ?? prevTable.rows_done ?? 0
          const rows_total = upd.rows_total || prevTable.rows_total || 0
          let tableStatus = prevTable.status || 'pending'

          if (upd.status === 'failed' || upd.level === 'ERROR') {
            tableStatus = 'failed'
          } else if (upd.status === 'done' || upd.status === 'completed' || (rows_total > 0 && rows_done >= rows_total)) {
            tableStatus = 'completed'
          } else if (upd.status === 'running' || rows_done > 0) {
            tableStatus = 'running'
          }

          next[tableName] = {
            ...prevTable,
            name: tableName,
            rows_done,
            rows_total,
            status: tableStatus,
            message: upd.message || prevTable.message,
            object_type: upd.object_type || prevTable.object_type || 'table',
          }
        }

        // If completed status, mark all finished
        if (nextMigrationStatus === 'completed') {
          for (const [k, v] of Object.entries(next)) {
            const isFinished = (v.rows_total > 0 && v.rows_done >= v.rows_total) || v.status === 'completed' || v.status === 'running'
            const neverStarted = v.rows_done === 0 && v.status !== 'completed' && v.status !== 'failed' && v.status !== 'running'
            next[k] = {
              ...v,
              status: isFinished ? 'completed' : neverStarted ? 'skipped' : v.status,
              rows_done: isFinished ? (v.rows_total || v.rows_done) : v.rows_done
            }
          }
        }

        return next
      })
    }

    // 4. Commit rows per second
    if (updatedRowsPerSec !== null) {
      setRowsPerSec(updatedRowsPerSec)
    }

    // 5. Commit migration status
    if (nextMigrationStatus === 'completed') {
      completeJob()
    } else if (nextMigrationStatus !== null) {
      setMigrationStatus(nextMigrationStatus)
    }
  }, [addLogsBatch, setPipelineStages, setTables, setRowsPerSec, setMigrationStatus, completeJob])

  const scheduleBatchFlush = useCallback(() => {
    if (animationFrameRef.current) return
    animationFrameRef.current = requestAnimationFrame(() => {
      animationFrameRef.current = null
      const batch = incomingMessagesRef.current
      incomingMessagesRef.current = []
      processMessageBatch(batch)
    })
  }, [processMessageBatch])

  const enqueueLog = useCallback((level, msg) => {
    if (!msg) return
    incomingMessagesRef.current.push({
      type: 'log',
      level,
      message: msg,
    })
    scheduleBatchFlush()
  }, [scheduleBatchFlush])

  const handleMessage = useCallback((data) => {
    if (!data || data.type === 'ping' || data.type === 'pong') return
    incomingMessagesRef.current.push(data)
    scheduleBatchFlush()
  }, [scheduleBatchFlush])

  // Monitor rows/sec calculation
  const completedRows = useMigrationStore(state => state.completedRows)
  useEffect(() => {
    const now = Date.now()
    if (lastSampleRef.current.time === 0) {
      lastSampleRef.current = { time: now, count: completedRows }
      return
    }
    const dt = (now - lastSampleRef.current.time) / 1000
    if (dt >= 0.8) {
      const dRows = completedRows - lastSampleRef.current.count
      if (dRows >= 0 && dt > 0) {
        setRowsPerSec(Math.round(dRows / dt))
      }
      lastSampleRef.current = { time: now, count: completedRows }
    }
  }, [completedRows, setRowsPerSec])

  // REST polling fallback — catches completed migrations that the WebSocket missed
  useEffect(() => {
    if (!jobId) return
    let isCancelled = false
    let pollInterval = null

    async function pollJobStatus() {
      if (isCancelled) return
      const currentStatus = useMigrationStore.getState().migrationStatus
      const currentDuration = useMigrationStore.getState().durationSeconds
      // Stop polling once we've resolved the final state (and hydrated duration if available)
      if ((currentStatus === 'completed' && currentDuration !== null) || currentStatus === 'failed') {
        if (pollInterval) clearInterval(pollInterval)
        return
      }

      try {
        const token = localStorage.getItem('access_token') || ''
        const headers = { 'Content-Type': 'application/json' }
        if (token) headers['Authorization'] = `Bearer ${token}`

        const res = await fetch(`/api/migrations/${jobId}`, { headers })
        if (!res.ok) return
        const job = await res.json()

        const jobStatus = (job.status || '').toUpperCase()
        if (jobStatus === 'SUCCESS' || jobStatus.includes('COMPLETED')) {
          if (currentStatus !== 'completed') {
            enqueueLog('INFO', `Migration completed — ${job.tables_migrated || 0} tables, ${(job.total_rows || 0).toLocaleString()} rows in ${job.duration_seconds ? job.duration_seconds.toFixed(1) + 's' : 'N/A'}`)
            if (job.validation_report && job.validation_report.validation_score !== undefined) {
              enqueueLog('SUCCESS', `Validation score: ${job.validation_report.validation_score}%`)
            }
          }

          // Mark all pipeline stages as completed and reconcile final progress/stats
          setPipelineStages(prev => prev.map(s => ({ ...s, status: 'completed' })))
          completeJob({
            durationSeconds: typeof job.duration_seconds === 'number' ? job.duration_seconds : null,
            totalRows: typeof job.total_rows === 'number' ? job.total_rows : null,
          })

          if (pollInterval) clearInterval(pollInterval)
        } else if (jobStatus === 'FAILED' || jobStatus.includes('FAILED')) {
          enqueueLog('ERROR', `Migration failed: ${job.error || 'Unknown error'}`)
          setMigrationStatus('failed')
          if (pollInterval) clearInterval(pollInterval)
        }
        // If IN_PROGRESS, keep polling — the WebSocket may still deliver granular updates
      } catch {
        // Network error, retry on next poll
      }
    }

    // Start polling after a short delay to give WebSocket a chance first
    const startTimeout = setTimeout(() => {
      if (isCancelled) return
      pollJobStatus()
      pollInterval = setInterval(pollJobStatus, 3000)
    }, 2000)

    return () => {
      isCancelled = true
      clearTimeout(startTimeout)
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [jobId, enqueueLog, setMigrationStatus, completeJob, setPipelineStages])

  useEffect(() => {
    if (!jobId) return

    resetStore()
    let isCancelled = false

    function connect() {
      if (isCancelled) return

      const token = localStorage.getItem('access_token') || ''
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const wsUrl = `${protocol}//${window.location.host}/ws/migrations/${jobId}?token=${encodeURIComponent(token)}`

      const ws = new WebSocket(wsUrl)
      wsRef.current = ws

      ws.onopen = () => {
        enqueueLog('INFO', 'WebSocket connected — streaming live migration data...')
        if (token) {
          try {
            ws.send(JSON.stringify({ type: 'auth', token }))
          } catch {
            // ignore
          }
        }
        setMigrationStatus(prev => prev === 'connecting' ? 'running' : prev)
      }

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data)
          handleMessage(data)
        } catch {
          // Non-JSON message, ignore
        }
      }

      ws.onclose = () => {
        if (!isCancelled && useMigrationStore.getState().migrationStatus === 'running') {
          enqueueLog('WARN', 'WebSocket disconnected — reconnecting...')
          reconnectTimeoutRef.current = setTimeout(connect, 2000)
        }
      }

      ws.onerror = () => {}
    }

    connect()

    return () => {
      isCancelled = true
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current)
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null
        wsRef.current.close()
      }
    }
  }, [jobId, handleMessage, enqueueLog, resetStore, setMigrationStatus])
}
