/**
 * 分享链接导入面板
 *
 * 用于「角色创建 · 从对话导入」与「偏好与待审 · 从对话学习」。
 *
 * 交互流程：
 * 1. 用户粘贴分享链接 → 实时识别平台并展示获取步骤
 * 2. 用户按引导打开分享页，复制对话内容粘贴到文本框
 * 3. 点击提取按钮 → 回调把文本交给调用方处理
 *
 * 为什么需要手动粘贴：见 shared/shareLink.ts 的说明
 * （平台无 CORS 头 + 页面为客户端渲染 + 本项目无后端）。
 */

import { useState } from 'react'
import {
  detectShareLink,
  MANUAL_PASTE_NOTICE,
  type LinkDetection,
} from './shareLink'
import { Alert, Button, Field, Pill } from './ui'
import { IconLink, IconSparkle } from './icons'

interface Props {
  /** 文本框 id 前缀，避免同页两个实例冲突 */
  idPrefix: string
  /** 提取按钮文案 */
  actionLabel: string
  /** 提取中 */
  loading: boolean
  /** 未配置模型时禁用 */
  disabled?: boolean
  /** 错误信息（由调用方控制，如模型未配置） */
  error?: string | null
  /** 点击提取时回调，传入对话文本 */
  onExtract: (dialogue: string) => void
}

export function ShareLinkImport({
  idPrefix,
  actionLabel,
  loading,
  disabled,
  error,
  onExtract,
}: Props) {
  const [link, setLink] = useState('')
  const [dialogue, setDialogue] = useState('')
  const [detection, setDetection] = useState<LinkDetection | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const handleLinkChange = (value: string) => {
    setLink(value)
    setLocalError(null)
    // 有内容就实时识别，给用户即时反馈
    setDetection(value.trim() ? detectShareLink(value) : null)
  }

  const handleExtract = () => {
    if (!dialogue.trim()) {
      setLocalError('请先粘贴对话内容')
      return
    }
    setLocalError(null)
    onExtract(dialogue)
  }

  const shownError = localError ?? error

  return (
    <div className="space-y-4 rounded-xl border border-line bg-elevated/40 p-4">
      {/* 第一步：链接 */}
      <Field
        label="分享链接"
        htmlFor={`${idPrefix}-link`}
        hint="粘贴任意 AI 平台的对话分享链接，用于识别平台并给出获取指引"
      >
        <div className="relative">
          <IconLink className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input
            id={`${idPrefix}-link`}
            type="text"
            value={link}
            onChange={(e) => handleLinkChange(e.target.value)}
            className="input pl-10 font-mono text-xs"
          />
        </div>
      </Field>

      {/* 识别结果 */}
      {detection?.recognized && detection.platform && (
        <div className="space-y-2 rounded-lg border border-brand/20 bg-brand/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="brand" dot>
              {detection.platform.name}
            </Pill>
            <span className="text-xs text-ink-3">
              {detection.platform.region === 'domestic' ? '国内平台' : '海外平台'}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-ink-2">
            获取方式：{detection.platform.howToShare}
          </p>
          <p className="text-xs leading-relaxed text-ink-3">
            链接格式：{detection.platform.example}
          </p>
        </div>
      )}

      {detection && !detection.recognized && (
        <Alert tone="warning">{detection.message}</Alert>
      )}

      {/* 为什么需要手动粘贴 */}
      <Alert tone="info">{MANUAL_PASTE_NOTICE}</Alert>

      {/* 第二步：粘贴内容 */}
      <Field
        label="对话内容"
        htmlFor={`${idPrefix}-dialogue`}
        extra={dialogue.length ? `${dialogue.length} 字` : undefined}
        hint="打开分享链接，全选（Ctrl+A）并复制（Ctrl+C）对话内容后粘贴到此处"
      >
        <textarea
          id={`${idPrefix}-dialogue`}
          value={dialogue}
          onChange={(e) => setDialogue(e.target.value)}
          rows={6}
          className="input resize-y leading-relaxed"
        />
      </Field>

      {shownError && <Alert tone="danger">{shownError}</Alert>}

      <div className="flex justify-end">
        <Button
          size="sm"
          onClick={handleExtract}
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
