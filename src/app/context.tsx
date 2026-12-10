/**
 * 应用上下文：跨页面共享的状态（当前角色、模型配置）。
 *
 * 依据：文档 6.3 目录结构 app/ —— 路由、布局、全局 Provider
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { fixed } from '../shared/i18n'
import type { Role } from '../shared/types'
import { listRoles } from '../modules/role'
import {
  loadProviderConfig,
  loadProviderConfigView,
  type ProviderConfigView,
} from '../modules/provider/settings'
import type { ProviderConfig } from '../modules/provider'
import {
  useBackground as useBackgroundState,
  type BackgroundSettings,
} from '../shared/background'

interface AppState {
  roles: Role[]
  currentRoleId: string | null
  currentRole: Role | null
  /** 含密钥的完整配置，仅在发起请求时读取 */
  providerConfig: ProviderConfig | null
  /** 不含密钥的视图，用于界面展示 */
  providerView: ProviderConfigView | null
  /** 是否已配置模型 */
  hasModel: boolean
  /** 用户背景图设置（改进需求 3.0） */
  background: BackgroundSettings
  /** 是否正在加载背景图设置 */
  backgroundLoading: boolean
  /** 更新并持久化背景图设置 */
  setBackground: (next: BackgroundSettings) => Promise<void>
  /** 移除背景图 */
  clearBackgroundImage: () => Promise<void>
  setCurrentRoleId: (id: string | null) => void
  refreshRoles: () => Promise<void>
  refreshProvider: () => Promise<void>
}

const AppContext = createContext<AppState | null>(null)

const ROLE_KEY = 'crossfade.currentRoleId'

export function AppProvider({ children }: { children: ReactNode }) {
  const [roles, setRoles] = useState<Role[]>([])
  const [currentRoleId, setCurrentRoleIdState] = useState<string | null>(() =>
    sessionStorage.getItem(ROLE_KEY),
  )
  const [providerConfig, setProviderConfig] = useState<ProviderConfig | null>(null)
  const [providerView, setProviderView] = useState<ProviderConfigView | null>(null)

  // 用户背景图（改进需求 3.0 需求 2）：全局单例，设置页改动后全站立即生效
  const {
    settings: background,
    loading: backgroundLoading,
    update: setBackground,
    reset: clearBackgroundImage,
  } = useBackgroundState()

  const refreshRoles = async () => {
    const rows = await listRoles()
    setRoles(rows)
    // 当前角色若已被删除，退回未选择
    setCurrentRoleIdState((prev) =>
      prev && rows.some((r) => r.id === prev) ? prev : null,
    )
  }

  const refreshProvider = async () => {
    const [view, full] = await Promise.all([
      loadProviderConfigView(),
      loadProviderConfig(),
    ])
    setProviderView(view)
    setProviderConfig(full)
  }

  const setCurrentRoleId = (id: string | null) => {
    setCurrentRoleIdState(id)
    if (id) sessionStorage.setItem(ROLE_KEY, id)
    else sessionStorage.removeItem(ROLE_KEY)
  }

  useEffect(() => {
    void refreshRoles()
    void refreshProvider()
  }, [])

  const currentRole = roles.find((r) => r.id === currentRoleId) ?? null

  return (
    <AppContext.Provider
      value={{
        roles,
        currentRoleId,
        currentRole,
        providerConfig,
        providerView,
        hasModel: Boolean(providerView && providerView.baseUrl && providerView.modelId),
        background,
        backgroundLoading,
        setBackground,
        clearBackgroundImage,
        setCurrentRoleId,
        refreshRoles,
        refreshProvider,
      }}
    >
      {children}
    </AppContext.Provider>
  )
}

export function useApp(): AppState {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error(fixed('useApp 必须在 AppProvider 内使用'))
  return ctx
}
