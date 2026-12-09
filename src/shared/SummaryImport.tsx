/**
 * 总结产物导入面板
 *
 * 用途：把「让原 AI 总结对话」这件事做成三步引导。
 *
 * 1. 复制提示词 → 发给原 AI
 * 2. 原 AI 输出一段 JSON
 * 3. 粘贴回来 → 解析后交给调用方处理
 *
 * 背景：各 AI 平台的分享链接无法在纯前端抓取（无 CORS 头 + 客户端渲染 +
 * 本项目不引入后端），因此改用「让原 AI 自己总结」的方式迁移对话。
 */

import { useState } from 'react'
import {
  getSummaryPrompt,
  PURPOSE_HINT,
  PURPOSE_LABEL,
  SUMMARY_PURPOSES,
  type SummaryPurpose,
} from './summaryPrompt'
import { copyToClipboard } from '../modules/exporter'
import { Alert, Button, Field } from './ui'
import { IconCheck, IconCopy, IconSparkle } from './icons'
import { useI18n } from './i18n'

interface Props {
  /** 默认选中的用途 */
  purpose: SummaryPurpose
  /** 解析按钮文案 */
  actionLabel: string
  /** 解析中 */
  loading?: boolean
  /** 未配置模型等情况下禁用 */
  disabled?: boolean
  /** 外部传入的错误 */
  error?: string | null
  /** 点击解析时回调，传入粘贴的原文 */
  onSubmit: (raw: string) => void
}

export function SummaryImport({
  purpose,
  actionLabel,
  loading = false,
  disabled = false,
  error,
  onSubmit,
}: Props) {
  const [selected, setSelected] = useState<SummaryPurpose>(purpose)
  const [raw, setRaw] = useState('')
  const [copied, setCopied] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const { t, locale } = useI18n()

  // 提示词跟随界面语言：切到英文时复制出去的就是英文提示词
  const prompt = getSummaryPrompt(selected, locale)

  const handleCopy = async () => {
    const r = await copyToClipboard(prompt, locale)
    if (r.ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } else {
      setLocalError(r.message)
    }
  }

  const handleSubmit = () => {
    if (!raw.trim()) {
      setLocalError(t('请先粘贴 AI 输出的总结内容'))
      return
    }
    setLocalError(null)
    onSubmit(raw)
  }

  const shownError = localError ?? error

  return (
    <div className="space-y-5 rounded-xl border border-line bg-elevated/40 p-4">
      {/* 用途切换 */}
      <div className="space-y-2">
        <div className="text-xs font-medium uppercase tracking-wider text-ink-3">
          {t('选择用途')}
        </div>
        <div
          role="tablist"
          aria-label={t('总结用途')}
          className="flex flex-wrap gap-2"
        >
          {SUMMARY_PURPOSES.map((p) => {
            const active = selected === p
            return (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelected(p)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200 focus-ring ${
                  active
                    ? 'bg-brand text-brand-ink shadow-sm'
                    : 'border border-line bg-surface text-ink-2 hover:text-ink'
                }`}
              >
                {t(PURPOSE_LABEL[p])}
              </button>
            )
          })}
        </div>
        <p className="text-xs text-ink-3">{t(PURPOSE_HINT[selected])}</p>
      </div>

      {/* 第一步：复制提示词 */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink">
            {t('第一步 · 复制这段提示词，发给原 AI')}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleCopy}
            icon={
              copied ? (
                <IconCheck className="h-4 w-4 text-emerald-500" />
              ) : (
                <IconCopy className="h-4 w-4" />
              )
            }
          >
            {copied ? t('已复制') : t('复制提示词')}
          </Button>
        </div>
        <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface p-3 text-xs leading-relaxed text-ink-2">
          {prompt}
        </pre>
      </div>

      {/* 第二步：粘贴总结 */}
      <Field
        label={t('第二步 · 把 AI 输出的内容粘贴到这里')}
        htmlFor={`summary-${purpose}`}
        extra={raw.length ? t('{n} 字', { n: raw.length }) : undefined}
        hint={t('粘贴 AI 返回的完整 JSON（以 { 开头、} 结尾）')}
      >
        <textarea
          id={`summary-${purpose}`}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value)
            setLocalError(null)
          }}
          rows={6}
          className="input resize-y font-mono text-xs leading-relaxed"
        />
      </Field>

      {shownError && <Alert tone="danger">{shownError}</Alert>}

      <div className="flex justify-end">
        <Button
          size="sm"
          onClick={handleSubmit}
          loading={loading}
          disabled={disabled}
          icon={<IconSparkle className="h-4 w-4" />}
        >
          {actionLabel}
        </Button>
      </div>
    </div>
  )
}
