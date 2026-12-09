/**
 * 叠影 Crossfade · 记录工厂
 *
 * 依据：《叠影-开发交接文档-v3.0》9.2 字段定义中的「默认值」列。
 *
 * 作用：创建记录时自动补齐 id、时间戳和默认值，
 * 避免各处手写时漏字段或默认值不一致。
 *
 * 用法：
 *   const role = createRole({ name: '家教老师', positioning: '我是一名家教' })
 *   await db.roles.add(role)
 */

import { createId, now } from '../shared/utils'
import { fixed } from '../shared/i18n'
import type {
  AuditAction,
  AuditTargetType,
  Candidate,
  Generation,
  Handoff,
  PiiCategory,
  Preference,
  PreferenceScope,
  PreferenceSource,
  PreferenceStatus,
  Role,
  Terminology,
} from '../shared/types'

// ---------------------------------------------------------------------------
// 长度上限（文档 9.2 的「约束」列）
// ---------------------------------------------------------------------------

/** 角色名上限 */
export const ROLE_NAME_MAX = 24
/** 偏好正文上限 */
export const PREFERENCE_CONTENT_MAX = 120
/** 偏好强度默认值 */
export const PREFERENCE_STRENGTH_DEFAULT = 0.6
/** 偏好强度下限（低于此值提示归档） */
export const PREFERENCE_STRENGTH_MIN = 0.3
/** 偏好强度上限 */
export const PREFERENCE_STRENGTH_MAX = 1

// ---------------------------------------------------------------------------
// roles
// ---------------------------------------------------------------------------

/**
 * 创建角色所需的字段（其余由工厂补齐）。
 *
 * 改进需求 1.0 · 需求 3：name / positioning / deliverableFormat / description
 * 均可选择性填写（用户可以只填其中几项），因此这里全部用可选。
 */
export interface RoleInput {
  name?: string
  positioning?: string
  description?: string
  deliverableFormat?: string
  /** 历史字段，新建表单不再采集，保留以兼容旧调用方 */
  tone?: string
  /** 历史字段，新建表单不再采集，保留以兼容旧调用方 */
  knowledgeScope?: string[]
  isHidden?: boolean
}

/**
 * 创建一个角色记录。
 *
 * 本项目不做任何内置角色模板，isBuiltin 恒为 false。
 * 所有文本字段允许为空（需求 3：用户可以有选择地填写）。
 */
export function createRole(input: RoleInput): Role {
  const ts = now()
  return {
    id: createId(),
    name: (input.name ?? '').trim().slice(0, ROLE_NAME_MAX),
    positioning: (input.positioning ?? '').trim(),
    tone: input.tone,
    knowledgeScope: input.knowledgeScope,
    deliverableFormat: input.deliverableFormat?.trim() || undefined,
    description: input.description?.trim() || undefined,
    isBuiltin: false,
    isHidden: input.isHidden ?? false,
    createdAt: ts,
    updatedAt: ts,
  }
}

// ---------------------------------------------------------------------------
// preferences
// ---------------------------------------------------------------------------

/** 创建偏好所需的字段 */
export interface PreferenceInput {
  content: string
  scope: PreferenceScope
  /** scope='global' 时必须为 null */
  roleId?: string | null
  source?: PreferenceSource
  /** source='learned' 时必填（BR-12 来源可追溯） */
  evidenceQuote?: string | null
  strength?: number
  status?: PreferenceStatus
  versionOf?: string | null
}

/**
 * 创建一个偏好记录。
 *
 * 文档 9.2 约束：
 * - content ≤ 120 字
 * - scope='global' 时 roleId 为 null
 * - source='learned' 时 evidenceQuote 必填
 * - strength 默认 0.6，范围 0–1
 * - status 默认 active
 */
export function createPreference(input: PreferenceInput): Preference {
  const ts = now()

  const source = input.source ?? 'manual'

  // scope 与 roleId 必须一致：全局偏好不归属任何角色
  const roleId = input.scope === 'global' ? null : (input.roleId ?? null)

  // 学习来源必须带证据原文，否则无法追溯（BR-12）
  if (source === 'learned' && !input.evidenceQuote) {
    throw new Error(fixed('source=learned 时 evidenceQuote 必填（BR-12）'))
  }

  const rawStrength = input.strength ?? PREFERENCE_STRENGTH_DEFAULT
  const strength = Math.min(Math.max(rawStrength, 0), PREFERENCE_STRENGTH_MAX)

  return {
    id: createId(),
    content: input.content.trim().slice(0, PREFERENCE_CONTENT_MAX),
    scope: input.scope,
    roleId,
    source,
    evidenceQuote: input.evidenceQuote ?? null,
    strength,
    hitCount: 0,
    status: input.status ?? 'active',
    versionOf: input.versionOf ?? null,
    createdAt: ts,
    updatedAt: ts,
  }
}

// ---------------------------------------------------------------------------
// terminologies
// ---------------------------------------------------------------------------

/** 创建术语所需的字段 */
export type TerminologyInput = Pick<Terminology, 'roleId' | 'zh' | 'en'> &
  Partial<Pick<Terminology, 'note'>>

/** 创建一个术语记录。文档 9.1：全局术语暂不支持，故 roleId 必填。 */
export function createTerminology(input: TerminologyInput): Terminology {
  return {
    id: createId(),
    roleId: input.roleId,
    zh: input.zh.trim(),
    en: input.en.trim(),
    note: input.note ?? null,
    createdAt: now(),
  }
}

// ---------------------------------------------------------------------------
// handoffs
// ---------------------------------------------------------------------------

/** 创建交接单所需的字段 */
export interface HandoffInput {
  roleId: string
  content: string
  sourceLength: number
  targetAi?: string
  language?: Handoff['language']
  lengthTier?: Handoff['lengthTier']
  piiMasked?: boolean
  generationId?: string | null
}

/**
 * 创建一个交接单记录。
 * 文档 9.2 默认值：language='zh'、lengthTier='standard'、piiMasked=true。
 */
export function createHandoff(input: HandoffInput): Handoff {
  return {
    id: createId(),
    roleId: input.roleId,
    targetAi: input.targetAi,
    language: input.language ?? 'zh',
    lengthTier: input.lengthTier ?? 'standard',
    piiMasked: input.piiMasked ?? true,
    content: input.content,
    sourceLength: input.sourceLength,
    generationId: input.generationId ?? null,
    createdAt: now(),
  }
}

// ---------------------------------------------------------------------------
// generations
// ---------------------------------------------------------------------------

/** 创建生成记录所需的字段 */
export interface GenerationInput {
  type: Generation['type']
  roleId: string
  modelId: string
  modelName: string
  promptVersion: string
  ruleVersion: string
  durationMs: number
  confidence: number
  preferenceIds: string[]
  degraded?: boolean
  schemaRetries?: number
  edited?: boolean
}

/**
 * 创建一个生成记录。
 * 文档 9.2 默认值：degraded=false、schemaRetries=0、edited=false。
 */
export function createGeneration(input: GenerationInput): Generation {
  return {
    id: createId(),
    type: input.type,
    roleId: input.roleId,
    modelId: input.modelId,
    modelName: input.modelName,
    promptVersion: input.promptVersion,
    ruleVersion: input.ruleVersion,
    durationMs: input.durationMs,
    confidence: Math.min(Math.max(input.confidence, 0), 1),
    degraded: input.degraded ?? false,
    schemaRetries: input.schemaRetries ?? 0,
    edited: input.edited ?? false,
    preferenceIds: input.preferenceIds,
  }
}

// ---------------------------------------------------------------------------
// candidates
// ---------------------------------------------------------------------------

/** 创建候选偏好所需的字段 */
export interface CandidateInput {
  content: string
  evidenceQuote: string
  evidenceContext: string
  suggestedRoleId?: string | null
  suggestedScope?: PreferenceScope
  conflictWith?: string[]
  occurrences?: number
}

/** 创建一个候选偏好记录。文档 9.2：status 默认 pending。 */
export function createCandidate(input: CandidateInput): Candidate {
  return {
    id: createId(),
    content: input.content.trim(),
    evidenceQuote: input.evidenceQuote,
    evidenceContext: input.evidenceContext,
    occurrences: input.occurrences ?? 1,
    suggestedRoleId: input.suggestedRoleId ?? null,
    suggestedScope: input.suggestedScope ?? 'global',
    conflictWith: input.conflictWith ?? [],
    status: 'pending',
    createdAt: now(),
    resolvedAt: null,
  }
}

// ---------------------------------------------------------------------------
// pii_map
// ---------------------------------------------------------------------------

/**
 * 创建一个脱敏映射记录。
 *
 * 安全约束（文档 9.2 + BR-07.2）：
 * 表内**绝不存明文原值**，只存哈希。还原映射在内存中按会话持有。
 *
 * @param placeholder 占位符，如「[姓名1]」
 * @param originalHash 原值的哈希（调用方负责计算）
 * @param category 脱敏类别
 */
export function createPiiMap(
  placeholder: string,
  originalHash: string,
  category: PiiCategory,
) {
  return {
    id: createId(),
    placeholder,
    originalHash,
    category,
    createdAt: now(),
  }
}

// ---------------------------------------------------------------------------
// audit_logs
// ---------------------------------------------------------------------------

/** 记录一条审计日志 */
export function createAuditLog(
  targetType: AuditTargetType,
  targetId: string,
  action: AuditAction,
  before: unknown,
  after: unknown,
  source = 'user',
) {
  return {
    id: createId(),
    targetType,
    targetId,
    action,
    before,
    after,
    source,
    createdAt: now(),
  }
}
