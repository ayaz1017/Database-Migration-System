import { motion, useReducedMotion } from 'framer-motion'

export default function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
}) {
  const shouldReduceMotion = useReducedMotion()

  return (
    <motion.div
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="border border-dashed border-[#242429] rounded-lg bg-[#0b0b0d] py-16 px-6 flex flex-col items-center text-center"
    >
      {Icon && (
        <div className="w-10 h-10 rounded-md bg-[#111114] border border-[#222226] flex items-center justify-center text-[#a1a1aa]">
          <Icon className="w-5 h-5" />
        </div>
      )}

      <h3 className="mt-4 text-base font-medium text-[#f4f4f5] tracking-[-0.01em]">
        {title}
      </h3>

      <p className="mt-1 text-sm text-[#71717a] max-w-sm leading-relaxed">
        {description}
      </p>

      {(actionLabel || secondaryActionLabel) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="h-9 px-4 rounded-md bg-[#ffffff] text-[#09090b] text-sm font-medium hover:bg-[#e4e4e7] transition-colors cursor-pointer"
            >
              {actionLabel}
            </button>
          )}

          {secondaryActionLabel && (
            <button
              type="button"
              onClick={onSecondaryAction}
              className="h-9 px-4 rounded-md bg-[#141417] text-[#e4e4e7] border border-[#27272a] hover:border-[#32323a] text-sm font-medium transition-colors cursor-pointer"
            >
              {secondaryActionLabel}
            </button>
          )}
        </div>
      )}
    </motion.div>
  )
}
