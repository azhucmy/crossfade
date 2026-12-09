/**
 * 角色蒸馏与信息提取
 *
 * 依据：《crossfade 改进需求 1.0》
 * - 需求 3：用户填完角色信息后调用 API 蒸馏，得到对这一角色的详细描述和理解并保存；
 *           此后每一次使用该角色做提示词增强时，都调用蒸馏得到的文本进行补充
 * - 需求 4：新建角色页提供导入与 AI 对话内容的接口，从中提取有效信息
 *
 * 约束遵循既有架构：模板渲染 → 调用模型 → Zod 校验 → 失败给明确提示。
 */

import { db } from '../../db/schema'
import { callModel, type ProviderConfig } from '../provider'
import {
  distillResultSchema,
  extractedRoleSchema,
  extractJson,
  safeParseWithFields,
  type ExtractedRole,
} from '../../schemas'
import { getTemplate, renderTemplate } from '../../prompts'
import { redact, type SessionMap } from '../privacy'
import type { Role } from '../../shared/types'

// ---------------------------------------------------------------------------
// 需求 3：角色蒸馏
// ---------------------------------------------------------------------------

/** 蒸馏结果 */
export interface DistillOutcome {
  ok: boolean
  /** 蒸馏得到的文本（成功时） */
  distilled: string | null
  errorCode: string | null
  errorMessage: string | null
}

/**
 * 把角色各项信息渲染成模板里的【角色信息】段落。
 * 空字段跳过，不输出占位文字（模板要求「某项为空时跳过该维度」）。
 */
export function renderRoleInfoBlock(role: Role): string {
  const lines: string[] = []

  if (role.name.trim()) lines.push(`角色名：${role.name.trim()}`)
  if (role.positioning.trim()) lines.push(`角色定位：${role.positioning.trim()}`)
  if (role.description?.trim()) {
    lines.push(`角色说明：${role.description.trim()}`)
  }
  if (role.deliverableFormat?.trim()) {
    lines.push(`交付物格式：${role.deliverableFormat.trim()}`)
  }

  return lines.length > 0 ? lines.join('\n') : '（用户未填写任何信息）'
}

/**
 * 调用模型蒸馏角色信息，并把结果写回角色档案。
 *
 * @param config 模型配置
 * @param roleId 目标角色 id
 * @returns 蒸馏结果；成功时 distilled 已落库
 */
export async function distillRole(
  config: ProviderConfig | null,
  roleId: string,
): Promise<DistillOutcome> {
  const role = await db.roles.get(roleId)
  if (!role) {
    return {
      ok: false,
      distilled: null,
      errorCode: 'ERR-006',
      errorMessage: '该角色已被删除，请重新选择',
    }
  }

  const roleBlock = renderRoleInfoBlock(role)

  // 没有任何有效信息时不必调用模型
  if (roleBlock.startsWith('（用户未填写')) {
    return {
      ok: false,
      distilled: null,
      errorCode: 'ERR-001',
      errorMessage: '请先填写角色信息，再进行蒸馏',
    }
  }

  const template = getTemplate('distill')
  const systemPrompt = renderTemplate(template, { role_block: roleBlock })

  const outcome = await callModel(config, {
    kind: 'distill',
    systemPrompt,
    userMessage: roleBlock,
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

  // 写回角色档案（需求 3：保存下来）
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

// ---------------------------------------------------------------------------
// 需求 4：从对话中提取角色信息
// ---------------------------------------------------------------------------

/** 提取结果 */
export interface ExtractRoleOutcome {
  ok: boolean
  data: ExtractedRole | null
  errorCode: string | null
  errorMessage: string | null
}

/**
 * 从用户与 AI 的对话中提取可填入角色表单的信息。
 *
 * 会先做脱敏再送模型（BR-07）。
 *
 * @param config 模型配置
 * @param dialogue 用户粘贴或导入的对话原文
 */
export async function extractRoleFromDialogue(
  config: ProviderConfig | null,
  dialogue: string,
): Promise<ExtractRoleOutcome> {
  if (!dialogue.trim()) {
    return {
      ok: false,
      data: null,
      errorCode: 'ERR-001',
      errorMessage: '请先粘贴或导入对话内容',
    }
  }

  // BR-07：送模型前脱敏
  const sessionMap: SessionMap = new Map()
  const redacted = await redact(dialogue, true, sessionMap)

  const template = getTemplate('extractRole')
  const systemPrompt = renderTemplate(template, { dialogue: redacted.text })

  const outcome = await callModel(config, {
    kind: 'extractRole',
    systemPrompt,
    userMessage: redacted.text,
  })

  if (!outcome.ok) {
    return {
      ok: false,
      data: null,
      errorCode: outcome.code,
      errorMessage: outcome.message,
    }
  }

  const parsed = extractJson(outcome.rawText)
  if (parsed === null) {
    return {
      ok: false,
      data: null,
      errorCode: 'ERR-004',
      errorMessage: '本次生成异常，已降级为基础结构',
    }
  }

  const validated = safeParseWithFields(extractedRoleSchema, parsed)
  if (!validated.ok) {
    return {
      ok: false,
      data: null,
      errorCode: 'ERR-004',
      errorMessage: '本次生成异常，已降级为基础结构',
    }
  }

  return {
    ok: true,
    data: validated.data,
    errorCode: null,
    errorMessage: null,
  }
}
