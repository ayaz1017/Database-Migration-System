import { useState, useEffect } from 'react'
import toast from 'react-hot-toast'
import { Loader2 } from 'lucide-react'
import { API_BASE_URL } from '../../config'

const GoogleIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="shrink-0">
    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
  </svg>
)

const GithubIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg" className="shrink-0 text-[#f4f4f5]">
    <path d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.008-.866-.013-1.7-2.782.603-3.369-1.34-3.369-1.34-.454-1.156-1.11-1.464-1.11-1.464-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.831.092-.646.35-1.086.636-1.336-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.578 9.578 0 0112 6.836c.85.004 1.705.114 2.504.336 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.161 22 16.418 22 12c0-5.523-4.477-10-10-10z"/>
  </svg>
)

export default function SocialButtons({ mode = 'Sign In' }) {
  const [loadingProvider, setLoadingProvider] = useState(null)
  const [providers, setProviders] = useState(null)
  const [statusUnavailable, setStatusUnavailable] = useState(false)

  useEffect(() => {
    let isCancelled = false
    fetch(`${API_BASE_URL}/auth/providers`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isCancelled && data) setProviders(data)
        else if (!isCancelled) setStatusUnavailable(true)
      })
      .catch(() => {
        if (!isCancelled) setStatusUnavailable(true)
      })
    return () => {
      isCancelled = true
    }
  }, [])

  const handleOAuthLogin = async (provider) => {
    if (loadingProvider) return
    const providerKey = provider.toLowerCase()
    setLoadingProvider(provider)

    try {
      const response = await fetch(`${API_BASE_URL}/auth/${providerKey}/url`, { credentials: 'include' })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        const callbackHint = providers?.[providerKey]?.callback_url
        const baseMsg = data.detail || `${provider} OAuth initialization failed.`
        throw new Error(callbackHint ? `${baseMsg} Callback URL: ${callbackHint}` : baseMsg)
      }

      if (data.url) {
        window.location.href = data.url
      } else {
        throw new Error(`Unable to start ${provider} login.`)
      }
    } catch (err) {
      toast.error(err.message || `Unable to sign in with ${provider}. Please try again.`, {
        duration: 6000,
      })
      setLoadingProvider(null)
    }
  }

  const anyProviderConfigured = providers?.google?.configured || providers?.github?.configured
  const statusMessage = statusUnavailable
    ? 'Unable to check social sign-in availability. Refresh the page to try again.'
    : providers && !anyProviderConfigured
      ? `${mode} with Google and GitHub is unavailable until configured by the administrator.`
      : null

  const isProviderAvailable = (provider) => providers?.[provider.toLowerCase()]?.configured === true

  return (
    <div className="w-full">
      <div className="grid grid-cols-2 gap-3 w-full">
        <button
          type="button"
          onClick={() => handleOAuthLogin('Google')}
          disabled={loadingProvider !== null || !isProviderAvailable('Google')}
          title={isProviderAvailable('Google') ? 'Continue with Google' : 'Google sign-in is not configured'}
          className="w-full h-9 flex items-center justify-center gap-2 px-3 bg-[#111114] hover:bg-[#18181b] border border-[#222226] rounded-md active:scale-[0.98] transition-all duration-150 text-xs font-medium text-[#e4e4e7] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer min-w-0"
        >
          {loadingProvider === 'Google' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 text-[#a1a1aa] animate-spin shrink-0" />
              <span className="truncate">Connecting...</span>
            </>
          ) : (
            <>
              <GoogleIcon />
              <span className="truncate">Google</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => handleOAuthLogin('GitHub')}
          disabled={loadingProvider !== null || !isProviderAvailable('GitHub')}
          title={isProviderAvailable('GitHub') ? 'Continue with GitHub' : 'GitHub sign-in is not configured'}
          className="w-full h-9 flex items-center justify-center gap-2 px-3 bg-[#111114] hover:bg-[#18181b] border border-[#222226] rounded-md active:scale-[0.98] transition-all duration-150 text-xs font-medium text-[#e4e4e7] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer min-w-0"
        >
          {loadingProvider === 'GitHub' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 text-[#a1a1aa] animate-spin shrink-0" />
              <span className="truncate">Connecting...</span>
            </>
          ) : (
            <>
              <GithubIcon />
              <span className="truncate">GitHub</span>
            </>
          )}
        </button>
      </div>
      {statusMessage && (
        <p role="status" className="mt-2 text-center text-[11px] text-[#71717a]">
          {statusMessage}
        </p>
      )}
    </div>
  )
}
