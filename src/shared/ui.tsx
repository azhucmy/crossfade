/**
 * 通用 UI 组件
 *
 * 所有组件遵循同一套状态规范：
 * Default / Hover / Active / Focus-Visible / Disabled / Loading
 */

import { useEffect, type ReactNode } from 'react'
import { IconAlert, IconCheck, IconInfo, IconSpinner, IconX } from './icons'
import { useI18n } from './i18n'

// ---------------------------------------------------------------------------
// 按钮
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** 加载中：自动禁用并显示 spinner */
  loading?: boolean
  /** 左侧图标 */
  icon?: ReactNode
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
}

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: 'text-xs px-3 py-1.5 min-h-[34px]',
  md: '',
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${className}`}
      {...rest}
    >
      {loading ? <IconSpinner className="w-4 h-4" /> : icon}
      {children}
    </button>
  )
}

// ---------------------------------------------------------------------------
// 卡片与区块
// ---------------------------------------------------------------------------

interface CardProps {
  children: ReactNode
  className?: string
}

/** 卡片容器 */
export function Card({ children, className = '' }: CardProps) {
  return <div className={`card p-6 ${className}`}>{children}</div>
}

interface SectionProps {
  title: string
  description?: string
  /** 标题右侧的操作区 */
  action?: ReactNode
  children: ReactNode
  className?: string
}

/** 带标题与描述的区块 */
export function Section({
  title,
  description,
  action,
  children,
  className = '',
}: SectionProps) {
  return (
    <section className={`space-y-4 ${className}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            {title}
          </h2>
          {description && (
            <p className="mt-1 text-sm text-ink-3 leading-relaxed max-w-2xl">
              {description}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  )
}

/** 页面标题区 */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          {title}
        </h1>
        <p className="mt-1.5 text-sm text-ink-2 leading-relaxed max-w-2xl">
          {description}
        </p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}

// ---------------------------------------------------------------------------
// 表单
// ---------------------------------------------------------------------------

interface FieldProps {
  label: string
  htmlFor: string
  required?: boolean
  hint?: string
  error?: string
  children: ReactNode
  /** 右上角的辅助信息，如字数统计 */
  extra?: ReactNode
}

/** 表单字段：显式 label + 辅助文本 + 错误态（不用 placeholder 代替 label） */
export function Field({
  label,
  htmlFor,
  required,
  hint,
  error,
  children,
  extra,
}: FieldProps) {
  const { t } = useI18n()
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className="field-label mb-0">
          {label}
          {required && (
            <span className="ml-1 text-rose-500" aria-label={t('必填')}>
              *
            </span>
          )}
        </label>
        {extra && <span className="text-xs text-ink-3">{extra}</span>}
      </div>
      {children}
      {error ? (
        <p className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400">
          <IconAlert className="w-3.5 h-3.5" />
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink-3 leading-relaxed">{hint}</p>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 提示条
// ---------------------------------------------------------------------------

type AlertTone = 'info' | 'success' | 'warning' | 'danger'

const TONE_CLASS: Record<AlertTone, string> = {
  info: 'bg-brand/8 border-brand/20 text-ink-2',
  success:
    'bg-emerald-500/8 border-emerald-500/20 text-emerald-700 dark:text-emerald-300',
  warning:
    'bg-amber-500/8 border-amber-500/25 text-amber-800 dark:text-amber-300',
  danger: 'bg-rose-500/8 border-rose-500/20 text-rose-700 dark:text-rose-300',
}

const TONE_ICON: Record<AlertTone, ReactNode> = {
  info: <IconInfo className="w-4 h-4" />,
  success: <IconCheck className="w-4 h-4" />,
  warning: <IconAlert className="w-4 h-4" />,
  danger: <IconAlert className="w-4 h-4" />,
}

/** 内联提示条 */
export function Alert({
  tone = 'info',
  children,
  action,
}: {
  tone?: AlertTone
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${TONE_CLASS[tone]}`}
    >
      <span className="mt-0.5 shrink-0">{TONE_ICON[tone]}</span>
      <div className="flex-1 min-w-0 leading-relaxed">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 状态胶囊
// ---------------------------------------------------------------------------

type PillTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger'

const PILL_TONE: Record<PillTone, string> = {
  neutral: 'bg-elevated text-ink-2 border-line',
  brand: 'bg-brand/10 text-brand border-brand/20',
  success:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  warning:
    'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25',
  danger: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
}

export function Pill({
  tone = 'neutral',
  children,
  dot,
}: {
  tone?: PillTone
  children: ReactNode
  /** 左侧状态点 */
  dot?: boolean
}) {
  return (
    <span className={`pill ${PILL_TONE[tone]}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

// ---------------------------------------------------------------------------
// 空状态
// ---------------------------------------------------------------------------

/** 空状态：图标 + 共情文案 + 首要行动 */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-line-strong bg-surface/50 px-6 py-12 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-elevated text-ink-3">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-ink-3 leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 骨架屏
// ---------------------------------------------------------------------------

/** 卡片骨架屏：列表加载时使用，避免空白 */
export function SkeletonCard({ lines = 2 }: { lines?: number }) {
  return (
    <div className="card p-5 space-y-3" aria-hidden="true">
      <div className="skeleton h-4 w-1/3" />
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="skeleton h-3 w-full" />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

/** 浮动提示：替代 alert，3 秒自动消失 */
export function Toast({
  message,
  tone = 'success',
  onDismiss,
}: {
  message: string | null
  tone?: 'success' | 'danger'
  onDismiss?: () => void
}) {
  const { t } = useI18n()

  useEffect(() => {
    if (!message || !onDismiss) return
    const timer = setTimeout(onDismiss, 3200)
    return () => clearTimeout(timer)
  }, [message, onDismiss])

  if (!message) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 right-6 z-50 flex items-center gap-3 rounded-xl border border-line-strong bg-surface/95 px-4 py-3 text-sm text-ink shadow-float backdrop-blur-md animate-toast-in"
    >
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
          tone === 'danger'
            ? 'bg-rose-500/15 text-rose-500'
            : 'bg-emerald-500/15 text-emerald-500'
        }`}
      >
        {tone === 'danger' ? (
          <IconAlert className="w-3.5 h-3.5" />
        ) : (
          <IconCheck className="w-3.5 h-3.5" />
        )}
      </span>
      <span className="max-w-xs leading-snug">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('关闭提示')}
          className="text-ink-3 transition-colors hover:text-ink"
        >
          <IconX className="w-4 h-4" />
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 布局辅助
// ---------------------------------------------------------------------------

/** 页面容器：统一最大宽度与纵向节奏 */
export function PageContainer({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-4xl min-w-0 space-y-8">{children}</div>
  )
}

/** 分隔线 */
export function Divider() {
  return <div className="h-px bg-line" />
}

/** 结果区块：带标题的浅色底容器 */
export function ResultBlock({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="rounded-xl bg-elevated/60 p-4">
      <div className="mb-2 text-xs font-medium uppercase tracking-wider text-ink-3">
        {title}
      </div>
      {children}
    </div>
  )
}
