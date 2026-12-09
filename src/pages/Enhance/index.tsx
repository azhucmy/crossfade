/**
 * 增强页（核心页）
 *
 * 依据：文档 8.2 增强流程、8.2.4 输出五段结构、BR-02/03/04/05/07
 */

import { useMemo, useState } from 'react'
import { useApp } from '../../app/context'
import { resolveScope, recordHit, recordRejection } from '../../modules/role'
import { assemblePreferences, type AssemblyResult } from '../../modules/retrieval'
import { redact, summarizeHits, type SessionMap, type PiiHit } from '../../modules/privacy'
import { runEnhance, markGenerationEdited, type EnhanceOutput } from '../../modules/generation'
import { listTerms, checkConsistency, applyTerminology, renderTerminologyBlock } from '../../modules/terminology'
import { enhanceToText, enhanceToMarkdown, copyToClipboard, downloadText, makeFilename } from '../../modules/exporter'
import type { LengthTier } from '../../modules/provider'
import type { Terminology } from '../../shared/types'

interface Props {
  onNavigate: (key: 'settings' | 'roles') => void
}

export function EnhancePage({ onNavigate }: Props) {
  const { currentRole, providerConfig, hasModel } = useApp()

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

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2500)
  }

  /** 核心流程：解析 → 装配 → 脱敏 → 生成 */
  const handleGenerate = async () => {
    setError(null)
    setOutput(null)
    setEdited(false)

    // ERR-001 需求为空
    if (!userRequest.trim()) {
      setError('请先描述你的需求')
      return
    }

    if (!hasModel) {
      setError('尚未配置模型，去设置')
      return
    }

    setLoading(true)
    try {
      // 1. 作用域解析（BR-02）
      const resolution = await resolveScope(currentRole?.id ?? null)

      // 2. 注入预算裁剪（BR-03）+ 用户当次表达优先（BR-02.3）
      const assembled = assemblePreferences(resolution.effective, userRequest)
      setAssembly(assembled)

      // 3. 术语表
      const roleTerms = currentRole ? await listTerms(currentRole.id) : []
      setTerms(roleTerms)

      // 4. 脱敏（BR-07）
      const redaction = await redact(userRequest, maskPii, sessionMap)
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
      })

      setOutput(result)
      if (!result.ok && result.errorMessage) {
        setError(result.errorMessage)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败')
    } finally {
      setLoading(false)
    }
  }

  /** 复制：未编辑即复制 → 记录命中（文档 12.3） */
  const handleCopy = async () => {
    if (!output?.result) return
    const text = enhanceToText(output.result)
    const r = await copyToClipboard(text)
    if (r.ok) {
      showToast('已复制到剪贴板')
      if (!edited && output.generationId) {
        await markGenerationEdited(output.generationId)
        for (const id of output.injectedIds) {
          await recordHit(id)
        }
      }
    } else {
      setError(r.message)
    }
  }

  const handleExport = () => {
    if (!output?.result) return
    const md = enhanceToMarkdown(output.result)
    const r = downloadText(md, makeFilename('增强提示词', 'md'))
    if (!r.ok) setError(r.message)
    else showToast('已导出 Markdown')
  }

  /** 一键采用术语表译法（BR-08.4） */
  const handleApplyTerms = () => {
    if (!output?.result) return
    const applied = applyTerminology(enhanceToText(output.result), terms)
    const r = downloadText(applied.text, makeFilename('增强提示词-术语修正', 'txt'), 'text/plain;charset=utf-8')
    if (r.ok) showToast(`已替换 ${applied.replacedCount} 处术语并导出`)
  }

  /** 拒绝某条偏好（文档 12.3） */
  const handleReject = async (prefId: string) => {
    await recordRejection(prefId)
    showToast('已记录否决，该偏好强度下降')
  }

  const consistency = output?.result
    ? checkConsistency(enhanceToText(output.result), terms)
    : null

  const piiSummary = summarizeHits(piiHits)

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">提示词增强</h1>
        <p className="text-sm text-slate-600 mt-1">
          写一句你的需求，叠影会套用当前角色的偏好，生成结构完整的提示词。
        </p>
      </div>

      {/* 输入区 */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <label
            htmlFor="request"
            className="block text-sm font-medium text-slate-700 mb-2"
          >
            你的需求
          </label>
          <textarea
            id="request"
            value={userRequest}
            onChange={(e) => {
              setUserRequest(e.target.value)
              setEdited(true)
            }}
            rows={5}
            placeholder="例如：帮我写一份给初中生讲解光合作用的讲义，要有趣一点"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <div className="text-xs text-slate-500 mt-1">
            {userRequest.length} 字
          </div>
        </div>

        <div className="flex flex-wrap gap-4 items-end">
          <div>
            <label
              htmlFor="lang"
              className="block text-xs text-slate-600 mb-1"
            >
              输出语言
            </label>
            <select
              id="lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'zh' | 'en' | 'both')}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              <option value="zh">中文</option>
              <option value="en">英文</option>
              <option value="both">中英对照</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="tier"
              className="block text-xs text-slate-600 mb-1"
            >
              输出长度
            </label>
            <select
              id="tier"
              value={lengthTier}
              onChange={(e) => setLengthTier(e.target.value as LengthTier)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              <option value="concise">精简</option>
              <option value="standard">标准</option>
              <option value="full">完整</option>
            </select>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 pb-1.5">
            <input
              type="checkbox"
              checked={maskPii}
              onChange={(e) => setMaskPii(e.target.checked)}
              className="rounded"
            />
            自动脱敏（手机号、邮箱、身份证等）
          </label>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={loading}
            className="ml-auto rounded-lg bg-slate-900 text-white px-5 py-2 text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            {loading ? '生成中…' : '生成增强提示词'}
          </button>
        </div>

        {!hasModel && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800">
            尚未配置模型。
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="underline ml-1"
            >
              去设置
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}
      </section>

      {/* 注入清单（BR-02.4 可见性） */}
      {assembly && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-slate-900">
                本次注入了 {assembly.injected.length} 条偏好
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                累计约 {assembly.totalTokens} token
                {assembly.droppedNote ? ` · ${assembly.droppedNote}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDetail((v) => !v)}
              className="text-sm text-slate-600 underline"
            >
              {showDetail ? '收起' : '为什么这段提示词长这样'}
            </button>
          </div>

          {showDetail && (
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <div className="text-xs font-medium text-slate-500 mb-1">
                  已注入（按优先级排序）
                </div>
                {assembly.injected.length === 0 ? (
                  <div className="text-slate-500">无</div>
                ) : (
                  <ul className="space-y-1.5">
                    {assembly.injected.map((item) => (
                      <li
                        key={item.preference.id}
                        className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2"
                      >
                        <span className="text-xs rounded bg-slate-200 px-1.5 py-0.5 text-slate-700 shrink-0 mt-0.5">
                          {item.preference.scope === 'role' ? '角色' : '全局'}
                        </span>
                        <span className="flex-1 text-slate-800">
                          {item.preference.content}
                          {item.overrideNote && (
                            <span className="ml-1 text-xs text-amber-700">
                              （{item.overrideNote}）
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-slate-500 shrink-0">
                          强度 {item.preference.strength.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleReject(item.preference.id)}
                          className="text-xs text-slate-500 hover:text-red-600 shrink-0"
                          title="这次不该用它"
                        >
                          否决
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {assembly.overridden.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-amber-700 mb-1">
                    被你的当次表达覆盖
                  </div>
                  <ul className="space-y-1">
                    {assembly.overridden.map((o) => (
                      <li key={o.preference.id} className="text-amber-800">
                        · {o.note}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {assembly.dropped.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-slate-500 mb-1">
                    因注入预算未生效（BR-03.4 不允许静默丢弃）
                  </div>
                  <ul className="space-y-1">
                    {assembly.dropped.map((item) => (
                      <li key={item.preference.id} className="text-slate-600">
                        · {item.preference.content}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {piiSummary && (
                <div className="text-xs text-slate-500">{piiSummary}</div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 结果区 */}
      {output?.result && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-slate-900">增强结果</h2>
              <div className="flex flex-wrap gap-2 mt-2">
                <span
                  className={`text-xs rounded px-2 py-0.5 ${
                    output.confidenceLevel === 'normal'
                      ? 'bg-emerald-50 text-emerald-700'
                      : output.confidenceLevel === 'warn'
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-red-50 text-red-700'
                  }`}
                >
                  置信度 {(output.confidence * 100).toFixed(0)}%
                </span>
                {output.degraded && (
                  <span className="text-xs rounded bg-red-50 text-red-700 px-2 py-0.5">
                    本次生成异常，已降级
                  </span>
                )}
                {output.schemaRetries > 0 && (
                  <span className="text-xs rounded bg-slate-100 text-slate-600 px-2 py-0.5">
                    schema 重试 {output.schemaRetries} 次
                  </span>
                )}
                <span className="text-xs rounded bg-slate-100 text-slate-600 px-2 py-0.5">
                  耗时 {output.durationMs}ms
                </span>
              </div>
            </div>

            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg bg-slate-900 text-white px-4 py-1.5 text-sm hover:bg-slate-800"
              >
                复制
              </button>
              <button
                type="button"
                onClick={handleExport}
                className="rounded-lg border border-slate-300 px-4 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              >
                导出 Markdown
              </button>
            </div>
          </div>

          {output.confidenceLevel === 'warn' && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800">
              部分要求把握不足，以下是草稿，请确认
            </div>
          )}
          {output.confidenceLevel === 'draft' && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
              部分要求把握不足，以下是草稿，请确认。建议重新生成或补充需求。
            </div>
          )}

          {/* 五段结构 */}
          <div className="space-y-3">
            <Block title="一、角色设定">
              <div className="text-sm text-slate-800 space-y-1">
                <div>角色：{output.result.roleSetting.roleName}</div>
                <div>定位：{output.result.roleSetting.positioning}</div>
                {output.result.roleSetting.tone && (
                  <div>语气：{output.result.roleSetting.tone}</div>
                )}
              </div>
            </Block>

            <Block title="二、任务描述">
              <div className="text-sm text-slate-800 whitespace-pre-wrap">
                {output.result.taskDescription}
              </div>
            </Block>

            <Block title="三、约束与偏好">
              {output.result.constraints.length === 0 ? (
                <div className="text-sm text-slate-500">无额外要求</div>
              ) : (
                <ul className="space-y-2">
                  {output.result.constraints.map((c, i) => (
                    <li key={i} className="text-sm text-slate-800">
                      <span className="text-slate-400 mr-1">{i + 1}.</span>
                      {c.content}
                      <span className="ml-2 text-xs rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                        {c.source === 'manual' ? '手动' : '学习'}
                      </span>
                      {c.evidence && (
                        <div className="text-xs text-slate-500 mt-1 pl-4">
                          依据：「{c.evidence}」
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Block>

            <Block title="四、输出格式">
              <div className="text-sm text-slate-800 whitespace-pre-wrap">
                {output.result.outputFormat}
              </div>
            </Block>

            <Block title="五、预期产出">
              <div className="text-sm text-slate-800 whitespace-pre-wrap">
                {output.result.expectedDeliverable}
              </div>
            </Block>
          </div>

          {/* 术语一致性（BR-08） */}
          {consistency && consistency.inconsistencies.length > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 space-y-2">
              <div className="text-sm text-amber-800">
                译文与术语表不一致，已高亮（一致率{' '}
                {(consistency.rate * 100).toFixed(0)}%）
              </div>
              <ul className="text-sm text-amber-700 space-y-1">
                {consistency.inconsistencies.map((inc) => (
                  <li key={inc.term.id}>
                    · 「{inc.term.zh}」应译为「{inc.expected}」
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={handleApplyTerms}
                className="rounded-lg bg-amber-700 text-white px-3 py-1.5 text-sm hover:bg-amber-800"
              >
                采用术语表译法并导出
              </button>
            </div>
          )}
        </section>
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 rounded-lg bg-slate-900 text-white px-4 py-2 text-sm shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="text-xs font-medium text-slate-500 mb-2">{title}</div>
      {children}
    </div>
  )
}
