import { Link } from 'react-router-dom'

const FOOTER_LINKS = [
  { name: 'Console', href: '/app' },
  { name: 'SQL Lab', href: '/sandbox' },
  { name: 'Architecture', href: '/architecture' },
  { name: 'Docs', href: '/docs' },
]

export default function MarketingFooter() {
  return (
    <footer className="w-full bg-[#09090b] border-t border-[#18181b]">
      <div className="max-w-6xl mx-auto border-x border-[#18181b] py-8 px-6 lg:px-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#71717a]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link
            to="/"
            className="font-sans text-xs font-semibold tracking-[-0.02em] text-[#f4f4f5] hover:text-white transition-colors"
          >
            Fluxline
          </Link>
          <span className="text-[#3f3f46]">·</span>
          <span>Deterministic database migration engine.</span>
        </div>

        <nav className="flex flex-wrap items-center gap-6" aria-label="Footer Navigation">
          {FOOTER_LINKS.map((link) => (
            <Link
              key={link.name}
              to={link.href}
              className="font-sans text-xs text-[#a1a1aa] hover:text-[#f4f4f5] transition-colors"
            >
              {link.name}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  )
}
