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

    const accessToken = searchParams.get('access_token')
    const refreshToken = searchParams.get('refresh_token')
    const rawRedirect = searchParams.get('redirect') || '/app'
    const error = searchParams.get('error')

    // Prevent open redirects: target must start with '/' and not '//'
    const redirectTarget =
      rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
        ? rawRedirect
        : '/app'

    if (error) {
      toast.error(decodeURIComponent(error), { duration: 5000 })
      navigate('/login', { replace: true })
      return
    }

    if (!accessToken || !refreshToken) {
      toast.error('Authentication response was incomplete. Please try again.')
      navigate('/login', { replace: true })
      return
    }

    const completeAuth = async () => {
      try {
        localStorage.setItem('access_token', accessToken)
        localStorage.setItem('refresh_token', refreshToken)
        // Verify the token is accepted before entering the app
        await apiClient.get('/auth/me')
        if (fetchUser) {
          await fetchUser()
        }
        toast.success('Successfully authenticated!')
        navigate(redirectTarget, { replace: true })
      } catch (err) {
        console.error('Failed to complete OAuth setup:', err)
        localStorage.removeItem('access_token')
        localStorage.removeItem('refresh_token')
        toast.error('Session initialization failed. Please log in again.')
        navigate('/login', { replace: true })
      }
    }

    completeAuth()
  }, [searchParams, navigate, fetchUser])

  return (
    <div className="min-h-screen bg-[#09090b] flex flex-col items-center justify-center p-4">
      <div className="bg-[#0c0c0e] border border-[#202024] rounded-lg p-8 flex flex-col items-center text-center max-w-sm w-full">
        <div className="w-10 h-10 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#f4f4f5] mb-4">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
        </div>
        <h2 className="text-sm font-semibold text-[#f4f4f5] mb-1">Completing Sign-In</h2>
        <p className="text-xs text-[#71717a]">Verifying credentials and preparing your workspace...</p>
      </div>
    </div>
  )
}
