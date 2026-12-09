/**
 * 偏好管理 + 待审队列页
 *
 * 依据：文档 8.3 偏好学习、8.7 偏好可见性、FR-02/FR-03/FR-10
 */

import { useEffect, useState } from 'react'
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
  ignoreCandidate,
  listPendingCandidates,
} from '../../modules/learning'
import { redact, type SessionMap } from '../../modules/privacy'
import type { Candidate, Preference } from '../../shared/types'

export function PreferencesPage() {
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

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2500)
  }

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
    showToast('偏好已添加')
    await reload()
  }

  const handleRewrite = async (id: string) => {
    if (!editingContent.trim()) return
    await rewritePreference(id, editingContent.trim())
    setEditingId(null)
    showToast('已改写，旧版本保留可回溯')
    await reload()
  }

  const handleExtract = async () => {
    if (!dialogue.trim()) {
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
      const redacted = await redact(dialogue, true, sessionMap)

      const outcome = await extractCandidates(
        providerConfig,
        redacted.text,
        scope === 'role' ? selectedRoleId || null : null,
        prefs,
      )

      if (!outcome.ok) {
        setError(outcome.errorMessage ?? '抽取失败')
      } else {
        showToast(`抽取到 ${outcome.candidates.length} 条候选偏好`)
        setDialogue('')
      }
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : '抽取失败')
    } finally {
      setExtracting(false)
    }
  }

  const handleAccept = async (candidate: Candidate) => {
    await acceptCandidate(
      candidate.id,
      scope,
      scope === 'role' ? selectedRoleId || null : null,
    )
    showToast('已采纳并写入偏好库')
    await reload()
  }

  const statusLabel: Record<Preference['status'], string> = {
    pending: '待确认',
    active: '生效中',
    dormant: '休眠',
    conflicted: '冲突',
    archived: '已归档',
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">偏好与待审</h1>
        <p className="text-sm text-slate-600 mt-1">
          全局偏好对所有角色生效；角色偏好只在对应角色下生效，并覆盖同名全局偏好。
        </p>
      </div>

      {/* 作用域切换 */}
      <div className="flex gap-3 items-center">
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-white">
          <button
            type="button"
            onClick={() => setScope('global')}
            className={`px-4 py-1.5 text-sm rounded-md ${
              scope === 'global' ? 'bg-slate-900 text-white' : 'text-slate-700'
            }`}
          >
            全局偏好
          </button>
          <button
            type="button"
            onClick={() => setScope('role')}
            className={`px-4 py-1.5 text-sm rounded-md ${
              scope === 'role' ? 'bg-slate-900 text-white' : 'text-slate-700'
            }`}
          >
            角色偏好
          </button>
        </div>

        {scope === 'role' && (
          <select
            value={selectedRoleId}
            onChange={(e) => setSelectedRoleId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
          >
            <option value="">选择角色…</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* 新增偏好 */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-medium text-slate-900">手动添加偏好</h2>
        <div className="flex gap-2">
          <input
            type="text"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            maxLength={120}
            placeholder="如：回答要口语化，避免学术术语"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={handleAdd}
            className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm hover:bg-slate-800 shrink-0"
          >
            添加
          </button>
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs text-slate-600">强度 {newStrength.toFixed(2)}</label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={newStrength}
            onChange={(e) => setNewStrength(Number(e.target.value))}
            className="w-48"
          />
          <span className="text-xs text-slate-400">
            强度影响注入优先级，低于 0.3 建议归档
          </span>
        </div>
        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}
      </section>

      {/* 偏好列表 */}
      <section className="space-y-2">
        <h2 className="text-sm font-medium text-slate-900">
          {scope === 'global' ? '全局偏好' : '角色偏好'}（{prefs.length}）
        </h2>

        {prefs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            还没有偏好
          </div>
        ) : (
          prefs.map((pref) => (
            <div
              key={pref.id}
              className={`rounded-lg border bg-white p-3 ${
                pref.status === 'archived'
                  ? 'border-slate-200 opacity-60'
                  : 'border-slate-200'
              }`}
            >
              {editingId === pref.id ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={editingContent}
                    onChange={(e) => setEditingContent(e.target.value)}
                    maxLength={120}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => handleRewrite(pref.id)}
                    className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-sm"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-slate-900">{pref.content}</div>
                    <div className="flex flex-wrap gap-2 mt-1.5 text-xs text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5">
                        {pref.source === 'manual' ? '手动' : '学习'}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 ${
                          pref.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {statusLabel[pref.status]}
                      </span>
                      <span>强度 {pref.strength.toFixed(2)}</span>
                      <span>命中 {pref.hitCount} 次</span>
                      {pref.versionOf && <span>改写自旧版本</span>}
                    </div>
                    {pref.evidenceQuote && (
                      <div className="text-xs text-slate-500 mt-1.5">
                        依据：「{pref.evidenceQuote}」
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2 shrink-0 text-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(pref.id)
                        setEditingContent(pref.content)
                      }}
                      className="text-slate-600 hover:text-slate-900"
                    >
                      改写
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await setPreferenceStrength(
                          pref.id,
                          Math.min(pref.strength + 0.05, 1),
                        )
                        await reload()
                      }}
                      className="text-slate-600 hover:text-slate-900"
                      title="强度 +0.05"
                    >
                      增强
                    </button>
                    {pref.status === 'active' ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await setPreferenceStatus(pref.id, 'dormant')
                          showToast('已停用')
                          await reload()
                        }}
                        className="text-slate-600 hover:text-slate-900"
                      >
                        停用
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await setPreferenceStatus(pref.id, 'active')
                          showToast('已恢复')
                          await reload()
                        }}
                        className="text-slate-600 hover:text-slate-900"
                      >
                        恢复
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deletePreference(pref.id)
                        showToast('已归档')
                        await reload()
                      }}
                      className="text-red-600 hover:text-red-700"
                    >
                      归档
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </section>

      {/* 从对话中学习 */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div>
          <h2 className="text-sm font-medium text-slate-900">从对话中学习偏好</h2>
          <p className="text-xs text-slate-500 mt-1">
            粘贴一段你和 AI 的对话，叠影会找出你反复表达的沟通要求，生成候选。
            候选必须由你确认后才会写入偏好库。
          </p>
        </div>
        <textarea
          value={dialogue}
          onChange={(e) => setDialogue(e.target.value)}
          rows={5}
          placeholder="把对话整段粘贴到这里…"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={handleExtract}
          disabled={extracting}
          className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-50"
        >
          {extracting ? '抽取中…' : '抽取候选偏好'}
        </button>
      </section>

      {/* 待审队列 */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-slate-900">
            待审队列（{candidates.length}）
          </h2>
          {candidates.length === 0 && (
            <button
              type="button"
              onClick={async () => {
                await clearResolvedCandidates()
                showToast('已清空历史候选')
                await reload()
              }}
              className="text-xs text-slate-500 underline"
            >
              清空已处理的记录
            </button>
          )}
        </div>

        {candidates.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            暂无待审候选
          </div>
        ) : (
          candidates.map((candidate) => (
            <div
              key={candidate.id}
              className="rounded-lg border border-slate-200 bg-white p-4 space-y-2"
            >
              <div className="text-sm text-slate-900">{candidate.content}</div>
              <div className="text-xs text-slate-500 space-y-1">
                <div>依据：「{candidate.evidenceQuote}」</div>
                {candidate.evidenceContext && (
                  <div>上下文：{candidate.evidenceContext}</div>
                )}
                <div className="flex gap-3">
                  <span>出现 {candidate.occurrences} 次</span>
                  <span>
                    建议作用域：
                    {candidate.suggestedScope === 'global' ? '全局' : '角色'}
                  </span>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleAccept(candidate)}
                  className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-sm hover:bg-slate-800"
                >
                  采纳
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await ignoreCandidate(candidate.id)
                    showToast('已忽略')
                    await reload()
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                >
                  忽略
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {toast && (
        <div className="fixed bottom-6 right-6 rounded-lg bg-slate-900 text-white px-4 py-2 text-sm shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}
