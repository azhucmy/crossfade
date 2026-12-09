/**
 * 设置页：模型配置、术语表、数据管理
 *
 * 依据：文档 8.1 术语表、MOD-09 数据导出与一键清空、第 17 章安全要求
 */

import { useEffect, useState } from 'react'
import { useApp } from '../../app/context'
import {
  PROVIDER_PRESETS,
  testConnection,
  type ProviderConfig,
} from '../../modules/provider'
import {
  clearProviderConfig,
  loadProviderConfig,
  saveProviderConfig,
} from '../../modules/provider/settings'
import { addTerm, deleteTerm, listTerms, updateTerm } from '../../modules/terminology'
import { db } from '../../db/schema'
import { downloadText, makeFilename } from '../../modules/exporter'
import type { Terminology } from '../../shared/types'

export function SettingsPage() {
  const { roles, currentRole, refreshProvider, providerView } = useApp()

  // 模型配置
  const [presetIndex, setPresetIndex] = useState(0)
  const [baseUrl, setBaseUrl] = useState('')
  const [modelId, setModelId] = useState('')
  const [modelName, setModelName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [supportsJsonMode, setSupportsJsonMode] = useState(true)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  // 术语表
  const [termRoleId, setTermRoleId] = useState('')
  const [terms, setTerms] = useState<Terminology[]>([])
  const [zh, setZh] = useState('')
  const [en, setEn] = useState('')
  const [note, setNote] = useState('')
  const [editingTermId, setEditingTermId] = useState<string | null>(null)

  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2500)
  }

  useEffect(() => {
    if (providerView) {
      setBaseUrl(providerView.baseUrl)
      setModelId(providerView.modelId)
      setModelName(providerView.modelName)
      setSupportsJsonMode(providerView.supportsJsonMode)
      const idx = PROVIDER_PRESETS.findIndex(
        (p) => p.baseUrl === providerView.baseUrl,
      )
      if (idx >= 0) setPresetIndex(idx)
    }
  }, [providerView])

  useEffect(() => {
    if (currentRole && !termRoleId) setTermRoleId(currentRole.id)
  }, [currentRole])

  const reloadTerms = async () => {
    if (!termRoleId) {
      setTerms([])
      return
    }
    setTerms(await listTerms(termRoleId))
  }

  useEffect(() => {
    void reloadTerms()
  }, [termRoleId])

  const applyPreset = (index: number) => {
    setPresetIndex(index)
    const preset = PROVIDER_PRESETS[index]
    setBaseUrl(preset.baseUrl)
    setModelId(preset.modelId)
    setModelName(preset.modelName)
    setSupportsJsonMode(preset.supportsJsonMode)
  }

  const buildConfig = (): ProviderConfig => ({
    providerName: PROVIDER_PRESETS[presetIndex].providerName,
    baseUrl: baseUrl.trim(),
    modelId: modelId.trim(),
    modelName: modelName.trim() || modelId.trim(),
    apiKey,
    supportsJsonMode,
  })

  const handleSave = async () => {
    if (!baseUrl.trim() || !modelId.trim()) {
      setError('请填写接口地址与模型标识')
      return
    }
    await saveProviderConfig(buildConfig())
    setApiKey('')
    setError(null)
    await refreshProvider()
    showToast('配置已保存（密钥已加密存储）')
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    const config = buildConfig()
    if (!config.apiKey && providerView?.hasKey) {
      // 未重填密钥时用已保存的配置测
      const saved = await loadProviderConfig()
      if (saved) config.apiKey = saved.apiKey
    }
    const result = await testConnection(config)
    setTestResult(result)
    setTesting(false)
  }

  const handleAddTerm = async () => {
    if (!termRoleId) {
      setError('请先选择归属角色')
      return
    }
    if (!zh.trim() || !en.trim()) {
      setError('请填写中文术语与固定译法')
      return
    }

    if (editingTermId) {
      await updateTerm(editingTermId, {
        zh: zh.trim(),
        en: en.trim(),
        note: note.trim() || null,
      })
      setEditingTermId(null)
      showToast('术语已更新')
    } else {
      await addTerm({
        roleId: termRoleId,
        zh: zh.trim(),
        en: en.trim(),
        note: note.trim() || null,
      })
      showToast('术语已添加')
    }

    setZh('')
    setEn('')
    setNote('')
    setError(null)
    await reloadTerms()
  }

  const handleExportAll = async () => {
    const [roles, prefs, termRows, handoffs] = await Promise.all([
      db.roles.toArray(),
      db.preferences.toArray(),
      db.terminologies.toArray(),
      db.handoffs.toArray(),
    ])

    const payload = {
      exportedAt: new Date().toISOString(),
      note: '本文件不包含脱敏映射表与 API 密钥',
      roles,
      preferences: prefs,
      terminologies: termRows,
      handoffs,
    }

    const r = downloadText(
      JSON.stringify(payload, null, 2),
      makeFilename('叠影数据备份', 'json'),
      'application/json;charset=utf-8',
    )
    if (r.ok) showToast('数据已导出')
    else setError(r.message)
  }

  const handleClearAll = async () => {
    await Promise.all([
      db.roles.clear(),
      db.preferences.clear(),
      db.terminologies.clear(),
      db.handoffs.clear(),
      db.generations.clear(),
      db.candidates.clear(),
      db.piiMap.clear(),
      db.auditLogs.clear(),
    ])
    await clearProviderConfig()
    await refreshProvider()
    setConfirmClear(false)
    showToast('全部本地数据已清空')
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">设置</h1>
        <p className="text-sm text-slate-600 mt-1">
          模型配置、术语表与本地数据管理。所有数据都只存在这台电脑上。
        </p>
      </div>

      {/* 模型配置 */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <h2 className="text-sm font-medium text-slate-900">模型配置</h2>
          <p className="text-xs text-slate-500 mt-1">
            密钥用 WebCrypto 加密后存在浏览器本地，不会发送到任何第三方服务器。
          </p>
        </div>

        <div>
          <label className="block text-sm text-slate-700 mb-1">服务商</label>
          <select
            value={presetIndex}
            onChange={(e) => applyPreset(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            {PROVIDER_PRESETS.map((p, i) => (
              <option key={p.providerName} value={i}>
                {p.providerName} —— {p.hint}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm text-slate-700 mb-1">
            接口地址（OpenAI 兼容）<span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.deepseek.com/v1"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm text-slate-700 mb-1">
              模型标识 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              placeholder="deepseek-chat"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-700 mb-1">展示名</label>
            <input
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="DeepSeek Chat"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm text-slate-700 mb-1">
            API Key
            {providerView?.hasKey && (
              <span className="ml-2 text-xs text-emerald-700">
                （已保存，留空表示不修改）
              </span>
            )}
          </label>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={providerView?.hasKey ? '••••••••' : 'sk-...'}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={supportsJsonMode}
            onChange={(e) => setSupportsJsonMode(e.target.checked)}
          />
          该服务商支持 JSON 输出模式（不支持会自动改用提示约束）
        </label>

        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        {testResult && (
          <div
            className={`rounded-lg border px-3 py-2 text-sm ${
              testResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {testResult.message}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm hover:bg-slate-800"
          >
            保存配置
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
        </div>
      </section>

      {/* 术语表 */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <h2 className="text-sm font-medium text-slate-900">术语表</h2>
          <p className="text-xs text-slate-500 mt-1">
            为角色锁定中英译法。输出英文或中英对照时会注入，并自动校验一致性。
          </p>
        </div>

        <div>
          <label className="block text-sm text-slate-700 mb-1">归属角色</label>
          <select
            value={termRoleId}
            onChange={(e) => setTermRoleId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="">选择角色…</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            value={zh}
            onChange={(e) => setZh(e.target.value)}
            placeholder="中文术语"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            value={en}
            onChange={(e) => setEn(e.target.value)}
            placeholder="固定译法"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="备注（可选）"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <button
          type="button"
          onClick={handleAddTerm}
          className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm hover:bg-slate-800"
        >
          {editingTermId ? '更新术语' : '添加术语'}
        </button>

        {terms.length === 0 ? (
          <div className="text-sm text-slate-500">该角色还没有术语</div>
        ) : (
          <div className="space-y-2">
            {terms.map((term) => (
              <div
                key={term.id}
                className="rounded-lg border border-slate-200 px-3 py-2 flex items-center justify-between text-sm"
              >
                <div>
                  <span className="text-slate-900">{term.zh}</span>
                  <span className="text-slate-400 mx-2">→</span>
                  <span className="text-slate-900">{term.en}</span>
                  {term.note && (
                    <span className="ml-2 text-xs text-slate-500">
                      （{term.note}）
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTermId(term.id)
                      setZh(term.zh)
                      setEn(term.en)
                      setNote(term.note ?? '')
                    }}
                    className="text-slate-600 hover:text-slate-900"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteTerm(term.id)
                      showToast('术语已删除')
                      await reloadTerms()
                    }}
                    className="text-red-600 hover:text-red-700"
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 数据管理 */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <h2 className="text-sm font-medium text-slate-900">数据管理</h2>
          <p className="text-xs text-slate-500 mt-1">
            所有数据存在浏览器本地数据库里。导出的文件不含脱敏映射表与 API 密钥。
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleExportAll}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            导出全部数据
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="rounded-lg border border-red-300 px-4 py-2 text-sm text-red-600 hover:bg-red-50"
            >
              一键清空
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-sm text-red-700">
                确定清空全部数据？不可恢复
              </span>
              <button
                type="button"
                onClick={handleClearAll}
                className="rounded-lg bg-red-600 text-white px-3 py-1.5 text-sm"
              >
                确认清空
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              >
                取消
              </button>
            </div>
          )}
        </div>
      </section>

      {toast && (
        <div className="fixed bottom-6 right-6 rounded-lg bg-slate-900 text-white px-4 py-2 text-sm shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}
