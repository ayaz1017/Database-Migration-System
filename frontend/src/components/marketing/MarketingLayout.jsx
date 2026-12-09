import { useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import MarketingHeader from './MarketingHeader'
import MarketingFooter from './MarketingFooter'

export default function MarketingLayout() {
  const { pathname } = useLocation()

  // Scroll restoration on route change
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [pathname])

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 font-sans relative overflow-x-hidden selection:bg-zinc-800 selection:text-white flex flex-col">
      {/* Sticky Global Header */}
      <div className="relative z-50">
        <MarketingHeader />
      </div>

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 flex flex-col">
        <AnimatePresence mode="wait">
          <motion.div
            key={pathname}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="flex-1 flex flex-col"
          >
            <Outlet />
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Global Footer */}
      <div className="relative z-40 mt-auto">
        <MarketingFooter />
      </div>
    </div>
  )
}
