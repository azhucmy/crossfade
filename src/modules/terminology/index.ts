/**
 * MOD-07 · 术语域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-07 职责：术语表 CRUD、术语注入、译后一致性校验与高亮
 *   **不做通用翻译**
 * - 11.6 BR-08 术语一致性
 * - 9.1 全局术语暂不支持（OQ-06），roleId 必填
 */

import { db } from '../../db/schema'
import { createTerminology, type TerminologyInput } from '../../db/factory'
import type { Terminology } from '../../shared/types'

/** 列出某角色的术语 */
export async function listTerms(roleId: string): Promise<Terminology[]> {
  const rows = await db.terminologies.where('roleId').equals(roleId).toArray()
  return rows.sort((a, b) => a.zh.localeCompare(b.zh, 'zh-CN'))
}

/** 新增术语 */
export async function addTerm(input: TerminologyInput): Promise<Terminology> {
  const term = createTerminology(input)
  await db.terminologies.add(term)
  return term
}

/** 更新术语 */
export async function updateTerm(
  id: string,
  patch: Partial<Pick<Terminology, 'zh' | 'en' | 'note'>>,
): Promise<void> {
  await db.terminologies.update(id, patch)
}

/** 删除术语 */
export async function deleteTerm(id: string): Promise<void> {
  await db.terminologies.delete(id)
}

/**
 * BR-08.1 术语注入：语言为 en 或 both 时，
 * 把角色术语表以「中文 → 固定译法」的形式写进系统提示词的【术语锁定】段。
 */
export function renderTerminologyBlock(
  terms: Terminology[],
  language: 'zh' | 'en' | 'both',
): string {
  if (language === 'zh' || terms.length === 0) return ''

  const lines = terms.map((t) => {
    const note = t.note ? `（${t.note}）` : ''
    return `- ${t.zh} → ${t.en}${note}`
  })

  return `【术语锁定】\n以下术语必须使用固定译法，不得自行更换：\n${lines.join('\n')}`
}

/** 一处不一致 */
export interface TermInconsistency {
  term: Terminology
  /** 输出中该中文词出现的位置 */
  positions: number[]
  /** 术语表要求的译法 */
  expected: string
}

/** 一致性校验结果 */
export interface ConsistencyResult {
  /** 一致条数 / 术语表总条数（BR-08.5） */
  rate: number
  total: number
  consistent: number
  inconsistencies: TermInconsistency[]
}

/**
 * BR-08.3 译后一致性校验。
 *
 * 遍历术语表，对输出文本做大小写不敏感匹配：
 * 若输出中该中文词对应的英文形态 ≠ 术语表 en 值 → 标记不一致位置。
 *
 * 判定逻辑：中文词出现在输出里，但它的固定译法没出现 → 视为不一致。
 */
export function checkConsistency(
  outputText: string,
  terms: Terminology[],
): ConsistencyResult {
  if (terms.length === 0) {
    return { rate: 1, total: 0, consistent: 0, inconsistencies: [] }
  }

  const lower = outputText.toLowerCase()
  const inconsistencies: TermInconsistency[] = []
  let consistent = 0

  for (const term of terms) {
    const zh = term.zh.toLowerCase()
    const en = term.en.toLowerCase()

    const zhPositions: number[] = []
    let index = lower.indexOf(zh)
    while (index !== -1) {
      zhPositions.push(index)
      index = lower.indexOf(zh, index + 1)
    }

    // 输出里没出现这个中文词 → 无需校验，算一致
    if (zhPositions.length === 0) {
      consistent += 1
      continue
    }

    // 出现了中文词，检查固定译法是否也在
    if (lower.includes(en)) {
      consistent += 1
    } else {
      inconsistencies.push({
        term,
        positions: zhPositions,
        expected: term.en,
      })
    }
  }

  return {
    rate: consistent / terms.length,
    total: terms.length,
    consistent,
    inconsistencies,
  }
}

/**
 * BR-08.4 一键采用术语表译法。
 * 把输出里的中文术语替换成固定译法。
 */
export function applyTerminology(
  outputText: string,
  terms: Terminology[],
): { text: string; replacedCount: number } {
  let result = outputText
  let replacedCount = 0

  // 按中文长度降序，避免短词先替换破坏长词
  const sorted = [...terms].sort((a, b) => b.zh.length - a.zh.length)

  for (const term of sorted) {
    if (result.includes(term.zh)) {
      const parts = result.split(term.zh)
      replacedCount += parts.length - 1
      result = parts.join(term.en)
    }
  }

  return { text: result, replacedCount }
}
