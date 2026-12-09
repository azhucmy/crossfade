/**
 * 交接单页
 *
 * 依据：文档 8.4 角色感知交接单、12.4 交接单流程、FR-06
 */

import { useEffect, useState } from 'react'
import { useApp } from '../../app/context'
import { resolveScope } from '../../modules/role'
import { redact, summarizeHits, type SessionMap, type PiiHit } from '../../modules/privacy'
import { runHandoff, type HandoffOutput } from '../../modules/generation'
import { listTerms } from '../../modules/terminology'
import { handoffToText, handoffToMarkdown, copyToClipboard, downloadText, makeFilename } from '../../modules/exporter'
import { db } from '../../db/schema'
import { createHandoff } from '../../db/factory'
import type { LengthTier } from '../../modules/provider'

export function HandoffPage() {
  const { currentRole, providerConfig, hasModel } = useApp()

  const [dialogue, setDialogue] = useState('')
  const [targetAi, setTargetAi] = useState('')
  const [language, setLanguage] = useState<'zh' | 'en' | 'both'>('zh')
  const [lengthTier, setLengthTier] = useState<LengthTier>('standard')
  const [maskPii, setMaskPii] = useState(true)

  const [output, setOutput] = useState<HandoffOutput | null>(null)
  const [piiHits, setPiiHits] = useState<PiiHit[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [history, setHistory] = useState<Array<{ id: string; createdAt: number; targetAi?: string }>>([])

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2500)
  }

  const loadHistory = async () => {
    const rows = await db.handoffs.toArray()
    setHistory(rows.sort((a, b) => b.createdAt - a.createdAt).slice(0, 10))
  }

  useEffect(() => {
    void loadHistory()
  }, [])

  const handleGenerate = async () => {
    setError(null)
    setOutput(null)

    if (!dialogue.trim()) {
      setError('请先粘贴要交接的对话')
      return
    }
    if (!hasModel) {
      setError('尚未配置模型，去设置')
      return
    }

    setLoading(true)
    try {
      // 关键偏好摘要（最多 5 条）
      const resolution = await resolveScope(currentRole?.id ?? null)
      const keyPreferences = resolution.effective
        .slice(0, 5)
        .map((e) => e.preference.content)

      const terms = currentRole ? await listTerms(currentRole.id) : []

      const sessionMap: SessionMap = new Map()
      const redaction = await redact(dialogue, maskPii, sessionMap)
      setPiiHits(redaction.hits)

      const result = await runHandoff({
        config: providerConfig,
        role: currentRole,
        redactedDialogue: redaction.text,
        sourceLength: dialogue.length,
        language,
        lengthTier,
        keyPreferences,
        terms: terms.map((t) => ({ zh: t.zh, en: t.en })),
      })

      setOutput(result)

      if (result.ok && result.result) {
        // 落库（文档 9.1：对话原文不落库，仅落生成结果与元数据）
        await db.handoffs.add(
          createHandoff({
            roleId: currentRole?.id ?? '',
            content: handoffToText(result.result),
            sourceLength: dialogue.length,
            targetAi: targetAi.trim() || undefined,
            language,
            lengthTier,
            piiMasked: maskPii,
            generationId: result.generationId,
          }),
        )
        await loadHistory()
      } else if (result.errorMessage) {
        setError(result.errorMessage)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成失败')
    } finally {
      setLoading(false)
    }
  }

  const handleCopy = async () => {
    if (!output?.result) return
    const r = await copyToClipboard(handoffToText(output.result))
    if (r.ok) showToast('已复制到剪贴板')
    else setError(r.message)
  }

  const handleExport = () => {
    if (!output?.result) return
    const r = downloadText(
      handoffToMarkdown(output.result),
      makeFilename('交接单', 'md'),
    )
    if (r.ok) showToast('已导出 Markdown')
    else setError(r.message)
  }

  const piiSummary = summarizeHits(piiHits)

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">交接单</h1>
        <p className="text-sm text-slate-600 mt-1">
          把一段对话整理成背景文档，交给下一个 AI，让它接着干而不必从头讲起。
        </p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">
            要交接的对话
          </label>
          <textarea
            value={dialogue}
            onChange={(e) => setDialogue(e.target.value)}
            rows={10}
            placeholder="把和上一个 AI 的完整对话粘贴到这里…"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <div className="text-xs text-slate-500 mt-1">
            {dialogue.length} 字
            {dialogue.length > 8000 && ' · 对话较长，可能丢失细节'}
          </div>
        </div>

        <div className="flex flex-wrap gap-4 items-end">
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              目标 AI（可选）
            </label>
            <input
              type="text"
              value={targetAi}
              onChange={(e) => setTargetAi(e.target.value)}
              placeholder="如：Claude"
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-600 mb-1">语言</label>
            <select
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
            <label className="block text-xs text-slate-600 mb-1">长度</label>
            <select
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
            />
            自动脱敏
          </label>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={loading}
            className="ml-auto rounded-lg bg-slate-900 text-white px-5 py-2 text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            {loading ? '生成中…' : '生成交接单'}
          </button>
        </div>

        {piiSummary && (
          <div className="text-xs text-slate-500">{piiSummary}</div>
        )}

        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}
      </section>

      {output?.result && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-slate-900">交接单</h2>
              <div className="flex gap-2 mt-2">
                <span className="text-xs rounded bg-slate-100 text-slate-600 px-2 py-0.5">
                  置信度 {(output.confidence * 100).toFixed(0)}%
                </span>
                {output.degraded && (
                  <span className="text-xs rounded bg-red-50 text-red-700 px-2 py-0.5">
                    本次生成异常，已降级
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

          <div className="space-y-3">
            <Block title="角色设定">
              <div className="text-sm text-slate-800 space-y-1">
                <div>角色：{output.result.roleSetting.roleName}</div>
                <div>定位：{output.result.roleSetting.positioning}</div>
                {output.result.roleSetting.tone && (
                  <div>语气：{output.result.roleSetting.tone}</div>
                )}
                {output.result.roleSetting.keyPreferences.length > 0 && (
                  <div>
                    关键偏好：
                    {output.result.roleSetting.keyPreferences.join('；')}
                  </div>
                )}
              </div>
            </Block>

            <Block title="背景与目标">
              <div className="text-sm text-slate-800 whitespace-pre-wrap">
                {output.result.background}
              </div>
            </Block>

            <Block title="已完成事项">
              {output.result.completed.length === 0 ? (
                <div className="text-sm text-slate-500">（无）</div>
              ) : (
                <ul className="text-sm text-slate-800 space-y-1">
                  {output.result.completed.map((c, i) => (
                    <li key={i}>· {c}</li>
                  ))}
                </ul>
              )}
            </Block>

            <Block title="关键决策与理由">
              {output.result.decisions.length === 0 ? (
                <div className="text-sm text-slate-500">（无）</div>
              ) : (
                <ul className="text-sm text-slate-800 space-y-2">
                  {output.result.decisions.map((d, i) => (
                    <li key={i}>
                      <div>决策：{d.decision}</div>
                      <div className="text-slate-600">理由：{d.reason}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Block>

            <Block title="已排除方案">
              {output.result.rejectedApproaches.length === 0 ? (
                <div className="text-sm text-slate-500">（无）</div>
              ) : (
                <ul className="text-sm text-slate-800 space-y-1">
                  {output.result.rejectedApproaches.map((r, i) => (
                    <li key={i}>· {r}</li>
                  ))}
                </ul>
              )}
            </Block>

            <Block title="待办与下一步">
              {output.result.todos.length === 0 ? (
                <div className="text-sm text-slate-500">（无）</div>
              ) : (
                <ol className="text-sm text-slate-800 space-y-1">
                  {[...output.result.todos]
                    .sort((a, b) => a.order - b.order)
                    .map((t, i) => (
                      <li key={i}>
                        {t.order}. {t.task}
                      </li>
                    ))}
                </ol>
              )}
            </Block>

            <Block title="术语附注">
              {output.result.terminologyNote.length === 0 ? (
                <div className="text-sm text-slate-500">（无）</div>
              ) : (
                <ul className="text-sm text-slate-800 space-y-1">
                  {output.result.terminologyNote.map((t, i) => (
                    <li key={i}>
                      · {t.zh} → {t.en}
                    </li>
                  ))}
                </ul>
              )}
            </Block>
          </div>
        </section>
      )}

      {history.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-slate-900">历史交接单</h2>
          {history.map((h) => (
            <div
              key={h.id}
              className="rounded-lg border border-slate-200 bg-white px-4 py-3 flex items-center justify-between text-sm"
            >
              <span className="text-slate-700">
                {new Date(h.createdAt).toLocaleString('zh-CN')}
                {h.targetAi ? ` → ${h.targetAi}` : ''}
              </span>
              <button
                type="button"
                onClick={async () => {
                  const row = await db.handoffs.get(h.id)
                  if (!row) return
                  const r = await copyToClipboard(row.content)
                  if (r.ok) showToast('已复制')
                }}
                className="text-slate-600 hover:text-slate-900"
              >
                复制内容
              </button>
            </div>
          ))}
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
