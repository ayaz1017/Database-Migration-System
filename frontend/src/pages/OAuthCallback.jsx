import { useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/useAuth'
import apiClient from '../apiClient'

export default function OAuthCallback() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { fetchUser } = useAuth()
  const processedRef = useRef(false)

  useEffect(() => {
    if (processedRef.current) return
    processedRef.current = true
    const rawRedirect = searchParams.get('redirect') || '/app'
    const redirectTarget = rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '/app'
    const error = searchParams.get('error')
    if (error) {
      toast.error(error, { duration: 5000 })
      navigate('/login', { replace: true })
      return
    }
    const completeAuth = async () => {
      try {
        apiClient.csrfToken = null
        await apiClient.getCsrfToken()
        await apiClient.get('/auth/me')
        await fetchUser()
        toast.success('Successfully authenticated!')
        navigate(redirectTarget, { replace: true })
      } catch {
        toast.error('Session initialization failed. Please log in again.')
        navigate('/login', { replace: true })
      }
    }
    completeAuth()
  }, [searchParams, navigate, fetchUser])

  return <div className="min-h-screen bg-[#09090b] flex flex-col items-center justify-center p-4"><div className="bg-[#0c0c0e] border border-[#202024] rounded-lg p-8 flex flex-col items-center text-center max-w-sm w-full"><div className="w-10 h-10 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#f4f4f5] mb-4"><Loader2 className="w-5 h-5 animate-spin text-emerald-400" /></div><h2 className="text-sm font-semibold text-[#f4f4f5] mb-1">Completing Sign-In</h2><p className="text-xs text-[#71717a]">Verifying credentials and preparing your workspace...</p></div></div>
}
