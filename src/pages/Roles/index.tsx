/**
 * 角色档案页
 *
 * 依据：文档 8.1 角色档案、FR-01 角色档案 CRUD 与复制
 * 用户要求：不做任何预设角色，全部由用户创建
 *
 * 改进需求 1.0：
 * - 需求 1：每条角色提供删除按钮，一键删除
 * - 需求 2：所有输入框不显示占位提示
 * - 需求 3：表单改为「角色名 / 角色定位 / 交付物格式 / 角色说明」，全部选填；
 *           保存后调用 API 蒸馏，蒸馏文本落库，后续增强时自动补充
 * - 需求 4：提供导入与 AI 对话内容的入口，从中提取有效信息填入表单
 */

import { useEffect, useRef, useState } from 'react'
import { useApp } from '../../app/context'
import {
  addRole,
  duplicateRole,
  listAllRoles,
  purgeRole,
  updateRole,
} from '../../modules/role'
import { distillRole, extractRoleFromDialogue } from '../../modules/role/distill'
import type { Role } from '../../shared/types'
import { SummaryImport } from '../../shared/SummaryImport'
import { fixed, formatDate, useI18n } from '../../shared/i18n'
import { PreferencesPage } from '../Preferences'
import { parseRoleSummary } from '../../modules/import/summary'
import { FILE_ACCEPT, kindLabel, parseFile } from '../../modules/import/fileParse'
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
  IconCopy,
  IconDownload,
  IconEye,
  IconPencil,
  IconPlus,
  IconSparkle,
  IconTrash,
  IconUser,
} from '../../shared/icons'

export function RolesPage() {
  const { refreshRoles, setCurrentRoleId, currentRoleId, providerConfig, hasModel } =
    useApp()
  const { t, locale } = useI18n()

  const [roles, setRoles] = useState<Role[]>([])
  const [editing, setEditing] = useState<Role | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  // 表单字段（需求 3：四项，全部选填）
  const [name, setName] = useState('')
  const [positioning, setPositioning] = useState('')
  const [deliverableFormat, setDeliverableFormat] = useState('')
  const [description, setDescription] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  // 蒸馏
  const [distilling, setDistilling] = useState(false)
  const [distillError, setDistillError] = useState<string | null>(null)

  // 需求 4 + 分享链接适配：导入对话提取
  const [showImport, setShowImport] = useState(false)
  const [dialogue, setDialogue] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [extractError, setExtractError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 需求 1：删除确认
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const reload = async () => {
    setRoles(await listAllRoles())
  }

  useEffect(() => {
    void reload()
  }, [])

  const openCreate = () => {
    setEditing(null)
    setName('')
    setPositioning('')
    setDeliverableFormat('')
    setDescription('')
    setFormError(null)
    setDistillError(null)
    setShowImport(false)
    setExtractError(null)
    setShowForm(true)
  }

  const openEdit = (role: Role) => {
    setEditing(role)
    setName(role.name)
    setPositioning(role.positioning)
    setDeliverableFormat(role.deliverableFormat ?? '')
    setDescription(role.description ?? '')
    setFormError(null)
    setDistillError(null)
    setShowImport(false)
    setExtractError(null)
    setShowForm(true)
  }

  /**
   * 保存角色。
   * 需求 3：各项均可选择性填写，全部为空时才提示。
   * 保存后自动触发蒸馏（需求 3：填完后调用 API 蒸馏并保存）。
   */
  const handleSave = async () => {
    const hasAny =
      name.trim() ||
      positioning.trim() ||
      deliverableFormat.trim() ||
      description.trim()

    if (!hasAny) {
      setFormError(t('请至少填写其中一项'))
      return
    }

    const payload = {
      name: name.trim().slice(0, 24),
      positioning: positioning.trim(),
      deliverableFormat: deliverableFormat.trim() || undefined,
      description: description.trim() || undefined,
    }

    let roleId: string

    if (editing) {
      await updateRole(editing.id, payload)
      roleId = editing.id
    } else {
      const role = await addRole(payload)
      roleId = role.id
      setCurrentRoleId(role.id)
    }

    setShowForm(false)
    await reload()
    await refreshRoles()

    // 需求 3：填完后调用 API 蒸馏
    if (hasModel) {
      await handleDistill(roleId, true)
    } else {
      setToast(t('角色已保存。未配置模型，暂无法蒸馏'))
    }
  }

  /** 蒸馏角色信息（需求 3） */
  const handleDistill = async (roleId: string, silent = false) => {
    setDistilling(true)
    setDistillError(null)
    try {
      const outcome = await distillRole(providerConfig, roleId)
      if (outcome.ok) {
        setToast(silent ? t('角色已保存并完成蒸馏') : t('蒸馏完成'))
        await reload()
        await refreshRoles()
      } else {
        setDistillError(t(outcome.errorMessage ?? fixed('蒸馏失败')))
        if (silent) setToast(t('角色已保存，但蒸馏失败'))
      }
    } catch (e) {
      setDistillError(t(e instanceof Error ? e.message : fixed('蒸馏失败')))
    } finally {
      setDistilling(false)
    }
  }

  /**
   * 需求 4 + 分享链接适配：从对话文本中提取角色信息。
   *
   * 文本来源有三种：分享链接引导粘贴、文件导入、直接粘贴。
   * 三者最终都走同一条蒸馏链路。
   */
  const handleExtract = async (dialogueText: string) => {
    if (!dialogueText.trim()) {
      setExtractError(t('请先粘贴或导入对话内容'))
      return
    }
    if (!hasModel) {
      setExtractError(t('尚未配置模型，去设置'))
      return
    }

    setExtracting(true)
    setExtractError(null)
    try {
      const outcome = await extractRoleFromDialogue(
        providerConfig,
        dialogueText,
      )
      if (outcome.ok && outcome.data) {
        const d = outcome.data
        // 只覆盖模型给出值的字段，保留用户已填内容
        if (d.name) setName(d.name.slice(0, 24))
        if (d.positioning) setPositioning(d.positioning)
        if (d.description) setDescription(d.description)
        if (d.deliverableFormat) setDeliverableFormat(d.deliverableFormat)

        const filled = [d.name, d.positioning, d.description, d.deliverableFormat]
          .filter(Boolean).length
        setToast(
          filled > 0
            ? t('已提取 {n} 项信息', { n: filled })
            : t('未从对话中提取到有效信息'),
        )
      } else {
        setExtractError(t(outcome.errorMessage ?? fixed('提取失败')))
      }
    } catch (e) {
      setExtractError(t(e instanceof Error ? e.message : fixed('提取失败')))
    } finally {
      setExtracting(false)
    }
  }

  /** 需求 4：从文件导入对话，读完直接提取 */
  const handleFileImport = async (file: File) => {
    setExtractError(null)
    // 改进需求 3.0：支持 Word / PDF 等主流文本文件
    const parsed = await parseFile(file)
    if (!parsed.ok) {
      setExtractError(t(parsed.template.key, parsed.template.vars))
      return
    }
    setShowImport(true)
    setToast(
      t('已读取 {file}（{type}，{n} 字）', {
        file: file.name,
        type: kindLabel(parsed.kind, locale),
        n: parsed.text.length,
      }),
    )
    // 读入后直接走提取链路，省去用户再点一次
    await handleExtract(parsed.text)
  }

  /**
   * 总结产物导入：解析原 AI 输出的角色 JSON，填入表单。
   *
   * 与 handleExtract 的区别：这里不再调用模型，直接用原 AI 总结好的结果，
   * 因此不需要配置模型。
   */
  const handleSummaryImport = (raw: string) => {
    setExtractError(null)

    const parsed = parseRoleSummary(raw)
    if (!parsed.ok) {
      setExtractError(t(parsed.message))
      return
    }

    const d = parsed.data
    // 只覆盖有值的字段，保留用户已填内容
    if (d.name) setName(d.name.slice(0, 24))
    if (d.positioning) setPositioning(d.positioning)
    if (d.description) setDescription(d.description)
    if (d.deliverableFormat) setDeliverableFormat(d.deliverableFormat)

    const filled = [d.name, d.positioning, d.description, d.deliverableFormat]
      .filter(Boolean).length
    setToast(t('已从总结导入 {n} 项信息', { n: filled }))
  }

  /** 需求 1：一键删除 */
  const handleDelete = async (role: Role) => {
    await purgeRole(role.id)
    setConfirmDeleteId(null)
    setToast(t('「{name}」已删除', { name: role.name }))
    await reload()
    await refreshRoles()
  }

  const handleDuplicate = async (role: Role) => {
    await duplicateRole(role.id, locale)
    setToast(t('已复制角色（含偏好与术语）'))
    await reload()
    await refreshRoles()
  }

  const visibleRoles = roles.filter((r) => !r.isHidden)

  return (
    <PageContainer>
      <PageHeader
        title={t('角色档案')}
        description={t('为每个身份建一套偏好，让 AI 第一次见面就知道该怎么跟你说话。')}
        action={
          !showForm && (
            <Button onClick={openCreate} icon={<IconPlus className="h-4 w-4" />}>
              {t('新建角色')}
            </Button>
          )
        }
      />

      {/* 表单 */}
      {showForm && (
        <Card className="space-y-6 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <IconUser className="h-4 w-4" />
              </div>
              <h2 className="text-base font-semibold tracking-tight text-ink">
                {editing
                  ? t('编辑「{name}」', { name: editing.name || t('未命名') })
                  : t('新建角色')}
              </h2>
            </div>

            {/* 需求 4：导入对话入口 */}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowImport((v) => !v)}
              icon={<IconDownload className="h-4 w-4" />}
            >
              {showImport ? t('收起导入') : t('从对话导入')}
            </Button>
          </div>

          {/* 导入区：总结产物导入（主推）+ 对话原文提取（备选） */}
          {showImport && (
            <div className="space-y-3">
              {/* 主推：让原 AI 总结后导入，不依赖模型配置 */}
              <SummaryImport
                purpose="role"
                actionLabel={t('导入到表单')}
                error={extractError}
                onSubmit={handleSummaryImport}
              />

              {/* 备选：粘贴或导入对话原文，调用模型提取 */}
              <details className="rounded-xl border border-line bg-surface">
                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-2 transition-colors hover:text-ink">
                  {t('或者：粘贴对话原文，让叠影自己提取')}
                </summary>
                <div className="space-y-3 border-t border-line p-4">
                  <Field
                    label={t('对话内容')}
                    htmlFor="role-dialogue"
                    hint={t('把和 AI 的对话整段粘贴到这里，叠影会调用模型提取角色信息')}
                  >
                    <textarea
                      id="role-dialogue"
                      value={dialogue}
                      onChange={(e) => setDialogue(e.target.value)}
                      rows={6}
                      className="input resize-y leading-relaxed"
                    />
                  </Field>

                  {extractError && <Alert tone="danger">{extractError}</Alert>}

                  <div className="flex flex-wrap justify-end gap-2">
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
                    <Button
                      size="sm"
                      onClick={() => void handleExtract(dialogue)}
                      loading={extracting}
                      disabled={!hasModel}
                      icon={<IconSparkle className="h-4 w-4" />}
                    >
                      {extracting ? t('提取中') : t('提取信息')}
                    </Button>
                  </div>
                </div>
              </details>
            </div>
          )}

          {/* 需求 3：四项，全部选填 */}
          <Field
            label={t('角色名')}
            htmlFor="role-name"
            extra={`${name.length}/24`}
            hint={t('选填')}
          >
            <input
              id="role-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={24}
              className="input"
            />
          </Field>

          <Field
            label={t('角色定位')}
            htmlFor="role-positioning"
            hint={t('选填。一句话说明「我是谁」，会进入提示词的角色设定段')}
          >
            <input
              id="role-positioning"
              type="text"
              value={positioning}
              onChange={(e) => setPositioning(e.target.value)}
              className="input"
            />
          </Field>

          <Field
            label={t('交付物格式')}
            htmlFor="role-format"
            hint={t('选填')}
          >
            <input
              id="role-format"
              type="text"
              value={deliverableFormat}
              onChange={(e) => setDeliverableFormat(e.target.value)}
              className="input"
            />
          </Field>

          <Field
            label={t('角色说明')}
            htmlFor="role-description"
            hint={t('选填。你对这个角色的说明、要求、理解，保存时会被蒸馏成详细的角色描述')}
          >
            <textarea
              id="role-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              className="input resize-y leading-relaxed"
            />
          </Field>

          {formError && <Alert tone="danger">{formError}</Alert>}
          {distillError && <Alert tone="warning">{distillError}</Alert>}

          {!hasModel && (
            <Alert tone="warning">
              {t('尚未配置模型，保存后无法蒸馏角色信息。')}
            </Alert>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={handleSave} loading={distilling}>
              {editing ? t('保存并重新蒸馏') : t('保存并蒸馏')}
            </Button>
            <Button variant="secondary" onClick={() => setShowForm(false)}>
              {t('取消')}
            </Button>
          </div>
        </Card>
      )}

      {/* 角色列表 */}
      {visibleRoles.length === 0 ? (
        <EmptyState
          icon={<IconUser className="h-6 w-6" />}
          title={t('还没有角色')}
          description={t('角色决定 AI 用什么口吻、什么格式跟你说话。创建第一个身份开始吧。')}
          action={
            !showForm && (
              <Button
                onClick={openCreate}
                icon={<IconPlus className="h-4 w-4" />}
              >
                {t('创建第一个角色')}
              </Button>
            )
          }
        />
      ) : (
        <Section
          title={t('我的角色（{n}）', { n: visibleRoles.length })}
          description={t('点击「设为当前」后，增强页会套用该角色的偏好与蒸馏文本')}
        >
          <div className="grid gap-3">
            {visibleRoles.map((role) => {
              const isCurrent = role.id === currentRoleId
              const confirming = confirmDeleteId === role.id
              return (
                <article
                  key={role.id}
                  className={`card p-5 transition-all duration-200 hover:shadow-soft ${
                    isCurrent ? 'ring-1 ring-brand/40' : ''
                  }`}
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold tracking-tight text-ink">
                          {role.name || t('未命名角色')}
                        </h3>
                        {isCurrent && (
                          <Pill tone="brand" dot>
                            {t('当前')}
                          </Pill>
                        )}
                        {role.distilled ? (
                          <Pill tone="success">{t('已蒸馏')}</Pill>
                        ) : (
                          <Pill tone="neutral">{t('未蒸馏')}</Pill>
                        )}
                      </div>

                      {role.positioning && (
                        <p className="text-sm leading-relaxed text-ink-2">
                          {role.positioning}
                        </p>
                      )}

                      {role.deliverableFormat && (
                        <p className="text-xs text-ink-3">
                          {t('交付物格式：{v}', { v: role.deliverableFormat })}
                        </p>
                      )}

                      {role.description && (
                        <p className="text-xs leading-relaxed text-ink-3">
                          {t('角色说明：{v}', { v: role.description })}
                        </p>
                      )}

                      {/*
                        蒸馏信息展示（用户要求：保留并展示，起到提示作用）。
                        这是 AI 对该角色的理解，每次提示词增强时都会作为补充注入。
                      */}
                      {role.distilled ? (
                        <div className="rounded-xl border border-brand/20 bg-brand/5 p-3.5">
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <IconSparkle className="h-3.5 w-3.5 text-brand" />
                            <span className="text-xs font-semibold tracking-wide text-brand">
                              {t('角色核心要领')}
                            </span>
                            <span className="text-xs text-ink-3">
                              {t('{n} 字', { n: role.distilled.length })}
                              {role.distilledAt
                                ? ` · ${t('蒸馏于 {date}', {
                                    date: formatDate(role.distilledAt, locale),
                                  })}`
                                : ''}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-2">
                            {role.distilled}
                          </p>
                          <p className="mt-2 text-[11px] text-ink-3">
                            {t('使用该角色做提示词增强时，这段内容会作为补充自动注入')}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-ink-3">
                          {t('尚未蒸馏。点「蒸馏」让 AI 提炼这个角色的核心要领。')}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap gap-1">
                      {!isCurrent && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setCurrentRoleId(role.id)}
                          icon={<IconEye className="h-4 w-4" />}
                        >
                          {t('设为当前')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(role)}
                        icon={<IconPencil className="h-4 w-4" />}
                      >
                        {t('编辑')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDuplicate(role)}
                        icon={<IconCopy className="h-4 w-4" />}
                      >
                        {t('复制')}
                      </Button>
                      {role.distilled ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDistill(role.id)}
                          loading={distilling}
                          icon={<IconSparkle className="h-4 w-4" />}
                        >
                          {t('重新蒸馏')}
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDistill(role.id)}
                          loading={distilling}
                          disabled={!hasModel}
                          icon={<IconSparkle className="h-4 w-4" />}
                        >
                          {t('蒸馏')}
                        </Button>
                      )}

                      {/* 需求 1：删除按钮 */}
                      {confirming ? (
                        <div className="flex items-center gap-1">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => handleDelete(role)}
                          >
                            {t('确认删除')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            {t('取消')}
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteId(role.id)}
                          icon={<IconTrash className="h-4 w-4" />}
                        >
                          {t('删除')}
                        </Button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </Section>
      )}

      {/* 偏好与待审：需求 1.1 后不再是独立导航项，并入角色档案 */}
      <Section
        title={t('偏好与待审')}
        description={t('全局偏好对所有角色生效；角色偏好只在对应角色下生效，并覆盖同名的全局偏好。')}
      >
        <PreferencesPage embedded />
      </Section>

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
