/**
 * 叠影 Crossfade · 背景图
 *
 * 依据：《crossfade 改进需求 3.0》需求 2
 * 「『设置』中应当增加一个功能，可以由用户设置并上传 crossfade 的背景图。」
 *
 * ── 设计要点 ─────────────────────────────────────────────────────
 * 1. **数据不出本机**：背景图存在浏览器本地，不上传任何服务器，
 *    与项目「零后端」的架构硬约束一致。
 * 2. **体积可控**：原图可能好几 MB，直接存会撑爆存储。
 *    这里统一压缩为 JPEG（长边不超过 1920px，质量 0.82），
 *    通常能压到 100~300 KB，肉眼几乎无差别。
 * 3. **可读性优先**：背景图始终铺在一层半透明遮罩之下，
 *    避免图片亮度影响正文对比度（WCAG AA 要求正文对比度 ≥ 4.5:1）。
 * 4. **即时生效 + 可撤销**：设置页上传后立即全站生效；可一键移除恢复默认。
 *
 * 存储位置说明：背景图与「主题」一样属于**外观偏好**而非业务数据，
 * 因此放在 localStorage（与应用既有的主题存储一致），
 * 不进 IndexedDB 的业务表，也不进入数据导出/一键清空的业务数据范围。
 */

import { useCallback, useEffect, useState } from 'react'

/** 背景图在 localStorage 中的存储键 */
export const BACKGROUND_KEY = 'crossfade.background'

/** 背景图最大边长（像素） */
const MAX_DIMENSION = 1920

/** 压缩后的 JPEG 质量 */
const JPEG_QUALITY = 0.82

/** 单张背景图的体积上限（压缩前的原文件上限，8 MB） */
export const MAX_BACKGROUND_SIZE = 8 * 1024 * 1024

/** 背景图设置 */
export interface BackgroundSettings {
  /** 图片数据（data URL），空串表示未设置 */
  dataUrl: string
  /** 遮罩不透明度 0~100，越大越遮蔽 */
  overlay: number
  /** 模糊半径（px），0 表示不模糊 */
  blur: number
  /** 是否启用 */
  enabled: boolean
}

/** 默认设置（无背景图） */
export const DEFAULT_BACKGROUND: BackgroundSettings = {
  dataUrl: '',
  overlay: 55,
  blur: 0,
  enabled: false,
}

/** 遮罩不透明度的可选范围 */
export const OVERLAY_PRESETS = [0, 25, 40, 55, 70, 85] as const

/** 模糊半径的可选范围 */
export const BLUR_PRESETS = [0, 2, 4, 8, 14] as const

/** 支持的图片类型 */
export const BACKGROUND_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp'

/**
 * 校验背景设置对象（防止 localStorage 被外部改坏）。
 *
 * @param raw 原始值
 * @returns 合法设置
 */
export function sanitizeBackground(raw: unknown): BackgroundSettings {
  const obj = (raw ?? {}) as Partial<BackgroundSettings>
  const dataUrl =
    typeof obj.dataUrl === 'string' && obj.dataUrl.startsWith('data:image/')
      ? obj.dataUrl
      : ''
  const overlay =
    typeof obj.overlay === 'number' && obj.overlay >= 0 && obj.overlay <= 100
      ? obj.overlay
      : DEFAULT_BACKGROUND.overlay
  const blur =
    typeof obj.blur === 'number' && obj.blur >= 0 && obj.blur <= 40
      ? obj.blur
      : DEFAULT_BACKGROUND.blur
  return {
    dataUrl,
    overlay,
    blur,
    enabled: obj.enabled === true && dataUrl !== '',
  }
}

/** sanitizeBackground 的内部别名 */
const sanitize = sanitizeBackground

/**
 * 读取当前背景图设置。
 *
 * @returns 背景设置；未设置时返回默认值
 */
export function loadBackground(): BackgroundSettings {
  try {
    const raw = localStorage.getItem(BACKGROUND_KEY)
    if (!raw) return { ...DEFAULT_BACKGROUND }
    return sanitize(JSON.parse(raw))
  } catch {
    // 隐私模式下 localStorage 可能不可用，或数据被损坏
    return { ...DEFAULT_BACKGROUND }
  }
}

/**
 * 保存背景图设置。
 *
 * @param settings 新的设置
 * @returns 是否保存成功
 */
export function saveBackground(settings: BackgroundSettings): boolean {
  try {
    localStorage.setItem(BACKGROUND_KEY, JSON.stringify(settings))
    return true
  } catch {
    // 超出配额时返回 false，由界面提示用户换一张小一点的图
    return false
  }
}

/**
 * 清除背景图，恢复默认外观。
 */
export function clearBackground(): void {
  try {
    localStorage.removeItem(BACKGROUND_KEY)
  } catch {
    // 忽略
  }
}

/**
 * 把图片文件压缩成 data URL。
 *
 * 用 canvas 做降采样与 JPEG 编码，既压缩体积又统一格式。
 *
 * @param file 用户选择的图片文件
 * @returns data URL
 * @throws 当图片无法解码时抛出
 */
export async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    throw new Error('canvas-unavailable')
  }
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  return canvas.toDataURL('image/jpeg', JPEG_QUALITY)
}

/**
 * 计算背景图对应的 CSS 变量。
 *
 * 抽成纯函数有两个好处：
 * 1. 可以脱离 DOM 做单元测试；
 * 2. 首屏防闪烁脚本与运行时应用共用同一套规则，不会出现两处不一致。
 *
 * @param settings 背景设置
 * @returns CSS 变量名 → 值；未启用时返回空对象
 */
export function buildBackgroundVars(
  settings: BackgroundSettings,
): Record<string, string> {
  if (!settings.enabled || !settings.dataUrl) return {}
  return {
    '--bg-image': `url("${settings.dataUrl}")`,
    '--bg-overlay': String(settings.overlay / 100),
    '--bg-blur': `${settings.blur}px`,
  }
}

/**
 * 把背景设置应用到根元素。
 *
 * 通过 CSS 变量传递，样式表负责具体呈现，
 * 这样 JS 侧不直接操作 DOM 样式，切换更平滑。
 *
 * @param settings 背景设置
 */
export function applyBackground(settings: BackgroundSettings): void {
  const root = document.documentElement
  const vars = buildBackgroundVars(settings)
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value)
  }
  if (Object.keys(vars).length > 0) {
    root.dataset.hasBackground = 'true'
  } else {
    for (const name of ['--bg-image', '--bg-overlay', '--bg-blur']) {
      root.style.removeProperty(name)
    }
    delete root.dataset.hasBackground
  }
}

/**
 * 背景图 Hook。
 *
 * 负责读取、持久化与全局应用，界面只需调用它。
 *
 * @returns 背景设置与操作函数
 */
export function useBackground() {
  const [settings, setSettings] = useState<BackgroundSettings>(
    DEFAULT_BACKGROUND,
  )
  const [loading, setLoading] = useState(true)

  // 首次挂载时读取并应用
  useEffect(() => {
    const loaded = loadBackground()
    setSettings(loaded)
    applyBackground(loaded)
    setLoading(false)
  }, [])

  /** 保存并立即生效 */
  const update = useCallback(async (next: BackgroundSettings) => {
    setSettings(next)
    applyBackground(next)
    saveBackground(next)
  }, [])

  /** 移除背景图 */
  const reset = useCallback(async () => {
    clearBackground()
    const next = { ...DEFAULT_BACKGROUND }
    setSettings(next)
    applyBackground(next)
  }, [])

  return { settings, loading, update, reset }
}
