import { useState, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Menu, X } from 'lucide-react'

const NAV_LINKS = [
  { to: '/sandbox', label: 'SQL Lab' },
  { to: '/architecture', label: 'Architecture' },
  { to: '/docs', label: 'Docs' },
]

function FluxlineMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="1.5" y="1.5" width="15" height="15" rx="3" stroke="#27272a" fill="#0f0f12" />
      <path d="M5 6.25H13M5 9H10.5M5 11.75H8.5" stroke="#f4f4f5" strokeWidth="1.4" strokeLinecap="square" />
      <circle cx="12.75" cy="11.75" r="1.25" fill="#10b981" />
    </svg>
  )
}

export default function MarketingHeader() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const { pathname } = useLocation()

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <header className="fixed top-0 left-0 right-0 z-50 h-16 bg-[#09090b]/85 backdrop-blur-md border-b border-[#18181b]">
      <div className="max-w-6xl mx-auto h-full px-6 lg:px-10 border-x border-[#18181b] flex items-center justify-between">
        {/* Left: Brand */}
        <Link
          to="/"
          className="flex items-center gap-2.5 text-[#f4f4f5] hover:text-white transition-colors"
        >
          <FluxlineMark />
          <span className="font-sans text-[15px] font-semibold tracking-[-0.02em] text-[#f4f4f5]">
            Fluxline
          </span>
        </Link>

        {/* Center: Core Links */}
        <nav className="hidden md:flex items-center gap-1" aria-label="Main Navigation">
          {NAV_LINKS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={`px-3 py-1.5 rounded-md font-sans text-sm transition-colors ${
                pathname === item.to
                  ? 'text-[#f4f4f5] bg-[#141417]'
                  : 'text-[#a1a1aa] hover:text-[#f4f4f5]'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Right: Auth & Console */}
        <div className="flex items-center gap-3">
          <Link
            to="/login"
            className="hidden md:inline-block font-sans text-sm text-[#a1a1aa] hover:text-[#f4f4f5] transition-colors px-2.5 py-1.5 rounded-md"
          >
            Sign In
          </Link>

          <Link
            to="/app"
            className="px-3.5 py-1.5 rounded-md font-sans text-sm font-medium bg-[#ffffff] text-[#09090b] hover:bg-[#e4e4e7] active:scale-[0.98] transition-all duration-150"
          >
            Console
          </Link>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label="Toggle navigation menu"
            className="md:hidden p-1.5 rounded-md bg-[#141417] border border-[#27272a] text-zinc-300 hover:text-white cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Panel */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile Navigation"
          className="md:hidden border-b border-[#18181b] bg-[#09090b] px-6 py-3 space-y-1 max-w-6xl mx-auto border-x"
        >
          {[...NAV_LINKS, { to: '/login', label: 'Sign In' }].map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileMenuOpen(false)}
              className={`block px-3 py-2 rounded-md text-sm transition-colors ${
                pathname === item.to
                  ? 'text-[#f4f4f5] bg-[#141417]'
                  : 'text-[#a1a1aa] hover:text-[#f4f4f5] hover:bg-[#141417]'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  )
}
