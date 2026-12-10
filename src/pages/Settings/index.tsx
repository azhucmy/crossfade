/**
 * 设置页：模型配置、术语表、数据管理
 *
 * 依据：文档 8.1 术语表、MOD-09 数据导出与一键清空、第 17 章安全要求
 */

import { useEffect, useRef, useState } from 'react'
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
import {
  addTerm,
  deleteTerm,
  listTerms,
  updateTerm,
} from '../../modules/terminology'
import { db } from '../../db/schema'
import { LOCALE_OPTIONS, useI18n } from '../../shared/i18n'
import {
  BACKGROUND_ACCEPT,
  BLUR_PRESETS,
  MAX_BACKGROUND_SIZE,
  OVERLAY_PRESETS,
  compressImage,
} from '../../shared/background'
import { downloadText, makeFilename } from '../../modules/exporter'
import type { Terminology } from '../../shared/types'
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
  IconBook,
  IconChevronDown,
  IconDownload,
  IconKey,
  IconLink,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconShield,
  IconTrash,
} from '../../shared/icons'

export function SettingsPage() {
  const {
    roles,
    currentRole,
    refreshProvider,
    providerView,
    background,
    setBackground,
    clearBackgroundImage,
  } = useApp()
  const { locale, setLocale, t } = useI18n()

  // 模型配置
  const [presetIndex, setPresetIndex] = useState(0)
  const [baseUrl, setBaseUrl] = useState('')
  const [modelId, setModelId] = useState('')
  const [modelName, setModelName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [supportsJsonMode, setSupportsJsonMode] = useState(true)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{
    ok: boolean
    message: string
  } | null>(null)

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

  // 背景图（改进需求 3.0 需求 2）
  const bgInputRef = useRef<HTMLInputElement>(null)
  const [bgBusy, setBgBusy] = useState(false)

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
    setModelName(t(preset.modelName))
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
      setError(t('请填写接口地址与模型标识'))
      return
    }
    await saveProviderConfig(buildConfig())
    setApiKey('')
    setError(null)
    await refreshProvider()
    setToast(t('配置已保存（密钥已加密存储）'))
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
    const result = await testConnection(config, locale)
    setTestResult(result)
    setTesting(false)
  }

  const handleAddTerm = async () => {
    if (!termRoleId) {
      setError(t('请先选择归属角色'))
      return
    }
    if (!zh.trim() || !en.trim()) {
      setError(t('请填写中文术语与固定译法'))
      return
    }

    if (editingTermId) {
      await updateTerm(editingTermId, {
        zh: zh.trim(),
        en: en.trim(),
        note: note.trim() || null,
      })
      setEditingTermId(null)
      setToast(t('术语已更新'))
    } else {
      await addTerm({
        roleId: termRoleId,
        zh: zh.trim(),
        en: en.trim(),
        note: note.trim() || null,
      })
      setToast(t('术语已添加'))
    }

    setZh('')
    setEn('')
    setNote('')
    setError(null)
    await reloadTerms()
  }

  /**
   * 处理用户选择的背景图文件。
   *
   * 流程：类型/大小校验 → canvas 压缩 → 保存并立即全站生效。
   * 任何一步失败都给出可执行的提示，不静默失败。
   */
  const handleBackgroundFile = async (file: File) => {
    setError(null)
    if (!file.type.startsWith('image/')) {
      setError(t('背景图需要是图片文件（PNG / JPG / WebP）'))
      return
    }
    if (file.size > MAX_BACKGROUND_SIZE) {
      const mb = (file.size / 1024 / 1024).toFixed(1)
      setError(t('这张图有 {mb} MB，超过 8 MB 上限，请换一张小一点的', { mb }))
      return
    }

    setBgBusy(true)
    try {
      const dataUrl = await compressImage(file)
      await setBackground({
        ...background,
        dataUrl,
        enabled: true,
      })
      setToast(t('背景图已应用'))
    } catch {
      setError(t('这张图片读不出来，请换一张 PNG 或 JPG 试试'))
    } finally {
      setBgBusy(false)
    }
  }

  /** 移除背景图，恢复默认外观 */
  const handleRemoveBackground = async () => {
    await clearBackgroundImage()
    setToast(t('背景图已移除'))
  }

  const handleExportAll = async () => {
    const [roleRows, prefs, termRows, handoffs] = await Promise.all([
      db.roles.toArray(),
      db.preferences.toArray(),
      db.terminologies.toArray(),
      db.handoffs.toArray(),
    ])

    const payload = {
      exportedAt: new Date().toISOString(),
      note: t('本文件不包含脱敏映射表与 API 密钥'),
      roles: roleRows,
      preferences: prefs,
      terminologies: termRows,
      handoffs,
    }

    const r = downloadText(
      JSON.stringify(payload, null, 2),
      makeFilename(t('叠影数据备份'), 'json'),
      'application/json;charset=utf-8',
      locale,
    )
    if (r.ok) setToast(t('数据已导出'))
    else setError(t(r.message))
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
    setToast(t('全部本地数据已清空'))
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('设置')}
        description={t('模型配置与数据')}
      />

      {/* 需求 2：界面语言 */}
      <Section
        title={t('界面语言')}
        description={t('切换后，界面文案、导出内容与模型提示词都会同步更新')}
      >
        <Card>
          <div
            role="radiogroup"
            aria-label={t('界面语言')}
            className="flex flex-wrap gap-2"
          >
            {LOCALE_OPTIONS.map((opt) => {
              const active = locale === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setLocale(opt.value)}
                  className={`rounded-xl px-4 py-2.5 text-sm font-medium transition-all duration-200 focus-ring ${
                    active
                      ? 'bg-brand text-brand-ink shadow-sm'
                      : 'border border-line bg-surface text-ink-2 hover:bg-elevated hover:text-ink'
                  }`}
                >
                  {t(opt.label)}
                </button>
              )
            })}
          </div>
        </Card>
      </Section>

      {/* 改进需求 3.0 需求 2：用户背景图 */}
      <Section
        title={t('背景图')}
        description={t('上传一张图片作为应用背景，只保存在这台设备上，不会上传到任何服务器。')}
      >
        <Card className="space-y-5">
          <div className="flex flex-wrap items-start gap-4">
            {/* 预览 */}
            <div
              className="h-24 w-36 shrink-0 overflow-hidden rounded-xl border border-line bg-elevated"
              style={
                background.dataUrl
                  ? {
                      backgroundImage: `url("${background.dataUrl}")`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                    }
                  : undefined
              }
              aria-hidden="true"
            >
              {!background.dataUrl && (
                <div className="flex h-full w-full items-center justify-center text-xs text-ink-3">
                  {t('尚未设置')}
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={bgInputRef}
                  type="file"
                  accept={BACKGROUND_ACCEPT}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleBackgroundFile(file)
                    e.target.value = ''
                  }}
                  className="hidden"
                />
                <Button
                  variant="secondary"
                  loading={bgBusy}
                  onClick={() => bgInputRef.current?.click()}
                  icon={<IconDownload className="h-4 w-4" />}
                >
                  {background.dataUrl ? t('更换背景图') : t('上传背景图')}
                </Button>
                {background.dataUrl && (
                  <Button
                    variant="ghost"
                    onClick={() => void handleRemoveBackground()}
                    icon={<IconTrash className="h-4 w-4" />}
                  >
                    {t('移除')}
                  </Button>
                )}
                {background.dataUrl && (
                  <Pill tone={background.enabled ? 'success' : 'neutral'}>
                    {background.enabled ? t('已启用') : t('已暂停')}
                  </Pill>
                )}
              </div>

              <p className="text-xs leading-relaxed text-ink-3">
                {t(
                  '图片会自动压缩后保存在本地，刷新页面也不会丢失。扫描件或截图同样可以上传。',
                )}
              </p>
            </div>
          </div>

          {background.dataUrl && (
            <>
              {/* 启用开关 */}
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-elevated/40 p-3.5 transition-colors hover:bg-elevated/70">
                <input
                  type="checkbox"
                  checked={background.enabled}
                  onChange={(e) =>
                    void setBackground({ ...background, enabled: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[rgb(var(--accent))]"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">
                    {t('显示背景图')}
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-3">
                    {t('关闭后保留这张图，随时可以再打开')}
                  </span>
                </span>
              </label>

              {/* 遮罩强度 */}
              <Field
                label={t('遮罩强度')}
                htmlFor="bg-overlay"
                hint={t('遮罩越强，正文越清晰，背景图越淡')}
              >
                <div className="flex flex-wrap gap-2">
                  {OVERLAY_PRESETS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => void setBackground({ ...background, overlay: v })}
                      aria-pressed={background.overlay === v}
                      className={`min-w-[52px] rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-200 focus-ring ${
                        background.overlay === v
                          ? 'bg-brand text-brand-ink'
                          : 'border border-line bg-surface text-ink-2 hover:bg-elevated hover:text-ink'
                      }`}
                    >
                      {v === 0 ? t('无') : `${v}%`}
                    </button>
                  ))}
                </div>
              </Field>

              {/* 模糊 */}
              <Field
                label={t('背景模糊')}
                htmlFor="bg-blur"
                hint={t('适度模糊可以让背景更安静，不抢正文的注意力')}
              >
                <div className="flex flex-wrap gap-2">
                  {BLUR_PRESETS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => void setBackground({ ...background, blur: v })}
                      aria-pressed={background.blur === v}
                      className={`min-w-[52px] rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-200 focus-ring ${
                        background.blur === v
                          ? 'bg-brand text-brand-ink'
                          : 'border border-line bg-surface text-ink-2 hover:bg-elevated hover:text-ink'
                      }`}
                    >
                      {v === 0 ? t('无') : `${v}px`}
                    </button>
                  ))}
                </div>
              </Field>
            </>
          )}
        </Card>
      </Section>

      {/* 模型配置 */}
      <Section
        title={t('模型配置')}
        description={t('密钥用 WebCrypto 加密后存在浏览器本地，不会发送到任何第三方服务器。')}
      >
        <Card className="space-y-5">
          <Field
            label={t('服务商')}
            htmlFor="provider"
            hint={t(PROVIDER_PRESETS[presetIndex].hint)}
          >
            <div className="relative">
              <select
                id="provider"
                value={presetIndex}
                onChange={(e) => applyPreset(Number(e.target.value))}
                className="input appearance-none pr-9"
              >
                {PROVIDER_PRESETS.map((p, i) => (
                  <option key={p.providerName} value={i}>
                    {t(p.providerName)}
                  </option>
                ))}
              </select>
              <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </div>
          </Field>

          <Field
            label={t('接口地址')}
            htmlFor="base-url"
            required
            hint={t('任何兼容 OpenAI 协议的服务地址')}
          >
            <div className="relative">
              <IconLink className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
              <input
                id="base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="input pl-10 font-mono text-xs"
              />
            </div>
          </Field>

          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('模型标识')} htmlFor="model-id" required>
              <input
                id="model-id"
                type="text"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="input font-mono text-xs"
              />
            </Field>

            <Field label={t('展示名')} htmlFor="model-name" hint={t('选填')}>
              <input
                id="model-name"
                type="text"
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                className="input"
              />
            </Field>
          </div>

          <Field
            label="API Key"
            htmlFor="api-key"
            extra={
              providerView?.hasKey ? (
                <span className="text-emerald-600 dark:text-emerald-400">
                  {t('已保存 · 留空表示不修改')}
                </span>
              ) : undefined
            }
            hint={t('加密后存储，界面上无法读回明文')}
          >
            <div className="relative">
              <IconKey className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
              <input
                id="api-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="input pl-10 font-mono text-xs"
              />
            </div>
          </Field>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-elevated/40 p-3.5 transition-colors hover:bg-elevated/70">
            <input
              type="checkbox"
              checked={supportsJsonMode}
              onChange={(e) => setSupportsJsonMode(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[rgb(var(--accent))]"
            />
            <span className="min-w-0">
              <span className="text-sm font-medium text-ink">
                {t('该服务商支持 JSON 输出模式')}
              </span>
              <span className="mt-0.5 block text-xs text-ink-3">
                {t('不支持时会自动改用提示约束 + 校验')}
              </span>
            </span>
          </label>

          {error && <Alert tone="danger">{error}</Alert>}

          {testResult && (
            <Alert tone={testResult.ok ? 'success' : 'danger'}>
              {t(testResult.message)}
            </Alert>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={handleSave}>{t('保存配置')}</Button>
            <Button
              variant="secondary"
              onClick={handleTest}
              loading={testing}
              icon={<IconRefresh className="h-4 w-4" />}
            >
              {testing ? t('测试中') : t('测试连接')}
            </Button>
          </div>
        </Card>
      </Section>

      {/* 术语表 */}
      <Section
        title={t('术语表')}
        description={t('为角色锁定中英译法。输出英文或中英对照时会注入，并自动校验一致性。')}
      >
        <Card className="space-y-5">
          <Field label={t('归属角色')} htmlFor="term-role">
            <div className="relative">
              <select
                id="term-role"
                value={termRoleId}
                onChange={(e) => setTermRoleId(e.target.value)}
                className="input appearance-none pr-9"
              >
                <option value="">{t('选择角色…')}</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </div>
          </Field>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('中文术语')} htmlFor="term-zh">
              <input
                id="term-zh"
                type="text"
                value={zh}
                onChange={(e) => setZh(e.target.value)}
                className="input"
              />
            </Field>
            <Field label={t('固定译法')} htmlFor="term-en">
              <input
                id="term-en"
                type="text"
                value={en}
                onChange={(e) => setEn(e.target.value)}
                className="input"
              />
            </Field>
            <Field label={t('备注')} htmlFor="term-note" hint={t('选填')}>
              <input
                id="term-note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="input"
              />
            </Field>
          </div>

          <div>
            <Button
              onClick={handleAddTerm}
              icon={<IconPlus className="h-4 w-4" />}
            >
              {editingTermId ? t('更新术语') : t('添加术语')}
            </Button>
          </div>

          {terms.length === 0 ? (
            <EmptyState
              icon={<IconBook className="h-6 w-6" />}
              title={t('该角色还没有术语')}
              description={t('添加术语后，生成英文或中英对照内容时会自动锁定译法并校验一致性。')}
            />
          ) : (
            <div className="space-y-2">
              {terms.map((term) => (
                <div
                  key={term.id}
                  className="flex flex-col gap-2 rounded-xl border border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium text-ink">{term.zh}</span>
                    <span className="text-ink-3">→</span>
                    <span className="font-mono text-ink-2">{term.en}</span>
                    {term.note && (
                      <span className="text-xs text-ink-3">（{term.note}）</span>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingTermId(term.id)
                        setZh(term.zh)
                        setEn(term.en)
                        setNote(term.note ?? '')
                      }}
                      icon={<IconPencil className="h-4 w-4" />}
                    >
                      {t('编辑')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        await deleteTerm(term.id)
                        setToast(t('术语已删除'))
                        await reloadTerms()
                      }}
                      icon={<IconTrash className="h-4 w-4" />}
                    >
                      {t('删除')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </Section>

      {/* 数据管理 */}
      <Section
        title={t('数据管理')}
        description={t('所有数据存在浏览器本地数据库里。导出的文件不含脱敏映射表与 API 密钥。')}
      >
        <Card className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl bg-elevated/60 p-4">
            <IconShield className="mt-0.5 h-5 w-5 text-ink-3" />
            <div className="min-w-0 space-y-1 text-sm">
              <div className="font-medium text-ink">{t('数据从不出本机')}</div>
              <p className="text-xs leading-relaxed text-ink-3">
                {t(
                  '角色、偏好、术语、交接单全部存在浏览器本地。没有后端服务器，没有任何数据会被上传。',
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              onClick={handleExportAll}
              icon={<IconDownload className="h-4 w-4" />}
            >
              {t('导出全部数据')}
            </Button>

            {!confirmClear ? (
              <Button
                variant="danger"
                onClick={() => setConfirmClear(true)}
                icon={<IconTrash className="h-4 w-4" />}
              >
                {t('一键清空')}
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone="danger">{t('确定清空？不可恢复')}</Pill>
                <Button variant="danger" size="sm" onClick={handleClearAll}>
                  {t('确认清空')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmClear(false)}
                >
                  {t('取消')}
                </Button>
              </div>
            )}
          </div>
        </Card>
      </Section>

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
