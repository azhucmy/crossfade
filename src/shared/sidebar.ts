/**
 * 侧边栏收起状态
 *
 * 依据《crossfade 改进需求 4.0》需求 2：
 * 提供左侧菜单栏的收起 / 展开按钮，并记住用户的选择。
 *
 * 设计要点：
 * - 状态存 localStorage（键 crossfade.sidebar.collapsed），刷新后保持
 * - 收起态收敛为图标窄条（rail），导航入口仍然可见、可点，不丢失可达性
 * - 隐私模式下 localStorage 可能不可用，此时退回「不收起」并静默忽略写入
 */

import { useCallback, useEffect, useState } from 'react'

const STORAGE_KEY = 'crossfade.sidebar.collapsed'

/** 读取初始收起状态：用户选择优先，默认展开 */
export function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    // 隐私模式下 localStorage 可能不可用
    return false
  }
}

/** 写入收起状态 */
export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0')
  } catch {
    // 忽略
  }
}

/**
 * 侧栏收起状态 hook。
 * @returns 当前收起状态与切换函数
 */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState<boolean>(readSidebarCollapsed)

  useEffect(() => {
    writeSidebarCollapsed(collapsed)
  }, [collapsed])

  const toggle = useCallback(() => {
    setCollapsed((prev) => !prev)
  }, [])

  return { collapsed, setCollapsed, toggle }
}
