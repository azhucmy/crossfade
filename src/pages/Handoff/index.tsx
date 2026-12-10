/**
 * 交接单页
 *
 * 依据：文档 8.4 角色感知交接单、12.4 交接单流程、FR-06
 *
 * 改进需求 1.0：
 * - 需求 2：所有输入框不显示占位提示
 * - 需求 5：可在页面内选择角色，并同步调用该角色的信息
 * - 需求 6：目标 AI 提供国内外主流备选项
 * - 需求 7：可导入与 AI 的对话内容，同时保留复制粘贴
 */

import { useEffect, useRef, useState } from 'react'
import { useApp } from '../../app/context'
import { resolveScope } from '../../modules/role'
import {
  redact,
  summarizeHits,
  type SessionMap,
  type PiiHit,
} from '../../modules/privacy'
import { runHandoff, type HandoffOutput } from '../../modules/generation'
import { listTerms } from '../../modules/terminology'
import {
  handoffToText,
  handoffToMarkdown,
  copyToClipboard,
  downloadText,
  makeFilename,
} from '../../modules/exporter'
import { db } from '../../db/schema'
import { createHandoff } from '../../db/factory'
import type { LengthTier } from '../../modules/provider'
import type { Role } from '../../shared/types'
import type { HandoffDoc } from '../../schemas'
import { SummaryImport } from '../../shared/SummaryImport'
import { fixed, formatDateTime, useI18n } from '../../shared/i18n'
import { EXPORT_FORMATS, exportAsPdf, exportAsWord, type ExportFormat } from '../../modules/exporter/formats'
import { parseHandoffSummary } from '../../modules/import/summary'
import { FILE_ACCEPT, kindLabel, parseFile } from '../../modules/import/fileParse'
import {
  CUSTOM_TARGET_AI,
  groupPresetsByRegion,
  REGION_LABEL,
} from '../../shared/targetAi'
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  PageContainer,
  PageHeader,
  Pill,
  ResultBlock,
  Section,
  Toast,
} from '../../shared/ui'
import {
  IconChevronDown,
  IconCopy,
  IconDownload,
  IconHandoff,
  IconShield,
  IconUser,
} from '../../shared/icons'

interface Props {
  /** 从导入页跳转过来时携带的对话与角色（需求 1.2 用处二） */
  draft?: { dialogue: string; roleId: string } | null
  /** draft 已被消费，通知父组件清空 */
  onDraftConsumed?: () => void
}

export function HandoffPage({ draft, onDraftConsumed }: Props = {}) {
  const { roles, providerConfig, hasModel } = useApp()
  const { t, locale } = useI18n()

  const [dialogue, setDialogue] = useState('')
  // 需求 5：页面内独立的角色选择
  const [roleId, setRoleId] = useState<string>('')
  const [selectedRole, setSelectedRole] = useState<Role | null>(null)
  // 需求 1.4：导出格式
  const [exportFormat, setExportFormat] = useState<ExportFormat>('text')

  // 需求 6：目标 AI 预设 + 自定义
  const [targetAiChoice, setTargetAiChoice] = useState<string>('')
  const [customTargetAi, setCustomTargetAi] = useState('')

  const [language, setLanguage] = useState<'zh' | 'en' | 'both'>('zh')
  const [lengthTier, setLengthTier] = useState<LengthTier>('standard')
  const [maskPii, setMaskPii] = useState(true)

  const [output, setOutput] = useState<HandoffOutput | null>(null)
  const [piiHits, setPiiHits] = useState<PiiHit[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [history, setHistory] = useState<
    Array<{ id: string; createdAt: number; targetAi?: string }>
  >([])

  const fileInputRef = useRef<HTMLInputElement>(null)
  const presets = groupPresetsByRegion()

  const loadHistory = async () => {
    const rows = await db.handoffs.toArray()
    setHistory(rows.sort((a, b) => b.createdAt - a.createdAt).slice(0, 10))
  }

  useEffect(() => {
    void loadHistory()
  }, [])

  // 需求 1.2 用处二：接收从导入页带过来的对话与角色
  useEffect(() => {
    if (!draft) return
    setDialogue(draft.dialogue)
    setRoleId(draft.roleId)
    onDraftConsumed?.()
    // 只在 draft 变化时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  // 需求 5：角色变化时同步读取该角色的完整信息
  useEffect(() => {
    if (!roleId) {
      setSelectedRole(null)
      return
    }
    let cancelled = false
    void (async () => {
      const role = await db.roles.get(roleId)
      if (!cancelled) setSelectedRole(role ?? null)
    })()
    return () => {
      cancelled = true
    }
  }, [roleId])

  /** 最终使用的目标 AI 名称 */
  const targetAi =
    targetAiChoice === CUSTOM_TARGET_AI
      ? customTargetAi.trim()
      : targetAiChoice

  /** 需求 7：从文件导入对话 */
  const handleFileImport = async (file: File) => {
    setError(null)
    // 改进需求 3.0：支持 Word / PDF 等主流文本文件
    const parsed = await parseFile(file)
    if (!parsed.ok) {
      setError(t(parsed.template.key, parsed.template.vars))
      return
    }
    setDialogue(parsed.text)
    setError(null)
    setToast(
      t('已导入 {file}（{type}，{n} 字）', {
        file: file.name,
        type: kindLabel(parsed.kind, locale),
        n: parsed.text.length,
      }),
    )
  }

  const handleGenerate = async () => {
    setError(null)
    setOutput(null)

    if (!dialogue.trim()) {
      setError(t('请先粘贴或导入要交接的对话'))
      return
    }
    if (!hasModel) {
      setError(t('尚未配置模型，去设置'))
      return
    }

    setLoading(true)
    try {
      // 需求 5：同步调用所选角色的偏好与术语
      const resolution = await resolveScope(roleId || null, locale)
      const keyPreferences = resolution.effective
        .slice(0, 5)
        .map((e) => e.preference.content)

      const terms = selectedRole ? await listTerms(selectedRole.id) : []

      const sessionMap: SessionMap = new Map()
      const redaction = await redact(dialogue, maskPii, sessionMap, locale)
      setPiiHits(redaction.hits)

      const result = await runHandoff({
        config: providerConfig,
        role: selectedRole,
        redactedDialogue: redaction.text,
        sourceLength: dialogue.length,
        language,
        lengthTier,
        keyPreferences,
        terms: terms.map((t) => ({ zh: t.zh, en: t.en })),
        locale,
      })

      setOutput(result)

      if (result.ok && result.result) {
        // 落库（文档 9.1：对话原文不落库，仅落生成结果与元数据）
        await db.handoffs.add(
          createHandoff({
            roleId: roleId || '',
            content: handoffToText(result.result, locale),
            sourceLength: dialogue.length,
            targetAi: targetAi || undefined,
            language,
            lengthTier,
            piiMasked: maskPii,
            generationId: result.generationId,
          }),
        )
        await loadHistory()
      } else if (result.errorMessage) {
        setError(t(result.errorMessage))
      }
    } catch (e) {
      setError(t(e instanceof Error ? e.message : fixed('生成失败')))
    } finally {
      setLoading(false)
    }
  }

  /**
   * 总结产物导入：解析原 AI 输出的交接单 JSON，直接生成交接单。
   *
   * 不调用模型，因此不需要配置模型。
   * 角色设定从当前所选角色补全。
   */
  const handleSummaryImport = async (raw: string) => {
    setError(null)

    const parsed = parseHandoffSummary(raw)
    if (!parsed.ok) {
      setError(t(parsed.message))
      return
    }

    const d = parsed.data

    // 从所选角色补全角色设定段
    let keyPreferences: string[] = []
    if (roleId) {
      const resolution = await resolveScope(roleId, locale)
      keyPreferences = resolution.effective
        .slice(0, 5)
        .map((e) => e.preference.content)
    }

    const result: HandoffDoc = {
      roleSetting: {
        roleName: selectedRole?.name || t('通用模式'),
        positioning: selectedRole?.positioning || t('未选择角色'),
        tone: null,
        keyPreferences,
      },
      background: d.background,
      completed: d.completed,
      decisions: d.decisions,
      rejectedApproaches: d.rejectedApproaches,
      todos: d.todos,
      terminologyNote: d.terminologyNote,
      confidence: 0.9,
    }

    setOutput({
      ok: true,
      result,
      errorCode: null,
      errorMessage: null,
      confidence: 0.9,
      degraded: false,
      schemaRetries: 0,
      durationMs: 0,
      generationId: null,
    })

    // 落库（对话原文不落库，只存生成结果）
    await db.handoffs.add(
      createHandoff({
        roleId: roleId || '',
        content: handoffToText(result, locale),
        sourceLength: raw.length,
        targetAi: targetAi || undefined,
        language,
        lengthTier,
        piiMasked: true,
        generationId: null,
      }),
    )
    await loadHistory()

    setToast(t('已从总结导入交接单'))
  }

  const handleCopy = async () => {
    if (!output?.result) return
    const r = await copyToClipboard(handoffToText(output.result, locale), locale)
    if (r.ok) setToast(t('已复制到剪贴板'))
    else setError(t(r.message))
  }

  /**
   * 需求 1.4：按选定格式导出交接单（文本 / PDF / Word）。
   */
  const handleExport = async () => {
    if (!output?.result) return
    const doc = output.result
    const base = makeFilename(t('交接单'), 'txt').replace(/\.txt$/, '')

    if (exportFormat === 'text') {
      const r = downloadText(
        handoffToMarkdown(doc, locale),
        `${base}.md`,
        'text/markdown;charset=utf-8',
        locale,
      )
      if (r.ok) setToast(t('导出'))
      else setError(t(r.message))
      return
    }

    if (exportFormat === 'word') {
      const ok = await exportAsWord(doc, `${base}.docx`, locale)
      if (ok) setToast(t('导出'))
      else setError(t('Word 导出失败'))
      return
    }

    // PDF：唤起浏览器打印对话框，用户在其中选「另存为 PDF」
    const ok = exportAsPdf(doc, base, locale)
    if (ok) setToast(t('已打开打印面板，请选择「另存为 PDF」'))
    else setError(t('无法打开打印面板，请检查浏览器是否拦截了弹出窗口'))
  }

  const piiSummary = summarizeHits(piiHits, locale)

  return (
    <PageContainer>
      <PageHeader
        title={t('交接单')}
        description={t('把一段对话整理成背景文档，交给下一个 AI，让它接着干而不必从头讲起。')}
      />

      <Card className="space-y-6">
        {/* 总结产物导入（主推）：让原 AI 总结对话后导入，不依赖模型配置 */}
        <div className="space-y-2">
          <div className="text-sm font-medium text-ink">
            {t('从总结导入（推荐）')}
          </div>
          <p className="text-xs text-ink-3">
            {t('让原 AI 把对话总结成交接单格式，粘贴回来即可生成，无需调用模型')}
          </p>
          <SummaryImport
            purpose="handoff"
            actionLabel={t('导入并生成交接单')}
            error={error}
            onSubmit={(raw) => void handleSummaryImport(raw)}
          />
        </div>

        <div className="h-px bg-line" />

        {/* 需求 5：选择角色并同步调用其信息 */}
        <Field
          label={t('使用角色')}
          htmlFor="handoff-role"
          hint={t('选择后，交接单会带上该角色的设定、偏好与术语')}
        >
          <div className="relative">
            <select
              id="handoff-role"
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className="input appearance-none pr-9"
            >
              <option value="">{t('通用模式')}</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || t('未命名角色')}
                </option>
              ))}
            </select>
            <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          </div>
        </Field>

        {/* 需求 5：同步展示所选角色的信息 */}
        {selectedRole && (
          <div className="rounded-xl border border-line bg-elevated/40 p-4 space-y-2">
            <div className="flex items-center gap-2">
              <IconUser className="h-4 w-4 text-ink-3" />
              <span className="text-sm font-medium text-ink">
                {selectedRole.name || t('未命名角色')}
              </span>
              {selectedRole.distilled ? (
                <Pill tone="success">{t('已蒸馏')}</Pill>
              ) : (
                <Pill tone="neutral">{t('未蒸馏')}</Pill>
              )}
            </div>
            {selectedRole.positioning && (
              <p className="text-xs leading-relaxed text-ink-2">
                {selectedRole.positioning}
              </p>
            )}
            {selectedRole.deliverableFormat && (
              <p className="text-xs text-ink-3">
                {t('交付物格式：{v}', { v: selectedRole.deliverableFormat })}
              </p>
            )}
            {selectedRole.description && (
              <p className="text-xs leading-relaxed text-ink-3">
                {t('角色说明：{v}', { v: selectedRole.description })}
              </p>
            )}
          </div>
        )}

        {/* 需求 7：导入对话 + 保留复制粘贴 */}
        <Field
          label={t('要交接的对话')}
          htmlFor="dialogue-input"
          required
          extra={t('{n} 字', { n: dialogue.length })}
          hint={
            dialogue.length > 8000
              ? t('对话较长，生成时可能丢失细节，建议精简后再试')
              : t('可直接粘贴，也可导入文件')
          }
        >
          <div className="space-y-2">
            <textarea
              id="dialogue-input"
              value={dialogue}
              onChange={(e) => setDialogue(e.target.value)}
              rows={10}
              className="input resize-y leading-relaxed"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_ACCEPT}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void handleFileImport(file)
                  e.target.value = ''
                }}
                className="hidden"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                icon={<IconDownload className="h-4 w-4" />}
              >
                {t('导入对话文件')}
              </Button>
              {dialogue && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDialogue('')}
                >
                  {t('清空')}
                </Button>
              )}
            </div>
          </div>
        </Field>

        {/* 需求 6：目标 AI 预设 */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('目标AI')} htmlFor="target-ai" hint={t('选填')}>
            <div className="relative">
              <select
                id="target-ai"
                value={targetAiChoice}
                onChange={(e) => setTargetAiChoice(e.target.value)}
                className="input appearance-none pr-9"
              >
                <option value="">{t('不指定')}</option>
                <optgroup label={t(REGION_LABEL.domestic)}>
                  {presets.domestic.map((p) => (
                    <option key={p.name} value={p.name}>
                      {t(p.name)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t(REGION_LABEL.overseas)}>
                  {presets.overseas.map((p) => (
                    <option key={p.name} value={p.name}>
                      {t(p.name)}
                    </option>
                  ))}
                </optgroup>
                <option value={CUSTOM_TARGET_AI}>{t('其他（手动填写）')}</option>
              </select>
              <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </div>
          </Field>

          {targetAiChoice === CUSTOM_TARGET_AI && (
            <Field label={t('自定义目标 AI')} htmlFor="custom-target-ai">
              <input
                id="custom-target-ai"
                type="text"
                value={customTargetAi}
                onChange={(e) => setCustomTargetAi(e.target.value)}
                className="input"
              />
            </Field>
          )}

          <Field label={t('语言')} htmlFor="handoff-lang">
            <div className="relative">
              <select
                id="handoff-lang"
                value={language}
                onChange={(e) =>
                  setLanguage(e.target.value as 'zh' | 'en' | 'both')
                }
                className="input appearance-none pr-9"
              >
                <option value="zh">{t('中文')}</option>
                <option value="en">{t('英文')}</option>
                <option value="both">{t('中英对照')}</option>
              </select>
              <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </div>
          </Field>

          <Field label={t('长度')} htmlFor="handoff-tier">
            <div className="relative">
              <select
                id="handoff-tier"
                value={lengthTier}
                onChange={(e) => setLengthTier(e.target.value as LengthTier)}
                className="input appearance-none pr-9"
              >
                <option value="concise">{t('精简')}</option>
                <option value="standard">{t('标准')}</option>
                <option value="full">{t('完整')}</option>
              </select>
              <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </div>
          </Field>
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-elevated/40 p-3.5 transition-colors hover:bg-elevated/70">
          <input
            type="checkbox"
            checked={maskPii}
            onChange={(e) => setMaskPii(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[rgb(var(--accent))]"
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
              <IconShield className="h-4 w-4 text-ink-3" />
              {t('自动脱敏')}
            </span>
            <span className="mt-0.5 block text-xs text-ink-3">
              {t('交接单里的敏感信息会被替换成占位符')}
            </span>
          </span>
        </label>

        {piiSummary && (
          <div className="flex items-center gap-2 text-xs text-ink-3">
            <IconShield className="h-4 w-4" />
            {piiSummary}
          </div>
        )}

        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex justify-end">
          <Button
            onClick={handleGenerate}
            loading={loading}
            disabled={!hasModel}
            icon={<IconHandoff className="h-4 w-4" />}
          >
            {loading ? t('生成中') : t('生成交接单')}
          </Button>
        </div>
      </Card>

      {output?.result && (
        <Card className="space-y-6 animate-fade-in">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-ink">
                {t('交接单')}
              </h2>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Pill
                  tone={output.confidence >= 0.75 ? 'success' : 'warning'}
                  dot
                >
                  {t('置信度 {n}%', {
                    n: (output.confidence * 100).toFixed(0),
                  })}
                </Pill>
                {output.degraded && <Pill tone="danger">{t('已降级')}</Pill>}
                {targetAi && (
                  <Pill tone="brand">{t('目标：{v}', { v: targetAi })}</Pill>
                )}
                <Pill tone="neutral">
                  {t('耗时 {n}ms', { n: output.durationMs })}
                </Pill>
              </div>
            </div>

            {/* 需求 1.4：导出格式选择 + 导出/复制 */}
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <div className="relative">
                <select
                  value={exportFormat}
                  onChange={(e) =>
                    setExportFormat(e.target.value as ExportFormat)
                  }
                  aria-label={t('导出格式')}
                  className="input w-auto appearance-none py-1.5 pl-3 pr-8 text-xs"
                >
                  {EXPORT_FORMATS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {t(f.label)}
                    </option>
                  ))}
                </select>
                <IconChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleExport()}
                icon={<IconDownload className="h-4 w-4" />}
              >
                {t('导出')}
              </Button>
              <Button
                size="sm"
                onClick={handleCopy}
                icon={<IconCopy className="h-4 w-4" />}
              >
                {t('复制')}
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            <ResultBlock title={t('角色设定')}>
              <dl className="space-y-1.5 text-sm">
                <div className="flex gap-2">
                  <dt className="w-16 shrink-0 text-ink-3">{t('角色')}</dt>
                  <dd className="text-ink-2">
                    {output.result.roleSetting.roleName}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-16 shrink-0 text-ink-3">{t('定位')}</dt>
                  <dd className="text-ink-2">
                    {output.result.roleSetting.positioning}
                  </dd>
                </div>
                {output.result.roleSetting.tone && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 text-ink-3">{t('语气')}</dt>
                    <dd className="text-ink-2">
                      {output.result.roleSetting.tone}
                    </dd>
                  </div>
                )}
                {output.result.roleSetting.keyPreferences.length > 0 && (
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 text-ink-3">{t('关键偏好')}</dt>
                    <dd className="text-ink-2">
                      {output.result.roleSetting.keyPreferences.join('；')}
                    </dd>
                  </div>
                )}
              </dl>
            </ResultBlock>

            <ResultBlock title={t('背景与目标')}>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                {output.result.background}
              </p>
            </ResultBlock>

            <ResultBlock title={t('已完成事项')}>
              {output.result.completed.length === 0 ? (
                <p className="text-sm text-ink-3">{t('（无）')}</p>
              ) : (
                <ul className="space-y-1 text-sm text-ink-2">
                  {output.result.completed.map((c, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-ink-3">·</span>
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              )}
            </ResultBlock>

            <ResultBlock title={t('关键决策与理由')}>
              {output.result.decisions.length === 0 ? (
                <p className="text-sm text-ink-3">{t('（无）')}</p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {output.result.decisions.map((d, i) => (
                    <li key={i}>
                      <div className="text-ink">
                        {t('决策：{v}', { v: d.decision })}
                      </div>
                      <div className="mt-0.5 text-ink-3">
                        {t('理由：{v}', { v: d.reason })}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </ResultBlock>

            <ResultBlock title={t('已排除方案')}>
              {output.result.rejectedApproaches.length === 0 ? (
                <p className="text-sm text-ink-3">{t('（无）')}</p>
              ) : (
                <ul className="space-y-1 text-sm text-ink-2">
                  {output.result.rejectedApproaches.map((r, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-ink-3">·</span>
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              )}
            </ResultBlock>

            <ResultBlock title={t('待办与下一步')}>
              {output.result.todos.length === 0 ? (
                <p className="text-sm text-ink-3">{t('（无）')}</p>
              ) : (
                <ol className="space-y-1 text-sm text-ink-2">
                  {[...output.result.todos]
                    .sort((a, b) => a.order - b.order)
                    .map((t, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="text-ink-3">{t.order}.</span>
                        <span>{t.task}</span>
                      </li>
                    ))}
                </ol>
              )}
            </ResultBlock>

            <ResultBlock title={t('术语附注')}>
              {output.result.terminologyNote.length === 0 ? (
                <p className="text-sm text-ink-3">{t('（无）')}</p>
              ) : (
                <ul className="space-y-1 text-sm text-ink-2">
                  {output.result.terminologyNote.map((t, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span>{t.zh}</span>
                      <span className="text-ink-3">→</span>
                      <span>{t.en}</span>
                    </li>
                  ))}
                </ul>
              )}
            </ResultBlock>
          </div>
        </Card>
      )}

      {!output && !loading && (
        <EmptyState
          icon={<IconHandoff className="h-6 w-6" />}
          title={t('还没有交接单')}
          description={t('粘贴或导入一段对话，叠影会整理成背景文档，包含已完成事项、关键决策、待办与术语对照。')}
        />
      )}

      {history.length > 0 && (
        <Section
          title={t('历史交接单')}
          description={t('最近的 10 份，可随时复制内容')}
        >
          <div className="space-y-2">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="text-sm text-ink-2">
                    {formatDateTime(h.createdAt, locale)}
                  </div>
                  {h.targetAi && (
                    <div className="mt-0.5 text-xs text-ink-3">
                      {t('目标：{v}', { v: h.targetAi })}
                    </div>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    const row = await db.handoffs.get(h.id)
                    if (!row) return
                    const r = await copyToClipboard(row.content, locale)
                    if (r.ok) setToast(t('已复制'))
                  }}
                  icon={<IconCopy className="h-4 w-4" />}
                >
                  {t('复制')}
                </Button>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
