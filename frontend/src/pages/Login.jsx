import { useState, useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import AuthLayout from '../components/Auth/AuthLayout'
import SocialButtons from '../components/Auth/SocialButtons'
import { useAuth } from '../context/useAuth'

export default function Login() {
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isDemoLoading, setIsDemoLoading] = useState(false)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  useEffect(() => {
    const error = searchParams.get('error')
    if (error) {
      toast.error(decodeURIComponent(error), { duration: 6000 })
      searchParams.delete('error')
      setSearchParams(searchParams, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const { login } = useAuth()
  const { register, handleSubmit, setValue, formState: { errors } } = useForm()

  const onSubmit = async (data) => {
    setIsLoading(true)
    try {
      await login(data.email, data.password)
      toast.success('Signed in successfully')
      navigate('/app')
    } catch (err) {
      toast.error(err.message || 'Invalid email or password')
    } finally {
      setIsLoading(false)
    }
  }

  const handleDemoLogin = async () => {
    setIsDemoLoading(true)
    setValue('email', 'admin@example.com')
    setValue('password', 'admin')
    try {
      await login('admin@example.com', 'admin')
      toast.success('Signed in with demo admin credentials')
      navigate('/app')
    } catch (err) {
      toast.error(err.message || 'Demo login failed')
    } finally {
      setIsDemoLoading(false)
    }
  }

  const legalFooter = (
    <p className="text-center text-[11px] text-[#52525b]">
      By signing in, you agree to our{' '}
      <a href="#terms" className="hover:text-[#a1a1aa] underline transition-colors">
        Terms
      </a>{' '}
      and{' '}
      <a href="#privacy" className="hover:text-[#a1a1aa] underline transition-colors">
        Privacy Policy
      </a>
      .
    </p>
  )

  return (
    <AuthLayout footer={legalFooter}>
      <div className="w-full">
        {/* Left-Aligned Header */}
        <div className="text-left">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#f4f4f5]">
            Sign in to Fluxline
          </h1>
          <p className="mt-1.5 text-sm text-[#a1a1aa]">
            Enter your credentials to open the console.
          </p>
        </div>

        {/* Compact Demo Access Bar */}
        <div className="mt-6 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md bg-[#111114] border border-[#222226]">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#e4e4e7]">Demo workspace</div>
            <div className="text-[11px] text-[#71717a] truncate">Explore with sample data</div>
          </div>

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={isDemoLoading || isLoading}
            className="text-xs font-medium px-2.5 py-1.5 rounded bg-[#18181b] border border-[#2e2e34] text-[#f4f4f5] hover:bg-[#222226] active:scale-[0.98] transition-all duration-150 shrink-0 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {isDemoLoading ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[#a1a1aa]" />
                <span>Entering...</span>
              </>
            ) : (
              <span>1-Click Login →</span>
            )}
          </button>
        </div>

        {/* Divider */}
        <div className="relative my-6 flex items-center justify-center">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-[#1c1c20]" />
          </div>
          <span className="relative text-xs text-[#52525b] px-3 bg-[#09090b]">
            or
          </span>
        </div>

        {/* Credentials Form */}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {/* Email */}
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-[#d4d4d8] mb-1.5">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              aria-invalid={Boolean(errors.email)}
              {...register('email', { required: 'Email is required' })}
              className={`w-full h-10 rounded-md bg-[#0c0c0e] border ${
                errors.email
                  ? 'border-rose-500/80 focus:border-rose-500'
                  : 'border-[#222226] focus:border-[#52525b]'
              } px-3 text-sm text-[#f4f4f5] placeholder:text-[#52525b] outline-none focus-visible:outline-none transition-colors`}
              placeholder="name@company.com"
            />
            {errors.email && (
              <p role="alert" className="mt-1 text-[11px] text-rose-400 font-mono">
                {errors.email.message}
              </p>
            )}
          </div>

          {/* Password */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="login-password" className="text-xs font-medium text-[#d4d4d8]">
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-xs text-[#71717a] hover:text-[#e4e4e7] transition-colors"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                aria-invalid={Boolean(errors.password)}
                {...register('password', { required: 'Password is required' })}
                className={`w-full h-10 rounded-md bg-[#0c0c0e] border ${
                  errors.password
                    ? 'border-rose-500/80 focus:border-rose-500'
                    : 'border-[#222226] focus:border-[#52525b]'
                } pl-3 pr-9 text-sm text-[#f4f4f5] placeholder:text-[#52525b] outline-none focus-visible:outline-none transition-colors`}
                placeholder="••••••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-[#71717a] hover:text-[#d4d4d8] transition-colors cursor-pointer"
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {errors.password && (
              <p role="alert" className="mt-1 text-[11px] text-rose-400 font-mono">
                {errors.password.message}
              </p>
            )}
          </div>

          {/* Remember Me */}
          <div>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                className="w-3.5 h-3.5 rounded bg-[#0c0c0e] border border-[#27272a] accent-zinc-200 cursor-pointer"
              />
              <span className="text-xs text-[#a1a1aa]">Remember me</span>
            </label>
          </div>

          {/* Primary Sign-In Button */}
          <button
            type="submit"
            disabled={isLoading || isDemoLoading}
            className="w-full h-10 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all duration-150 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#09090b]" />
            ) : (
              'Sign In'
            )}
          </button>
        </form>

        {/* OAuth Row */}
        <div className="mt-4">
          <SocialButtons mode="Sign In" />
        </div>

        {/* Sign-Up Link */}
        <p className="mt-6 text-center text-xs text-[#71717a]">
          Don&apos;t have an account?
          <Link to="/register" className="text-[#f4f4f5] hover:underline ml-1">
            Create an account
          </Link>
        </p>
      </div>
    </AuthLayout>
  )
}
