import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import AuthLayout from '../components/Auth/AuthLayout'
import SocialButtons from '../components/Auth/SocialButtons'
import { useAuth } from '../context/useAuth'

export default function Register() {
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const navigate = useNavigate()
  const { register: registerUser } = useAuth()

  const { register, handleSubmit, formState: { errors } } = useForm()

  const onSubmit = async (data) => {
    setIsLoading(true)
    try {
      await registerUser(data.email, data.password)
      toast.success('Account created successfully! Welcome to Fluxline.')
      navigate('/app')
    } catch (err) {
      toast.error(err.message || 'Registration failed. That email may already be in use.')
    } finally {
      setIsLoading(false)
    }
  }

  const legalFooter = (
    <p className="text-center text-[11px] text-[#52525b]">
      By signing up, you agree to our{' '}
      <a href="#terms" className="hover:text-[#a1a1aa] underline transition-colors">
        Terms of Service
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
          <h1 className="text-2xl font-semibold tracking-tight text-[#f4f4f5]">
            Create an account
          </h1>
          <p className="mt-1.5 text-sm text-[#a1a1aa]">
            Set up your Fluxline workspace in seconds.
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="register-first-name" className="block text-xs font-medium text-[#d4d4d8] mb-1.5">
                First name
              </label>
              <input
                id="register-first-name"
                type="text"
                {...register('firstName', { required: 'Required' })}
                className={`w-full h-10 rounded-md bg-[#0c0c0e] border ${
                  errors.firstName
                    ? 'border-rose-500/80 focus:border-rose-500'
                    : 'border-[#222226] focus:border-[#52525b]'
                } px-3 text-sm text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors`}
                placeholder="Jane"
              />
              {errors.firstName && (
                <p className="mt-1 text-[11px] text-rose-400 font-mono">{errors.firstName.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="register-last-name" className="block text-xs font-medium text-[#d4d4d8] mb-1.5">
                Last name
              </label>
              <input
                id="register-last-name"
                type="text"
                {...register('lastName', { required: 'Required' })}
                className={`w-full h-10 rounded-md bg-[#0c0c0e] border ${
                  errors.lastName
                    ? 'border-rose-500/80 focus:border-rose-500'
                    : 'border-[#222226] focus:border-[#52525b]'
                } px-3 text-sm text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors`}
                placeholder="Doe"
              />
              {errors.lastName && (
                <p className="mt-1 text-[11px] text-rose-400 font-mono">{errors.lastName.message}</p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="register-email" className="block text-xs font-medium text-[#d4d4d8] mb-1.5">
              Work email
            </label>
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              {...register('email', { required: 'Work email is required' })}
              className={`w-full h-10 rounded-md bg-[#0c0c0e] border ${
                errors.email
                  ? 'border-rose-500/80 focus:border-rose-500'
                  : 'border-[#222226] focus:border-[#52525b]'
              } px-3 text-sm text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors`}
              placeholder="jane@company.com"
            />
            {errors.email && (
              <p className="mt-1 text-[11px] text-rose-400 font-mono">{errors.email.message}</p>
            )}
          </div>

          <div>
            <label htmlFor="register-password" className="block text-xs font-medium text-[#d4d4d8] mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id="register-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                {...register('password', {
                  required: 'Password is required',
                  minLength: { value: 6, message: 'Must be at least 6 characters' }
                })}
                className={`w-full h-10 rounded-md bg-[#0c0c0e] border ${
                  errors.password
                    ? 'border-rose-500/80 focus:border-rose-500'
                    : 'border-[#222226] focus:border-[#52525b]'
                } pl-3 pr-9 text-sm text-[#f4f4f5] placeholder:text-[#52525b] focus:outline-none focus-visible:outline-none transition-colors`}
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
              <p className="mt-1 text-[11px] text-rose-400 font-mono">{errors.password.message}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full h-10 mt-2 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] active:scale-[0.98] transition-all duration-150 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#09090b]" />
            ) : (
              'Create Workspace Account'
            )}
          </button>
        </form>

        {/* Sign-in Link */}
        <p className="mt-5 text-center text-xs text-[#71717a]">
          Already have an account?
          <Link to="/login" className="text-[#f4f4f5] hover:underline ml-1">
            Sign in
          </Link>
        </p>

        {/* Divider */}
        <div className="relative my-5 flex items-center justify-center">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-[#1c1c20]" />
          </div>
          <span className="relative text-xs text-[#52525b] px-3 bg-[#09090b]">
            or
          </span>
        </div>

        {/* OAuth Row */}
        <SocialButtons mode="Sign Up" />
      </div>
    </AuthLayout>
  )
}
