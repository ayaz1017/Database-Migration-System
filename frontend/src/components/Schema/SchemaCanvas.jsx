import { useState, useMemo, useCallback } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  BackgroundVariant
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { AnimatePresence } from 'framer-motion'
import { Search, RefreshCw, Network } from 'lucide-react'
import TableNode from './TableNode'
import SchemaSidebar from './SchemaSidebar'
import { initialNodes, initialEdges } from './mockSchemaData'

export default function SchemaCanvas({ onClose = null }) {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)
  const [activeNode, setActiveNode] = useState(null)
  const [search, setSearch] = useState('')

  const nodeTypes = useMemo(() => ({ tableNode: TableNode }), [])

  const handleNodeClick = useCallback((event, node) => {
    setActiveNode(node)
  }, [])

  const handlePaneClick = useCallback(() => {
    setActiveNode(null)
  }, [])

  const filteredNodes = useMemo(() => {
    if (!search.trim()) return nodes
    const q = search.toLowerCase()
    return nodes.map(n => ({
      ...n,
      hidden: !n.data.tableName.toLowerCase().includes(q) &&
              !n.data.columns.some(c => c.name.toLowerCase().includes(q))
    }))
  }, [nodes, search])

  const handleResetLayout = () => {
    setNodes(initialNodes)
    setEdges(initialEdges)
    setSearch('')
    setActiveNode(null)
  }

  return (
    <div className="relative w-full h-full flex flex-col bg-[#09090b] overflow-hidden selection:bg-zinc-800 selection:text-white">
      {/* Top Toolbar */}
      <div className="h-14 shrink-0 px-5 bg-[#0b0b0d] border-b border-[#18181b] flex items-center justify-between gap-4 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <Network className="w-4 h-4 text-[#a1a1aa] shrink-0" />
          <h2 className="text-sm font-medium text-[#f4f4f5] tracking-[-0.01em] truncate">
            Schema Topology
          </h2>
          <span className="hidden sm:inline-block font-mono text-[11px] text-[#71717a] border border-[#202024] bg-[#0f0f12] px-2 py-0.5 rounded">
            Interactive ERD
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#71717a] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search tables & columns..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="h-8 w-44 sm:w-60 pl-8 pr-3 bg-[#09090b] border border-[#222226] focus:border-[#52525b] rounded-md font-sans text-xs text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors"
            />
          </div>

          <button
            type="button"
            onClick={handleResetLayout}
            className="h-8 px-3 rounded-md bg-[#141417] hover:bg-[#1c1c21] border border-[#27272a] text-xs font-medium text-[#e4e4e7] flex items-center gap-1.5 active:scale-[0.98] transition-all duration-150 cursor-pointer"
            title="Reset Diagram Layout"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>Reset</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/25 rounded-md text-xs font-medium transition-colors cursor-pointer"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* Canvas Area */}
      <div className="flex-1 relative w-full h-full flux-erd">
        <ReactFlow
          nodes={filteredNodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={handleNodeClick}
          onPaneClick={handlePaneClick}
          nodeTypes={nodeTypes}
          fitView
          attributionPosition="bottom-left"
          className="bg-[#09090b]"
        >
          <Background
            variant={BackgroundVariant.Dots}
            color="#1f1f24"
            gap={18}
            size={1}
          />

          <Controls showInteractive={true} />

          <MiniMap
            nodeColor={() => '#27272a'}
            nodeStrokeColor={() => '#3f3f46'}
            maskColor="rgba(9, 9, 11, 0.75)"
            className="hidden md:block"
          />
        </ReactFlow>
      </div>

      {/* Scoped Dark Monochrome Overrides for React Flow Chrome */}
      <style>{`
        .flux-erd .react-flow__controls {
          background: #0f0f12;
          border: 1px solid #222226;
          border-radius: 6px;
          overflow: hidden;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
        }
        .flux-erd .react-flow__controls-button {
          background: #0f0f12;
          color: #a1a1aa;
          fill: #a1a1aa;
          border-bottom: 1px solid #1c1c20;
          width: 28px;
          height: 28px;
        }
        .flux-erd .react-flow__controls-button:last-child {
          border-bottom: none;
        }
        .flux-erd .react-flow__controls-button:hover {
          background: #18181b;
          color: #f4f4f5;
          fill: #f4f4f5;
        }
        .flux-erd .react-flow__controls-button svg {
          fill: currentColor;
          max-width: 12px;
          max-height: 12px;
        }
        .flux-erd .react-flow__minimap {
          background: #0c0c0e;
          border: 1px solid #222226;
          border-radius: 6px;
          overflow: hidden;
          bottom: 72px;
          right: 20px;
          margin: 0;
        }
        .flux-erd .react-flow__edge-path {
          transition: stroke 150ms ease-out;
        }
        .flux-erd .react-flow__edge:hover .react-flow__edge-path,
        .flux-erd .react-flow__edge.selected .react-flow__edge-path {
          stroke: #e4e4e7 !important;
          stroke-width: 2 !important;
        }
        .flux-erd .react-flow__attribution {
          background: transparent;
          color: #52525b;
          font-size: 10px;
        }
        .flux-erd .react-flow__attribution a {
          color: #52525b;
        }
      `}</style>

      {/* Slide-in Detail Sidebar */}
      <AnimatePresence>
        {activeNode && (
          <SchemaSidebar
            activeNode={activeNode}
            edges={edges}
            onClose={() => setActiveNode(null)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
