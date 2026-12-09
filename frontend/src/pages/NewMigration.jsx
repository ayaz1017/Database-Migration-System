import { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Database, ArrowRight, ArrowLeft, AlertTriangle, RefreshCw, Layers, Check, Lock, X } from 'lucide-react'
import ObjectPicker from '../components/ObjectPicker'
import apiClient from '../apiClient'
import { API_BASE_URL } from '../config'
import OracleSetupGuide from '../components/OracleSetupGuide'

const SOURCE_DIALECTS = [
  { value: 'mssql', label: 'MSSQL' },
  { value: 'mysql', label: 'MYSQL' },
  { value: 'postgres', label: 'POSTGRES' },
  { value: 'oracle', label: 'ORACLE' },
]

const TARGET_DIALECTS = [
  { value: 'postgres', label: 'POSTGRES' },
  { value: 'mysql', label: 'MYSQL' },
  { value: 'mssql', label: 'MSSQL' },
  { value: 'oracle', label: 'ORACLE' },
]

export default function NewMigration() {
  const navigate = useNavigate()
  const sourceHostRef = useRef(null)
  const targetHostRef = useRef(null)

  const [source, setSource] = useState({ db_type: 'mssql', host: 'localhost', port: 1433, username: '', password: '', database: '' })
  const [target, setTarget] = useState({ db_type: 'postgres', host: 'localhost', port: 5432, username: '', password: '', database: '' })
  const [mode, setMode] = useState('full_load')
  const [options, setOptions] = useState({
    migrate_all_tables: true,
    selected_tables: [],
    fk_dependency_mode: 'auto_include',
    migrate_views: false,
    migrate_procedures: false,
    migrate_triggers: false,
    selected_views: [],
    selected_procedures: [],
    selected_triggers: [],
    migrate_data: true,
    apply_masking: false,
    validate_after: true,
    auto_fix: true,
    chunk_size: 5000,
    auto_backup: true,
    backup_before_migration: true,
    backup_after_migration: true,
    backup_source: true,
    auto_restore_on_failure: false
  })

  const [sourceTest, setSourceTest] = useState({ status: 'idle', msg: '' })
  const [targetTest, setTargetTest] = useState({ status: 'idle', msg: '' })
  const [errors, setErrors] = useState({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [migrationError, setMigrationError] = useState(null)

  const triggerError = (msg) => {
    setMigrationError(msg)
    setTimeout(() => {
      setMigrationError(null)
    }, 8000)
  }

  const validateConfig = (config) => {
    const errs = {}
    const host = (config.host || '').trim()
    const db = (config.database || '').trim()
    const user = (config.username || '').trim()
    const portVal = parseInt(config.port)

    if (!host) {
      errs.host = 'Host address is required.'
    } else if (!/^[a-zA-Z0-9.:-]+$/.test(host) && host !== 'localhost') {
      errs.host = 'Invalid host structure.'
    }

    if (!config.port) {
      errs.port = 'Port number is required.'
    } else if (isNaN(portVal) || portVal < 1 || portVal > 65535) {
      errs.port = 'Port must be between 1 and 65535.'
    }

    if (!db) {
      errs.database = 'Database name is required.'
    }

    if (!user) {
      errs.username = 'Username is required.'
    }

    return errs
  }

  const handleTestConnection = async (config, setTestState) => {
    const validationErrs = validateConfig(config)
    if (Object.keys(validationErrs).length > 0) {
      setTestState({ status: 'error', msg: 'Please fix configuration errors before testing: ' + Object.values(validationErrs).join(' ') })
      return
    }

    setTestState({ status: 'loading', msg: '' })
    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/test-db`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          db_type: config.db_type,
          host: config.host.trim(),
          port: parseInt(config.port) || 0,
          username: config.username.trim(),
          password: config.password,
          database: config.database.trim()
        })
      })
      if (res.ok) {
        setTestState({ status: 'success', msg: 'Connection established successfully.' })
      } else {
        const error = await res.json()
        setTestState({ status: 'error', msg: error.detail || `Could not connect to ${config.db_type} at ${config.host}:${config.port}. Check credentials.` })
      }
    } catch {
      setTestState({ status: 'error', msg: `Could not connect to ${config.db_type} at ${config.host}:${config.port}. Check credentials and firewall.` })
    }
  }

  const submitMigration = async () => {
    setIsSubmitting(true)

    try {
      const testRes = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/test-db`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          db_type: target.db_type,
          host: target.host.trim(),
          port: parseInt(target.port, 10) || 0,
          username: target.username.trim(),
          password: target.password,
          database: target.database.trim()
        })
      })
      if (!testRes.ok) {
        const errData = await testRes.json().catch(() => ({}))
        const errorMsg = errData.detail || 'Access denied or invalid target credentials.'
        triggerError(`Target Database Connection Failed: ${errorMsg}`)
        setIsSubmitting(false)
        return
      }
    } catch {
      triggerError(`Target Database Connection Check Failed: Could not connect to ${target.db_type} at ${target.host}:${target.port}`)
      setIsSubmitting(false)
      return
    }

    const jobId = `mig_${Date.now()}`

    const selectedViews = options.selected_views || []
    const selectedProcedures = options.selected_procedures || []
    const selectedTriggers = options.selected_triggers || []
    const selectedTables = options.selected_tables || []

    const autoBackupEnabled = options.auto_backup !== undefined ? !!options.auto_backup : true

    const migrationOptions = {
      ...options,
      selected_tables: selectedTables,
      migrate_all_tables: options.migrate_all_tables !== undefined ? options.migrate_all_tables : selectedTables.length === 0,
      migrate_views: selectedViews.length > 0 || !!options.migrate_views,
      migrate_procedures: selectedProcedures.length > 0 || !!options.migrate_procedures,
      migrate_triggers: selectedTriggers.length > 0 || !!options.migrate_triggers,
      selected_views: selectedViews,
      selected_procedures: selectedProcedures,
      selected_triggers: selectedTriggers,
      auto_approve_objects: true,
      auto_backup: autoBackupEnabled,
      backup_before_migration: autoBackupEnabled,
      backup_after_migration: autoBackupEnabled,
      backup_source: true,
      auto_restore_on_failure: autoBackupEnabled && !!options.auto_restore_on_failure,
      fk_dependency_mode: options.fk_dependency_mode || 'auto_include'
    }

    if (!migrationOptions.migrate_all_tables &&
        migrationOptions.selected_tables.length === 0 &&
        !migrationOptions.migrate_views &&
        !migrationOptions.migrate_procedures &&
        !migrationOptions.migrate_triggers) {
      triggerError('You must select at least one table or database object to migrate.')
      setIsSubmitting(false)
      return
    }

    const payload = {
      source: {
        ...source,
        port: parseInt(source.port, 10)
      },
      target: {
        ...target,
        port: parseInt(target.port, 10)
      },
      mode: mode || 'auto_include',
      auto_backup: autoBackupEnabled,
      options: migrationOptions,
      id: jobId
    }

    console.log('Migration payload:', JSON.stringify(payload, null, 2))

    try {
      const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/migrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        let errorMsg = 'Failed to start migration backend job.'
        if (typeof errData.detail === 'string') {
          errorMsg = errData.detail
        } else if (errData.detail && typeof errData.detail === 'object') {
          errorMsg = errData.detail.error || errData.detail.message || JSON.stringify(errData.detail)
        } else if (typeof errData.message === 'string') {
          errorMsg = errData.message
        }

        if (res.status === 401 || errorMsg.toLowerCase().includes('authenticated')) {
          triggerError('Authentication required. Please log in again.')
        } else {
          triggerError(`Migration failed to start: ${errorMsg}`)
        }
        setIsSubmitting(false)
        return
      }

      const data = await res.json()
      const actualJobId = data.job_id || jobId
      navigate(`/app/progress/${actualJobId}`, { state: { source, target, mode, options, id: actualJobId } })
    } catch (err) {
      console.error('[NewMigration] Error starting migration pipeline:', err)
      triggerError(`Network error starting migration: ${err.message}`)
      setIsSubmitting(false)
    }
  }

  const verifiedCount = (sourceTest.status === 'success' ? 1 : 0) + (targetTest.status === 'success' ? 1 : 0)

  const renderVerifyButton = (testState, onClick) => {
    const isSuccess = testState.status === 'success'
    const isError = testState.status === 'error'
    const isLoading = testState.status === 'loading'

    let btnClass = 'bg-[#141417] border-[#27272a] text-[#f4f4f5] hover:bg-[#1c1c21]'
    if (isSuccess) {
      btnClass = 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
    } else if (isError) {
      btnClass = 'bg-rose-500/10 border-rose-500/30 text-rose-400 hover:bg-rose-500/15'
    } else if (isLoading) {
      btnClass = 'bg-[#141417] border-[#27272a] text-[#a1a1aa] opacity-75 cursor-not-allowed'
    }

    return (
      <button
        type="button"
        disabled={isLoading}
        onClick={onClick}
        className={`w-full h-9 mt-4 rounded-md border text-xs font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-all duration-150 cursor-pointer ${btnClass}`}
      >
        {isLoading ? (
          <>
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#a1a1aa]" />
            <span>Verifying...</span>
          </>
        ) : isSuccess ? (
          <>
            <Check className="w-3.5 h-3.5 text-[#10b981]" />
            <span>Connected</span>
          </>
        ) : isError ? (
          <>
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
            <span>Retry Connection</span>
          </>
        ) : (
          <span>Verify Pipe</span>
        )}
      </button>
    )
  }

  const canLaunch =
    !isSubmitting &&
    (options.migrate_all_tables ||
      (options.selected_tables && options.selected_tables.length > 0) ||
      (options.selected_views && options.selected_views.length > 0) ||
      (options.selected_procedures && options.selected_procedures.length > 0) ||
      (options.selected_triggers && options.selected_triggers.length > 0))

  return (
    <div className="min-h-[calc(100vh-3.5rem)] lg:h-[calc(100vh-3.5rem)] w-full grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#18181b] bg-[#09090b] lg:overflow-hidden relative selection:bg-zinc-800 selection:text-white">

      {/* Error Toast Banner */}
      {migrationError && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 max-w-lg w-[calc(100%-2rem)] bg-[#0f0f12] text-[#f4f4f5] px-4 py-3 rounded-md shadow-2xl border border-rose-500/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span className="text-xs font-mono text-rose-200 truncate">{migrationError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {migrationError.includes('Authentication') && (
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="bg-white text-[#09090b] font-medium text-[11px] px-2.5 py-1 rounded hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                Log In
              </button>
            )}
            <button
              type="button"
              onClick={() => setMigrationError(null)}
              className="text-[#71717a] hover:text-[#f4f4f5] transition-colors p-1 cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ================= COLUMN 1: SOURCE & TARGET ENDPOINTS ================= */}
      <section className="lg:col-span-4 flex flex-col min-h-0 bg-[#09090b]">
        {/* Fixed Top Pane Header */}
        <div className="h-11 px-5 border-b border-[#18181b] bg-[#0b0b0d] flex items-center justify-between shrink-0">
          <span className="font-mono text-[11px] tracking-wider text-[#a1a1aa] uppercase">
            01 / ENDPOINTS
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#71717a]">
            {verifiedCount > 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
            )}
            <span className={verifiedCount === 2 ? 'text-[#10b981]' : ''}>
              {verifiedCount}/2 verified
            </span>
          </span>
        </div>

        {/* Scrollable Endpoint Configs */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6 custom-scrollbar">
          {/* SOURCE ENDPOINT */}
          <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-[#a1a1aa]" />
                <h2 className="text-sm font-medium text-[#f4f4f5]">Source Endpoint</h2>
              </div>
              <span className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider">
                EXTRACT
              </span>
            </div>

            {/* 4-Column Dialect Segmented Control */}
            <div className="grid grid-cols-4 gap-1 p-1 rounded-md bg-[#09090b] border border-[#1c1c20]">
              {SOURCE_DIALECTS.map((db) => {
                const isSelected = source.db_type === db.value
                return (
                  <button
                    key={db.value}
                    type="button"
                    onClick={() => setSource({ ...source, db_type: db.value })}
                    className={`rounded font-mono text-[11px] py-1.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#18181b] text-[#f4f4f5] border border-[#2e2e34] font-medium'
                        : 'text-[#71717a] hover:text-[#d4d4d8] border border-transparent'
                    }`}
                  >
                    {db.label}
                  </button>
                )
              })}
            </div>

            {/* Form Inputs */}
            <div className="space-y-3 mt-4">
              <div>
                <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                  Host
                </label>
                <input
                  ref={sourceHostRef}
                  type="text"
                  placeholder="e.g. source-db.local"
                  value={source.host}
                  onChange={e => {
                    setSource({ ...source, host: e.target.value })
                    if (errors.host) setErrors(prev => ({ ...prev, host: null }))
                  }}
                  className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                    errors.host ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                  }`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    placeholder={source.db_type === 'mssql' ? '1433' : source.db_type === 'mysql' ? '3306' : source.db_type === 'postgres' ? '5432' : '1521'}
                    value={source.port}
                    onChange={e => {
                      setSource({ ...source, port: e.target.value })
                      if (errors.port) setErrors(prev => ({ ...prev, port: null }))
                    }}
                    className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                      errors.port ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    {source.db_type === 'oracle' ? 'Service Name / PDB' : 'Database'}
                  </label>
                  <input
                    type="text"
                    placeholder={source.db_type === 'oracle' ? 'e.g. XEPDB1' : 'e.g. production_db'}
                    value={source.database}
                    onChange={e => {
                      setSource({ ...source, database: e.target.value })
                      if (errors.database) setErrors(prev => ({ ...prev, database: null }))
                    }}
                    className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                      errors.database ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder={source.db_type === 'oracle' ? 'e.g. SYSTEM' : source.db_type === 'mssql' ? 'e.g. sa' : 'e.g. root'}
                    value={source.username}
                    onChange={e => {
                      setSource({ ...source, username: e.target.value })
                      if (errors.username) setErrors(prev => ({ ...prev, username: null }))
                    }}
                    className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                      errors.username ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={source.password}
                    onChange={e => setSource({ ...source, password: e.target.value })}
                    className="w-full h-9 rounded-md bg-[#09090b] border border-[#222226] focus:border-[#52525b] px-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors"
                  />
                </div>
              </div>
            </div>

            {renderVerifyButton(sourceTest, () => handleTestConnection(source, setSourceTest))}

            {sourceTest.status === 'error' && (
              <div className="mt-3 p-2.5 bg-rose-500/10 border border-rose-500/25 rounded-md text-[11px] font-mono text-rose-400 leading-relaxed">
                {sourceTest.msg}
              </div>
            )}
          </div>

          {/* TARGET ENDPOINT */}
          <div className="border border-[#202024] rounded-lg bg-[#0c0c0e] p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-[#a1a1aa]" />
                <h2 className="text-sm font-medium text-[#f4f4f5]">Target Endpoint</h2>
              </div>
              <span className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider">
                LOAD
              </span>
            </div>

            {/* 4-Column Dialect Segmented Control */}
            <div className="grid grid-cols-4 gap-1 p-1 rounded-md bg-[#09090b] border border-[#1c1c20]">
              {TARGET_DIALECTS.map((db) => {
                const isSelected = target.db_type === db.value
                return (
                  <button
                    key={db.value}
                    type="button"
                    onClick={() => setTarget({ ...target, db_type: db.value })}
                    className={`rounded font-mono text-[11px] py-1.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#18181b] text-[#f4f4f5] border border-[#2e2e34] font-medium'
                        : 'text-[#71717a] hover:text-[#d4d4d8] border border-transparent'
                    }`}
                  >
                    {db.label}
                  </button>
                )
              })}
            </div>

            {/* Form Inputs */}
            <div className="space-y-3 mt-4">
              <div>
                <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                  Host
                </label>
                <input
                  ref={targetHostRef}
                  type="text"
                  placeholder="e.g. target-db.local"
                  value={target.host}
                  onChange={e => {
                    setTarget({ ...target, host: e.target.value })
                    if (errors.host) setErrors(prev => ({ ...prev, host: null }))
                  }}
                  className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                    errors.host ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                  }`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    placeholder={target.db_type === 'postgres' ? '5432' : target.db_type === 'mysql' ? '3306' : target.db_type === 'mssql' ? '1433' : '1521'}
                    value={target.port}
                    onChange={e => {
                      setTarget({ ...target, port: e.target.value })
                      if (errors.port) setErrors(prev => ({ ...prev, port: null }))
                    }}
                    className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                      errors.port ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    {target.db_type === 'oracle' ? 'Service Name / PDB' : 'Database'}
                  </label>
                  <input
                    type="text"
                    placeholder={target.db_type === 'oracle' ? 'e.g. XEPDB1' : 'e.g. migration_target'}
                    value={target.database}
                    onChange={e => {
                      setTarget({ ...target, database: e.target.value })
                      if (errors.database) setErrors(prev => ({ ...prev, database: null }))
                    }}
                    className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                      errors.database ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder={target.db_type === 'oracle' ? 'e.g. SYSTEM' : target.db_type === 'postgres' ? 'e.g. postgres' : 'e.g. root'}
                    value={target.username}
                    onChange={e => {
                      setTarget({ ...target, username: e.target.value })
                      if (errors.username) setErrors(prev => ({ ...prev, username: null }))
                    }}
                    className={`w-full h-9 rounded-md bg-[#09090b] border px-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors ${
                      errors.username ? 'border-rose-500/70' : 'border-[#222226] focus:border-[#52525b]'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#a1a1aa] mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={target.password}
                    onChange={e => setTarget({ ...target, password: e.target.value })}
                    className="w-full h-9 rounded-md bg-[#09090b] border border-[#222226] focus:border-[#52525b] px-3 text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors"
                  />
                </div>
              </div>
            </div>

            {renderVerifyButton(targetTest, () => handleTestConnection(target, setTargetTest))}

            {targetTest.status === 'error' && (
              <div className="mt-3 p-2.5 bg-rose-500/10 border border-rose-500/25 rounded-md text-[11px] font-mono text-rose-400 leading-relaxed">
                {targetTest.msg}
              </div>
            )}

            {target.db_type === 'oracle' && targetTest.status === 'success' && (
              <OracleSetupGuide username={target.username} />
            )}
          </div>
        </div>
      </section>

      {/* ================= COLUMN 2: ASSET CATALOG ================= */}
      <section className="lg:col-span-5 flex flex-col min-h-[420px] lg:min-h-0 bg-[#09090b]">
        {/* Fixed Top Pane Header */}
        <div className="h-11 px-5 border-b border-[#18181b] bg-[#0b0b0d] flex items-center justify-between shrink-0">
          <span className="font-mono text-[11px] tracking-wider text-[#a1a1aa] uppercase">
            02 / ASSET CATALOG
          </span>
          {sourceTest.status === 'success' ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#10b981]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
              <span>
                {options.migrate_all_tables
                  ? 'All tables'
                  : `${options.selected_tables?.length || 0} selected`}
              </span>
            </span>
          ) : (
            <span className="font-mono text-[11px] text-[#71717a]">Locked</span>
          )}
        </div>

        {/* Pane Body */}
        <div className="flex-1 min-h-0 flex flex-col relative">
          {sourceTest.status !== 'success' ? (
            <div
              className="flex-1 h-full flex flex-col items-center justify-center p-8 text-center"
              style={{
                backgroundImage: 'radial-gradient(#1a1a1f 1px, transparent 1px)',
                backgroundSize: '18px 18px',
              }}
            >
              <div className="w-9 h-9 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#71717a]">
                <Lock className="w-4 h-4" />
              </div>
              <h3 className="mt-3 font-mono text-xs uppercase tracking-wider text-[#d4d4d8]">
                Asset Catalog Locked
              </h3>
              <p className="mt-1.5 text-xs text-[#71717a] max-w-[240px] leading-relaxed">
                Verify source connection credentials to load discovered database objects.
              </p>
              <button
                type="button"
                onClick={() => sourceHostRef.current?.focus()}
                className="mt-4 text-xs font-medium text-[#e4e4e7] hover:text-[#ffffff] flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Verify source endpoint</span>
              </button>
            </div>
          ) : (
            <div className="flex-1 min-h-0 p-4 flex flex-col">
              <ObjectPicker
                sourceConfig={source}
                options={options}
                onOptionsChange={setOptions}
              />
            </div>
          )}
        </div>
      </section>

      {/* ================= COLUMN 3: PIPELINE SETTINGS ================= */}
      <section className="lg:col-span-3 flex flex-col min-h-[380px] lg:min-h-0 bg-[#09090b]">
        {/* Fixed Top Pane Header */}
        <div className="h-11 px-5 border-b border-[#18181b] bg-[#0b0b0d] flex items-center justify-between shrink-0">
          <span className="font-mono text-[11px] tracking-wider text-[#a1a1aa] uppercase">
            03 / PIPELINE SETTINGS
          </span>
          {targetTest.status === 'success' ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#10b981]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
              <span>Ready</span>
            </span>
          ) : (
            <span className="font-mono text-[11px] text-[#71717a]">Locked</span>
          )}
        </div>

        {/* Pane Body */}
        <div className="flex-1 min-h-0 flex flex-col relative">
          {targetTest.status !== 'success' ? (
            <div
              className="flex-1 h-full flex flex-col items-center justify-center p-8 text-center"
              style={{
                backgroundImage: 'radial-gradient(#1a1a1f 1px, transparent 1px)',
                backgroundSize: '18px 18px',
              }}
            >
              <div className="w-9 h-9 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#71717a]">
                <Lock className="w-4 h-4" />
              </div>
              <h3 className="mt-3 font-mono text-xs uppercase tracking-wider text-[#d4d4d8]">
                Settings Locked
              </h3>
              <p className="mt-1.5 text-xs text-[#71717a] max-w-[240px] leading-relaxed">
                Verify target endpoint credentials to configure sync parameters.
              </p>
              <button
                type="button"
                onClick={() => targetHostRef.current?.focus()}
                className="mt-4 text-xs font-medium text-[#e4e4e7] hover:text-[#ffffff] flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Verify target endpoint</span>
              </button>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col">
              {/* Scrollable Settings */}
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6 custom-scrollbar">
                {/* Sync Strategy */}
                <div>
                  <label className="block font-mono text-[10px] text-[#71717a] uppercase tracking-wider mb-3">
                    Sync Strategy
                  </label>
                  <div className="space-y-2">
                    {['full_load', 'cdc', 'full_then_cdc'].map((m) => {
                      const isSelected = mode === m
                      const labels = {
                        full_load: { title: 'Bulk Snapshot', desc: 'One-time load via parallel keyset workers.' },
                        cdc: { title: 'CDC Sync', desc: 'Incremental WAL / binlog stream capture.' },
                        full_then_cdc: { title: 'Hybrid Sync', desc: 'Snapshot followed by continuous CDC.' },
                      }
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMode(m)}
                          className={`w-full text-left rounded-md p-3 border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#141417] border-[#52525b]'
                              : 'bg-[#0c0c0e] border-[#202024] hover:border-[#2e2e34]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className={`text-xs font-mono font-medium ${isSelected ? 'text-[#f4f4f5]' : 'text-[#a1a1aa]'}`}>
                              {labels[m].title}
                            </span>
                            <div
                              className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                                isSelected ? 'border-[#10b981]' : 'border-[#27272a]'
                              }`}
                            >
                              {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />}
                            </div>
                          </div>
                          <p className="mt-1 text-[11px] text-[#71717a] leading-relaxed">
                            {labels[m].desc}
                          </p>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Execution Rules */}
                <div className="pt-4 border-t border-[#18181b] space-y-2">
                  <label className="block font-mono text-[10px] text-[#71717a] uppercase tracking-wider mb-2">
                    Execution Rules
                  </label>

                  {[
                    { key: 'auto_fix', label: 'Auto-fix minor DDL validation mismatches' },
                    { key: 'validate_after', label: 'Validate row count sweeps after stream' },
                    { key: 'migrate_data', label: 'Migrate raw table datasets' },
                    { key: 'apply_masking', label: 'Apply Data Masking Rules (PII)' },
                  ].map((rule) => (
                    <label
                      key={rule.key}
                      className="flex items-start gap-2.5 cursor-pointer p-1.5 rounded hover:bg-[#111114] transition-colors"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 w-3.5 h-3.5 bg-[#09090b] border border-[#27272a] rounded accent-zinc-200 cursor-pointer"
                        checked={options[rule.key]}
                        onChange={e => setOptions({ ...options, [rule.key]: e.target.checked })}
                      />
                      <span className="text-xs text-[#a1a1aa] hover:text-[#e4e4e7] leading-snug">
                        {rule.label}
                      </span>
                    </label>
                  ))}

                  {(options.migrate_views || options.migrate_procedures || options.migrate_triggers) && (
                    <div className="mt-3 p-3 rounded-md border border-[#27272a] bg-[#0f0f12] text-[11px] font-mono text-[#a1a1aa] flex items-start gap-2.5">
                      <Layers className="w-4 h-4 text-[#10b981] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-medium text-[#f4f4f5] mb-0.5">AST Transcompiler Active</div>
                        <span className="text-[#71717a]">Views and procedures compile with validation checks.</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Backup Policy */}
                <div className="pt-4 border-t border-[#18181b] space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="font-mono text-[10px] text-[#71717a] uppercase tracking-wider">
                      Backup Policy
                    </label>
                    <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                      options.auto_backup
                        ? 'bg-[#10b981]/10 border-[#10b981]/25 text-[#10b981]'
                        : 'bg-[#141417] border-[#222226] text-[#71717a]'
                    }`}>
                      {options.auto_backup ? 'Protected' : 'Disabled'}
                    </span>
                  </div>

                  {(() => {
                    const fmtDialect = (d) => ({
                      mysql: 'MySQL',
                      postgres: 'PostgreSQL',
                      postgresql: 'PostgreSQL',
                      mssql: 'MSSQL',
                      oracle: 'Oracle',
                    }[(d || '').toLowerCase()] || (d || 'Source').toUpperCase())

                    const srcName = fmtDialect(source.db_type)
                    const tgtName = fmtDialect(target.db_type)
                    const isAuto = !!options.auto_backup

                    return (
                      <div className="rounded-md border border-[#202024] bg-[#0c0c0e] p-3 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#f4f4f5]">
                              Auto-Backup (Pre &amp; Post)
                            </div>
                            <p className="text-[11px] text-[#71717a] mt-0.5 leading-relaxed">
                              {isAuto
                                ? `Backs up ${srcName} before cutover, then ${tgtName} after completion.`
                                : `Automatic ${srcName} pre-cutover and ${tgtName} post-migration backups disabled.`}
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isAuto}
                            aria-label="Auto-Backup (Pre & Post)"
                            onClick={() =>
                              setOptions(prev => ({
                                ...prev,
                                auto_backup: !prev.auto_backup,
                                backup_before_migration: !prev.auto_backup,
                                backup_after_migration: !prev.auto_backup,
                              }))
                            }
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer focus:outline-none ${
                              isAuto
                                ? 'bg-[#10b981] border-[#10b981]'
                                : 'bg-[#18181b] border-[#27272a]'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform duration-150 ${
                                isAuto
                                  ? 'translate-x-4 bg-[#09090b]'
                                  : 'translate-x-0.5 bg-[#71717a]'
                              }`}
                            />
                          </button>
                        </div>

                        {isAuto && (
                          <label className="flex items-start gap-2 pt-2 border-t border-[#18181b] cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5 w-3.5 h-3.5 bg-[#09090b] border border-[#27272a] rounded accent-[#10b981] cursor-pointer"
                              checked={!!options.auto_restore_on_failure}
                              onChange={e => setOptions({ ...options, auto_restore_on_failure: e.target.checked })}
                            />
                            <span className="text-[11px] text-[#a1a1aa] hover:text-[#e4e4e7] leading-snug">
                              Auto-restore source database if cutover fails
                            </span>
                          </label>
                        )}
                      </div>
                    )
                  })()}
                </div>
              </div>

              {/* Sticky Launch Action */}
              <div className="p-5 border-t border-[#18181b] bg-[#0b0b0d] shrink-0">
                <button
                  type="button"
                  disabled={!canLaunch}
                  onClick={submitMigration}
                  className="w-full h-10 rounded-md bg-[#ffffff] text-[#09090b] hover:bg-[#e4e4e7] active:scale-[0.98] text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-150"
                >
                  <span>{isSubmitting ? 'Initializing Pipeline...' : 'Launch Migration'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
