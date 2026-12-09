/**
 * MOD-06 · 脱敏域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-06 职责：敏感值识别、占位符替换、映射表维护、误伤标记与撤销
 * - 11.5 BR-07 脱敏：两阶段识别
 * - BR-07.2 映射表永不上传、永不出现在导出文件、永不写入日志
 * - 9.2 pii_map 表不含明文原值，仅存哈希
 */

import { db } from '../../db/schema'
import { createPiiMap } from '../../db/factory'
import type { PiiCategory } from '../../shared/types'

/** 一条识别结果 */
export interface PiiHit {
  /** 命中的原文 */
  original: string
  /** 替换成的占位符 */
  placeholder: string
  category: PiiCategory
  /**
   * 阶段一「强识别」= 必命中（正则）
   * 阶段二「启发式」= 疑似，需用户裁决
   */
  stage: 'strong' | 'heuristic'
  /** 命中原因，给用户看 */
  reason: string
}

/** 脱敏结果 */
export interface RedactionResult {
  /** 脱敏后的文本 */
  text: string
  /** 全部命中 */
  hits: PiiHit[]
  /** 疑似命中（需用户裁决） */
  suspected: PiiHit[]
}

// ---------------------------------------------------------------------------
// 阶段一：强识别（正则，必须命中）
// ---------------------------------------------------------------------------

const STRONG_RULES: Array<{
  category: PiiCategory
  label: string
  pattern: RegExp
}> = [
  {
    category: 'phone',
    label: '手机号',
    pattern: /1[3-9]\d{9}/g,
  },
  {
    category: 'email',
    label: '邮箱',
    pattern: /[\w.+-]+@[\w-]+\.[\w.]+/g,
  },
  {
    category: 'idcard',
    label: '身份证',
    pattern: /\d{17}[\dXx]|\d{15}/g,
  },
  {
    category: 'address',
    label: '银行卡',
    pattern: /\d{16,19}/g,
  },
  {
    category: 'other',
    label: 'API Key',
    pattern: /sk-[A-Za-z0-9]{20,}/g,
  },
  {
    category: 'other',
    label: '长令牌',
    pattern: /[A-Za-z0-9_-]{40,}/g,
  },
]

// ---------------------------------------------------------------------------
// 阶段二：启发式（疑似，由用户裁决）
// ---------------------------------------------------------------------------

const HEURISTIC_RULES: Array<{
  category: PiiCategory
  label: string
  pattern: RegExp
  reason: string
}> = [
  {
    category: 'company',
    label: '公司名',
    pattern: /[\u4e00-\u9fa5A-Za-z0-9]{2,20}(?:有限公司|集团|科技|股份|有限合伙)/g,
    reason: '含企业后缀，疑似公司名',
  },
  {
    category: 'name',
    label: '人名',
    pattern: /(?:我叫|我是|姓名[：:]|联系人[：:]|先生|女士|老师[：:])\s*([\u4e00-\u9fa5]{2,4})/g,
    reason: '上下文触发词后紧跟中文名',
  },
]

// ---------------------------------------------------------------------------
// 哈希（用于 pii_map 去重，不存明文）
// ---------------------------------------------------------------------------

/** 计算字符串的 SHA-256 哈希，返回 hex */
export async function hashValue(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', encoded)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// ---------------------------------------------------------------------------
// 占位符编号
// ---------------------------------------------------------------------------

/** 类别对应的占位符标签 */
const CATEGORY_LABEL: Record<PiiCategory, string> = {
  name: '姓名',
  phone: '手机',
  email: '邮箱',
  idcard: '证件',
  address: '地址',
  company: '公司',
  other: '密钥',
}

/** 每次会话内的还原映射（内存持有，绝不落库） */
export type SessionMap = Map<string, string>

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

/**
 * 对文本做脱敏。
 *
 * @param text 原始文本
 * @param enabled 是否启用脱敏（默认开启，关闭需二次确认）
 * @param sessionMap 本次会话的还原映射（内存），会就地更新
 */
export async function redact(
  text: string,
  enabled: boolean,
  sessionMap: SessionMap,
): Promise<RedactionResult> {
  if (!enabled) {
    return { text, hits: [], suspected: [] }
  }

  const hits: PiiHit[] = []
  const suspected: PiiHit[] = []
  const counters = new Map<PiiCategory, number>()

  // 收集所有命中（含位置），避免替换时互相干扰
  interface Candidate {
    start: number
    end: number
    original: string
    category: PiiCategory
    stage: 'strong' | 'heuristic'
    reason: string
  }

  const candidates: Candidate[] = []

  for (const rule of STRONG_RULES) {
    const pattern = new RegExp(rule.pattern.source, 'g')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      candidates.push({
        start: match.index,
        end: match.index + match[0].length,
        original: match[0],
        category: rule.category,
        stage: 'strong',
        reason: `匹配${rule.label}格式`,
      })
    }
  }

  for (const rule of HEURISTIC_RULES) {
    const pattern = new RegExp(rule.pattern.source, 'g')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text)) !== null) {
      // 启发式规则里若带捕获组，取捕获组内容
      const captured = match[1] ?? match[0]
      const start = match.index + match[0].indexOf(captured)
      candidates.push({
        start,
        end: start + captured.length,
        original: captured,
        category: rule.category,
        stage: 'heuristic',
        reason: rule.reason,
      })
    }
  }

  // 按起始位置排序，重叠的取更长的那个
  candidates.sort((a, b) => a.start - b.start || b.end - a.end)

  const accepted: Candidate[] = []
  let cursor = 0
  for (const cand of candidates) {
    if (cand.start < cursor) continue // 与已接受的重叠，跳过
    accepted.push(cand)
    cursor = cand.end
  }

  // 生成占位符并替换
  let result = ''
  let lastIndex = 0

  for (const cand of accepted) {
    const nextIndex = (counters.get(cand.category) ?? 0) + 1
    counters.set(cand.category, nextIndex)

    const label = CATEGORY_LABEL[cand.category]
    const placeholder = `[${label}${nextIndex}]`

    result += text.slice(lastIndex, cand.start) + placeholder
    lastIndex = cand.end

    // 记录内存还原映射（仅本次会话）
    sessionMap.set(placeholder, cand.original)

    // 落库：只存哈希，不存明文
    const hash = await hashValue(cand.original)
    const existing = await db.piiMap.where('originalHash').equals(hash).first()
    if (!existing) {
      await db.piiMap.add(createPiiMap(placeholder, hash, cand.category))
    }

    const hit: PiiHit = {
      original: cand.original,
      placeholder,
      category: cand.category,
      stage: cand.stage,
      reason: cand.reason,
    }

    hits.push(hit)
    if (cand.stage === 'heuristic') {
      suspected.push(hit)
    }
  }

  result += text.slice(lastIndex)

  return { text: result, hits, suspected }
}

/**
 * BR-07.3 双向防漏：导出前再扫一遍输出，防止模型回填真实值。
 * 命中则把真实值换回占位符。
 */
export function restorePlaceholders(
  text: string,
  sessionMap: SessionMap,
): { text: string; restoredCount: number } {
  let result = text
  let restoredCount = 0

  for (const [placeholder, original] of sessionMap) {
    if (result.includes(original)) {
      result = result.split(original).join(placeholder)
      restoredCount += 1
    }
  }

  return { text: result, restoredCount }
}

/**
 * 扫描输出里是否残留敏感值（BR-07.3 第二道防线）。
 * 只报告，不修改。
 */
export function scanLeak(text: string, sessionMap: SessionMap): string[] {
  const leaked: string[] = []
  for (const original of sessionMap.values()) {
    if (text.includes(original)) {
      leaked.push(original)
    }
  }
  return leaked
}

/** 取本次会话的脱敏统计，供界面展示 */
export function summarizeHits(hits: PiiHit[]): string | null {
  if (hits.length === 0) return null
  const byCategory = new Map<string, number>()
  for (const hit of hits) {
    byCategory.set(hit.category, (byCategory.get(hit.category) ?? 0) + 1)
  }
  const parts = Array.from(byCategory.entries()).map(
    ([cat, count]) => `${CATEGORY_LABEL[cat as PiiCategory]} ${count} 处`,
  )
  return `已脱敏 ${hits.length} 处：${parts.join('、')}`
}
