/**
 * 导入页
 *
 * 依据：《crossfade 改进需求 2.0》需求 1.2：
 * 用户可以自主导入与 AI 的对话，并勾选这段对话的用处。
 * - 用处一：把这段对话蒸馏，改进原本已保存的角色（用户实时选择）
 * - 用处二：跳转到交接单页面，将这段对话与用户选定角色的特征综合，生成交接单
 */

import { useEffect, useRef, useState } from 'react'
import { useApp } from '../../app/context'
import { listRoles } from '../../modules/role'
import { mergeDialogueIntoRole } from '../../modules/role/merge'
import { FILE_ACCEPT, kindLabel, parseFile } from '../../modules/import/fileParse'
import type { Role } from '../../shared/types'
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
  Toast,
} from '../../shared/ui'
import {
  IconChevronDown,
  IconDownload,
  IconHandoff,
  IconSparkle,
  IconUser,
} from '../../shared/icons'

/** 导入用途 */
type Purpose = 'role' | 'handoff'

interface Props {
  /** 跳转到交接单页，并带上待处理的对话与角色 */
  onGoHandoff: (payload: { dialogue: string; roleId: string }) => void
}

export function ImportPage({ onGoHandoff }: Props) {
  const { providerConfig, hasModel } = useApp()
  const { t, locale } = useI18n()

  const [roles, setRoles] = useState<Role[]>([])
  const [dialogue, setDialogue] = useState('')
  const [purpose, setPurpose] = useState<Purpose>('role')
  const [roleId, setRoleId] = useState('')
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void (async () => {
      const rows = await listRoles()
      setRoles(rows)
      if (rows.length > 0 && !roleId) setRoleId(rows[0].id)
    })()
  }, [])

  const selectedRole = roles.find((r) => r.id === roleId) ?? null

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
      t('已读取 {file}（{type}，{n} 字）', {
        file: file.name,
        type: kindLabel(parsed.kind, locale),
        n: parsed.text.length,
      }),
    )
  }

  const handleStart = async () => {
    setError(null)
    setResult(null)

    if (!dialogue.trim()) {
      setError(t('请先粘贴或导入对话内容'))
      return
    }
    if (!roleId) {
      setError(t('请先选择角色'))
      return
    }

    // 用处二：跳转交接单页，由该页综合角色特征生成
    if (purpose === 'handoff') {
      onGoHandoff({ dialogue, roleId })
      return
    }

    // 用处一：蒸馏并融入角色
    if (!hasModel) {
      setError(t('尚未配置模型，去设置'))
      return
    }

    setProcessing(true)
    try {
      const outcome = await mergeDialogueIntoRole(
        providerConfig,
        roleId,
        dialogue,
      )
      if (outcome.ok && outcome.distilled) {
        setResult(outcome.distilled)
        setToast(t('已把对话蒸馏并融入角色'))
        // 刷新角色列表，让蒸馏结果立即可见
        setRoles(await listRoles())
      } else {
        setError(t(outcome.errorMessage ?? fixed('处理失败')))
      }
    } catch (e) {
      setError(t(e instanceof Error ? e.message : fixed('处理失败')))
    } finally {
      setProcessing(false)
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('导入')}
        description={t('导入与 AI 的对话，勾选这段对话的用途。')}
      />

      <Card className="space-y-6">
        {/* 对话内容 */}
        <Field
          label={t('对话内容')}
          htmlFor="import-dialogue"
          required
          extra={dialogue.length ? t('{n} 字', { n: dialogue.length }) : undefined}
          hint={t('把和 AI 的对话整段粘贴到这里，或从文件导入')}
        >
          <div className="space-y-2">
            <textarea
              id="import-dialogue"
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
                {t('从文件导入')}
              </Button>
              {dialogue && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDialogue('')
                    setResult(null)
                  }}
                >
                  {t('清空')}
                </Button>
              )}
            </div>
          </div>
        </Field>

        {/* 选择角色 */}
        <Field
          label={t('选择角色')}
          htmlFor="import-role"
          required
          hint={t('这段对话会关联到该角色')}
        >
          {roles.length === 0 ? (
            <Alert tone="warning">{t('还没有角色')}</Alert>
          ) : (
            <div className="relative">
              <select
                id="import-role"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="input appearance-none pr-9"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name || t('未命名角色')}
                  </option>
                ))}
              </select>
              <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </div>
          )}
        </Field>

        {/* 角色当前特征预览 */}
        {selectedRole && (
          <div className="space-y-2 rounded-xl border border-line bg-elevated/40 p-4">
            <div className="flex flex-wrap items-center gap-2">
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
            {selectedRole.distilled && (
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-3">
                {selectedRole.distilled}
              </p>
            )}
          </div>
        )}

        {/* 勾选用处 */}
        <div className="space-y-2">
          <div className="text-xs font-medium uppercase tracking-wider text-ink-2">
            {t('这段对话的用途')}
          </div>
          <div
            role="radiogroup"
            aria-label={t('这段对话的用途')}
            className="grid gap-3 sm:grid-cols-2"
          >
            {(
              [
                {
                  value: 'role' as const,
                  title: t('改进已保存的角色'),
                  desc: t('把这段对话蒸馏，融入所选角色的信息特征'),
                  icon: <IconUser className="h-4 w-4" />,
                },
                {
                  value: 'handoff' as const,
                  title: t('生成交接单'),
                  desc: t('把这段对话与所选角色的特征综合，生成一份交接单'),
                  icon: <IconHandoff className="h-4 w-4" />,
                },
              ] as const
            ).map((opt) => {
              const active = purpose === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setPurpose(opt.value)}
                  className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all duration-200 focus-ring ${
                    active
                      ? 'border-brand bg-brand/5'
                      : 'border-line bg-surface hover:bg-elevated/60'
                  }`}
                >
                  <span
                    className={`mt-0.5 shrink-0 ${
                      active ? 'text-brand' : 'text-ink-3'
                    }`}
                  >
                    {opt.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">
                      {opt.title}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-ink-3">
                      {opt.desc}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}

        {purpose === 'role' && !hasModel && (
          <Alert tone="warning">{t('尚未配置模型')}</Alert>
        )}

        <div className="flex justify-end">
          <Button
            onClick={handleStart}
            loading={processing}
            disabled={roles.length === 0}
            icon={
              purpose === 'handoff' ? (
                <IconHandoff className="h-4 w-4" />
              ) : (
                <IconSparkle className="h-4 w-4" />
              )
            }
          >
            {purpose === 'handoff'
              ? `${t('开始处理')} → ${t('交接单')}`
              : t('开始处理')}
          </Button>
        </div>
      </Card>

      {/* 蒸馏结果 */}
      {result && (
        <Card className="space-y-3 animate-fade-in">
          <div className="flex items-center gap-2">
            <IconSparkle className="h-4 w-4 text-brand" />
            <h2 className="text-base font-semibold tracking-tight text-ink">
              {t('角色核心要领')}
            </h2>
            <Pill tone="success">{t('已把对话蒸馏并融入角色')}</Pill>
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
            {result}
          </p>
          <p className="text-xs text-ink-3">
            {t('使用该角色做提示词增强时，这段内容会作为补充自动注入')}
          </p>
        </Card>
      )}

      {!dialogue && !result && (
        <EmptyState
          icon={<IconDownload className="h-6 w-6" />}
          title={t('导入')}
          description={t('导入与 AI 的对话，勾选这段对话的用途。')}
        />
      )}

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
