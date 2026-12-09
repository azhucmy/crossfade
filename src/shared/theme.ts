/**
 * 主题管理（深浅模式）
 *
 * - 首次访问跟随系统偏好
 * - 用户手动切换后记住选择
 * - 切换时临时禁用全局过渡，避免所有元素同时变色造成闪烁
 */

import { useCallback, useEffect, useState } from 'react'

const STORAGE_KEY = 'crossfade.theme'
export type Theme = 'light' | 'dark'

/** 读取初始主题：优先用户选择，其次系统偏好 */
function readInitialTheme(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // 隐私模式下 localStorage 可能不可用
  }

  try {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
  } catch {
    // 忽略
  }

  return 'light'
}

/** 把主题应用到 <html> 上 */
function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'dark') {
    root.classList.add('dark')
  } else {
    root.classList.remove('dark')
  }
  root.style.colorScheme = theme
}

/**
 * 主题 hook。
 * @returns 当前主题与切换函数
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readInitialTheme)

  useEffect(() => {
    applyTheme(theme)
    try {
      localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // 忽略
    }
  }, [theme])

  // 跟随系统变化（仅在用户未手动选择时）
  useEffect(() => {
    let media: MediaQueryList
    try {
      media = window.matchMedia('(prefers-color-scheme: dark)')
    } catch {
      return
    }

    const onChange = (e: MediaQueryListEvent) => {
      try {
        if (localStorage.getItem(STORAGE_KEY)) return // 用户已手动选择，不覆盖
      } catch {
        // 忽略
      }
      setTheme(e.matches ? 'dark' : 'light')
    }

    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const toggle = useCallback(() => {
    // 切换瞬间禁用所有过渡，避免整屏元素同时渐变
    const style = document.createElement('style')
    style.textContent =
      '*,*::before,*::after{transition:none!important;animation:none!important}'
    document.head.appendChild(style)

    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))

    // 下一帧恢复过渡
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.head.removeChild(style)
      })
    })
  }, [])

  return { theme, toggle }
}

/**
 * 防闪烁脚本：内联在 <head> 里，在页面渲染前同步应用主题。
 * 放在 index.html 中，避免刷新时先白屏再变黑。
 */
export const ANTI_FOUC_SCRIPT = `
(function(){
  try {
    var s = localStorage.getItem('${STORAGE_KEY}');
    var d = s === 'dark' || (!s && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (d) document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = d ? 'dark' : 'light';
  } catch (e) {}
})();
`.trim()
