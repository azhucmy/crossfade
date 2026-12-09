/**
 * MOD-05 · 生成域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-05 职责：提示词模板渲染、调用模型、Zod 校验、置信度计算、失败降级
 *   **不写偏好库**
 * - 11.3 BR-05 置信度与草稿降级
 * - 11.4 BR-04 结构化校验与降级
 * - T-08 验收：生成记录落库，schemaRetries / degraded 正确
 */

import { db } from '../../db/schema'
import { createGeneration } from '../../db/factory'
import {
  enhanceResultSchema,
  extractJson,
  handoffDocSchema,
  safeParseWithFields,
  type EnhanceResult,
  type HandoffDoc,
} from '../../schemas'
import {
  getTemplate,
  getPromptVersion,
  renderTemplate,
  RULE_VERSION,
} from '../../prompts'
import { callModel, type LengthTier, type ProviderConfig } from '../provider'
import type { EffectivePreference } from '../role'
import type { OverrideHit } from '../retrieval'
import { renderPreferencesBlock } from '../retrieval'
import type { Role } from '../../shared/types'
import { translate, zh, type Locale } from '../../shared/i18n'

/** schema 校验失败重试上限（文档 10.1 / BR-04） */
const SCHEMA_RETRIES = 2

// ---------------------------------------------------------------------------
// 置信度（BR-05）
// ---------------------------------------------------------------------------

/** 置信度三因子 */
export interface ConfidenceFactors {
  /** 五段结构是否齐全、必填字段是否非空 */
  schemaCompleteness: number
  /** 注入的 N 条偏好中，有多少条在输出中可被识别为已覆盖 */
  preferenceCoverage: number
  /** 术语表词汇的译法一致比例 */
  terminologyConsistency: number
}

/**
 * BR-05 置信度公式：
 * confidence = 0.4 × schemaCompleteness
 *            + 0.35 × preferenceCoverage
 *            + 0.25 × terminologyConsistency
 */
export function computeConfidence(factors: ConfidenceFactors): number {
  const value =
    0.4 * factors.schemaCompleteness +
    0.35 * factors.preferenceCoverage +
    0.25 * factors.terminologyConsistency
  return Math.min(Math.max(value, 0), 1)
}

/** 置信度等级 */
export type ConfidenceLevel = 'normal' | 'warn' | 'draft'

/**
 * 文档 11.3 阈值：
 * - ≥ 0.75 → 正常展示
 * - 0.5 ≤ conf < 0.75 → 展示结果 + 提示（ERR-013）
 * - < 0.5 → 草稿模式
 */
export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (confidence >= 0.75) return 'normal'
  if (confidence >= 0.5) return 'warn'
  return 'draft'
}

/** 五段结构完整度：五段齐全且必填非空得 1 分 */
function schemaCompleteness(result: EnhanceResult): number {
  let score = 0
  const checks = [
    Boolean(result.roleSetting?.roleName),
    Boolean(result.roleSetting?.positioning),
    Boolean(result.taskDescription),
    result.constraints !== undefined,
    Boolean(result.outputFormat),
    Boolean(result.expectedDeliverable),
  ]
  for (const ok of checks) {
    if (ok) score += 1
  }
  return score / checks.length
}

/**
 * 偏好覆盖度：注入的偏好中，有多少条能在输出里被识别为已覆盖。
 * 用「关键词重合」近似判定，避免再次调用模型。
 */
function preferenceCoverage(
  injected: EffectivePreference[],
  result: EnhanceResult,
): number {
  if (injected.length === 0) return 1

  const outputText = [
    result.taskDescription,
    result.outputFormat,
    result.expectedDeliverable,
    ...result.constraints.map((c) => c.content),
  ]
    .join(' ')
    .toLowerCase()

  let covered = 0
  for (const item of injected) {
    // 取偏好里长度 ≥2 的词片段做重合判定
    const keywords = item.preference.content
      .toLowerCase()
      .split(/[\s,，。、；;！!？?]/)
      .filter((w) => w.length >= 2)

    if (keywords.length === 0) {
      covered += 1
      continue
    }

    const hit = keywords.some((kw) => outputText.includes(kw))
    if (hit) covered += 1
  }

  return covered / injected.length
}

/** 术语一致度：无术语表时视为 1 */
function terminologyConsistency(
  terms: Array<{ zh: string; en: string }>,
  outputText: string,
): number {
  if (terms.length === 0) return 1

  const lower = outputText.toLowerCase()
  let consistent = 0

  for (const term of terms) {
    // 输出里出现了中文术语，却没有按术语表的英文译法出现
    const hasZh = lower.includes(term.zh.toLowerCase())
    const hasEn = lower.includes(term.en.toLowerCase())

    if (!hasZh || hasEn) {
      consistent += 1
    }
  }

  return consistent / terms.length
}

// ---------------------------------------------------------------------------
// 降级（BR-04）
// ---------------------------------------------------------------------------

/**
 * BR-04 降级：用规则模板拼装五段基础结构。
 * 不依赖模型输出。
 */
export function buildDegradedEnhance(
  role: Role | null,
  userRequest: string,
  injected: EffectivePreference[],
  /** 界面语言：决定降级结果里的兜底文案 */
  locale: Locale = 'zh-CN',
): EnhanceResult {
  const t = (key: string) => translate(locale, key)
  return {
    roleSetting: {
      roleName: role?.name ?? t('通用模式'),
      positioning: role?.positioning ?? t('未选择角色，按通用方式处理'),
      tone: role?.tone ?? null,
    },
    taskDescription: userRequest,
    constraints: injected.map((item) => ({
      content: item.preference.content,
      source: item.preference.source,
      preferenceId: item.preference.id,
      evidence: item.preference.evidenceQuote,
    })),
    outputFormat: t('无额外要求'),
    expectedDeliverable: t('（降级模式，未生成）'),
    confidence: 0,
  }
}

// ---------------------------------------------------------------------------
// 增强主流程
// ---------------------------------------------------------------------------

/** 增强请求 */
export interface EnhanceInput {
  config: ProviderConfig | null
  role: Role | null
  userRequest: string
  /** 脱敏后的需求文本（送模型用） */
  redactedRequest: string
  injected: EffectivePreference[]
  overridden: OverrideHit[]
  language: 'zh' | 'en' | 'both'
  lengthTier: LengthTier
  terms: Array<{ zh: string; en: string }>
  /** BR-08.1 术语锁定段（语言为 en 或 both 时非空） */
  terminologyBlock?: string
  /** 界面语言：决定降级与错误文案的措辞 */
  locale?: Locale
}

/** 增强结果 */
export interface EnhanceOutput {
  ok: boolean
  /** 成功时的结构化结果 */
  result: EnhanceResult | null
  /** 错误码（失败时） */
  errorCode: string | null
  /** 面向用户的提示语 */
  errorMessage: string | null
  /** 置信度 */
  confidence: number
  confidenceLevel: ConfidenceLevel
  /** 是否走了降级路径 */
  degraded: boolean
  /** schema 重试次数 */
  schemaRetries: number
  /** 耗时 */
  durationMs: number
  /** 生成记录 id */
  generationId: string | null
  /** 失败字段（诊断用） */
  failedFields: string[]
  /** 实际注入的偏好 id */
  injectedIds: string[]
}

/**
 * 增强主流程：模板渲染 → 调用 → Zod 校验 → 置信度 → 降级 → 落库。
 */
export async function runEnhance(input: EnhanceInput): Promise<EnhanceOutput> {
  const locale = input.locale ?? 'zh-CN'
  const template = getTemplate('enhance')
  const promptVersion = getPromptVersion('enhance')

  const systemPromptBase = renderTemplate(template, {
    preferences_block: renderPreferencesBlock(input.injected, input.overridden, locale),
    language: input.language,
    length_tier: input.lengthTier,
    user_request: input.redactedRequest,
  })

  // BR-08.1：术语锁定段附加在系统提示词末尾
  let systemPrompt = input.terminologyBlock
    ? `${systemPromptBase}\n\n${input.terminologyBlock}`
    : systemPromptBase

  // 改进需求 1.0 · 需求 3：
  // 每次使用该角色做提示词增强时，都把蒸馏得到的角色描述作为补充注入。
  // 蒸馏文本由用户在角色页触发生成并保存，这里只读取使用。
  if (input.role?.distilled?.trim()) {
    systemPrompt = `${systemPrompt}\n\n${zh(
      '【角色深度理解】（由角色档案蒸馏得到，请据此把握该角色的特征与要求）',
    )}\n${input.role.distilled.trim()}`
  }

  let schemaRetries = 0
  let degraded = false
  let failedFields: string[] = []
  let lastErrorCode: string | null = null
  let lastErrorMessage: string | null = null
  let totalDuration = 0

  // ---- 调用 + schema 校验，最多重试 SCHEMA_RETRIES 次 ----
  for (let attempt = 0; attempt <= SCHEMA_RETRIES; attempt++) {
    const outcome = await callModel(input.config, {
      kind: 'enhance',
      systemPrompt,
      userMessage: input.redactedRequest,
      lengthTier: input.lengthTier,
    })

    if (!outcome.ok) {
      // 网络/超时类错误：直接返回，不走 schema 重试
      return {
        ok: false,
        result: null,
        errorCode: outcome.code,
        errorMessage: outcome.message,
        confidence: 0,
        confidenceLevel: 'draft',
        degraded: false,
        schemaRetries,
        durationMs: totalDuration,
        generationId: null,
        failedFields: [],
        injectedIds: input.injected.map((i) => i.preference.id),
      }
    }

    totalDuration += outcome.durationMs

    const parsed = extractJson(outcome.rawText)
    if (parsed === null) {
      schemaRetries += 1
      lastErrorCode = 'ERR-004'
      lastErrorMessage = translate(locale, '本次生成异常，已降级为基础结构')
      failedFields = [translate(locale, '（无法解析为 JSON）')]
      continue
    }

    const validated = safeParseWithFields(enhanceResultSchema, parsed)
    if (validated.ok) {
      // ---- 校验通过：计算置信度 ----
      const result = validated.data
      const outputText = [
        result.taskDescription,
        result.outputFormat,
        result.expectedDeliverable,
        ...result.constraints.map((c) => c.content),
      ].join(' ')

      const factors: ConfidenceFactors = {
        schemaCompleteness: schemaCompleteness(result),
        preferenceCoverage: preferenceCoverage(input.injected, result),
        terminologyConsistency: terminologyConsistency(
          input.terms,
          outputText,
        ),
      }

      const confidence = computeConfidence(factors)

      // 落库生成记录
      const gen = createGeneration({
        type: 'enhance',
        roleId: input.role?.id ?? '',
        modelId: outcome.modelId,
        modelName: input.config?.modelName ?? outcome.modelId,
        promptVersion,
        ruleVersion: RULE_VERSION,
        durationMs: totalDuration,
        confidence,
        preferenceIds: input.injected.map((i) => i.preference.id),
        degraded: false,
        schemaRetries,
        edited: false,
      })
      await db.generations.add(gen)

      return {
        ok: true,
        result,
        errorCode: null,
        errorMessage: null,
        confidence,
        confidenceLevel: confidenceLevel(confidence),
        degraded: false,
        schemaRetries,
        durationMs: totalDuration,
        generationId: gen.id,
        failedFields: [],
        injectedIds: gen.preferenceIds,
      }
    }

    // schema 不合规：记录失败字段，重试
    schemaRetries += 1
    failedFields = validated.failedFields
    lastErrorCode = 'ERR-004'
    lastErrorMessage = translate(locale, '本次生成异常，已降级为基础结构')
  }

  // ---- 重试耗尽：走降级路径（BR-04）----
  degraded = true
  const result = buildDegradedEnhance(
    input.role,
    input.userRequest,
    input.injected,
    locale,
  )

  const gen = createGeneration({
    type: 'enhance',
    roleId: input.role?.id ?? '',
    modelId: input.config?.modelId ?? 'unknown',
    modelName: input.config?.modelName ?? 'unknown',
    promptVersion,
    ruleVersion: RULE_VERSION,
    durationMs: totalDuration,
    confidence: 0,
    preferenceIds: input.injected.map((i) => i.preference.id),
    degraded: true,
    schemaRetries,
    edited: false,
  })
  await db.generations.add(gen)

  return {
    ok: true,
    result,
    errorCode: lastErrorCode,
    errorMessage: lastErrorMessage,
    confidence: 0,
    confidenceLevel: 'draft',
    degraded,
    schemaRetries,
    durationMs: totalDuration,
    generationId: gen.id,
    failedFields,
    injectedIds: gen.preferenceIds,
  }
}

// ---------------------------------------------------------------------------
// 交接单生成
// ---------------------------------------------------------------------------

/** 交接单请求 */
export interface HandoffInput {
  config: ProviderConfig | null
  role: Role | null
  /** 脱敏后的对话文本 */
  redactedDialogue: string
  /** 原始对话字数（用于压缩提示） */
  sourceLength: number
  language: 'zh' | 'en' | 'both'
  lengthTier: LengthTier
  keyPreferences: string[]
  terms: Array<{ zh: string; en: string }>
  /** 界面语言：决定降级与错误文案的措辞 */
  locale?: Locale
}

/** 交接单输出 */
export interface HandoffOutput {
  ok: boolean
  result: HandoffDoc | null
  errorCode: string | null
  errorMessage: string | null
  confidence: number
  degraded: boolean
  schemaRetries: number
  durationMs: number
  generationId: string | null
}

/** 把角色信息渲染成模板里的【当前角色】段落 */
export function renderRoleBlock(role: Role | null, keyPreferences: string[]): string {
  if (!role) {
    return zh('（未选择角色，按通用方式处理）')
  }

  const lines: string[] = [
    zh(`角色名：${role.name}`),
    zh(`定位：${role.positioning}`),
  ]
  if (role.tone) lines.push(zh(`语气：${role.tone}`))
  if (role.knowledgeScope?.length) {
    lines.push(zh(`知识范围：${role.knowledgeScope.join('、')}`))
  }
  if (role.deliverableFormat) {
    lines.push(zh(`交付物格式：${role.deliverableFormat}`))
  }
  if (keyPreferences.length > 0) {
    lines.push(zh(`关键偏好：${keyPreferences.join('；')}`))
  }

  return lines.join('\n')
}

/** 交接单降级结果 */
function buildDegradedHandoff(
  role: Role | null,
  keyPreferences: string[],
  /** 界面语言：决定降级结果里的兜底文案 */
  locale: Locale = 'zh-CN',
): HandoffDoc {
  const t = (key: string) => translate(locale, key)
  return {
    roleSetting: {
      roleName: role?.name ?? t('通用模式'),
      positioning: role?.positioning ?? t('未选择角色'),
      tone: role?.tone ?? null,
      keyPreferences: keyPreferences.slice(0, 5),
    },
    background: t('（降级模式，未能整理对话背景，请手动补充）'),
    completed: [],
    decisions: [],
    rejectedApproaches: [],
    todos: [],
    terminologyNote: [],
    confidence: 0,
  }
}

export async function runHandoff(input: HandoffInput): Promise<HandoffOutput> {
  const locale = input.locale ?? 'zh-CN'
  const template = getTemplate('handoff')
  const promptVersion = getPromptVersion('handoff')

  const systemPrompt = renderTemplate(template, {
    role_block: renderRoleBlock(input.role, input.keyPreferences),
    dialogue: input.redactedDialogue,
  })

  let schemaRetries = 0
  let totalDuration = 0
  let lastErrorCode: string | null = null
  let lastErrorMessage: string | null = null

  for (let attempt = 0; attempt <= SCHEMA_RETRIES; attempt++) {
    const outcome = await callModel(input.config, {
      kind: 'handoff',
      systemPrompt,
      userMessage: input.redactedDialogue,
      lengthTier: input.lengthTier,
    })

    if (!outcome.ok) {
      return {
        ok: false,
        result: null,
        errorCode: outcome.code,
        errorMessage: outcome.message,
        confidence: 0,
        degraded: false,
        schemaRetries,
        durationMs: totalDuration,
        generationId: null,
      }
    }

    totalDuration += outcome.durationMs

    const parsed = extractJson(outcome.rawText)
    if (parsed === null) {
      schemaRetries += 1
      lastErrorCode = 'ERR-004'
      lastErrorMessage = translate(locale, '本次生成异常，已降级为基础结构')
      continue
    }

    const validated = safeParseWithFields(handoffDocSchema, parsed)
    if (validated.ok) {
      const result = validated.data
      const gen = createGeneration({
        type: 'handoff',
        roleId: input.role?.id ?? '',
        modelId: outcome.modelId,
        modelName: input.config?.modelName ?? outcome.modelId,
        promptVersion,
        ruleVersion: RULE_VERSION,
        durationMs: totalDuration,
        confidence: result.confidence,
        preferenceIds: [],
        degraded: false,
        schemaRetries,
      })
      await db.generations.add(gen)

      return {
        ok: true,
        result,
        errorCode: null,
        errorMessage: null,
        confidence: result.confidence,
        degraded: false,
        schemaRetries,
        durationMs: totalDuration,
        generationId: gen.id,
      }
    }

    schemaRetries += 1
    lastErrorCode = 'ERR-004'
    lastErrorMessage = translate(locale, '本次生成异常，已降级为基础结构')
  }

  // 降级
  const result = buildDegradedHandoff(input.role, input.keyPreferences, locale)

  const gen = createGeneration({
    type: 'handoff',
    roleId: input.role?.id ?? '',
    modelId: input.config?.modelId ?? 'unknown',
    modelName: input.config?.modelName ?? 'unknown',
    promptVersion,
    ruleVersion: RULE_VERSION,
    durationMs: totalDuration,
    confidence: 0,
    preferenceIds: [],
    degraded: true,
    schemaRetries,
  })
  await db.generations.add(gen)

  return {
    ok: true,
    result,
    errorCode: lastErrorCode,
    errorMessage: lastErrorMessage,
    confidence: 0,
    degraded: true,
    schemaRetries,
    durationMs: totalDuration,
    generationId: gen.id,
  }
}

// ---------------------------------------------------------------------------
// 生成记录标记
// ---------------------------------------------------------------------------

/** 标记某次生成结果在复制前被编辑过 */
export async function markGenerationEdited(id: string): Promise<void> {
  await db.generations.update(id, { edited: true })
}
