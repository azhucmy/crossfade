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

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2500)
  }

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
      showToast('角色已更新')
    } else {
      const role = await addRole({
        name: name.trim().slice(0, 24),
        positioning: positioning.trim(),
        tone: tone.trim() || undefined,
        knowledgeScope: scopeList.length > 0 ? scopeList : undefined,
        deliverableFormat: deliverableFormat.trim() || undefined,
      })
      setCurrentRoleId(role.id)
      showToast('角色已创建并设为当前')
    }

    setShowForm(false)
    await reload()
    await refreshRoles()
  }

  const handleDelete = async (role: Role) => {
    await deleteRole(role.id)
    showToast(`「${role.name}」已隐藏，关联偏好已归档`)
    await reload()
    await refreshRoles()
  }

  const handleRestore = async (role: Role) => {
    await restoreRole(role.id)
    showToast(`「${role.name}」已恢复`)
    await reload()
    await refreshRoles()
  }

  const handleDuplicate = async (role: Role) => {
    await duplicateRole(role.id)
    showToast('已复制角色（含偏好与术语）')
    await reload()
    await refreshRoles()
  }

  const visibleRoles = roles.filter((r) => !r.isHidden)
  const hiddenRoles = roles.filter((r) => r.isHidden)

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">角色档案</h1>
          <p className="text-sm text-slate-600 mt-1">
            为每个身份建一套偏好，让 AI 第一次见面就知道该怎么跟你说话。
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm font-medium hover:bg-slate-800"
        >
          新建角色
        </button>
      </div>

      {/* 表单 */}
      {showForm && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-medium text-slate-900">
            {editing ? `编辑「${editing.name}」` : '新建角色'}
          </h2>

          <div>
            <label className="block text-sm text-slate-700 mb-1">
              角色名 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={24}
              placeholder="如：家教老师"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="text-xs text-slate-500 mt-1">{name.length}/24</div>
          </div>

          <div>
            <label className="block text-sm text-slate-700 mb-1">
              角色定位 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={positioning}
              onChange={(e) => setPositioning(e.target.value)}
              placeholder="一句话说明「我是谁」，如：我是一名教初中科学的家教老师"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-700 mb-1">语气</label>
            <input
              type="text"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              placeholder="如：亲切、口语化、多用比喻"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-700 mb-1">知识范围</label>
            <input
              type="text"
              value={knowledgeScope}
              onChange={(e) => setKnowledgeScope(e.target.value)}
              placeholder="用顿号分隔，如：初中物理、初中化学"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-700 mb-1">
              交付物格式
            </label>
            <input
              type="text"
              value={deliverableFormat}
              onChange={(e) => setDeliverableFormat(e.target.value)}
              placeholder="如：分点列出，每点配一个生活例子"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {formError && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
              {formError}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm hover:bg-slate-800"
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
          </div>
        </section>
      )}

      {/* 角色列表 */}
      {visibleRoles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <div className="text-slate-600">还没有角色</div>
          <div className="text-sm text-slate-500 mt-1">
            点右上角「新建角色」创建你的第一个身份
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          {visibleRoles.map((role) => (
            <div
              key={role.id}
              className={`rounded-xl border bg-white p-4 ${
                role.id === currentRoleId
                  ? 'border-slate-900'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-medium text-slate-900">
                      {role.name}
                    </span>
                    {role.id === currentRoleId && (
                      <span className="text-xs rounded bg-slate-900 text-white px-2 py-0.5">
                        当前
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-slate-600 mt-1">
                    {role.positioning}
                  </div>
                  <div className="flex flex-wrap gap-2 mt-2 text-xs text-slate-500">
                    {role.tone && <span>语气：{role.tone}</span>}
                    {role.knowledgeScope && role.knowledgeScope.length > 0 && (
                      <span>范围：{role.knowledgeScope.join('、')}</span>
                    )}
                  </div>
                </div>

                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCurrentRoleId(role.id)}
                    className="text-sm text-slate-700 hover:text-slate-900"
                  >
                    设为当前
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(role)}
                    className="text-sm text-slate-700 hover:text-slate-900"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicate(role)}
                    className="text-sm text-slate-700 hover:text-slate-900"
                  >
                    复制
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(role)}
                    className="text-sm text-red-600 hover:text-red-700"
                  >
                    隐藏
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 已隐藏 */}
      {hiddenRoles.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-slate-500">
            已隐藏（可恢复）
          </h2>
          {hiddenRoles.map((role) => (
            <div
              key={role.id}
              className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between"
            >
              <span className="text-sm text-slate-500">{role.name}</span>
              <button
                type="button"
                onClick={() => handleRestore(role)}
                className="text-sm text-slate-700 underline"
              >
                恢复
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
