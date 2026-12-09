/**
 * 叠影 Crossfade · 统一错误码
 *
 * 依据：《叠影-开发交接文档-v3.0》第 13 章「错误码」
 *
 * 文档要求：所有错误必须走统一错误处理层，禁止在组件内散落 alert 或裸字符串。
 * 错误提示必须包含「发生了什么 + 用户能做什么」两部分（交互原则 P-03）。
 */
import { fixed } from './i18n'

/** 错误处置方式 */
export type ErrorAction = 'block' | 'retry' | 'degrade' | 'hint'

/** 错误码定义 */
export interface ErrorCodeDef {
  /** 错误码，如 ERR-001 */
  code: string
  /** 简短名称 */
  name: string
  /** 处置方式 */
  action: ErrorAction
  /** 面向用户的提示语（已包含「发生了什么 + 能做什么」） */
  message: string
}

/** 15 个错误码（文档 13 章） */
export const ERROR_CODES = {
  ERR_001: {
    code: 'ERR-001',
    name: fixed('需求为空'),
    action: 'block',
    message: fixed('请先描述你的需求')
  },
  ERR_002: {
    code: 'ERR-002',
    name: fixed('模型超时'),
    action: 'retry',
    message: fixed('生成超时（15 秒），可重试或缩短需求描述')
  },
  ERR_003: {
    code: 'ERR-003',
    name: fixed('模型调用失败'),
    action: 'retry',
    message: fixed('模型服务暂时不可用，请稍后重试')
  },
  ERR_004: {
    code: 'ERR-004',
    name: fixed('输出结构不合规'),
    action: 'degrade',
    message: fixed('本次生成异常，已降级为基础结构')
  },
  ERR_005: {
    code: 'ERR-005',
    name: fixed('输入超长'),
    action: 'degrade',
    message: fixed('对话过长，已分段压缩，细节可能丢失')
  },
  ERR_006: {
    code: 'ERR-006',
    name: fixed('角色不存在或已删除'),
    action: 'block',
    message: fixed('该角色已被删除，请重新选择')
  },
  ERR_007: {
    code: 'ERR-007',
    name: fixed('模型未配置'),
    action: 'block',
    message: fixed('尚未配置模型，去设置')
  },
  ERR_008: {
    code: 'ERR-008',
    name: fixed('网络中断'),
    action: 'retry',
    message: fixed('连接中断，输入内容已保留')
  },
  ERR_009: {
    code: 'ERR-009',
    name: fixed('术语不一致'),
    action: 'hint',
    message: fixed('译文与术语表不一致，已高亮')
  },
  ERR_010: {
    code: 'ERR-010',
    name: fixed('脱敏误伤'),
    action: 'hint',
    message: fixed('这可能是误判，可取消脱敏')
  },
  ERR_011: {
    code: 'ERR-011',
    name: fixed('导出失败'),
    action: 'retry',
    message: fixed('导出失败，内容已保留，请重试')
  },
  ERR_012: {
    code: 'ERR-012',
    name: fixed('偏好冲突'),
    action: 'hint',
    message: fixed('已按角色偏好优先处理，可临时覆盖')
  },
  ERR_013: {
    code: 'ERR-013',
    name: fixed('置信度过低'),
    action: 'hint',
    message: fixed('部分要求把握不足，以下是草稿，请确认')
  },
  ERR_014: {
    code: 'ERR-014',
    name: fixed('本地存储写入失败'),
    action: 'block',
    message: fixed('保存失败，可能是浏览器存储空间不足')
  },
  ERR_015: {
    code: 'ERR-015',
    name: fixed('内容安全拦截'),
    action: 'block',
    message: fixed('该请求无法处理')
  },
} as const satisfies Record<string, ErrorCodeDef>

/** 错误码键类型 */
export type ErrorCodeKey = keyof typeof ERROR_CODES

/** 应用统一错误对象 */
export class AppError extends Error {
  readonly code: string
  readonly def: ErrorCodeDef

  constructor(key: ErrorCodeKey, detail?: string) {
    const def = ERROR_CODES[key]
    super(detail ? `${def.message}（${detail}）` : def.message)
    this.name = 'AppError'
    this.code = def.code
    this.def = def
  }
}
