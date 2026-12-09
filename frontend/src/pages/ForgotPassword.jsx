import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { Loader2, ArrowLeft, KeyRound, Mail, ArrowRight } from 'lucide-react'
import toast from 'react-hot-toast'
import AuthLayout from '../components/Auth/AuthLayout'

export default function ForgotPassword() {
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const { register, handleSubmit, formState: { errors } } = useForm()

  const onSubmit = async () => {
    setIsLoading(true)
    try {
      await new Promise((resolve) => setTimeout(resolve, 600))
      setIsSubmitted(true)
      toast.success('Password reset instructions sent!')
    } catch {
      toast.error('Failed to send reset link')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <AuthLayout>
      <div className="w-full">
        
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="relative mb-3 group">
            <div className="absolute -inset-1 rounded-2xl bg-gradient-to-r from-indigo-500 via-purple-600 to-indigo-500 opacity-40 blur-md group-hover:opacity-70 transition duration-500" />
            <div className="relative w-12 h-12 rounded-2xl bg-[#12131c] border border-white/10 flex items-center justify-center text-indigo-400 shadow-xl shadow-black/60">
              <KeyRound className="w-6 h-6" />
            </div>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">Reset password</h1>
          <p className="text-xs text-zinc-400 mt-1.5 max-w-xs font-sans">
            {isSubmitted 
              ? "We've sent password reset instructions to your email." 
              : "Enter your registered email address to receive recovery instructions."}
          </p>
        </div>

        {!isSubmitted ? (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5 font-mono">
                Email address <span className="text-indigo-400">*</span>
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-500">
                  <Mail className="w-4 h-4" />
                </div>
                <input 
                  type="email" 
                  autoComplete="email"
                  {...register('email', { required: 'Email is required' })}
                  className={`w-full bg-[#111219] border ${errors.email ? 'border-rose-500/80 focus:border-rose-500' : 'border-white/10 hover:border-white/20 focus:border-indigo-500'} focus:ring-2 focus:ring-indigo-500/20 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 transition-all outline-none font-sans`}
                  placeholder="name@company.com"
                />
              </div>
              {errors.email && <p className="mt-1 text-xs text-rose-400 font-mono">{errors.email.message}</p>}
            </div>

            <button 
              type="submit" 
              disabled={isLoading}
              className="w-full py-3 px-6 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 hover:from-indigo-500 hover:via-purple-500 hover:to-indigo-500 text-white font-semibold text-sm transition-all shadow-lg shadow-indigo-600/25 hover:shadow-indigo-600/40 hover:-translate-y-0.5 active:translate-y-0 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-2"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-white" />
              ) : (
                <div className="flex items-center space-x-2">
                  <span>Send Recovery Instructions</span>
                  <ArrowRight className="w-4 h-4" />
                </div>
              )}
            </button>
          </form>
        ) : (
          <div className="p-4 bg-white/[0.03] border border-white/10 rounded-2xl text-center space-y-2">
            <p className="text-xs text-zinc-300">
              For local demo instances, you can sign in directly with: <br/>
              <strong className="font-mono text-indigo-400">admin@example.com / admin</strong>
            </p>
          </div>
        )}

        <div className="mt-6 text-center">
          <Link to="/login" className="inline-flex items-center space-x-1.5 text-xs text-zinc-400 hover:text-white font-mono transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>

      </div>
    </AuthLayout>
  )
}
