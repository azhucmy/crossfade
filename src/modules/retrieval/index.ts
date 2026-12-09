/**
 * MOD-04 · 检索与装配域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-04 职责：候选偏好打分排序、注入预算裁剪（BR-03）、生成最终注入清单
 *   **不调用模型**
 * - 11.2 BR-03 注入预算
 * - 11.1 BR-02.3 用户当次表达优先
 * - T-05 验收：10 条 / 400 token 裁剪行为符合伪代码
 */

import type { Preference } from '../../shared/types'
import { fixed, translate, zh, type Locale } from '../../shared/i18n'
import type { EffectivePreference } from '../role'

// ---------------------------------------------------------------------------
// BR-03 注入预算常量
// ---------------------------------------------------------------------------

/** BR-03.1 单次增强注入偏好条数上限 */
export const MAX_INJECT_COUNT = 10
/** BR-03.2 单次增强注入偏好 token 上限 */
export const MAX_INJECT_TOKENS = 400
/**
 * token 估算系数（文档 11.2）：ceil(content.length / 1.8)
 * 中英混排经验系数
 */
export const TOKEN_DIVISOR = 1.8

/** 估算一条偏好的 token 数 */
export function estimateTokens(content: string): number {
  return Math.ceil(content.length / TOKEN_DIVISOR)
}

// ---------------------------------------------------------------------------
// 排序
// ---------------------------------------------------------------------------

/**
 * BR-03 排序键（依次比较）：
 * a. scopeRank：role 优先于 global
 * b. strength 降序
 * c. hitCount 降序
 * d. createdAt 降序（新的优先）
 */
export function comparePreferences(a: Preference, b: Preference): number {
  const rankA = a.scope === 'role' ? 0 : 1
  const rankB = b.scope === 'role' ? 0 : 1
  if (rankA !== rankB) return rankA - rankB

  if (a.strength !== b.strength) return b.strength - a.strength
  if (a.hitCount !== b.hitCount) return b.hitCount - a.hitCount
  return b.createdAt - a.createdAt
}

// ---------------------------------------------------------------------------
// BR-02.3 用户当次表达优先
// ---------------------------------------------------------------------------

/**
 * 互斥判定关键词组。
 *
 * 文档 11.1 明确要求：「只在能明确判定互斥时触发。判定不确定时保留偏好，
 * 依赖 BR-05 置信度机制提示用户，不做激进替换。」
 *
 * 因此这里只覆盖「长度」和「语言」两类能明确判定的互斥，
 * 不做语义层面的猜测。
 */
const CONFLICT_RULES: Array<{
  /** 用户当次表达的触发词 */
  requestMarkers: string[]
  /** 偏好中与之互斥的词 */
  preferenceMarkers: string[]
  /** 面向用户的说明 */
  label: string
}> = [
  {
    requestMarkers: zh(['简短', '精简', '越短越好', '一句话', '别太长', '不要太长', '简洁']),
    preferenceMarkers: zh(['详细', '展开', '越详细越好', '充分说明', '详尽']),
    label: fixed('本次要求简短'),
  },
  {
    requestMarkers: zh(['详细', '展开讲', '越详细越好', '充分说明', '详尽']),
    preferenceMarkers: zh(['简短', '精简', '一句话', '别太长', '简洁']),
    label: fixed('本次要求详细'),
  },
  {
    requestMarkers: zh(['用英文', '英文回答', 'in english', 'translate to english']),
    preferenceMarkers: zh(['中文回答', '用中文', '中文输出']),
    label: fixed('本次要求英文'),
  },
  {
    requestMarkers: zh(['用中文', '中文回答', '中文输出']),
    preferenceMarkers: zh(['英文回答', '用英文', 'in english']),
    label: fixed('本次要求中文'),
  },
]

/** 判定结果 */
export interface OverrideHit {
  preference: Preference
  /** 面向用户的说明，如「本次覆盖：<偏好内容>」 */
  note: string
}

/**
 * BR-02.3：扫描用户当次输入，找出与已存偏好明确互斥的要求。
 *
 * 保守策略：只有双向关键词都命中才算互斥。
 */
export function detectUserOverrides(
  userRequest: string,
  preferences: Preference[],
  /** 界面语言：决定覆盖说明的措辞 */
  locale: Locale = 'zh-CN',
): OverrideHit[] {
  const text = userRequest.toLowerCase()
  const hits: OverrideHit[] = []

  for (const pref of preferences) {
    const prefText = pref.content.toLowerCase()

    for (const rule of CONFLICT_RULES) {
      const requestHit = rule.requestMarkers.some((m) => text.includes(m))
      const prefHit = rule.preferenceMarkers.some((m) => prefText.includes(m))

      if (requestHit && prefHit) {
        hits.push({
          preference: pref,
          note: translate(locale, '本次覆盖：{content}（{label}）', {
            content: pref.content,
            label: translate(locale, rule.label),
          }),
        })
        break
      }
    }
  }

  return hits
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

/** 装配结果 */
export interface AssemblyResult {
  /** 实际注入的偏好（已排序、已裁剪） */
  injected: EffectivePreference[]
  /** 被裁掉的偏好（BR-03.4 必须可见，不允许静默丢弃） */
  dropped: EffectivePreference[]
  /** 被用户当次表达覆盖的偏好 */
  overridden: OverrideHit[]
  /** 累计注入 token */
  totalTokens: number
  /** 裁剪说明，供界面展示 */
  droppedNote: string | null
}

/**
 * BR-03 注入预算裁剪。
 *
 * 步骤：
 * 1. 先剔除被用户当次表达覆盖的偏好（BR-02.3）
 * 2. 按 BR-03 排序键排序
 * 3. 逐条累加，加入条件：累计条数 < 10 且 累计 token < 400
 * 4. 被裁掉的记入 dropped
 */
export function assemblePreferences(
  effective: EffectivePreference[],
  userRequest: string,
  /** 界面语言：决定注入说明的措辞 */
  locale: Locale = 'zh-CN',
): AssemblyResult {
  const candidates = effective.map((e) => e.preference)

  // 步骤 1：用户当次表达优先
  const overrides = detectUserOverrides(userRequest, candidates, locale)
  const overriddenIds = new Set(overrides.map((o) => o.preference.id))

  const remaining = effective.filter(
    (e) => !overriddenIds.has(e.preference.id),
  )

  // 步骤 2：排序
  const sorted = [...remaining].sort((a, b) =>
    comparePreferences(a.preference, b.preference),
  )

  // 步骤 3：预算裁剪
  const injected: EffectivePreference[] = []
  const dropped: EffectivePreference[] = []
  let totalTokens = 0

  for (const item of sorted) {
    const tokens = estimateTokens(item.preference.content)

    const countOk = injected.length < MAX_INJECT_COUNT
    const tokenOk = totalTokens + tokens <= MAX_INJECT_TOKENS

    if (countOk && tokenOk) {
      injected.push(item)
      totalTokens += tokens
    } else {
      dropped.push(item)
    }
  }

  // 步骤 4：裁剪说明
  const droppedNote =
    dropped.length > 0
      ? translate(locale, '另有 {n} 条偏好因注入预算未生效', {
          n: dropped.length,
        })
      : null

  return {
    injected,
    dropped,
    overridden: overrides,
    totalTokens,
    droppedNote,
  }
}

/**
 * 把注入清单渲染成提示词里的【适用偏好】段落。
 * 每条带序号，来源标注（手动 / 学习），覆盖关系标注。
 */
export function renderPreferencesBlock(
  injected: EffectivePreference[],
  overridden: OverrideHit[],
  /** 界面语言：注入清单会随提示词一起交给模型，措辞随语言切换 */
  locale: Locale = 'zh-CN',
): string {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const lines: string[] = []

  injected.forEach((item, index) => {
    const sourceLabel =
      item.preference.source === 'manual' ? t('手动') : t('学习')
    let line = t('{index}. {content}（来源：{label}）', {
      index: index + 1,
      content: item.preference.content,
      label: sourceLabel,
    })
    if (item.overrideNote) {
      line += `（${item.overrideNote}）`
    }
    lines.push(line)
  })

  for (const hit of overridden) {
    lines.push(`- ${hit.note}`)
  }

  return lines.length > 0 ? lines.join('\n') : t('（无偏好）')
}
