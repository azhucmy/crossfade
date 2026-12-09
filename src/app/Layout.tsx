/**
 * 应用布局：左侧导航 + 顶部角色选择器 + 内容区
 */

import type { ReactNode } from 'react'
import { useApp } from './context'
import { detectCapabilities } from '../shared/capabilities'

export type PageKey = 'enhance' | 'roles' | 'preferences' | 'handoff' | 'settings'

interface NavItem {
  key: PageKey
  label: string
  desc: string
}

const NAV: NavItem[] = [
  { key: 'enhance', label: '提示词增强', desc: '选角色 → 生成五段结构' },
  { key: 'roles', label: '角色档案', desc: '创建与管理角色' },
  { key: 'preferences', label: '偏好与待审', desc: '偏好管理 + 候选队列' },
  { key: 'handoff', label: '交接单', desc: '跨 AI 传递背景' },
  { key: 'settings', label: '设置', desc: '模型配置与数据' },
]

interface Props {
  page: PageKey
  onNavigate: (key: PageKey) => void
  children: ReactNode
}

export function Layout({ page, onNavigate, children }: Props) {
  const { roles, currentRoleId, setCurrentRoleId, hasModel } = useApp()
  const caps = detectCapabilities()

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* 侧边导航 */}
      <aside className="w-60 shrink-0 border-r border-slate-200 bg-white flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200">
          <div className="text-lg font-semibold text-slate-900">叠影 Crossfade</div>
          <div className="text-xs text-slate-500 mt-0.5">
            角色驱动的跨 AI 工作台
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV.map((item) => {
            const active = page === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                className={`w-full text-left px-3 py-2.5 rounded-lg transition ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="text-sm font-medium">{item.label}</div>
                <div
                  className={`text-xs mt-0.5 ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {item.desc}
                </div>
              </button>
            )
          })}
        </nav>

        <div className="p-3 border-t border-slate-200">
          <div
            className={`rounded-lg px-3 py-2 text-xs ${
              hasModel
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-amber-50 text-amber-700'
            }`}
          >
            {hasModel ? '模型已配置' : '尚未配置模型'}
            {!hasModel && (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="ml-1 underline"
              >
                去设置
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* 主内容区 */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="border-b border-slate-200 bg-white px-6 py-3 flex items-center gap-3">
          <label className="text-sm text-slate-600" htmlFor="role-select">
            当前角色
          </label>
          <select
            id="role-select"
            value={currentRoleId ?? ''}
            onChange={(e) => setCurrentRoleId(e.target.value || null)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white min-w-48"
          >
            <option value="">通用模式（不套用角色）</option>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
          {roles.length === 0 && (
            <button
              type="button"
              onClick={() => onNavigate('roles')}
              className="text-sm text-slate-600 underline"
            >
              还没有角色，去创建
            </button>
          )}
        </header>

        <main className="flex-1 p-6 overflow-y-auto">
          {caps.issues.length > 0 && (
            <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 space-y-1">
              {caps.issues.map((issue) => (
                <div key={issue}>· {issue}</div>
              ))}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  )
}
