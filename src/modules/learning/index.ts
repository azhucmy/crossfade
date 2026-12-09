/**
 * MOD-03 · 偏好学习域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-03 职责：会话文本抽取候选、过滤、去重、冲突检测、生成待审队列
 *   **不直接写库（须经用户确认动作）**
 * - BR-10 永不静默写入 / BR-11 模型输出不回写 / BR-12 来源可追溯
 * - 9.2 candidates 表
 */
import { fixed, zh } from '../../shared/i18n'

import { db } from '../../db/schema'
import { createCandidate, createPreference } from '../../db/factory'
import { callModel, type ProviderConfig } from '../provider'
import {
  extractJson,
  preferenceCandidateListSchema,
  safeParseWithFields,
} from '../../schemas'
import { getTemplate, renderTemplate } from '../../prompts'
import { normalizeKey } from '../role'
import type { Candidate, Preference } from '../../shared/types'

/** 抽取结果 */
export interface ExtractOutcome {
  ok: boolean
  /** 新生成的候选 */
  candidates: Candidate[]
  errorCode: string | null
  errorMessage: string | null
}

/**
 * 从对话中抽取候选偏好。
 *
 * 安全约束（BR-10）：只写 candidates 表，**绝不直接写 preferences**。
 * 用户确认后才由 acceptCandidate 写入。
 */
export async function extractCandidates(
  config: ProviderConfig | null,
  dialogue: string,
  roleId: string | null,
  existingPreferences: Preference[],
): Promise<ExtractOutcome> {
  const template = getTemplate('extract')

  const existingBlock =
    existingPreferences.length > 0
      ? existingPreferences.map((p) => `- ${p.content}`).join('\n')
      : zh('（暂无）')

  const systemPrompt = renderTemplate(template, {
    role_id: roleId ?? 'null',
    existing_preferences: existingBlock,
    dialogue,
  })

  const outcome = await callModel(config, {
    kind: 'extract',
    systemPrompt,
    userMessage: dialogue,
  })

  if (!outcome.ok) {
    return {
      ok: false,
      candidates: [],
      errorCode: outcome.code,
      errorMessage: outcome.message,
    }
  }

  const parsed = extractJson(outcome.rawText)
  if (parsed === null) {
    return {
      ok: false,
      candidates: [],
      errorCode: 'ERR-004',
      errorMessage: fixed('本次生成异常，已降级为基础结构'),
    }
  }

  const validated = safeParseWithFields(preferenceCandidateListSchema, parsed)
  if (!validated.ok) {
    return {
      ok: false,
      candidates: [],
      errorCode: 'ERR-004',
      errorMessage: fixed('本次生成异常，已降级为基础结构'),
    }
  }

  // ---- 过滤与去重 ----
  const existingKeys = new Set(existingPreferences.map((p) => normalizeKey(p.content)))
  const pending = await db.candidates.where('status').equals('pending').toArray()
  const pendingKeys = new Set(pending.map((c) => normalizeKey(c.content)))

  const accepted: Candidate[] = []

  for (const raw of validated.data) {
    const key = normalizeKey(raw.content)

    // 与已有偏好重复 → 跳过
    if (existingKeys.has(key)) continue
    // 与待审队列重复 → 跳过
    if (pendingKeys.has(key)) continue
    // 内容过短，不像一条偏好
    if (raw.content.trim().length < 4) continue

    const candidate = createCandidate({
      content: raw.content,
      evidenceQuote: raw.evidenceQuote,
      evidenceContext: raw.evidenceContext,
      occurrences: raw.occurrences,
      suggestedRoleId: raw.suggestedRoleId ?? roleId,
      suggestedScope: raw.suggestedScope,
      conflictWith: raw.conflictWith,
    })

    await db.candidates.add(candidate)
    accepted.push(candidate)
    pendingKeys.add(key)
  }

  return {
    ok: true,
    candidates: accepted,
    errorCode: null,
    errorMessage: null,
  }
}

/** 列出待审队列 */
export async function listPendingCandidates(): Promise<Candidate[]> {
  const rows = await db.candidates.where('status').equals('pending').toArray()
  return rows.sort((a, b) => b.occurrences - a.occurrences || b.createdAt - a.createdAt)
}

/**
 * 从总结产物直接写入候选队列。
 *
 * 与 extractCandidates 的区别：不调用模型，直接用原 AI 总结好的结果。
 * 因此不需要配置模型。
 *
 * 安全约束不变（BR-10）：只写 candidates 表，绝不直接写 preferences，
 * 必须由用户确认后才入库。
 *
 * @param items 解析出的偏好条目
 * @param roleId 归属角色 id，null 表示全局
 * @param existingPreferences 现有偏好，用于去重
 * @returns 实际新增的候选
 */
export async function importCandidates(
  items: Array<{ content: string; evidenceQuote: string; occurrences: number }>,
  roleId: string | null,
  existingPreferences: Preference[],
): Promise<Candidate[]> {
  const existingKeys = new Set(
    existingPreferences.map((p) => normalizeKey(p.content)),
  )
  const pending = await db.candidates.where('status').equals('pending').toArray()
  const pendingKeys = new Set(pending.map((c) => normalizeKey(c.content)))

  const added: Candidate[] = []

  for (const item of items) {
    const key = normalizeKey(item.content)

    // 与已有偏好或待审队列重复 → 跳过
    if (existingKeys.has(key) || pendingKeys.has(key)) continue
    if (item.content.trim().length < 4) continue

    const candidate = createCandidate({
      content: item.content,
      evidenceQuote: item.evidenceQuote,
      evidenceContext: '',
      occurrences: item.occurrences,
      suggestedRoleId: roleId,
      suggestedScope: roleId ? 'role' : 'global',
      conflictWith: [],
    })

    await db.candidates.add(candidate)
    added.push(candidate)
    pendingKeys.add(key)
  }

  return added
}

/**
 * 采纳一条候选 → 写入 preferences（用户确认动作，BR-10）。
 *
 * @param overrideScope 用户可改作用域
 * @param overrideRoleId 用户可改归属角色
 */
export async function acceptCandidate(
  id: string,
  overrideScope?: 'global' | 'role',
  overrideRoleId?: string | null,
): Promise<Preference | null> {
  const candidate = await db.candidates.get(id)
  if (!candidate || candidate.status !== 'pending') return null

  const scope = overrideScope ?? candidate.suggestedScope
  const roleId = scope === 'global' ? null : (overrideRoleId ?? candidate.suggestedRoleId)

  const pref = createPreference({
    content: candidate.content,
    scope,
    roleId,
    source: 'learned',
    evidenceQuote: candidate.evidenceQuote, // BR-12 来源可追溯
    strength: 0.6,
    status: 'active',
  })

  await db.preferences.add(pref)

  await db.candidates.update(id, {
    status: 'accepted',
    resolvedAt: Date.now(),
  })

  await db.auditLogs.add({
    id: crypto.randomUUID(),
    targetType: 'preference',
    targetId: pref.id,
    action: 'confirm',
    before: { candidateId: id },
    after: pref,
    source: 'user',
    createdAt: Date.now(),
  })

  return pref
}

/** 忽略一条候选 */
export async function ignoreCandidate(id: string): Promise<void> {
  await db.candidates.update(id, {
    status: 'ignored',
    resolvedAt: Date.now(),
  })
}

/** 清空已处理的候选记录 */
export async function clearResolvedCandidates(): Promise<void> {
  const all = await db.candidates.toArray()
  const resolved = all.filter((c) => c.status !== 'pending')
  await Promise.all(resolved.map((c) => db.candidates.delete(c.id)))
}
