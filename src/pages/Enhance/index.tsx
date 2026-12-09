/**
 * 增强页（核心页）
 *
 * 依据：文档 8.2 增强流程、8.2.4 输出五段结构、BR-02/03/04/05/07
 */

import { useMemo, useState } from 'react'
import { useApp } from '../../app/context'
import { resolveScope, recordHit, recordRejection } from '../../modules/role'
import {
  assemblePreferences,
  type AssemblyResult,
} from '../../modules/retrieval'
import {
  redact,
  summarizeHits,
  type SessionMap,
  type PiiHit,
} from '../../modules/privacy'
import {
  runEnhance,
  markGenerationEdited,
  type EnhanceOutput,
} from '../../modules/generation'
import {
  listTerms,
  checkConsistency,
  applyTerminology,
  renderTerminologyBlock,
} from '../../modules/terminology'
import {
  enhanceToText,
  enhanceToMarkdown,
  copyToClipboard,
  downloadText,
  makeFilename,
} from '../../modules/exporter'
import type { LengthTier } from '../../modules/provider'
import type { Terminology } from '../../shared/types'
import { fixed, useI18n } from '../../shared/i18n'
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
  Toast,
} from '../../shared/ui'
import {
  IconArrowDown,
  IconChevronDown,
  IconCopy,
  IconDownload,
  IconRefresh,
  IconShield,
  IconSparkle,
} from '../../shared/icons'

interface Props {
  onNavigate: (key: 'settings' | 'roles') => void
}

export function EnhancePage({ onNavigate }: Props) {
  const { currentRole, providerConfig, hasModel } = useApp()
  const { t, locale } = useI18n()

  const [userRequest, setUserRequest] = useState('')
  const [language, setLanguage] = useState<'zh' | 'en' | 'both'>('zh')
  const [lengthTier, setLengthTier] = useState<LengthTier>('standard')
  const [maskPii, setMaskPii] = useState(true)

  const [assembly, setAssembly] = useState<AssemblyResult | null>(null)
  const [output, setOutput] = useState<EnhanceOutput | null>(null)
  const [piiHits, setPiiHits] = useState<PiiHit[]>([])
  const [terms, setTerms] = useState<Terminology[]>([])
  const [showDetail, setShowDetail] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [edited, setEdited] = useState(false)

  const sessionMap: SessionMap = useMemo(() => new Map(), [])

  /** 核心流程：解析 → 装配 → 脱敏 → 生成 */
  const handleGenerate = async () => {
    setError(null)
    setOutput(null)
    setEdited(false)

    if (!userRequest.trim()) {
      setError(t('请先描述你的需求'))
      return
    }

    if (!hasModel) {
      setError(t('尚未配置模型，去设置'))
      return
    }

    setLoading(true)
    try {
      // 1. 作用域解析（BR-02）
      const resolution = await resolveScope(currentRole?.id ?? null, locale)

      // 2. 注入预算裁剪（BR-03）+ 用户当次表达优先（BR-02.3）
      const assembled = assemblePreferences(
        resolution.effective,
        userRequest,
        locale,
      )
      setAssembly(assembled)

      // 3. 术语表
      const roleTerms = currentRole ? await listTerms(currentRole.id) : []
      setTerms(roleTerms)

      // 4. 脱敏（BR-07）
      const redaction = await redact(userRequest, maskPii, sessionMap, locale)
      setPiiHits(redaction.hits)

      // 5. 生成
      const result = await runEnhance({
        config: providerConfig,
        role: currentRole,
        userRequest,
        redactedRequest: redaction.text,
        injected: assembled.injected,
        overridden: assembled.overridden,
        language,
        lengthTier,
        terms: roleTerms.map((t) => ({ zh: t.zh, en: t.en })),
        // BR-08.1：语言为 en 或 both 时注入术语锁定段
        terminologyBlock: renderTerminologyBlock(roleTerms, language),
        locale,
      })

      setOutput(result)
      if (!result.ok && result.errorMessage) {
        setError(t(result.errorMessage))
      }
    } catch (e) {
      setError(t(e instanceof Error ? e.message : fixed('生成失败')))
    } finally {
      setLoading(false)
    }
  }

  /** 复制：未编辑即复制 → 记录命中（文档 12.3） */
  const handleCopy = async () => {
    if (!output?.result) return
    const r = await copyToClipboard(enhanceToText(output.result, locale), locale)
    if (r.ok) {
      setToast(t('已复制到剪贴板'))
      if (!edited && output.generationId) {
        await markGenerationEdited(output.generationId)
        for (const id of output.injectedIds) {
          await recordHit(id)
        }
      }
    } else {
      setError(t(r.message))
    }
  }

  const handleExport = () => {
    if (!output?.result) return
    const r = downloadText(
      enhanceToMarkdown(output.result, locale),
      makeFilename(t('增强提示词'), 'md'),
      'text/markdown;charset=utf-8',
      locale,
    )
    if (!r.ok) setError(t(r.message))
    else setToast(t('已导出 Markdown'))
  }

  /** 一键采用术语表译法（BR-08.4） */
  const handleApplyTerms = () => {
    if (!output?.result) return
    const applied = applyTerminology(
      enhanceToText(output.result, locale),
      terms,
    )
    const r = downloadText(
      applied.text,
      makeFilename(t('增强提示词-术语修正'), 'txt'),
      'text/plain;charset=utf-8',
      locale,
    )
    if (r.ok)
      setToast(t('已替换 {n} 处术语并导出', { n: applied.replacedCount }))
  }

  /** 拒绝某条偏好（文档 12.3） */
  const handleReject = async (prefId: string) => {
    await recordRejection(prefId)
    setToast(t('已记录否决，该偏好强度下降'))
  }

  const consistency = output?.result
    ? checkConsistency(enhanceToText(output.result, locale), terms)
    : null

  const piiSummary = summarizeHits(piiHits, locale)

  return (
    <PageContainer>
      <PageHeader
        title={t('提示词增强')}
        description={t('写一句你的需求，叠影会套用当前角色的偏好，生成结构完整的提示词。')}
      />

      {/* 输入区 */}
      <Card className="space-y-6">
        <Field
          label={t('你的需求')}
          htmlFor="request"
          required
          extra={t('{n} 字', { n: userRequest.length })}
          hint={t('写清楚你要 AI 做什么、需要什么形式的结果')}
        >
          <textarea
            id="request"
            value={userRequest}
            onChange={(e) => {
              setUserRequest(e.target.value)
              setEdited(true)
            }}
            rows={5}
            className="input resize-y leading-relaxed"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('输出语言')} htmlFor="lang">
            <div className="relative">
              <select
                id="lang"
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

          <Field label={t('输出长度')} htmlFor="tier">
            <div className="relative">
              <select
                id="tier"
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

        {/* 脱敏开关 */}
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
              {t('手机号、邮箱、身份证等敏感信息会被替换成占位符，不发送给模型')}
            </span>
          </span>
        </label>

        {error && <Alert tone="danger">{error}</Alert>}

        {!hasModel && (
          <Alert
            tone="warning"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onNavigate('settings')}
              >
                {t('去设置')}
              </Button>
            }
          >
            {t('尚未配置模型，无法生成。')}
          </Alert>
        )}

        <div className="flex justify-end">
          <Button
            onClick={handleGenerate}
            loading={loading}
            disabled={!hasModel}
            icon={<IconSparkle className="h-4 w-4" />}
          >
            {loading ? t('生成中') : t('生成增强提示词')}
          </Button>
        </div>
      </Card>

      {/* 注入清单（BR-02.4 可见性） */}
      {assembly && (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-ink">
                  {t('本次注入了 {n} 条偏好', { n: assembly.injected.length })}
                </h2>
                <Pill tone="neutral">
                  {t('约 {n} token', { n: assembly.totalTokens })}
                </Pill>
                {assembly.droppedNote && (
                  <Pill tone="warning">{assembly.droppedNote}</Pill>
                )}
              </div>
              <p className="mt-1.5 text-xs text-ink-3">
                {t('注入内容决定了提示词里的「约束与偏好」段')}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowDetail((v) => !v)}
            >
              {showDetail ? t('收起') : t('为什么这段提示词长这样')}
            </Button>
          </div>

          {showDetail && (
            <div className="mt-5 space-y-5 border-t border-line pt-5 text-sm">
              <div>
                <div className="mb-2 text-xs font-medium uppercase tracking-wider text-ink-3">
                  {t('已注入（按优先级排序）')}
                </div>
                {assembly.injected.length === 0 ? (
                  <p className="text-ink-3">{t('无')}</p>
                ) : (
                  <ul className="space-y-2">
                    {assembly.injected.map((item) => (
                      <li
                        key={item.preference.id}
                        className="flex items-start gap-3 rounded-xl bg-elevated/60 px-3.5 py-2.5"
                      >
                        <Pill
                          tone={
                            item.preference.scope === 'role'
                              ? 'brand'
                              : 'neutral'
                          }
                        >
                          {item.preference.scope === 'role' ? t('角色') : t('全局')}
                        </Pill>
                        <span className="min-w-0 flex-1 text-ink-2">
                          {item.preference.content}
                          {item.overrideNote && (
                            <span className="ml-1.5 text-xs text-amber-600 dark:text-amber-400">
                              （{item.overrideNote}）
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 text-xs text-ink-3">
                          {t('强度 {v}', {
                            v: item.preference.strength.toFixed(2),
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleReject(item.preference.id)}
                          className="btn-ghost shrink-0 !px-2 !py-1 text-xs"
                          title={t('这次不该用它')}
                        >
                          <IconArrowDown className="h-3.5 w-3.5" />
                          {t('否决')}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {assembly.overridden.length > 0 && (
                <div>
                  <div className="mb-2 text-xs font-medium uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    {t('被你的当次表达覆盖')}
                  </div>
                  <ul className="space-y-1.5">
                    {assembly.overridden.map((o) => (
                      <li key={o.preference.id} className="text-ink-2">
                        · {o.note}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {assembly.dropped.length > 0 && (
                <div>
                  <div className="mb-2 text-xs font-medium uppercase tracking-wider text-ink-3">
                    {t('因注入预算未生效')}
                  </div>
                  <ul className="space-y-1.5">
                    {assembly.dropped.map((item) => (
                      <li key={item.preference.id} className="text-ink-3">
                        · {item.preference.content}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {piiSummary && (
                <div className="flex items-center gap-2 text-xs text-ink-3">
                  <IconShield className="h-4 w-4" />
                  {piiSummary}
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* 结果区 */}
      {output?.result && (
        <Card className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-ink">
                {t('增强结果')}
              </h2>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Pill
                  tone={
                    output.confidenceLevel === 'normal'
                      ? 'success'
                      : output.confidenceLevel === 'warn'
                        ? 'warning'
                        : 'danger'
                  }
                  dot
                >
                  {t('置信度 {n}%', {
                    n: (output.confidence * 100).toFixed(0),
                  })}
                </Pill>
                {output.degraded && <Pill tone="danger">{t('已降级')}</Pill>}
                {output.schemaRetries > 0 && (
                  <Pill tone="neutral">
                    {t('schema 重试 {n} 次', { n: output.schemaRetries })}
                  </Pill>
                )}
                <Pill tone="neutral">
                  {t('耗时 {n}ms', { n: output.durationMs })}
                </Pill>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleExport}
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

          {output.confidenceLevel === 'warn' && (
            <Alert tone="warning">
              {t('部分要求把握不足，以下是草稿，请确认')}
            </Alert>
          )}
          {output.confidenceLevel === 'draft' && (
            <Alert
              tone="danger"
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleGenerate}
                  icon={<IconRefresh className="h-4 w-4" />}
                >
                  {t('重新生成')}
                </Button>
              }
            >
              {t('把握不足，建议重新生成或补充需求描述')}
            </Alert>
          )}

          {/* 五段结构 */}
          <div className="space-y-3">
            <ResultBlock title={t('一、角色设定')}>
              <dl className="space-y-1.5 text-sm">
                <div className="flex gap-2">
                  <dt className="w-12 shrink-0 text-ink-3">{t('角色')}</dt>
                  <dd className="text-ink-2">
                    {output.result.roleSetting.roleName}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-12 shrink-0 text-ink-3">{t('定位')}</dt>
                  <dd className="text-ink-2">
                    {output.result.roleSetting.positioning}
                  </dd>
                </div>
                {output.result.roleSetting.tone && (
                  <div className="flex gap-2">
                    <dt className="w-12 shrink-0 text-ink-3">{t('语气')}</dt>
                    <dd className="text-ink-2">
                      {output.result.roleSetting.tone}
                    </dd>
                  </div>
                )}
              </dl>
            </ResultBlock>

            <ResultBlock title={t('二、任务描述')}>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                {output.result.taskDescription}
              </p>
            </ResultBlock>

            <ResultBlock title={t('三、约束与偏好')}>
              {output.result.constraints.length === 0 ? (
                <p className="text-sm text-ink-3">{t('无额外要求')}</p>
              ) : (
                <ul className="space-y-2.5">
                  {output.result.constraints.map((c, i) => (
                    <li key={i} className="text-sm">
                      <div className="flex items-start gap-2">
                        <span className="mt-px text-ink-3">{i + 1}.</span>
                        <span className="min-w-0 flex-1 text-ink-2">
                          {c.content}
                        </span>
                        <Pill tone={c.source === 'manual' ? 'neutral' : 'brand'}>
                          {c.source === 'manual' ? t('手动') : t('学习')}
                        </Pill>
                      </div>
                      {c.evidence && (
                        <p className="mt-1 pl-5 text-xs text-ink-3">
                          {t('依据：「{v}」', { v: c.evidence })}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </ResultBlock>

            <ResultBlock title={t('四、输出格式')}>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                {output.result.outputFormat}
              </p>
            </ResultBlock>

            <ResultBlock title={t('五、预期产出')}>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                {output.result.expectedDeliverable}
              </p>
            </ResultBlock>
          </div>

          {/* 术语一致性（BR-08） */}
          {consistency && consistency.inconsistencies.length > 0 && (
            <Alert
              tone="warning"
              action={
                <Button variant="secondary" size="sm" onClick={handleApplyTerms}>
                  {t('采用术语表译法')}
                </Button>
              }
            >
              <div className="space-y-1.5">
                <div>
                  {t('译文与术语表不一致（一致率 {n}%）', {
                    n: (consistency.rate * 100).toFixed(0),
                  })}
                </div>
                <ul className="space-y-1 text-xs">
                  {consistency.inconsistencies.map((inc) => (
                    <li key={inc.term.id}>
                      · {t('「{zh}」应译为「{en}」', {
                        zh: inc.term.zh,
                        en: inc.expected,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            </Alert>
          )}
        </Card>
      )}

      {/* 首次使用引导 */}
      {!output && !loading && (
        <EmptyState
          icon={<IconSparkle className="h-6 w-6" />}
          title={t('还没有生成结果')}
          description={t('在上面写下你的需求，叠影会套用当前角色的偏好，生成可直接投入使用的完整提示词。')}
        />
      )}

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
