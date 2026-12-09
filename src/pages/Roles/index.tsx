/**
 * 角色档案页
 *
 * 依据：文档 8.1 角色档案、FR-01 角色档案 CRUD 与复制
 * 用户要求：不做任何预设角色，全部由用户创建
 */

import { useEffect, useState } from 'react'
import { useApp } from '../../app/context'
import {
  addRole,
  deleteRole,
  duplicateRole,
  listAllRoles,
  restoreRole,
  updateRole,
} from '../../modules/role'
import type { Role } from '../../shared/types'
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
  IconEye,
  IconEyeOff,
  IconPencil,
  IconPlus,
  IconUser,
} from '../../shared/icons'

export function RolesPage() {
  const { refreshRoles, setCurrentRoleId, currentRoleId } = useApp()
  const [roles, setRoles] = useState<Role[]>([])
  const [editing, setEditing] = useState<Role | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  // 表单字段
  const [name, setName] = useState('')
  const [positioning, setPositioning] = useState('')
  const [tone, setTone] = useState('')
  const [knowledgeScope, setKnowledgeScope] = useState('')
  const [deliverableFormat, setDeliverableFormat] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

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
    setTone('')
    setKnowledgeScope('')
    setDeliverableFormat('')
    setFormError(null)
    setShowForm(true)
  }

  const openEdit = (role: Role) => {
    setEditing(role)
    setName(role.name)
    setPositioning(role.positioning)
    setTone(role.tone ?? '')
    setKnowledgeScope((role.knowledgeScope ?? []).join('、'))
    setDeliverableFormat(role.deliverableFormat ?? '')
    setFormError(null)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      setFormError('请填写角色名')
      return
    }
    if (!positioning.trim()) {
      setFormError('请填写角色定位（一句话说明「我是谁」）')
      return
    }

    const scopeList = knowledgeScope
      .split(/[、,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean)

    if (editing) {
      await updateRole(editing.id, {
        name: name.trim().slice(0, 24),
        positioning: positioning.trim(),
        tone: tone.trim() || undefined,
        knowledgeScope: scopeList.length > 0 ? scopeList : undefined,
        deliverableFormat: deliverableFormat.trim() || undefined,
      })
      setToast('角色已更新')
    } else {
      const role = await addRole({
        name: name.trim().slice(0, 24),
        positioning: positioning.trim(),
        tone: tone.trim() || undefined,
        knowledgeScope: scopeList.length > 0 ? scopeList : undefined,
        deliverableFormat: deliverableFormat.trim() || undefined,
      })
      setCurrentRoleId(role.id)
      setToast('角色已创建并设为当前')
    }

    setShowForm(false)
    await reload()
    await refreshRoles()
  }

  const handleDelete = async (role: Role) => {
    await deleteRole(role.id)
    setToast(`「${role.name}」已隐藏，关联偏好已归档`)
    await reload()
    await refreshRoles()
  }

  const handleRestore = async (role: Role) => {
    await restoreRole(role.id)
    setToast(`「${role.name}」已恢复`)
    await reload()
    await refreshRoles()
  }

  const handleDuplicate = async (role: Role) => {
    await duplicateRole(role.id)
    setToast('已复制角色（含偏好与术语）')
    await reload()
    await refreshRoles()
  }

  const visibleRoles = roles.filter((r) => !r.isHidden)
  const hiddenRoles = roles.filter((r) => r.isHidden)

  return (
    <PageContainer>
      <PageHeader
        title="角色档案"
        description="为每个身份建一套偏好，让 AI 第一次见面就知道该怎么跟你说话。"
        action={
          !showForm && (
            <Button onClick={openCreate} icon={<IconPlus className="h-4 w-4" />}>
              新建角色
            </Button>
          )
        }
      />

      {/* 表单 */}
      {showForm && (
        <Card className="space-y-5 animate-fade-in">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand/10 text-brand">
              <IconUser className="h-4 w-4" />
            </div>
            <h2 className="text-base font-semibold tracking-tight text-ink">
              {editing ? `编辑「${editing.name}」` : '新建角色'}
            </h2>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label="角色名"
              htmlFor="role-name"
              required
              extra={`${name.length}/24`}
              error={formError && !name.trim() ? formError : undefined}
            >
              <input
                id="role-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={24}
                placeholder="如：家教老师"
                className="input"
              />
            </Field>

            <Field label="语气" htmlFor="role-tone" hint="选填">
              <input
                id="role-tone"
                type="text"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                placeholder="如：亲切、口语化、多用比喻"
                className="input"
              />
            </Field>
          </div>

          <Field
            label="角色定位"
            htmlFor="role-positioning"
            required
            hint="一句话说明「我是谁」，这段会进入提示词的角色设定段"
            error={formError && name.trim() ? formError : undefined}
          >
            <input
              id="role-positioning"
              type="text"
              value={positioning}
              onChange={(e) => setPositioning(e.target.value)}
              placeholder="如：我是一名教初中科学的家教老师"
              className="input"
            />
          </Field>

          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label="知识范围"
              htmlFor="role-scope"
              hint="用顿号分隔，用于界定 AI 的回答边界"
            >
              <input
                id="role-scope"
                type="text"
                value={knowledgeScope}
                onChange={(e) => setKnowledgeScope(e.target.value)}
                placeholder="如：初中物理、初中化学"
                className="input"
              />
            </Field>

            <Field
              label="交付物格式"
              htmlFor="role-format"
              hint="选填"
            >
              <input
                id="role-format"
                type="text"
                value={deliverableFormat}
                onChange={(e) => setDeliverableFormat(e.target.value)}
                placeholder="如：分点列出，每点配一个生活例子"
                className="input"
              />
            </Field>
          </div>

          {formError && <Alert tone="danger">{formError}</Alert>}

          <div className="flex gap-2 pt-1">
            <Button onClick={handleSave}>保存</Button>
            <Button variant="secondary" onClick={() => setShowForm(false)}>
              取消
            </Button>
          </div>
        </Card>
      )}

      {/* 角色列表 */}
      {visibleRoles.length === 0 ? (
        <EmptyState
          icon={<IconUser className="h-6 w-6" />}
          title="还没有角色"
          description="角色决定 AI 用什么口吻、什么格式跟你说话。创建第一个身份开始吧。"
          action={
            !showForm && (
              <Button
                onClick={openCreate}
                icon={<IconPlus className="h-4 w-4" />}
              >
                创建第一个角色
              </Button>
            )
          }
        />
      ) : (
        <Section
          title={`我的角色（${visibleRoles.length}）`}
          description="点击「设为当前」后，增强页会套用该角色的偏好"
        >
          <div className="grid gap-3">
            {visibleRoles.map((role) => {
              const isCurrent = role.id === currentRoleId
              return (
                <article
                  key={role.id}
                  className={`card p-5 transition-all duration-200 hover:shadow-soft ${
                    isCurrent ? 'ring-1 ring-brand/40' : ''
                  }`}
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold tracking-tight text-ink">
                          {role.name}
                        </h3>
                        {isCurrent && (
                          <Pill tone="brand" dot>
                            当前
                          </Pill>
                        )}
                      </div>
                      <p className="mt-1.5 text-sm leading-relaxed text-ink-2">
                        {role.positioning}
                      </p>
                      {(role.tone ||
                        (role.knowledgeScope &&
                          role.knowledgeScope.length > 0)) && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {role.tone && <Pill tone="neutral">{role.tone}</Pill>}
                          {role.knowledgeScope?.map((scope) => (
                            <Pill key={scope} tone="neutral">
                              {scope}
                            </Pill>
                          ))}
                        </div>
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
                          设为当前
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(role)}
                        icon={<IconPencil className="h-4 w-4" />}
                      >
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDuplicate(role)}
                        icon={<IconCopy className="h-4 w-4" />}
                      >
                        复制
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(role)}
                        icon={<IconEyeOff className="h-4 w-4" />}
                      >
                        隐藏
                      </Button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </Section>
      )}

      {/* 已隐藏 */}
      {hiddenRoles.length > 0 && (
        <Section title="已隐藏" description="隐藏的角色不会出现在选择器里，可随时恢复">
          <div className="space-y-2">
            {hiddenRoles.map((role) => (
              <div
                key={role.id}
                className="flex items-center justify-between rounded-xl border border-line bg-elevated/40 px-4 py-3"
              >
                <span className="text-sm text-ink-3">{role.name}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleRestore(role)}
                >
                  恢复
                </Button>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </PageContainer>
  )
}
