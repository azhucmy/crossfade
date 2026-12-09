/**
 * 叠影 Crossfade · 通用工具
 */

/**
 * 生成一个唯一 ID（uuid v4）。
 *
 * 优先用浏览器原生的 crypto.randomUUID()，
 * 老环境降级到手工拼装的 v4 格式。
 */
export function createId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID()
  }

  // 降级方案：手工生成 v4 格式的 uuid
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const rand = (Math.random() * 16) | 0
    const value = ch === 'x' ? rand : (rand & 0x3) | 0x8
    return value.toString(16)
  })
}

/** 当前时间戳（毫秒） */
export function now(): number {
  return Date.now()
}

/** 把数值限制在 [min, max] 区间内 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * 生成一个占位符，如「[姓名1]」。
 * 编号由调用方传入，保证同一次会话内不重复。
 */
export function createPlaceholder(label: string, index: number): string {
  return `[${label}${index}]`
}
