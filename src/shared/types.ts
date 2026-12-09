/**
 * 叠影 Crossfade · 数据模型类型定义
 *
 * 依据：《叠影-开发交接文档-v3.0》第 9 章「数据模型」
 *
 * 约定：
 * - 所有主键为 string（uuid）
 * - 所有时间戳为 number（毫秒）
 * - 「| null」表示该字段可为空
 */

/** 偏好作用域：global = 全局偏好，role = 归属某个角色 */
export type PreferenceScope = 'global' | 'role'

/** 偏好来源：manual = 用户手动设定，learned = 从会话中学习得到 */
export type PreferenceSource = 'manual' | 'learned'

/**
 * 偏好状态机（文档 12.3）
 * pending    系统抽取的候选，待用户确认
 * active     已生效
 * dormant    休眠（连续否决 ≥3 次 或 连续 10 次未命中）
 * conflicted 与现有偏好语义互斥，待用户裁决
 * archived   已归档（用户归档或 strength < 0.3）
 */
export type PreferenceStatus =
  | 'pending'
  | 'active'
  | 'dormant'
  | 'conflicted'
  | 'archived'

/** 交接单语言 */
export type HandoffLanguage = 'zh' | 'en' | 'both'

/** 交接单长度档位 */
export type HandoffLengthTier = 'concise' | 'standard' | 'full'

/** 生成记录类型 */
export type GenerationType = 'enhance' | 'handoff'

/** 候选偏好状态 */
export type CandidateStatus = 'pending' | 'accepted' | 'ignored'

/** 审计动作 */
export type AuditAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'confirm'
  | 'archive'

/** 审计目标类型 */
export type AuditTargetType = 'role' | 'preference' | 'terminology' | 'handoff'

/** 脱敏类别 */
export type PiiCategory =
  | 'name'
  | 'phone'
  | 'email'
  | 'idcard'
  | 'address'
  | 'company'
  | 'other'

// ---------------------------------------------------------------------------
// 表 1：roles 角色档案
// ---------------------------------------------------------------------------

/**
 * 角色档案。
 *
 * 说明：本项目不做任何内置角色模板，所有角色均由用户自行创建，
 * 因此 isBuiltin 恒为 false（字段保留以兼容文档 9.2 的定义）。
 *
 * 改进需求 1.0 相关：
 * - description / distilled 为新增字段（需求 3）
 * - tone / knowledgeScope 保留在类型里以兼容历史数据，但新建表单不再采集
 */
export interface Role {
  id: string
  /** 角色名，≤ 24 字，如「家教老师」 */
  name: string
  /** 角色定位：一句话说明「我是谁」，进入角色设定段 */
  positioning: string
  /** 语气描述，如「亲切、口语化」。历史字段，新建表单不再采集 */
  tone?: string
  /** 知识范围，用于界定 AI 的回答边界。历史字段，新建表单不再采集 */
  knowledgeScope?: string[]
  /** 交付物格式规范 */
  deliverableFormat?: string
  /**
   * 角色说明（需求 3 新增）。
   * 用户对这个角色的说明、要求、理解，自由填写。
   */
  description?: string
  /**
   * 蒸馏文本（需求 3 新增）。
   * 由 AI 对角色各项信息蒸馏得到的详细角色描述与理解，
   * 保存后每次用该角色做提示词增强时都会作为补充注入。
   */
  distilled?: string
  /** 蒸馏完成时间（毫秒），未蒸馏时为空 */
  distilledAt?: number
  /** 内置模板标记。本项目恒为 false */
  isBuiltin: boolean
  /** 用户手动隐藏而非删除 */
  isHidden: boolean
  createdAt: number
  updatedAt: number
}

// ---------------------------------------------------------------------------
// 表 2：preferences 偏好
// ---------------------------------------------------------------------------

/**
 * 偏好条目。
 *
 * 索引（文档 9.2）：roleId、scope、status、[roleId, status] 复合索引。
 * 查询「某角色的有效偏好」是最高频操作。
 */
export interface Preference {
  id: string
  /** 偏好正文，≤ 120 字 */
  content: string
  scope: PreferenceScope
  /** scope='global' 时为 null */
  roleId: string | null
  source: PreferenceSource
  /** source='learned' 时必填（BR-12） */
  evidenceQuote: string | null
  /** 强度 0–1，默认 0.6，影响排序与注入优先级 */
  strength: number
  /** 命中次数，默认 0 */
  hitCount: number
  status: PreferenceStatus
  /** 版本链：指向被合并或被修改的旧版本 id */
  versionOf: string | null
  createdAt: number
  updatedAt: number
}

// ---------------------------------------------------------------------------
// 表 3：terminologies 术语表
// ---------------------------------------------------------------------------

/** 术语。文档 9.1：全局术语暂不支持（OQ-06），故 roleId 必填。 */
export interface Terminology {
  id: string
  roleId: string
  /** 中文术语 */
  zh: string
  /** 固定译法，一致性校验的比对基准 */
  en: string
  /** 使用说明，如「不要译成 transfer」 */
  note: string | null
  createdAt: number
}

// ---------------------------------------------------------------------------
// 表 4：handoffs 交接单
// ---------------------------------------------------------------------------

/**
 * 交接单。
 * 文档 9.1：用户粘贴的对话原文不落库，仅落生成结果与元数据。
 */
export interface Handoff {
  id: string
  roleId: string
  /** 用户填写的目标 AI 名称，仅用于埋点与提示语 */
  targetAi?: string
  language: HandoffLanguage
  lengthTier: HandoffLengthTier
  /** 是否脱敏，默认 true */
  piiMasked: boolean
  /** 交接单正文（七区块结构） */
  content: string
  /** 原始对话字数，用于判断是否触发压缩提示 */
  sourceLength: number
  /** 关联生成记录 */
  generationId: string | null
  createdAt: number
}

// ---------------------------------------------------------------------------
// 表 5：generations 生成记录
// ---------------------------------------------------------------------------

/** 生成记录：记录模型版本、提示版本、耗时、置信度。 */
export interface Generation {
  id: string
  type: GenerationType
  roleId: string
  /** 模型标识 */
  modelId: string
  /** 模型展示名 */
  modelName: string
  /** 系统提示词版本号，支持回滚 */
  promptVersion: string
  /** 业务规则版本号 */
  ruleVersion: string
  /** 耗时（毫秒） */
  durationMs: number
  /** 置信度 0–1 */
  confidence: number
  /** 是否走了降级路径 */
  degraded: boolean
  /** schema 重试次数 */
  schemaRetries: number
  /** 复制前是否被编辑 */
  edited: boolean
  /** 本次实际注入的偏好 id，用于命中率统计 */
  preferenceIds: string[]
}

// ---------------------------------------------------------------------------
// 表 6：candidates 候选偏好（待审队列）
// ---------------------------------------------------------------------------

/** 候选偏好：独立表，用户确认后才写入 preferences。 */
export interface Candidate {
  id: string
  content: string
  evidenceQuote: string
  evidenceContext: string
  /** 出现次数 */
  occurrences: number
  /** 建议归属角色 */
  suggestedRoleId: string | null
  /** 建议作用域 */
  suggestedScope: PreferenceScope
  /** 与之冲突的既有偏好 id 列表 */
  conflictWith: string[]
  status: CandidateStatus
  createdAt: number
  /** 处理时间，未处理时为 null */
  resolvedAt: number | null
}

// ---------------------------------------------------------------------------
// 表 7：pii_map 脱敏映射
// ---------------------------------------------------------------------------

/**
 * 脱敏映射表。
 *
 * 安全约束（文档 9.2）：表内**不含明文原值**，仅存哈希用于去重；
 * 还原映射在内存中按会话持有。永不上传。
 */
export interface PiiMap {
  id: string
  /** 占位符，如「[姓名1]」 */
  placeholder: string
  /** 原值的哈希（不可逆），仅用于去重 */
  originalHash: string
  category: PiiCategory
  createdAt: number
}

// ---------------------------------------------------------------------------
// 表 8：audit_logs 审计日志
// ---------------------------------------------------------------------------

/** 审计日志：偏好增删改留痕。 */
export interface AuditLog {
  id: string
  targetType: AuditTargetType
  targetId: string
  action: AuditAction
  /** 变更前快照 */
  before: unknown
  /** 变更后快照 */
  after: unknown
  /** 操作来源，如 'user' | 'learning' */
  source: string
  createdAt: number
}
