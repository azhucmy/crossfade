/**
 * 应用布局：左侧导航 + 顶部角色选择器 + 内容区
 *
 * 响应式：桌面端固定侧栏；移动端侧栏收进抽屉，顶部显示汉堡按钮。
 *
 * 依据《crossfade 改进需求 4.0》：
 * - 需求 1：桌面端左侧菜单栏**固定不动**，右侧内容区独立滚动。
 *   实现方式是让外壳占满视口高度并锁定溢出（lg:h-screen + lg:overflow-hidden），
 *   内容列成为唯一的滚动容器（lg:overflow-y-auto + lg:min-h-0）。
 *   注意：flex 子项默认 min-height:auto，必须显式 lg:min-h-0，
 *   否则内容列会被内容撑高、被外壳裁掉，底部内容无法访问。
 * - 需求 2：左侧菜单栏提供收起 / 展开按钮，收起后收敛为图标窄条，
 *   导航入口仍然可见可达；状态存 localStorage（crossfade.sidebar.collapsed）。
 */

import { useEffect, useState, type ReactNode } from 'react'
import { useApp } from './context'
import { detectCapabilities } from '../shared/capabilities'
import { useTheme } from '../shared/theme'
import { useSidebarCollapsed } from '../shared/sidebar'
import { fixed, useI18n } from '../shared/i18n'
import { Alert, Pill } from '../shared/ui'
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconHandoff,
  IconMenu,
  IconMoon,
  IconSettings,
  IconSparkle,
  IconSun,
  IconUser,
  IconX,
} from '../shared/icons'

/**
 * 页面标识。
 *
 * 依据《crossfade 改进需求 2.0》需求 1.1，导航调整为五个模块：
 * 角色档案（首位）→ 导入 → 角色提示词 → 交接单 → 设置
 *
 * preferences 不再是独立导航项，已并入角色档案页内。
 */
export type PageKey = 'roles' | 'import' | 'enhance' | 'handoff' | 'settings'

interface NavItem {
  key: PageKey
  /** 文案（简体中文原文，作为 i18n 键） */
  label: string
  desc: string
  icon: ReactNode
}

/** 导航顺序：角色档案是框架基础，列为首位 */
const NAV: NavItem[] = [
  {
    key: 'roles',
    label: fixed('角色档案'),
    desc: fixed('创建与管理角色'),
    icon: <IconUser />,
  },
  {
    key: 'import',
    label: fixed('导入'),
    desc: fixed('导入对话并选择用途'),
    icon: <IconDownload />,
  },
  {
    key: 'enhance',
    label: fixed('角色提示词'),
    desc: fixed('选定角色生成增强提示词'),
    icon: <IconSparkle />,
  },
  {
    key: 'handoff',
    label: fixed('交接单'),
    desc: fixed('跨 AI 传递背景'),
    icon: <IconHandoff />,
  },
  {
    key: 'settings',
    label: fixed('设置'),
    desc: fixed('模型配置与数据'),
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
  const { t } = useI18n()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  // 改进需求 4.0 需求 2：左侧菜单栏收起状态
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useSidebarCollapsed()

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

  /**
   * 导航区内容。
   *
   * @param collapsed 是否收敛为图标窄条（桌面端收起态；移动端抽屉恒为 false）
   */
  const renderNav = (collapsed: boolean) => (
    <>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
        {NAV.map((item) => {
          const active = page === item.key
          return (
            <button
              key={item.key}
              type="button"
              data-nav={item.key}
              onClick={() => handleNav(item.key)}
              aria-current={active ? 'page' : undefined}
              aria-label={t(item.label)}
              title={collapsed ? t(item.label) : undefined}
              className={`group flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all duration-200 focus-ring ${
                collapsed ? 'justify-center px-0' : ''
              } ${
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
              {!collapsed && (
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{t(item.label)}</span>
                  <span
                    className={`mt-0.5 block truncate text-xs ${
                      active ? 'text-brand/80' : 'text-ink-3'
                    }`}
                  >
                    {t(item.desc)}
                  </span>
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* 模型状态 */}
      <div className="border-t border-line p-3">
        {collapsed ? (
          <div className="flex justify-center py-1.5">
            <span
              role="img"
              aria-label={hasModel ? t('模型已配置') : t('尚未配置模型')}
              title={hasModel ? t('模型已配置') : t('尚未配置模型')}
              className={`h-2.5 w-2.5 rounded-full ${
                hasModel ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          </div>
        ) : hasModel ? (
          <div className="flex items-center gap-2 px-2 py-1.5">
            <Pill tone="success" dot>
              {t('模型已配置')}
            </Pill>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => handleNav('settings')}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-elevated focus-ring"
          >
            <Pill tone="warning" dot>
              {t('尚未配置模型')}
            </Pill>
            <span className="text-xs text-ink-3 underline">{t('去设置')}</span>
          </button>
        )}
      </div>
    </>
  )

  return (
    <div className="app-shell flex min-h-screen bg-app lg:h-screen lg:min-h-0 lg:overflow-hidden">
      {/* 桌面端固定侧栏 */}
      <aside
        id="app-sidebar"
        className={`hidden lg:flex lg:h-full lg:min-h-0 lg:shrink-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-line lg:bg-surface ${
          sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-64'
        }`}
      >
        <div
          className={`flex border-b border-line ${
            sidebarCollapsed
              ? 'flex-col items-center gap-2 px-2 py-3'
              : 'items-center gap-2 px-4 py-4'
          }`}
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-ink">
            <IconSparkle className="h-4 w-4" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold tracking-tight text-ink">
                {t('叠影 Crossfade')}
              </div>
              <div className="truncate text-xs text-ink-3">
                {t('角色驱动的跨 AI 工作台')}
              </div>
            </div>
          )}
          {/* 改进需求 4.0 需求 2：收起 / 展开按钮 */}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-controls="app-sidebar"
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? t('展开侧边栏') : t('收起侧边栏')}
            title={sidebarCollapsed ? t('展开侧边栏') : t('收起侧边栏')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-elevated hover:text-ink focus-ring"
          >
            {sidebarCollapsed ? (
              <IconChevronRight className="h-4 w-4" />
            ) : (
              <IconChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>
        {renderNav(sidebarCollapsed)}
      </aside>

      {/* 移动端抽屉（app-drawer 用于背景图层级隔离：不能被强制 position:relative） */}
      {mobileMenuOpen && (
        <div className="app-drawer fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={t('导航菜单')}
            className="relative flex h-full w-72 max-w-[82vw] flex-col border-r border-line bg-surface shadow-float"
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-brand-ink">
                  <IconSparkle className="h-4 w-4" />
                </div>
                <span className="text-sm font-semibold tracking-tight text-ink">
                  {t('叠影 Crossfade')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={t('关闭')}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-elevated hover:text-ink focus-ring"
              >
                <IconX />
              </button>
            </div>
            {renderNav(false)}
          </aside>
        </div>
      )}

      {/* 主内容区：桌面端为唯一滚动容器，侧栏因此固定不动 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden lg:h-full lg:min-h-0 lg:overflow-y-auto">
        <header className="sticky top-0 z-30 border-b border-line bg-surface/85 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            {/* 移动端菜单按钮 */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t('打开菜单')}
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
                {t('当前角色')}
              </label>
              <div className="relative min-w-0 flex-1 sm:max-w-xs">
                <select
                  id="role-select"
                  value={currentRoleId ?? ''}
                  onChange={(e) => setCurrentRoleId(e.target.value || null)}
                  className="input w-full appearance-none py-2 pr-9 text-sm"
                >
                  {/* 改进需求 1.0 · 需求 8：就叫「通用模式」 */}
                  <option value="">{t('通用模式')}</option>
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
              aria-label={theme === 'dark' ? t('切换到浅色模式') : t('切换到深色模式')}
              title={theme === 'dark' ? t('浅色模式') : t('深色模式')}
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
                  {t(issue)}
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
