/**
 * 把对话蒸馏并融入已有角色
 *
 * 依据：《crossfade 改进需求 2.0》需求 1.2 用处一：
 * 「将这段对话蒸馏，改进原本已保存的角色（用户实时选择）」
 *
 * 与 distillRole 的区别：distillRole 只蒸馏角色自身字段，
 * 这里把「角色原有信息 + 新对话」一起蒸馏，得到更新后的角色理解。
 */

import { db } from '../../db/schema'
import { callModel, type ProviderConfig } from '../provider'
import {
  distillResultSchema,
  extractJson,
  safeParseWithFields,
} from '../../schemas'
import { renderTemplate } from '../../prompts'
import { redact, type SessionMap } from '../privacy'
import { renderRoleInfoBlock } from '../role/distill'
import type { Role } from '../../shared/types'

/** 融入结果 */
export interface MergeOutcome {
  ok: boolean
  /** 蒸馏得到的新文本 */
  distilled: string | null
  errorCode: string | null
  errorMessage: string | null
}

/** 融入对话用的模板（版本化，便于回滚） */
const MERGE_TEMPLATE = {
  kind: 'distill' as const,
  version: 'v1.0-merge',
  body: `你是角色档案蒸馏器。你的任务是把「角色原有信息」与「新增的对话记录」融合蒸馏，得到一份更新后的「详细角色描述与理解」。

必须遵守：

1. 输出严格的 JSON，不要输出 JSON 以外的任何文字。
2. 以【角色原有信息】为基础，用【新增对话】里体现出的新特征、新要求去补充和修正它。
3. 原有的设定不能丢；新增对话与原有信息冲突时，以新增对话为准（那是最新的表达）。
4. 只使用两段材料里真实存在的内容，不得编造、推测或补充。
5. 不得写入任何真实姓名、手机号、邮箱、身份证号、账号密钥。
6. 长度控制在 150–500 字，段落之间用换行分隔。
7. 新增对话里没有新信息时，就保持原有蒸馏结果不变。

JSON 字段结构：
{
  "distilled": string
}

【角色原有信息】
{{role_block}}

【新增对话】
{{dialogue}}`,
}

/**
 * 把一段对话蒸馏并融入指定角色。
 *
 * 流程：读取角色 → 脱敏对话 → 渲染模板 → 调用模型 → 校验 → 写回角色。
 *
 * @param config 模型配置
 * @param roleId 目标角色 id
 * @param dialogue 用户导入的对话原文
 */
export async function mergeDialogueIntoRole(
  config: ProviderConfig | null,
  roleId: string,
  dialogue: string,
): Promise<MergeOutcome> {
  const role = await db.roles.get(roleId)
  if (!role) {
    return {
      ok: false,
      distilled: null,
      errorCode: 'ERR-006',
      errorMessage: '该角色已被删除，请重新选择',
    }
  }

  if (!dialogue.trim()) {
    return {
      ok: false,
      distilled: null,
      errorCode: 'ERR-001',
      errorMessage: '对话内容为空',
    }
  }

  // BR-07：送模型前脱敏
  const sessionMap: SessionMap = new Map()
  const redacted = await redact(dialogue, true, sessionMap)

  const systemPrompt = renderTemplate(MERGE_TEMPLATE, {
    role_block: renderRoleInfoBlock(role),
    dialogue: redacted.text,
  })

  const outcome = await callModel(config, {
    kind: 'distill',
    systemPrompt,
    userMessage: redacted.text,
  })

  if (!outcome.ok) {
    return {
      ok: false,
      distilled: null,
      errorCode: outcome.code,
      errorMessage: outcome.message,
    }
  }

  const parsed = extractJson(outcome.rawText)
  if (parsed === null) {
    return {
      ok: false,
      distilled: null,
      errorCode: 'ERR-004',
      errorMessage: '本次生成异常，已降级为基础结构',
    }
  }

  const validated = safeParseWithFields(distillResultSchema, parsed)
  if (!validated.ok) {
    return {
      ok: false,
      distilled: null,
      errorCode: 'ERR-004',
      errorMessage: '本次生成异常，已降级为基础结构',
    }
  }

  const distilled = validated.data.distilled.trim()

  await db.roles.update(roleId, {
    distilled,
    distilledAt: Date.now(),
    updatedAt: Date.now(),
  })

  return {
    ok: true,
    distilled,
    errorCode: null,
    errorMessage: null,
  }
}

/** 角色卡片上展示的字段（导入页用） */
export type RoleBrief = Pick<
  Role,
  'id' | 'name' | 'positioning' | 'distilled' | 'deliverableFormat'
>
