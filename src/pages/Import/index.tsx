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
import type { Role } from '../../shared/types'
import { useI18n } from '../../shared/i18n'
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
  const { t } = useI18n()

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
    try {
      const text = await file.text()
      setDialogue(text)
      setError(null)
      setToast(`已读取 ${file.name}（${text.length} 字）`)
    } catch {
      setError('读取文件失败，请改用复制粘贴')
    }
  }

  const handleStart = async () => {
    setError(null)
    setResult(null)

    if (!dialogue.trim()) {
      setError(t('import.needDialogue'))
      return
    }
    if (!roleId) {
      setError(t('import.selectRoleRequired'))
      return
    }

    // 用处二：跳转交接单页，由该页综合角色特征生成
    if (purpose === 'handoff') {
      onGoHandoff({ dialogue, roleId })
      return
    }

    // 用处一：蒸馏并融入角色
    if (!hasModel) {
      setError(t('common.modelMissing'))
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
        setToast(t('import.roleUpdated'))
        // 刷新角色列表，让蒸馏结果立即可见
        setRoles(await listRoles())
      } else {
        setError(outcome.errorMessage ?? '处理失败')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '处理失败')
    } finally {
      setProcessing(false)
    }
  }

  return (
    <PageContainer>
      <PageHeader title={t('import.title')} description={t('import.desc')} />

      <Card className="space-y-6">
        {/* 对话内容 */}
        <Field
          label={t('import.dialogue')}
          htmlFor="import-dialogue"
          required
          extra={dialogue.length ? `${dialogue.length} 字` : undefined}
          hint={t('import.dialogueHint')}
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
                accept=".txt,.md,.markdown,.json"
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
                {t('import.fromFile')}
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
                  {t('common.close')}
                </Button>
              )}
            </div>
          </div>
        </Field>

        {/* 选择角色 */}
        <Field
          label={t('import.selectRole')}
          htmlFor="import-role"
          required
          hint={t('import.selectRoleHint')}
        >
          {roles.length === 0 ? (
            <Alert tone="warning">{t('roles.empty')}</Alert>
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
                    {r.name || '未命名角色'}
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
                {selectedRole.name || '未命名角色'}
              </span>
              {selectedRole.distilled ? (
                <Pill tone="success">{t('roles.distilled')}</Pill>
              ) : (
                <Pill tone="neutral">{t('roles.notDistilled')}</Pill>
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
            {t('import.purpose')}
          </div>
          <div role="radiogroup" aria-label={t('import.purpose')} className="grid gap-3 sm:grid-cols-2">
            {(
              [
                {
                  value: 'role' as const,
                  title: t('import.purposeRole'),
                  desc: t('import.purposeRoleDesc'),
                  icon: <IconUser className="h-4 w-4" />,
                },
                {
                  value: 'handoff' as const,
                  title: t('import.purposeHandoff'),
                  desc: t('import.purposeHandoffDesc'),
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
          <Alert tone="warning">{t('common.modelMissing')}</Alert>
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
              ? `${t('import.start')} → ${t('nav.handoff')}`
              : t('import.start')}
          </Button>
        </div>
      </Card>

      {/* 蒸馏结果 */}
      {result && (
        <Card className="space-y-3 animate-fade-in">
          <div className="flex items-center gap-2">
            <IconSparkle className="h-4 w-4 text-brand" />
            <h2 className="text-base font-semibold tracking-tight text-ink">
              {t('roles.coreEssence')}
            </h2>
            <Pill tone="success">{t('import.roleUpdated')}</Pill>
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
            {result}
          </p>
          <p className="text-xs text-ink-3">{t('roles.distillHint')}</p>
        </Card>
      )}

      {!dialogue && !result && (
        <EmptyState
          icon={<IconDownload className="h-6 w-6" />}
          title={t('import.title')}
          description={t('import.desc')}
        />
      )}

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
