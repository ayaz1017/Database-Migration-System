import { useState, useEffect, useMemo, useCallback, memo } from 'react'
import apiClient from '../apiClient'
import { Search, Database, CheckSquare, Square, RefreshCw, AlertCircle, Code, Eye, Zap, Layers, Network } from 'lucide-react'
import { API_BASE_URL } from '../config'

// Memoized Table Row Item
const TableRowItem = memo(function TableRowItem({
  table,
  isManual,
  isAuto,
  isBlocked,
  autoReason,
  onToggle
}) {
  const selected = isManual || isAuto
  const hasFKs = table.has_foreign_keys_to?.length > 0
  const hasRefs = table.referenced_by?.length > 0

  return (
    <tr className={`group transition-colors ${selected ? (isAuto ? 'bg-[#10b981]/5 hover:bg-[#10b981]/10' : 'bg-[#141417] hover:bg-[#18181b]') : 'hover:bg-[#111114]'}`}>
      <td className="px-4 py-2.5 text-center">
        <button 
          type="button"
          className="cursor-pointer mt-1 relative" 
          onClick={() => onToggle(table.name, !isManual)}
        >
          {isAuto && !isManual ? (
            <CheckSquare className="w-4 h-4 text-[#10b981]" />
          ) : selected ? (
            <CheckSquare className="w-4 h-4 text-[#f4f4f5]" />
          ) : (
            <Square className="w-4 h-4 text-[#52525b] group-hover:text-[#a1a1aa] transition-colors" />
          )}
        </button>
      </td>
      <td className="px-4 py-2.5">
        <div className="flex items-center space-x-2.5">
          <Database className={`w-3.5 h-3.5 ${selected ? (isAuto ? 'text-[#10b981]' : 'text-[#e4e4e7]') : 'text-[#52525b]'} transition-colors`} />
          <span className={`font-medium ${selected ? 'text-[#f4f4f5]' : 'text-[#a1a1aa]'} transition-colors`}>{table.name}</span>
          
          {isAuto && (
            <div className="group/tooltip relative inline-flex">
              <span className="px-1.5 py-0.5 rounded bg-[#10b981]/10 text-[#10b981] text-[9px] uppercase tracking-wider font-medium cursor-help border border-[#10b981]/25">
                Auto-Added
              </span>
              <div className="absolute left-0 bottom-full mb-2 hidden group-hover/tooltip:block w-48 bg-[#0f0f12] text-[#e4e4e7] text-[10px] p-2 rounded shadow-xl border border-[#222226] z-50">
                {autoReason || 'Added due to dependency rules.'}
              </div>
            </div>
          )}
          
          {isBlocked && (
            <div className="group/tooltip relative inline-flex">
              <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 text-[9px] uppercase tracking-wider font-medium cursor-help border border-rose-500/25">
                Blocked
              </span>
              <div className="absolute left-0 bottom-full mb-2 hidden group-hover/tooltip:block w-48 bg-[#0f0f12] text-[#e4e4e7] text-[10px] p-2 rounded shadow-xl border border-[#222226] z-50">
                Strict mode failed due to missing dependency.
              </div>
            </div>
          )}
        </div>
      </td>
      <td className="px-4 py-2.5">
        {(hasFKs || hasRefs) && (
          <div className="group/deps relative inline-flex items-center space-x-1.5 text-[#71717a] cursor-pointer hover:text-[#e4e4e7] transition-colors">
            <Network className="w-3.5 h-3.5" />
            <span className="text-[10px] font-medium">{(table.has_foreign_keys_to?.length || 0) + (table.referenced_by?.length || 0)}</span>
            
            <div className="absolute left-0 bottom-full mb-2 hidden group-hover/deps:block w-64 bg-[#0f0f12] text-[#e4e4e7] p-3 rounded shadow-xl border border-[#222226] z-50">
              {hasFKs && (
                <div className="mb-2">
                  <div className="text-[10px] uppercase text-[#71717a] mb-1">Depends on</div>
                  <div className="text-[11px] font-mono leading-tight">{table.has_foreign_keys_to.join(', ')}</div>
                </div>
              )}
              {hasRefs && (
                <div>
                  <div className="text-[10px] uppercase text-[#71717a] mb-1">Referenced by</div>
                  <div className="text-[11px] font-mono leading-tight">{table.referenced_by.join(', ')}</div>
                </div>
              )}
            </div>
          </div>
        )}
      </td>
      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#d4d4d8]">{(table.row_count || 0).toLocaleString()}</td>
    </tr>
  )
})

// Memoized View Row Item
const ViewRowItem = memo(function ViewRowItem({ item, selected, onToggle }) {
  return (
    <tr className={`group transition-colors ${selected ? 'bg-[#141417] hover:bg-[#18181b]' : 'hover:bg-[#111114]'}`}>
      <td className="px-4 py-2.5 text-center">
        <button type="button" className="cursor-pointer mt-1" onClick={() => onToggle('view', item.name, !selected)}>
          {selected ? <CheckSquare className="w-4 h-4 text-[#f4f4f5]" /> : <Square className="w-4 h-4 text-[#52525b] group-hover:text-[#a1a1aa] transition-colors" />}
        </button>
      </td>
      <td className="px-4 py-2.5">
        <div className="flex items-center space-x-2.5">
          <Eye className={`w-3.5 h-3.5 ${selected ? 'text-[#e4e4e7]' : 'text-[#52525b]'} transition-colors`} />
          <span className={`font-medium ${selected ? 'text-[#f4f4f5]' : 'text-[#a1a1aa]'} transition-colors`}>{item.name}</span>
        </div>
      </td>
      <td className="px-4 py-2.5 text-right">
        <span className="px-1.5 py-0.5 rounded bg-[#10b981]/10 text-[#10b981] font-medium border border-[#10b981]/20 text-[10px]">LOW</span>
      </td>
    </tr>
  )
})

// Memoized Procedure Row Item
const ProcedureRowItem = memo(function ProcedureRowItem({ item, selected, onToggle }) {
  const isHigh = item.complexity_estimate === 'high'
  const isLow = item.complexity_estimate === 'low'
  const badgeColor = isHigh ? 'bg-error-muted text-error border-error/20' : (isLow ? 'bg-success-muted text-success border-success/20' : 'bg-warning-muted text-warning border-warning/20')

  return (
    <tr className={`group transition-colors ${selected ? 'bg-[#141417] hover:bg-[#18181b]' : 'hover:bg-[#111114]'}`}>
      <td className="px-4 py-2.5 text-center">
        <button type="button" className="cursor-pointer mt-1" onClick={() => onToggle('procedure', item.name, !selected)}>
          {selected ? <CheckSquare className="w-4 h-4 text-[#f4f4f5]" /> : <Square className="w-4 h-4 text-[#52525b] group-hover:text-[#a1a1aa] transition-colors" />}
        </button>
      </td>
      <td className="px-4 py-2.5">
        <div className="flex items-center space-x-2.5">
          <Code className={`w-3.5 h-3.5 ${selected ? 'text-[#e4e4e7]' : 'text-[#52525b]'} transition-colors`} />
          <span className={`font-medium ${selected ? 'text-[#f4f4f5]' : 'text-[#a1a1aa]'} transition-colors`}>{item.name}</span>
        </div>
      </td>
      <td className="px-4 py-2.5 text-right">
        <span className={`px-1.5 py-0.5 rounded font-medium border text-[10px] uppercase tracking-wider ${badgeColor}`}>
          {item.complexity_estimate || 'MEDIUM'}
        </span>
      </td>
    </tr>
  )
})

// Memoized Trigger Row Item
const TriggerRowItem = memo(function TriggerRowItem({ item, selected, onToggle }) {
  const isHigh = item.complexity_estimate === 'high'
  const isLow = item.complexity_estimate === 'low'
  const badgeColor = isHigh ? 'bg-error-muted text-error border-error/20' : (isLow ? 'bg-success-muted text-success border-success/20' : 'bg-warning-muted text-warning border-warning/20')

  return (
    <tr className={`group transition-colors ${selected ? 'bg-[#141417] hover:bg-[#18181b]' : 'hover:bg-[#111114]'}`}>
      <td className="px-4 py-2.5 text-center">
        <button type="button" className="cursor-pointer mt-1" onClick={() => onToggle('trigger', item.name, !selected)}>
          {selected ? <CheckSquare className="w-4 h-4 text-[#f4f4f5]" /> : <Square className="w-4 h-4 text-[#52525b] group-hover:text-[#a1a1aa] transition-colors" />}
        </button>
      </td>
      <td className="px-4 py-2.5">
        <div className="flex items-center space-x-2.5">
          <Zap className={`w-3.5 h-3.5 ${selected ? 'text-[#e4e4e7]' : 'text-[#52525b]'} transition-colors`} />
          <span className={`font-medium ${selected ? 'text-[#f4f4f5]' : 'text-[#a1a1aa]'} transition-colors`}>{item.name}</span>
        </div>
      </td>
      <td className="px-4 py-2.5 text-right">
        <span className={`px-1.5 py-0.5 rounded font-medium border text-[10px] uppercase tracking-wider ${badgeColor}`}>
          {item.complexity_estimate || 'MEDIUM'}
        </span>
      </td>
    </tr>
  )
})

const ObjectPicker = ({ sourceConfig, options = {}, onOptionsChange }) => {
  const [activeTab, setActiveTab] = useState('tables')
  const [searchTerm, setSearchTerm] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  
  const [tables, setTables] = useState([])
  const [objects, setObjects] = useState({
    views: [],
    procedures: [],
    triggers: []
  })

  const [dependencyResolution, setDependencyResolution] = useState(null)
  const [isResolving, setIsResolving] = useState(false)

  // Initialization: fetch tables and objects
  useEffect(() => {
    let isCancelled = false

    const discoverAll = async () => {
      setLoading(true)
      try {
        const [tablesRes, objectsRes] = await Promise.all([
          apiClient.fetchWithAuth(`${API_BASE_URL}/api/discover/tables`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sourceConfig)
          }),
          apiClient.fetchWithAuth(`${API_BASE_URL}/api/discover/objects`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sourceConfig)
          })
        ])

        if (!tablesRes.ok) throw new Error(await tablesRes.text())
        
        const tablesData = await tablesRes.json()
        if (isCancelled) return

        setTables(tablesData.tables || [])
        
        if (objectsRes.ok) {
          const objectsData = await objectsRes.json()
          if (!isCancelled) {
            setObjects(objectsData || { views: [], procedures: [], triggers: [] })
          }
        }
        
        // Default to migrate all tables
        onOptionsChange(prev => ({
          ...prev,
          migrate_all_tables: prev.migrate_all_tables !== undefined ? prev.migrate_all_tables : true,
          raw_selected_tables: prev.raw_selected_tables || [],
          selected_tables: prev.selected_tables || [],
          migrate_views: prev.migrate_views || false,
          migrate_procedures: prev.migrate_procedures || false,
          migrate_triggers: prev.migrate_triggers || false,
          selected_views: prev.selected_views || [],
          selected_procedures: prev.selected_procedures || [],
          selected_triggers: prev.selected_triggers || []
        }))

      } catch (err) {
        if (!isCancelled) setError(err.message)
      } finally {
        if (!isCancelled) setLoading(false)
      }
    }

    if (sourceConfig && sourceConfig.host) {
      discoverAll()
    }

    return () => {
      isCancelled = true
    }
  }, [sourceConfig.db_type, sourceConfig.host, sourceConfig.port, sourceConfig.username, sourceConfig.database])

  // Resolve Dependencies whenever raw selection or mode changes
  useEffect(() => {
    if (options.migrate_all_tables || !tables.length) {
      if (options.migrate_all_tables && tables.length > 0) {
        const allTableNames = tables.map(t => t.name)
        if (JSON.stringify(options.selected_tables) !== JSON.stringify(allTableNames)) {
          onOptionsChange(prev => ({ ...prev, selected_tables: allTableNames, raw_selected_tables: [] }))
        }
      }
      return
    }

    let isCancelled = false

    const resolveDependencies = async () => {
      setIsResolving(true)
      try {
        const bodyData = {
          config: {
            db_type: sourceConfig.db_type,
            host: sourceConfig.host,
            port: parseInt(sourceConfig.port) || 0,
            username: sourceConfig.username,
            password: sourceConfig.password,
            database: sourceConfig.database
          },
          selected_tables: options.raw_selected_tables || [],
          fk_dependency_mode: options.fk_dependency_mode || 'auto_include'
        }

        const res = await apiClient.fetchWithAuth(`${API_BASE_URL}/api/discover/resolve_dependencies`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyData)
        })
        
        if (res.ok && !isCancelled) {
          const resolution = await res.json()
          setDependencyResolution(resolution)
          if (JSON.stringify(options.selected_tables) !== JSON.stringify(resolution.final_table_set)) {
            onOptionsChange(prev => ({ ...prev, selected_tables: resolution.final_table_set }))
          }
        }
      } catch (err) {
        console.error("Failed to resolve dependencies", err)
      } finally {
        if (!isCancelled) setIsResolving(false)
      }
    }
    
    if (options.raw_selected_tables) {
      resolveDependencies()
    }

    return () => {
      isCancelled = true
    }
  }, [JSON.stringify(options.raw_selected_tables), options.fk_dependency_mode, options.migrate_all_tables, tables.length])

  const activeDependencyResolution = (options.migrate_all_tables || !tables.length) ? null : dependencyResolution

  // O(1) Sets for fast lookups
  const rawSelectedSet = useMemo(() => new Set(options.raw_selected_tables || []), [options.raw_selected_tables])
  const selectedTablesSet = useMemo(() => new Set(options.selected_tables || []), [options.selected_tables])
  const autoAddedSet = useMemo(() => new Set(activeDependencyResolution?.auto_added || []), [activeDependencyResolution?.auto_added])
  const missingDepsSet = useMemo(() => new Set(activeDependencyResolution?.missing_dependencies || []), [activeDependencyResolution?.missing_dependencies])
  const isDependencyBlocked = activeDependencyResolution?.blocked || false

  const selectedViewsSet = useMemo(() => new Set(options.selected_views || []), [options.selected_views])
  const selectedProceduresSet = useMemo(() => new Set(options.selected_procedures || []), [options.selected_procedures])
  const selectedTriggersSet = useMemo(() => new Set(options.selected_triggers || []), [options.selected_triggers])

  // Table selection handlers
  const handleSelectAllTables = useCallback((checked) => {
    onOptionsChange(prev => ({ ...prev, migrate_all_tables: checked, raw_selected_tables: [] }))
  }, [onOptionsChange])

  const handleSelectTable = useCallback((name, checked) => {
    if (options.migrate_all_tables) {
      const newRaw = tables.map(t => t.name).filter(t => t !== name)
      onOptionsChange(prev => ({ ...prev, migrate_all_tables: false, raw_selected_tables: newRaw }))
      return
    }

    let newRaw = [...(options.raw_selected_tables || [])]
    if (checked) {
      if (!newRaw.includes(name)) newRaw.push(name)
    } else {
      newRaw = newRaw.filter(t => t !== name)
    }
    
    if (newRaw.length === tables.length) {
      onOptionsChange(prev => ({ ...prev, migrate_all_tables: true, raw_selected_tables: [] }))
    } else {
      onOptionsChange(prev => ({ ...prev, migrate_all_tables: false, raw_selected_tables: newRaw }))
    }
  }, [options.migrate_all_tables, options.raw_selected_tables, tables, onOptionsChange])

  // Object selection handlers
  const handleSelectObject = useCallback((type, name, checked) => {
    if (type === 'view') {
      let selected = [...(options.selected_views || [])]
      selected = checked ? [...selected, name] : selected.filter(v => v !== name)
      onOptionsChange(prev => ({ ...prev, selected_views: selected, migrate_views: selected.length > 0 }))
    } else if (type === 'procedure') {
      let selected = [...(options.selected_procedures || [])]
      selected = checked ? [...selected, name] : selected.filter(p => p !== name)
      onOptionsChange(prev => ({ ...prev, selected_procedures: selected, migrate_procedures: selected.length > 0 }))
    } else if (type === 'trigger') {
      let selected = [...(options.selected_triggers || [])]
      selected = checked ? [...selected, name] : selected.filter(t => t !== name)
      onOptionsChange(prev => ({ ...prev, selected_triggers: selected, migrate_triggers: selected.length > 0 }))
    }
  }, [options.selected_views, options.selected_procedures, options.selected_triggers, onOptionsChange])

  const toggleMigrationType = useCallback((type, enabled) => {
    if (type === 'view') {
      onOptionsChange(prev => ({ ...prev, migrate_views: enabled, selected_views: enabled ? objects.views.map(o => o.name) : [] }))
    } else if (type === 'procedure') {
      onOptionsChange(prev => ({ ...prev, migrate_procedures: enabled, selected_procedures: enabled ? objects.procedures.map(o => o.name) : [] }))
    } else if (type === 'trigger') {
      onOptionsChange(prev => ({ ...prev, migrate_triggers: enabled, selected_triggers: enabled ? objects.triggers.map(o => o.name) : [] }))
    }
  }, [objects.views, objects.procedures, objects.triggers, onOptionsChange])

  // Memoized filtered lists
  const filteredTables = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return tables
    return tables.filter(t => t.name.toLowerCase().includes(term))
  }, [tables, searchTerm])

  const filteredViews = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return objects.views
    return objects.views.filter(o => o.name.toLowerCase().includes(term))
  }, [objects.views, searchTerm])

  const filteredProcedures = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return objects.procedures
    return objects.procedures.filter(o => o.name.toLowerCase().includes(term))
  }, [objects.procedures, searchTerm])

  const filteredTriggers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return objects.triggers
    return objects.triggers.filter(o => o.name.toLowerCase().includes(term))
  }, [objects.triggers, searchTerm])

  // Summary computations
  const resolvedCount = options.selected_tables?.length || 0

  const { resolvedRows, resolvedSizeMB } = useMemo(() => {
    if (!options.selected_tables || options.selected_tables.length === 0) {
      return { resolvedRows: 0, resolvedSizeMB: 0 }
    }
    let rows = 0
    let size = 0
    for (const t of tables) {
      if (selectedTablesSet.has(t.name)) {
        rows += t.row_count || 0
        size += t.estimated_size_mb || 0
      }
    }
    return { resolvedRows: rows, resolvedSizeMB: size }
  }, [tables, selectedTablesSet, options.selected_tables])

  let isAllSelected = false
  let isPartiallySelected = false
  let selectedCount = 0
  let totalCount = 0
  
  if (activeTab === 'tables') {
    isAllSelected = options.migrate_all_tables || (tables.length > 0 && options.selected_tables?.length === tables.length)
    isPartiallySelected = !isAllSelected && options.selected_tables?.length > 0
    selectedCount = resolvedCount
    totalCount = tables.length
  } else if (activeTab === 'views') {
    isAllSelected = options.migrate_views
    selectedCount = options.migrate_views ? (options.selected_views?.length || objects.views.length) : 0
    totalCount = objects.views.length
  } else if (activeTab === 'procedures') {
    isAllSelected = options.migrate_procedures
    selectedCount = options.migrate_procedures ? (options.selected_procedures?.length || objects.procedures.length) : 0
    totalCount = objects.procedures.length
  } else if (activeTab === 'triggers') {
    isAllSelected = options.migrate_triggers
    selectedCount = options.migrate_triggers ? (options.selected_triggers?.length || objects.triggers.length) : 0
    totalCount = objects.triggers.length
  }

  const handleGlobalSelectAll = useCallback(() => {
    if (activeTab === 'tables') handleSelectAllTables(!isAllSelected)
    else if (activeTab === 'views') toggleMigrationType('view', !isAllSelected)
    else if (activeTab === 'procedures') toggleMigrationType('procedure', !isAllSelected)
    else if (activeTab === 'triggers') toggleMigrationType('trigger', !isAllSelected)
  }, [activeTab, isAllSelected, handleSelectAllTables, toggleMigrationType])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 h-full min-h-[320px] text-[#71717a] space-y-3 bg-[#0c0c0e] border border-[#202024] rounded-lg w-full">
        <RefreshCw className="w-5 h-5 animate-spin text-[#a1a1aa]" />
        <p className="font-mono text-xs tracking-wider uppercase text-[#a1a1aa]">Discovering database schemas &amp; assets...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-5 bg-rose-500/10 border border-rose-500/25 rounded-lg text-rose-400 flex items-start space-x-3 w-full">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
        <div>
          <h3 className="font-medium text-xs text-[#f4f4f5]">Asset Discovery Failed</h3>
          <p className="text-xs font-mono mt-1 text-rose-300">{error}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 w-full h-full min-h-0">
      
      {/* Summary Bar */}
      <div className="w-full bg-[#0c0c0e] border border-[#202024] px-4 py-3 rounded-md flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center space-x-5">
          <div>
            <span className="block text-[10px] font-mono text-[#71717a] uppercase tracking-wider mb-0.5">Tables</span>
            <div className="text-sm font-mono font-medium text-[#f4f4f5] flex items-baseline space-x-1">
              <span className="tabular-nums">{resolvedCount}</span>
              <span className="text-[11px] text-[#71717a]">/ {tables.length}</span>
            </div>
          </div>
          <div className="h-7 w-px bg-[#1c1c20]" />
          <div>
            <span className="block text-[10px] font-mono text-[#71717a] uppercase tracking-wider mb-0.5">Est. Rows</span>
            <div className="text-sm font-mono font-medium text-[#f4f4f5] tabular-nums">
              {resolvedRows.toLocaleString()}
            </div>
          </div>
          <div className="h-7 w-px bg-[#1c1c20]" />
          <div>
            <span className="block text-[10px] font-mono text-[#71717a] uppercase tracking-wider mb-0.5">Est. Size</span>
            <div className="text-sm font-mono font-medium text-[#f4f4f5] tabular-nums">
              {resolvedSizeMB.toFixed(2)} <span className="text-[11px] text-[#71717a]">MB</span>
            </div>
          </div>
        </div>
        
        <div className="flex items-center space-x-2">
          <label className="text-[10px] font-mono text-[#71717a] uppercase tracking-wider flex items-center space-x-1.5">
            <Layers className="w-3 h-3" />
            <span>FK Mode:</span>
          </label>
          <select 
            value={options.fk_dependency_mode || 'auto_include'} 
            onChange={e => onOptionsChange(prev => ({ ...prev, fk_dependency_mode: e.target.value }))}
            className="rounded-md border border-[#222226] bg-[#09090b] text-[#e4e4e7] px-2.5 py-1 text-xs font-mono focus:border-[#52525b] focus:outline-none focus-visible:outline-none transition-colors"
          >
            <option value="auto_include">Auto-Include</option>
            <option value="strict">Strict (Fail Fast)</option>
            <option value="drop_constraint">Drop Constraint</option>
          </select>
        </div>
      </div>

      {sourceConfig.db_type === 'oracle' && (
        <div className="bg-amber-500/10 border border-amber-500/20 text-amber-300 px-3.5 py-2.5 rounded-md text-xs font-mono flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shrink-0">
          <div className="flex items-center space-x-2">
            <span>Showing user objects only. Oracle system objects are excluded.</span>
          </div>
          <label className="flex items-center space-x-2 cursor-pointer shrink-0 bg-[#141417] px-2.5 py-1 rounded border border-[#27272a]">
            <input 
              type="checkbox" 
              className="accent-zinc-200 bg-[#09090b] border-[#27272a]"
              checked={options.show_system_objects || false}
              onChange={e => onOptionsChange(prev => ({ ...prev, show_system_objects: e.target.checked }))}
            />
            <span className="text-[#e4e4e7] text-[10px] uppercase tracking-wider">Show system</span>
          </label>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4 w-full flex-1 min-h-0">
        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-[#0c0c0e] border border-[#202024] rounded-md overflow-hidden relative">
          
          {/* Tabs */}
          <div className="flex items-center border-b border-[#1c1c20] bg-[#0b0b0d] overflow-x-auto hide-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('tables')}
              className={`flex items-center space-x-2 px-4 py-2.5 font-mono text-[11px] uppercase tracking-wider transition-colors relative whitespace-nowrap cursor-pointer border-b-2 -mb-px ${activeTab === 'tables' ? 'text-[#f4f4f5] border-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'}`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>Tables ({tables.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('views')}
              className={`flex items-center space-x-2 px-4 py-2.5 font-mono text-[11px] uppercase tracking-wider transition-colors relative whitespace-nowrap cursor-pointer border-b-2 -mb-px ${activeTab === 'views' ? 'text-[#f4f4f5] border-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'}`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Views ({objects.views.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('procedures')}
              className={`flex items-center space-x-2 px-4 py-2.5 font-mono text-[11px] uppercase tracking-wider transition-colors relative whitespace-nowrap cursor-pointer border-b-2 -mb-px ${activeTab === 'procedures' ? 'text-[#f4f4f5] border-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'}`}
            >
              <Code className="w-3.5 h-3.5" />
              <span>Procedures ({objects.procedures.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('triggers')}
              className={`flex items-center space-x-2 px-4 py-2.5 font-mono text-[11px] uppercase tracking-wider transition-colors relative whitespace-nowrap cursor-pointer border-b-2 -mb-px ${activeTab === 'triggers' ? 'text-[#f4f4f5] border-[#f4f4f5]' : 'text-[#71717a] hover:text-[#d4d4d8] border-transparent'}`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Triggers ({objects.triggers.length})</span>
            </button>
          </div>

          {/* Grid Toolbar */}
          <div className="px-4 py-2.5 border-b border-[#1c1c20] bg-[#0c0c0e] flex items-center justify-between z-10 shrink-0 flex-wrap gap-3">
            
            <button 
              type="button"
              onClick={handleGlobalSelectAll}
              className="flex items-center space-x-2 text-xs font-mono text-[#e4e4e7] hover:text-white transition-colors cursor-pointer"
            >
              {isAllSelected ? (
                <CheckSquare className="w-4 h-4 text-[#10b981]" />
              ) : isPartiallySelected ? (
                <div className="w-4 h-4 bg-[#e4e4e7] rounded flex items-center justify-center">
                  <div className="w-2.5 h-0.5 bg-[#09090b] rounded-full" />
                </div>
              ) : (
                <Square className="w-4 h-4 text-[#71717a]" />
              )}
              <span>Select All {activeTab}</span>
              <span className="ml-1 bg-[#141417] px-1.5 py-0.5 rounded text-[11px] text-[#a1a1aa] border border-[#222226] tabular-nums">
                {selectedCount} / {totalCount}
              </span>
            </button>
            
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#71717a]" />
              <input 
                type="text" 
                placeholder={`Filter ${activeTab}...`}
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full h-8 pl-8 pr-3 bg-[#09090b] border border-[#222226] rounded-md text-xs font-mono text-[#f4f4f5] placeholder:text-[#52525b] focus:border-[#52525b] transition-colors outline-none focus-visible:outline-none"
              />
            </div>
          </div>

          {/* Data Table */}
          <div className="flex-1 overflow-auto bg-[#09090b] custom-scrollbar relative z-0">
            {isResolving && activeTab === 'tables' && (
              <div className="absolute top-0 left-0 right-0 h-0.5 bg-[#18181b] overflow-hidden">
                <div className="h-full bg-[#10b981] w-1/3 animate-[slide_1.5s_ease-in-out_infinite]"></div>
              </div>
            )}
            <table className="w-full text-left text-xs font-mono relative table-fixed">
              <thead className="sticky top-0 bg-[#0b0b0d] border-b border-[#1c1c20] text-[#71717a] z-10">
                <tr>
                  <th className="px-4 py-2.5 w-12 text-center"></th>
                  <th className={`px-4 py-2.5 text-[11px] font-medium uppercase tracking-wider ${activeTab === 'tables' ? 'w-[45%]' : 'w-[70%]'}`}>Asset Name</th>
                  {activeTab === 'tables' && (
                    <th className="px-4 py-2.5 w-[25%] text-[11px] font-medium uppercase tracking-wider">Dependencies</th>
                  )}
                  <th className="px-4 py-2.5 w-[25%] text-[11px] font-medium uppercase tracking-wider text-right">
                    {activeTab === 'tables' ? 'Row Volume' : 'Complexity'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18181b]">
                
                {/* Tables Render */}
                {activeTab === 'tables' && filteredTables.map(t => {
                  const isManual = options.migrate_all_tables ? true : rawSelectedSet.has(t.name)
                  const isAuto = options.migrate_all_tables ? false : autoAddedSet.has(t.name)
                  const isBlocked = isDependencyBlocked && missingDepsSet.has(t.name)
                  const autoReason = activeDependencyResolution?.auto_added_reasons?.[t.name]

                  return (
                    <TableRowItem 
                      key={t.name}
                      table={t}
                      isManual={isManual}
                      isAuto={isAuto}
                      isBlocked={isBlocked}
                      autoReason={autoReason}
                      onToggle={handleSelectTable}
                    />
                  )
                })}

                {/* Views Render */}
                {activeTab === 'views' && filteredViews.map(o => (
                  <ViewRowItem 
                    key={o.name}
                    item={o}
                    selected={selectedViewsSet.has(o.name)}
                    onToggle={handleSelectObject}
                  />
                ))}

                {/* Procedures Render */}
                {activeTab === 'procedures' && filteredProcedures.map(o => (
                  <ProcedureRowItem 
                    key={o.name}
                    item={o}
                    selected={selectedProceduresSet.has(o.name)}
                    onToggle={handleSelectObject}
                  />
                ))}

                {/* Triggers Render */}
                {activeTab === 'triggers' && filteredTriggers.map(o => (
                  <TriggerRowItem 
                    key={o.name}
                    item={o}
                    selected={selectedTriggersSet.has(o.name)}
                    onToggle={handleSelectObject}
                  />
                ))}

              </tbody>
            </table>
            
            {((activeTab === 'tables' && filteredTables.length === 0) ||
              (activeTab === 'views' && filteredViews.length === 0) ||
              (activeTab === 'procedures' && filteredProcedures.length === 0) ||
              (activeTab === 'triggers' && filteredTriggers.length === 0)) && (
              <div className="flex flex-col items-center justify-center py-20 text-muted-slate space-y-3">
                <Search className="w-8 h-8 opacity-20" />
                <div className="text-xs font-mono">
                  {searchTerm 
                    ? `No items found matching "${searchTerm}"` 
                    : (sourceConfig.db_type === 'oracle' 
                        ? `No user-defined ${activeTab} found. Oracle system ${activeTab} are excluded from migration.` 
                        : `No ${activeTab} found.`)}
                </div>
              </div>
            )}
          </div>

        </div>
      </div>
      <style dangerouslySetInnerHTML={{__html: `
        @keyframes slide {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(300%); }
        }
      `}} />
    </div>
  )
}

export default memo(ObjectPicker)
