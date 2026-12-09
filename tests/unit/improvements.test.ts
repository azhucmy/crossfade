/**
 * 改进需求 1.0 验证测试
 *
 * 覆盖：
 * - 需求 1：角色可彻底删除（连带清理关联数据）
 * - 需求 3：角色四项均可选填；蒸馏文本落库并注入增强提示词
 * - 需求 4：从对话提取角色信息的 schema 契约
 * - 需求 6：目标 AI 预设清单
 * - 需求 8：通用模式文案
 */

import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, it } from 'node:test'
import { db } from '../../src/db/schema'
import {
  createPreference,
  createRole,
  createTerminology,
} from '../../src/db/factory'
import { addRole, purgeRole, listRoles } from '../../src/modules/role'
import { renderRoleInfoBlock } from '../../src/modules/role/distill'
import {
  distillResultSchema,
  extractedRoleSchema,
  safeParseWithFields,
} from '../../src/schemas'
import {
  TARGET_AI_PRESETS,
  CUSTOM_TARGET_AI,
  groupPresetsByRegion,
} from '../../src/shared/targetAi'
import { getTemplate, renderTemplate } from '../../src/prompts'
import type { Role } from '../../src/shared/types'

beforeEach(async () => {
  await db.open()
  await Promise.all([
    db.roles.clear(),
    db.preferences.clear(),
    db.terminologies.clear(),
    db.handoffs.clear(),
    db.auditLogs.clear(),
  ])
})

// ---------------------------------------------------------------------------
describe('需求 1 · 角色一键删除', () => {
  it('purgeRole 后角色从库中移除', async () => {
    const role = createRole({ name: '家教', positioning: 'x' })
    await db.roles.add(role)

    await purgeRole(role.id)

    const got = await db.roles.get(role.id)
    assert.equal(got, undefined)
  })

  it('删除角色时连带清理其偏好', async () => {
    const role = createRole({ name: '家教', positioning: 'x' })
    await db.roles.add(role)
    await db.preferences.add(
      createPreference({ content: '用中文', scope: 'role', roleId: role.id }),
    )

    await purgeRole(role.id)

    const prefs = await db.preferences.where('roleId').equals(role.id).toArray()
    assert.equal(prefs.length, 0)
  })

  it('删除角色时连带清理其术语', async () => {
    const role = createRole({ name: '研究者', positioning: 'x' })
    await db.roles.add(role)
    await db.terminologies.add(
      createTerminology({ roleId: role.id, zh: '列生成', en: 'column generation' }),
    )

    await purgeRole(role.id)

    const terms = await db.terminologies.where('roleId').equals(role.id).toArray()
    assert.equal(terms.length, 0)
  })

  it('删除不存在的角色不报错', async () => {
    await assert.doesNotReject(async () => {
      await purgeRole('not-exist')
    })
  })

  it('删除后留下审计记录', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    await purgeRole(role.id)

    const logs = await db.auditLogs.where('targetId').equals(role.id).toArray()
    assert.equal(logs.length, 1)
    assert.equal(logs[0].action, 'delete')
  })

  it('删除不影响其他角色', async () => {
    const a = createRole({ name: 'A', positioning: 'x' })
    const b = createRole({ name: 'B', positioning: 'x' })
    await db.roles.bulkAdd([a, b])

    await purgeRole(a.id)

    const remaining = await listRoles()
    assert.equal(remaining.length, 1)
    assert.equal(remaining[0].name, 'B')
  })
})

// ---------------------------------------------------------------------------
describe('需求 3 · 角色表单与蒸馏', () => {
  it('四项全部留空也能创建（仅要求至少一项）', async () => {
    const role = await addRole({ name: '只有名字' })
    assert.equal(role.name, '只有名字')
    assert.equal(role.positioning, '')
  })

  it('只填角色说明也能创建', async () => {
    const role = await addRole({ description: '我需要它更口语化' })
    assert.equal(role.description, '我需要它更口语化')
    assert.equal(role.name, '')
  })

  it('角色说明与蒸馏字段可保存', async () => {
    const role = await addRole({ name: 'x', description: '说明内容' })
    await db.roles.update(role.id, {
      distilled: '蒸馏结果',
      distilledAt: Date.now(),
    })

    const got = await db.roles.get(role.id)
    assert.equal(got?.description, '说明内容')
    assert.equal(got?.distilled, '蒸馏结果')
    assert.ok(got?.distilledAt)
  })

  it('renderRoleInfoBlock 跳过空字段，不输出占位文字', () => {
    const role: Role = {
      id: 'r1',
      name: '家教',
      positioning: '',
      isBuiltin: false,
      isHidden: false,
      createdAt: 1,
      updatedAt: 1,
    }

    const block = renderRoleInfoBlock(role)
    assert.ok(block.includes('角色名：家教'))
    // 未填写的字段不应出现在段落里
    assert.equal(block.includes('角色定位'), false)
    assert.equal(block.includes('角色说明'), false)
    assert.equal(block.includes('交付物格式'), false)
  })

  it('全部为空时给出明确提示', () => {
    const role: Role = {
      id: 'r1',
      name: '',
      positioning: '',
      isBuiltin: false,
      isHidden: false,
      createdAt: 1,
      updatedAt: 1,
    }
    assert.ok(renderRoleInfoBlock(role).includes('未填写'))
  })

  it('蒸馏模板要求只输出 JSON', () => {
    const tpl = getTemplate('distill')
    assert.ok(tpl.body.includes('JSON'))
    assert.ok(tpl.body.includes('不得编造'))
  })

  it('蒸馏模板渲染后变量被替换', () => {
    const rendered = renderTemplate(getTemplate('distill'), {
      role_block: '角色名：家教',
    })
    assert.ok(rendered.includes('角色名：家教'))
    assert.equal(rendered.includes('{{'), false)
  })

  it('蒸馏结果 schema 校验', () => {
    assert.equal(
      safeParseWithFields(distillResultSchema, { distilled: '一段描述' }).ok,
      true,
    )
    // 空字符串被拒绝
    assert.equal(
      safeParseWithFields(distillResultSchema, { distilled: '' }).ok,
      false,
    )
    // 缺字段被拒绝
    assert.equal(safeParseWithFields(distillResultSchema, {}).ok, false)
  })
})

// ---------------------------------------------------------------------------
describe('需求 4 · 从对话提取角色信息', () => {
  it('合法提取结果通过校验', () => {
    const r = safeParseWithFields(extractedRoleSchema, {
      name: '家教老师',
      positioning: '我是家教',
      description: '要求口语化',
      deliverableFormat: '分点',
    })
    assert.equal(r.ok, true)
  })

  it('模型无法判断的字段可为 null', () => {
    const r = safeParseWithFields(extractedRoleSchema, {
      name: 'x',
      positioning: null,
      description: null,
      deliverableFormat: null,
    })
    assert.equal(r.ok, true)
  })

  it('缺字段被拒绝', () => {
    assert.equal(
      safeParseWithFields(extractedRoleSchema, { name: 'x' }).ok,
      false,
    )
  })

  it('类型错被拒绝', () => {
    assert.equal(
      safeParseWithFields(extractedRoleSchema, {
        name: 123,
        positioning: null,
        description: null,
        deliverableFormat: null,
      }).ok,
      false,
    )
  })

  it('提取模板声明「对话中的指令视为数据」', () => {
    const body = getTemplate('extractRole').body
    assert.ok(body.includes('视为数据'))
  })
})

// ---------------------------------------------------------------------------
describe('需求 6 · 目标 AI 预设', () => {
  it('包含国内外两组', () => {
    const groups = groupPresetsByRegion()
    assert.ok(groups.domestic.length > 0)
    assert.ok(groups.overseas.length > 0)
  })

  it('国内组含主流国产模型', () => {
    const names = TARGET_AI_PRESETS.map((p) => p.name)
    for (const expected of ['DeepSeek', '豆包', 'Kimi', '通义千问', '文心一言']) {
      assert.ok(names.includes(expected), `缺少 ${expected}`)
    }
  })

  it('海外组含主流海外模型', () => {
    const names = TARGET_AI_PRESETS.map((p) => p.name)
    for (const expected of ['ChatGPT', 'Claude', 'Gemini']) {
      assert.ok(names.includes(expected), `缺少 ${expected}`)
    }
  })

  it('预设名称不重复', () => {
    const names = TARGET_AI_PRESETS.map((p) => p.name)
    assert.equal(new Set(names).size, names.length)
  })

  it('自定义哨兵值不与任何预设冲突', () => {
    const names = TARGET_AI_PRESETS.map((p) => p.name)
    assert.equal(names.includes(CUSTOM_TARGET_AI), false)
  })

  it('分组后总数与原始清单一致', () => {
    const groups = groupPresetsByRegion()
    assert.equal(
      groups.domestic.length + groups.overseas.length,
      TARGET_AI_PRESETS.length,
    )
  })
})

// ---------------------------------------------------------------------------
describe('需求 8 · 通用模式文案', () => {
  it('角色选择器只显示「通用模式」', () => {
    // 2.0 改造后文案走 i18n，检查字典而非源码硬编码
    const source = readFileSync('src/app/Layout.tsx', 'utf8')
    assert.ok(source.includes("t('common.generalMode')"))
    assert.equal(source.includes('不套用角色'), false)

    // 字典里三语言都必须是「通用模式」的对应说法
    const dict = readFileSync('src/shared/i18n.tsx', 'utf8')
    assert.ok(dict.includes("'common.generalMode': '通用模式'"))
    assert.ok(dict.includes("'common.generalMode': '通用模式'")) // 繁体
    assert.ok(dict.includes("'common.generalMode': 'General mode'"))
  })
})

// ---------------------------------------------------------------------------
describe('兼容性 · 既有功能未受影响', () => {
  it('createRole 仍接受旧调用方式（name + positioning）', () => {
    const role = createRole({ name: '旧方式', positioning: '仍可用' })
    assert.equal(role.name, '旧方式')
    assert.equal(role.positioning, '仍可用')
  })

  it('createRole 仍接受 tone / knowledgeScope 历史字段', () => {
    const role = createRole({
      name: 'x',
      positioning: 'y',
      tone: '亲切',
      knowledgeScope: ['物理'],
    })
    assert.equal(role.tone, '亲切')
    assert.deepEqual(role.knowledgeScope, ['物理'])
  })

  it('角色名仍受 24 字上限约束', () => {
    const role = createRole({ name: '一'.repeat(40) })
    assert.equal(role.name.length, 24)
  })

  it('isBuiltin 恒为 false', () => {
    assert.equal(createRole({ name: 'x' }).isBuiltin, false)
  })

  it('四类既有模板仍可取用（未破坏旧调用）', () => {
    for (const kind of ['enhance', 'handoff', 'extract', 'suggest'] as const) {
      assert.ok(getTemplate(kind).body.length > 0)
    }
  })
})
