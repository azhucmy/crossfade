/**
 * Zod schemas · 与文档 10.2 一一对应
 *
 * 依据：《叠影-开发交接文档-v3.0》10.2 输出 JSON Schema
 * - 6.1：所有 LLM 输出必须经 Zod schema 校验后才进入 UI（BR-04）
 * - T-06：契约测试覆盖合法 / 缺字段 / 类型错 / 多余字段四种情况
 */

import { z } from 'zod'

// ---------------------------------------------------------------------------
// 增强结果 EnhanceResult
// ---------------------------------------------------------------------------

export const roleSettingSchema = z.object({
  roleName: z.string().min(1, 'roleName 不能为空'),
  positioning: z.string().min(1, 'positioning 不能为空'),
  tone: z.string().nullable(),
})

export const constraintSchema = z.object({
  content: z.string().min(1),
  source: z.enum(['manual', 'learned']),
  preferenceId: z.string().nullable(),
  evidence: z.string().nullable(),
})

export const enhanceResultSchema = z.object({
  roleSetting: roleSettingSchema,
  /** 必填，任务描述 */
  taskDescription: z.string().min(1, 'taskDescription 不能为空'),
  /** 约束与偏好 */
  constraints: z.array(constraintSchema),
  /** 输出格式要求，无则「无额外要求」 */
  outputFormat: z.string().min(1),
  /** 预期产出，必填 */
  expectedDeliverable: z.string().min(1, 'expectedDeliverable 不能为空'),
  /** 0–1 */
  confidence: z.number().min(0).max(1),
})

export type EnhanceResult = z.infer<typeof enhanceResultSchema>

// ---------------------------------------------------------------------------
// 交接单 HandoffDoc
// ---------------------------------------------------------------------------

export const handoffRoleSettingSchema = z.object({
  roleName: z.string().min(1),
  positioning: z.string().min(1),
  tone: z.string().nullable(),
  /** 关键偏好摘要，最多 5 条 */
  keyPreferences: z.array(z.string()).max(5),
})

export const decisionSchema = z.object({
  decision: z.string().min(1),
  reason: z.string().min(1),
})

export const todoSchema = z.object({
  task: z.string().min(1),
  order: z.number().int(),
})

export const terminologyNoteSchema = z.object({
  zh: z.string().min(1),
  en: z.string().min(1),
})

export const handoffDocSchema = z.object({
  roleSetting: handoffRoleSettingSchema,
  /** 背景与目标，必填 */
  background: z.string().min(1, 'background 不能为空'),
  /** 已完成事项 */
  completed: z.array(z.string()),
  /** 关键决策与理由 */
  decisions: z.array(decisionSchema),
  /** 已排除方案，可为空数组 */
  rejectedApproaches: z.array(z.string()),
  /** 待办与下一步 */
  todos: z.array(todoSchema),
  /** 术语附注 */
  terminologyNote: z.array(terminologyNoteSchema),
  confidence: z.number().min(0).max(1),
})

export type HandoffDoc = z.infer<typeof handoffDocSchema>

// ---------------------------------------------------------------------------
// 偏好候选 PreferenceCandidate[]
// ---------------------------------------------------------------------------

export const preferenceCandidateSchema = z.object({
  content: z.string().min(1),
  evidenceQuote: z.string().min(1),
  evidenceContext: z.string(),
  occurrences: z.number().int().min(1),
  suggestedRoleId: z.string().nullable(),
  suggestedScope: z.enum(['global', 'role']),
  conflictWith: z.array(z.string()),
})

export const preferenceCandidateListSchema = z
  .array(preferenceCandidateSchema)
  .max(10, '最多输出 10 条候选')

export type PreferenceCandidate = z.infer<typeof preferenceCandidateSchema>

// ---------------------------------------------------------------------------
// 推荐角色 RoleSuggestion
// ---------------------------------------------------------------------------

export const roleSuggestionSchema = z.object({
  roleId: z.string().min(1),
  confidence: z.number().min(0).max(1),
  /** 一句话理由，≤ 30 字 */
  reason: z.string().min(1).max(30),
})

export const roleSuggestionListSchema = z.array(roleSuggestionSchema)

export type RoleSuggestion = z.infer<typeof roleSuggestionSchema>

// ---------------------------------------------------------------------------
// 角色蒸馏结果（改进需求 1.0 · 需求 3）
// ---------------------------------------------------------------------------

export const distillResultSchema = z.object({
  /** 蒸馏得到的详细角色描述与理解 */
  distilled: z.string().min(1, 'distilled 不能为空'),
})

export type DistillResult = z.infer<typeof distillResultSchema>

// ---------------------------------------------------------------------------
// 从对话提取的角色信息（改进需求 1.0 · 需求 4）
// ---------------------------------------------------------------------------

export const extractedRoleSchema = z.object({
  name: z.string().nullable(),
  positioning: z.string().nullable(),
  description: z.string().nullable(),
  deliverableFormat: z.string().nullable(),
})

export type ExtractedRole = z.infer<typeof extractedRoleSchema>

// ---------------------------------------------------------------------------
// 校验辅助
// ---------------------------------------------------------------------------

/** 校验结果（成功 / 失败 + 失败字段列表） */
export type ParseOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; failedFields: string[]; message: string }

/**
 * 安全解析，记录失败字段供重试与诊断（文档 T-06 要求）。
 */
export function safeParseWithFields<T>(
  schema: z.ZodType<T>,
  raw: unknown,
): ParseOutcome<T> {
  const result = schema.safeParse(raw)

  if (result.success) {
    return { ok: true, data: result.data }
  }

  const failedFields = result.error.issues.map((issue) =>
    issue.path.length > 0 ? issue.path.join('.') : '(根对象)',
  )

  return {
    ok: false,
    failedFields,
    message: result.error.issues
      .map((i) => `${i.path.join('.') || '(根对象)'}: ${i.message}`)
      .join('; '),
  }
}

/**
 * 从模型返回的文本里提取 JSON。
 *
 * 模型偶尔会在 JSON 外面裹一层 ```json 代码块或前后废话，
 * 这里做一次宽松提取，再交给 schema 严格校验。
 */
export function extractJson(rawText: string): unknown | null {
  const trimmed = rawText.trim()

  // 1. 直接尝试解析
  try {
    return JSON.parse(trimmed)
  } catch {
    // 继续尝试
  }

  // 2. 剥离 ```json ... ``` 代码块
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim())
    } catch {
      // 继续尝试
    }
  }

  // 3. 取第一个 { 或 [ 到最后一个 } 或 ]
  const firstBrace = trimmed.search(/[{[]/)
  const lastBrace = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'))
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1))
    } catch {
      return null
    }
  }

  return null
}
