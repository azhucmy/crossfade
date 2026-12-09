/**
 * 对话总结产物解析
 *
 * 用户把 summaryPrompt.ts 里的提示词发给原 AI，AI 输出一段 JSON；
 * 这里负责把那段 JSON 解析成叠影能用的结构。
 *
 * 解析是宽容的：字段缺失时给默认值，格式不对时给出明确错误。
 */
import { fixed } from '../../shared/i18n'

import { extractJson } from '../../schemas'

/** 角色总结 */
export interface RoleSummary {
  name: string
  positioning: string
  deliverableFormat: string
  description: string
}

/** 单条偏好候选 */
export interface PreferenceSummaryItem {
  content: string
  evidenceQuote: string
  occurrences: number
}

/** 偏好总结 */
export interface PreferenceSummary {
  preferences: PreferenceSummaryItem[]
}

/** 交接单总结 */
export interface HandoffSummary {
  background: string
  completed: string[]
  decisions: Array<{ decision: string; reason: string }>
  rejectedApproaches: string[]
  todos: Array<{ task: string; order: number }>
  terminologyNote: Array<{ zh: string; en: string }>
}

/** 解析结果 */
export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

/** 宽松取字符串：非字符串或空白都归一为空串 */
function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 宽松取数组：非数组归一为空数组 */
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** 宽松取对象 */
function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
}

/** 解析失败时的统一提示 */
const PARSE_FAILED = fixed(
  '未能识别出总结内容。请确认粘贴的是 AI 输出的完整 JSON（以 { 开头、} 结尾）',
)

/**
 * 解析角色总结。
 * @param raw AI 输出的原始文本
 */
export function parseRoleSummary(raw: string): ParseResult<RoleSummary> {
  const json = extractJson(raw)
  if (json === null) return { ok: false, message: PARSE_FAILED }

  const obj = asObject(json)

  // 兼容两种形态：直接是字段，或包在 role 里
  const source = 'role' in obj ? asObject(obj.role) : obj

  const data: RoleSummary = {
    name: asString(source.name),
    positioning: asString(source.positioning),
    deliverableFormat: asString(source.deliverableFormat),
    description: asString(source.description),
  }

  // 四个字段全空视为无效
  const hasAny = Object.values(data).some((v) => v !== '')
  if (!hasAny) {
    return {
      ok: false,
      message: fixed('总结内容里没有角色信息，请检查 AI 的输出是否完整'),
    }
  }

  return { ok: true, data }
}

/**
 * 解析偏好总结。
 * @param raw AI 输出的原始文本
 */
export function parsePreferenceSummary(
  raw: string,
): ParseResult<PreferenceSummary> {
  const json = extractJson(raw)
  if (json === null) return { ok: false, message: PARSE_FAILED }

  const obj = asObject(json)

  // 兼容三种形态：{preferences:[...]}、直接是数组、{preference:[...]}
  let list: unknown[]
  if (Array.isArray(json)) {
    list = json
  } else if ('preferences' in obj) {
    list = asArray(obj.preferences)
  } else if ('preference' in obj) {
    list = asArray(obj.preference)
  } else {
    return {
      ok: false,
      message: fixed('总结内容里没有 preferences 字段，请检查 AI 的输出'),
    }
  }

  const preferences: PreferenceSummaryItem[] = []

  for (const item of list) {
    const o = asObject(item)
    const content = asString(o.content)

    // 没有内容的条目直接跳过
    if (!content) continue

    const rawCount = o.occurrences
    const occurrences =
      typeof rawCount === 'number' && Number.isFinite(rawCount)
        ? Math.max(1, Math.round(rawCount))
        : 1

    preferences.push({
      content,
      evidenceQuote: asString(o.evidenceQuote),
      occurrences,
    })
  }

  if (preferences.length === 0) {
    return {
      ok: false,
      message: fixed('未从总结内容中提取到任何偏好'),
    }
  }

  return { ok: true, data: { preferences } }
}

/**
 * 解析交接单总结。
 * @param raw AI 输出的原始文本
 */
export function parseHandoffSummary(raw: string): ParseResult<HandoffSummary> {
  const json = extractJson(raw)
  if (json === null) return { ok: false, message: PARSE_FAILED }

  const obj = asObject(json)

  // 兼容两种形态：直接是字段，或包在 handoff 里
  const source = 'handoff' in obj ? asObject(obj.handoff) : obj

  const data: HandoffSummary = {
    background: asString(source.background),
    completed: asArray(source.completed)
      .map((v) => asString(v))
      .filter((v) => v !== ''),
    decisions: asArray(source.decisions)
      .map((v) => {
        const o = asObject(v)
        return {
          decision: asString(o.decision),
          reason: asString(o.reason),
        }
      })
      .filter((d) => d.decision !== ''),
    rejectedApproaches: asArray(source.rejectedApproaches)
      .map((v) => asString(v))
      .filter((v) => v !== ''),
    todos: asArray(source.todos)
      .map((v, i) => {
        const o = asObject(v)
        const rawOrder = o.order
        const order =
          typeof rawOrder === 'number' && Number.isFinite(rawOrder)
            ? Math.round(rawOrder)
            : i + 1
        return { task: asString(o.task), order }
      })
      .filter((t) => t.task !== ''),
    terminologyNote: asArray(source.terminologyNote)
      .map((v) => {
        const o = asObject(v)
        return { zh: asString(o.zh), en: asString(o.en) }
      })
      .filter((t) => t.zh !== '' && t.en !== ''),
  }

  // 背景为空且没有任何实质内容时视为无效
  const hasAny =
    data.background !== '' ||
    data.completed.length > 0 ||
    data.decisions.length > 0 ||
    data.todos.length > 0

  if (!hasAny) {
    return {
      ok: false,
      message: fixed('总结内容里没有交接单信息，请检查 AI 的输出是否完整'),
    }
  }

  return { ok: true, data }
}
