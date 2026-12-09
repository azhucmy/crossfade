/**
 * 应用布局：左侧导航 + 顶部角色选择器 + 内容区
 *
 * 响应式：桌面端固定侧栏；移动端侧栏收进抽屉，顶部显示汉堡按钮。
 */

import { useEffect, useState, type ReactNode } from 'react'
import { useApp } from './context'
import { detectCapabilities } from '../shared/capabilities'
import { useTheme } from '../shared/theme'
import { Alert, Pill } from '../shared/ui'
import {
  IconChevronDown,
  IconHandoff,
  IconMenu,
  IconMoon,
  IconSettings,
  IconSliders,
  IconSparkle,
  IconSun,
  IconUser,
  IconX,
} from '../shared/icons'

export type PageKey = 'enhance' | 'roles' | 'preferences' | 'handoff' | 'settings'

interface NavItem {
  key: PageKey
  label: string
  desc: string
  icon: ReactNode
}

const NAV: NavItem[] = [
  {
    key: 'enhance',
    label: '提示词增强',
    desc: '选角色 → 生成五段结构',
    icon: <IconSparkle />,
  },
  {
    key: 'roles',
    label: '角色档案',
    desc: '创建与管理角色',
    icon: <IconUser />,
  },
  {
    key: 'preferences',
    label: '偏好与待审',
    desc: '偏好管理 + 候选队列',
    icon: <IconSliders />,
  },
  {
    key: 'handoff',
    label: '交接单',
    desc: '跨 AI 传递背景',
    icon: <IconHandoff />,
  },
  {
    key: 'settings',
    label: '设置',
    desc: '模型配置与数据',
    icon: <IconSettings />,
  },
]

interface Props {
  page: PageKey
  onNavigate: (key: PageKey) => void
  children: ReactNode
}

export function Layout({ page, onNavigate, children }: Props) {
  const { roles, currentRoleId, setCurrentRoleId, hasModel } = useApp()
  const { theme, toggle } = useTheme()
  const caps = detectCapabilities()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // 切换页面时自动收起移动端菜单
  const handleNav = (key: PageKey) => {
    onNavigate(key)
    setMobileMenuOpen(false)
  }

  // 移动端菜单打开时锁定滚动
  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [mobileMenuOpen])

  const navContent = (
    <>
      <div className="flex-1 space-y-1 p-3">
        {NAV.map((item) => {
          const active = page === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNav(item.key)}
              aria-current={active ? 'page' : undefined}
              className={`group flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all duration-200 focus-ring ${
                active
                  ? 'bg-brand/10 text-brand'
                  : 'text-ink-2 hover:bg-elevated hover:text-ink'
              }`}
            >
              <span
                className={`mt-0.5 transition-colors ${
                  active ? 'text-brand' : 'text-ink-3 group-hover:text-ink-2'
                }`}
              >
                {item.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{item.label}</span>
                <span
                  className={`mt-0.5 block truncate text-xs ${
                    active ? 'text-brand/80' : 'text-ink-3'
                  }`}
                >
                  {item.desc}
                </span>
              </span>
            </button>
          )
        })}
      </div>

      {/* 模型状态 */}
      <div className="border-t border-line p-3">
        {hasModel ? (
          <div className="flex items-center gap-2 px-2 py-1.5">
            <Pill tone="success" dot>
              模型已配置
            </Pill>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => handleNav('settings')}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-elevated focus-ring"
          >
            <Pill tone="warning" dot>
              尚未配置模型
            </Pill>
            <span className="text-xs text-ink-3 underline">去设置</span>
          </button>
        )}
      </div>
    </>
  )

  return (
    <div className="flex min-h-screen bg-app">
      {/* 桌面端固定侧栏 */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-line lg:bg-surface">
        <div className="flex items-center gap-2.5 border-b border-line px-5 py-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-ink">
            <IconSparkle className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-ink">
              叠影 Crossfade
            </div>
            <div className="truncate text-xs text-ink-3">
              角色驱动的跨 AI 工作台
            </div>
          </div>
        </div>
        {navContent}
      </aside>

      {/* 移动端抽屉 */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="导航菜单"
            className="relative flex h-full w-72 max-w-[82vw] flex-col border-r border-line bg-surface shadow-float"
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-brand-ink">
                  <IconSparkle className="h-4 w-4" />
                </div>
                <span className="text-sm font-semibold tracking-tight text-ink">
                  叠影 Crossfade
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="关闭菜单"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-elevated hover:text-ink focus-ring"
              >
                <IconX />
              </button>
            </div>
            {navContent}
          </aside>
        </div>
      )}

      {/* 主内容区 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        <header className="sticky top-0 z-30 border-b border-line bg-surface/85 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            {/* 移动端菜单按钮 */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="打开菜单"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-elevated lg:hidden focus-ring"
            >
              <IconMenu />
            </button>

            {/* 角色选择器 */}
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <label
                htmlFor="role-select"
                className="hidden shrink-0 text-xs font-medium uppercase tracking-wider text-ink-3 sm:block"
              >
                当前角色
              </label>
              <div className="relative min-w-0 flex-1 sm:max-w-xs">
                <select
                  id="role-select"
                  value={currentRoleId ?? ''}
                  onChange={(e) => setCurrentRoleId(e.target.value || null)}
                  className="input w-full appearance-none py-2 pr-9 text-sm"
                >
                  {/* 改进需求 1.0 · 需求 8：就叫「通用模式」 */}
                  <option value="">通用模式</option>
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
                <IconChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
              </div>
            </div>

            {/* 主题切换 */}
            <button
              type="button"
              onClick={toggle}
              aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              title={theme === 'dark' ? '浅色模式' : '深色模式'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-elevated hover:text-ink focus-ring"
            >
              {theme === 'dark' ? <IconSun /> : <IconMoon />}
            </button>
          </div>
        </header>

        <main className="ambient-glow min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">
          {caps.issues.length > 0 && (
            <div className="mx-auto mb-6 max-w-4xl space-y-2">
              {caps.issues.map((issue) => (
                <Alert key={issue} tone="warning">
                  {issue}
                </Alert>
              ))}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  )
}
