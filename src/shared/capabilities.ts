/**
 * 运行环境能力检测
 *
 * 单文件直接双击打开时，页面跑在 file:// 协议下，与 http:// 有几处差异：
 * - WebCrypto 的 subtle 在部分浏览器下不可用（file:// 被视为非安全上下文）
 * - IndexedDB 在隐私模式下可能不可用
 *
 * 注意：IndexedDB 的可用性由启动时的 openDatabase() 权威判定，
 * 这里不再重复检测，避免与实际结果不一致导致误报。
 */
import { fixed } from './i18n'

/** 是否运行在 file:// 协议下 */
export const isFileProtocol =
  typeof location !== 'undefined' && location.protocol === 'file:'

/** 能力检测结果 */
export interface Capabilities {
  webCrypto: boolean
  clipboard: boolean
  /** 不可用时的原因说明 */
  issues: string[]
}

/** 检测当前环境能力 */
export function detectCapabilities(): Capabilities {
  const issues: string[] = []

  const webCrypto = (() => {
    try {
      return (
        typeof crypto !== 'undefined' &&
        typeof crypto.subtle !== 'undefined' &&
        crypto.subtle !== null
      )
    } catch {
      return false
    }
  })()

  if (!webCrypto) {
    issues.push(
      fixed(
        '当前环境不支持 WebCrypto，API Key 无法加密存储（仍可使用，但刷新页面后需重新填写）',
      ),
    )
  }

  const clipboard = (() => {
    try {
      return typeof navigator !== 'undefined' && !!navigator.clipboard
    } catch {
      return false
    }
  })()

  return { webCrypto, clipboard, issues }
}
