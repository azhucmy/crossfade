/**
 * 偏好管理 + 待审队列页
 *
 * 依据：文档 8.3 偏好学习、8.7 偏好可见性、FR-02/FR-03/FR-10
 */

import { Fragment, useEffect, useState } from 'react'
import { useApp } from '../../app/context'
import {
  addPreference,
  deletePreference,
  listGlobalPreferences,
  listRolePreferences,
  rewritePreference,
  setPreferenceStatus,
  setPreferenceStrength,
} from '../../modules/role'
import {
  acceptCandidate,
  clearResolvedCandidates,
  extractCandidates,
  importCandidates,
  ignoreCandidate,
  listPendingCandidates,
} from '../../modules/learning'
import { redact, type SessionMap } from '../../modules/privacy'
import type { Candidate, Preference } from '../../shared/types'
import { SummaryImport } from '../../shared/SummaryImport'
import { parsePreferenceSummary } from '../../modules/import/summary'
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  PageContainer,
  PageHeader,
  Pill,
  Section,
  Toast,
} from '../../shared/ui'
import {
  IconArrowUp,
  IconChevronDown,
  IconInbox,
  IconPencil,
  IconPlus,
  IconSliders,
  IconSparkle,
} from '../../shared/icons'

/** 状态 → 展示文案与色调 */
const STATUS_META: Record<
  Preference['status'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'brand' }
> = {
  pending: { label: '待确认', tone: 'warning' },
  active: { label: '生效中', tone: 'success' },
  dormant: { label: '休眠', tone: 'neutral' },
  conflicted: { label: '冲突', tone: 'danger' },
  archived: { label: '已归档', tone: 'neutral' },
}

interface Props {
  /** 嵌入角色档案页时为 true：不显示页面标题与外层容器 */
  embedded?: boolean
}

export function PreferencesPage({ embedded = false }: Props = {}) {
  const { roles, currentRole, providerConfig, hasModel } = useApp()

  const [scope, setScope] = useState<'global' | 'role'>('global')
  const [selectedRoleId, setSelectedRoleId] = useState<string>('')
  const [prefs, setPrefs] = useState<Preference[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])

  const [newContent, setNewContent] = useState('')
  const [newStrength, setNewStrength] = useState(0.6)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState('')

  const [dialogue, setDialogue] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const reload = async () => {
    if (scope === 'global') {
      setPrefs(await listGlobalPreferences())
    } else if (selectedRoleId) {
      setPrefs(await listRolePreferences(selectedRoleId))
    } else {
      setPrefs([])
    }
    setCandidates(await listPendingCandidates())
  }

  useEffect(() => {
    void reload()
  }, [scope, selectedRoleId])

  useEffect(() => {
    if (currentRole && !selectedRoleId) {
      setSelectedRoleId(currentRole.id)
    }
  }, [currentRole])

  const handleAdd = async () => {
    if (!newContent.trim()) {
      setError('请填写偏好内容')
      return
    }
    if (scope === 'role' && !selectedRoleId) {
      setError('请先选择归属角色')
      return
    }

    await addPreference({
      content: newContent.trim(),
      scope,
      roleId: scope === 'role' ? selectedRoleId : null,
      source: 'manual',
      strength: newStrength,
    })

    setNewContent('')
    setNewStrength(0.6)
    setError(null)
    setToast('偏好已添加')
    await reload()
  }

  const handleRewrite = async (id: string) => {
    if (!editingContent.trim()) return
    await rewritePreference(id, editingContent.trim())
    setEditingId(null)
    setToast('已改写，旧版本保留可回溯')
    await reload()
  }

  /**
   * 从对话中抽取候选偏好。
   *
   * 文本来源：分享链接引导粘贴、文件导入、或直接粘贴。
   * 抽取前先脱敏（BR-07），候选必须用户确认才入库（BR-10）。
   */
  const handleExtract = async (dialogueText: string) => {
    if (!dialogueText.trim()) {
      setError('请先粘贴对话内容')
      return
    }
    if (!hasModel) {
      setError('尚未配置模型，去设置')
      return
    }

    setExtracting(true)
    setError(null)
    try {
      // 脱敏后再送模型
      const sessionMap: SessionMap = new Map()
      const redacted = await redact(dialogueText, true, sessionMap)

      const outcome = await extractCandidates(
        providerConfig,
        redacted.text,
        scope === 'role' ? selectedRoleId || null : null,
        prefs,
      )

      if (!outcome.ok) {
        setError(outcome.errorMessage ?? '抽取失败')
      } else {
        setToast(`抽取到 ${outcome.candidates.length} 条候选偏好`)
      }
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : '抽取失败')
    } finally {
      setExtracting(false)
    }
  }

  /**
   * 总结产物导入：解析原 AI 输出的偏好 JSON，写入待审队列。
   *
   * 不调用模型，因此不需要配置模型。
   * 遵循 BR-10：只写 candidates 表，用户确认后才入库。
   */
  const handleSummaryImport = async (raw: string) => {
    setError(null)

    const parsed = parsePreferenceSummary(raw)
    if (!parsed.ok) {
      setError(parsed.message)
      return
    }

    const added = await importCandidates(
      parsed.data.preferences,
      scope === 'role' ? selectedRoleId || null : null,
      prefs,
    )

    if (added.length === 0) {
      setToast('总结里的偏好都已存在，未新增候选')
    } else {
      setToast(`已导入 ${added.length} 条候选，请确认后采纳`)
    }
    await reload()
  }

  const handleAccept = async (candidate: Candidate) => {
    await acceptCandidate(
      candidate.id,
      scope,
      scope === 'role' ? selectedRoleId || null : null,
    )
    setToast('已采纳并写入偏好库')
    await reload()
  }

  // 嵌入模式：外层容器与标题由宿主页面提供
  const Wrapper = embedded ? Fragment : PageContainer

  return (
    <Wrapper>
      {!embedded && (
        <PageHeader
          title="偏好与待审"
          description="全局偏好对所有角色生效；角色偏好只在对应角色下生效，并覆盖同名的全局偏好。"
        />
      )}

      {/* 作用域切换 */}
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="tablist"
          aria-label="偏好作用域"
          className="inline-flex rounded-xl border border-line bg-surface p-1"
        >
          {(['global', 'role'] as const).map((key) => {
            const active = scope === key
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setScope(key)}
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-all duration-200 focus-ring ${
                  active
                    ? 'bg-brand text-brand-ink shadow-sm'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                {key === 'global' ? '全局偏好' : '角色偏好'}
              </button>
            )
          })}
        </div>

        {scope === 'role' && (
          <div className="relative min-w-48">
            <select
              value={selectedRoleId}
              onChange={(e) => setSelectedRoleId(e.target.value)}
              aria-label="选择角色"
              className="input appearance-none py-2 pr-9"
            >
              <option value="">选择角色…</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          </div>
        )}
      </div>

      {/* 新增偏好 */}
      <Card className="space-y-5">
        <Field
          label="手动添加偏好"
          htmlFor="new-pref"
          extra={`${newContent.length}/120`}
          hint="写一条你希望 AI 始终遵守的沟通要求"
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="new-pref"
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              maxLength={120}
              className="input flex-1"
            />
            <Button
              onClick={handleAdd}
              icon={<IconPlus className="h-4 w-4" />}
              className="shrink-0"
            >
              添加
            </Button>
          </div>
        </Field>

        <Field
          label="强度"
          htmlFor="pref-strength"
          extra={newStrength.toFixed(2)}
          hint="强度影响注入优先级，低于 0.3 建议归档"
        >
          <input
            id="pref-strength"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={newStrength}
            onChange={(e) => setNewStrength(Number(e.target.value))}
            className="h-2 w-full max-w-xs cursor-pointer appearance-none rounded-full bg-elevated accent-[rgb(var(--accent))]"
          />
        </Field>

        {error && <Alert tone="danger">{error}</Alert>}
      </Card>

      {/* 偏好列表 */}
      <Section
        title={`${scope === 'global' ? '全局偏好' : '角色偏好'}（${prefs.length}）`}
        description="改写会生成新版本并保留旧版，随时可回溯"
      >
        {prefs.length === 0 ? (
          <EmptyState
            icon={<IconSliders className="h-6 w-6" />}
            title="还没有偏好"
            description={
              scope === 'global'
                ? '全局偏好对所有角色生效。添加第一条，让 AI 记住你的沟通习惯。'
                : '这个角色还没有专属偏好。角色偏好会覆盖同名的全局偏好。'
            }
          />
        ) : (
          <div className="space-y-2.5">
            {prefs.map((pref) => {
              const meta = STATUS_META[pref.status]
              const archived = pref.status === 'archived'
              return (
                <article
                  key={pref.id}
                  className={`card p-4 transition-all duration-200 hover:shadow-soft ${
                    archived ? 'opacity-60' : ''
                  }`}
                >
                  {editingId === pref.id ? (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={editingContent}
                        onChange={(e) => setEditingContent(e.target.value)}
                        maxLength={120}
                        aria-label="改写偏好内容"
                        className="input flex-1"
                      />
                      <div className="flex shrink-0 gap-2">
                        <Button size="sm" onClick={() => handleRewrite(pref.id)}>
                          保存
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setEditingId(null)}
                        >
                          取消
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-relaxed text-ink">
                          {pref.content}
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <Pill tone={pref.source === 'manual' ? 'neutral' : 'brand'}>
                            {pref.source === 'manual' ? '手动' : '学习'}
                          </Pill>
                          <Pill tone={meta.tone}>{meta.label}</Pill>
                          <span className="text-xs text-ink-3">
                            强度 {pref.strength.toFixed(2)}
                          </span>
                          <span className="text-xs text-ink-3">
                            命中 {pref.hitCount} 次
                          </span>
                          {pref.versionOf && (
                            <Pill tone="neutral">改写自旧版本</Pill>
                          )}
                        </div>
                        {pref.evidenceQuote && (
                          <p className="mt-2 text-xs text-ink-3">
                            依据：「{pref.evidenceQuote}」
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingId(pref.id)
                            setEditingContent(pref.content)
                          }}
                          icon={<IconPencil className="h-4 w-4" />}
                        >
                          改写
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            await setPreferenceStrength(
                              pref.id,
                              Math.min(pref.strength + 0.05, 1),
                            )
                            await reload()
                          }}
                          icon={<IconArrowUp className="h-4 w-4" />}
                          title="强度 +0.05"
                        >
                          增强
                        </Button>
                        {pref.status === 'active' ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={async () => {
                              await setPreferenceStatus(pref.id, 'dormant')
                              setToast('已停用')
                              await reload()
                            }}
                          >
                            停用
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={async () => {
                              await setPreferenceStatus(pref.id, 'active')
                              setToast('已恢复')
                              await reload()
                            }}
                          >
                            恢复
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            await deletePreference(pref.id)
                            setToast('已归档')
                            await reload()
                          }}
                        >
                          归档
                        </Button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </Section>

      {/* 从对话中学习 */}
      <Section
        title="从对话中学习"
        description="让原 AI 总结对话后导入，或粘贴对话原文由叠影提取。候选必须由你确认后才会写入偏好库。"
      >
        <div className="space-y-3">
          {/* 主推：总结产物导入，不依赖模型配置 */}
          <SummaryImport
            purpose="preference"
            actionLabel="导入到待审队列"
            error={error}
            onSubmit={(raw) => void handleSummaryImport(raw)}
          />

          {/* 备选：粘贴对话原文，调用模型提取 */}
          <details className="rounded-xl border border-line bg-surface">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-2 transition-colors hover:text-ink">
              或者：粘贴对话原文，让叠影自己提取
            </summary>
            <div className="space-y-3 border-t border-line p-4">
              <Field
                label="对话内容"
                htmlFor="dialogue"
                hint="把和 AI 的对话整段粘贴到这里，叠影会调用模型找出你反复表达的沟通要求"
              >
                <textarea
                  id="dialogue"
                  value={dialogue}
                  onChange={(e) => setDialogue(e.target.value)}
                  rows={5}
                  className="input resize-y leading-relaxed"
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  onClick={() => void handleExtract(dialogue)}
                  loading={extracting}
                  disabled={!hasModel}
                  icon={<IconSparkle className="h-4 w-4" />}
                >
                  {extracting ? '抽取中' : '抽取候选偏好'}
                </Button>
              </div>
            </div>
          </details>
        </div>
      </Section>

      {/* 待审队列 */}
      <Section
        title={`待审队列（${candidates.length}）`}
        description="这些是从对话里识别出的候选，确认后才会成为正式偏好"
        action={
          candidates.length === 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await clearResolvedCandidates()
                setToast('已清空历史候选')
                await reload()
              }}
            >
              清空历史
            </Button>
          ) : undefined
        }
      >
        {candidates.length === 0 ? (
          <EmptyState
            icon={<IconInbox className="h-6 w-6" />}
            title="暂无待审候选"
            description="粘贴一段对话并抽取后，识别出的候选偏好会出现在这里等待你确认。"
          />
        ) : (
          <div className="space-y-3">
            {candidates.map((candidate) => (
              <article key={candidate.id} className="card p-5 space-y-3">
                <p className="text-sm font-medium leading-relaxed text-ink">
                  {candidate.content}
                </p>
                <dl className="space-y-1.5 text-xs text-ink-3">
                  <div>
                    <dt className="inline font-medium text-ink-2">依据：</dt>
                    <dd className="inline">「{candidate.evidenceQuote}」</dd>
                  </div>
                  {candidate.evidenceContext && (
                    <div>
                      <dt className="inline font-medium text-ink-2">上下文：</dt>
                      <dd className="inline">{candidate.evidenceContext}</dd>
                    </div>
                  )}
                </dl>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone="neutral">出现 {candidate.occurrences} 次</Pill>
                  <Pill
                    tone={candidate.suggestedScope === 'global' ? 'neutral' : 'brand'}
                  >
                    建议{candidate.suggestedScope === 'global' ? '全局' : '角色'}
                  </Pill>
                </div>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" onClick={() => handleAccept(candidate)}>
                    采纳
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      await ignoreCandidate(candidate.id)
                      setToast('已忽略')
                      await reload()
                    }}
                  >
                    忽略
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </Section>

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </Wrapper>
  )
}
