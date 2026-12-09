/**
 * 核心规则单元测试
 *
 * 覆盖：
 * - BR-02 作用域解析（角色覆盖同名全局偏好）
 * - BR-03 注入预算裁剪（10 条 / 400 token）
 * - BR-05 置信度公式与阈值
 * - BR-07 脱敏识别与还原
 * - 10.2 schema 契约（合法 / 缺字段 / 类型错 / 多余字段）
 * - BR-08 术语一致性
 */

import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { db } from '../../src/db/schema'
import { createPreference, createRole } from '../../src/db/factory'
import { resolveScope, normalizeKey } from '../../src/modules/role'
import {
  assemblePreferences,
  comparePreferences,
  detectUserOverrides,
  estimateTokens,
  MAX_INJECT_COUNT,
  MAX_INJECT_TOKENS,
} from '../../src/modules/retrieval'
import {
  computeConfidence,
  confidenceLevel,
  buildDegradedEnhance,
} from '../../src/modules/generation'
import {
  redact,
  restorePlaceholders,
  scanLeak,
  hashValue,
  type SessionMap,
} from '../../src/modules/privacy'
import {
  enhanceResultSchema,
  extractJson,
  handoffDocSchema,
  preferenceCandidateListSchema,
  safeParseWithFields,
} from '../../src/schemas'
import {
  applyTerminology,
  checkConsistency,
  renderTerminologyBlock,
} from '../../src/modules/terminology'
import { getPromptVersion, rollback, renderTemplate, getTemplate } from '../../src/prompts'
import { enhanceToText } from '../../src/modules/exporter'
import type { Terminology } from '../../src/shared/types'

beforeEach(async () => {
  await db.open()
  await Promise.all([
    db.roles.clear(),
    db.preferences.clear(),
    db.terminologies.clear(),
    db.piiMap.clear(),
  ])
})

// ---------------------------------------------------------------------------
describe('BR-02 · 作用域解析', () => {
  it('normalizeKey 忽略大小写、标点与空白', () => {
    assert.equal(normalizeKey('回答要 口语化！'), normalizeKey('回答要口语化'))
    assert.equal(normalizeKey('Use 中文'), normalizeKey('use中文'))
  })

  it('仅全局偏好时全部生效', async () => {
    await db.preferences.bulkAdd([
      createPreference({ content: '用中文回答', scope: 'global' }),
      createPreference({ content: '别太长', scope: 'global' }),
    ])

    const result = await resolveScope(null)
    assert.equal(result.effective.length, 2)
    assert.equal(result.overriddenGlobals.length, 0)
  })

  it('角色偏好覆盖同名全局偏好', async () => {
    const role = createRole({ name: '家教', positioning: 'x' })
    await db.roles.add(role)

    await db.preferences.bulkAdd([
      createPreference({ content: '回答要口语化', scope: 'global' }),
      createPreference({
        content: '回答要口语化',
        scope: 'role',
        roleId: role.id,
      }),
    ])

    const result = await resolveScope(role.id)

    // 只有一条生效，且是角色版本
    assert.equal(result.effective.length, 1)
    assert.equal(result.effective[0].preference.scope, 'role')
    assert.equal(result.overriddenGlobals.length, 1)
    assert.equal(result.effective[0].overrideNote, '已覆盖同名全局偏好')
  })

  it('未冲突的角色偏好与全局偏好并存', async () => {
    const role = createRole({ name: '家教', positioning: 'x' })
    await db.roles.add(role)

    await db.preferences.bulkAdd([
      createPreference({ content: '全局要求', scope: 'global' }),
      createPreference({ content: '角色要求', scope: 'role', roleId: role.id }),
    ])

    const result = await resolveScope(role.id)
    assert.equal(result.effective.length, 2)
    assert.equal(result.overriddenGlobals.length, 0)
  })

  it('非 active 状态的偏好不参与解析', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    await db.preferences.bulkAdd([
      createPreference({
        content: '已归档',
        scope: 'role',
        roleId: role.id,
        status: 'archived',
      }),
      createPreference({
        content: '休眠中',
        scope: 'role',
        roleId: role.id,
        status: 'dormant',
      }),
      createPreference({
        content: '生效中',
        scope: 'role',
        roleId: role.id,
        status: 'active',
      }),
    ])

    const result = await resolveScope(role.id)
    assert.equal(result.effective.length, 1)
    assert.equal(result.effective[0].preference.content, '生效中')
  })
})

// ---------------------------------------------------------------------------
describe('BR-03 · 注入预算裁剪', () => {
  it('token 估算公式 ceil(length / 1.8)', () => {
    assert.equal(estimateTokens('a'.repeat(18)), 10)
    assert.equal(estimateTokens('a'.repeat(19)), 11)
    assert.equal(estimateTokens(''), 0)
  })

  it('排序：角色优先于全局', () => {
    const global = createPreference({ content: 'g', scope: 'global' })
    const role = createPreference({ content: 'r', scope: 'role', roleId: 'x' })
    assert.ok(comparePreferences(role, global) < 0)
  })

  it('排序：同作用域按强度降序', () => {
    const strong = createPreference({ content: 'a', scope: 'global', strength: 0.9 })
    const weak = createPreference({ content: 'b', scope: 'global', strength: 0.3 })
    assert.ok(comparePreferences(strong, weak) < 0)
  })

  it('排序：强度相同时按命中次数降序', () => {
    const a = createPreference({ content: 'a', scope: 'global', strength: 0.6 })
    const b = createPreference({ content: 'b', scope: 'global', strength: 0.6 })
    a.hitCount = 5
    b.hitCount = 1
    assert.ok(comparePreferences(a, b) < 0)
  })

  it('条数上限：超过 10 条被裁剪且可见', () => {
    const prefs = Array.from({ length: 15 }, (_, i) => ({
      preference: createPreference({
        content: `偏好${i}`,
        scope: 'global',
      }),
      overridesId: null,
      overrideNote: null,
    }))

    const result = assemblePreferences(prefs, '写点东西')

    assert.equal(result.injected.length, MAX_INJECT_COUNT)
    assert.equal(result.dropped.length, 5)
    assert.equal(result.droppedNote, '另有 5 条偏好因注入预算未生效')
  })

  it('token 上限：累计超过 400 被裁剪', () => {
    // 每条约 100 token（180 字），5 条就满 400
    const prefs = Array.from({ length: 8 }, (_, i) => ({
      preference: createPreference({
        content: '字'.repeat(180),
        scope: 'global',
      }),
      overridesId: null,
      overrideNote: null,
    }))

    const result = assemblePreferences(prefs, '写点东西')

    assert.ok(result.totalTokens <= MAX_INJECT_TOKENS)
    assert.ok(result.injected.length < 8)
    assert.ok(result.dropped.length > 0)
  })

  it('BR-02.3：用户当次表达覆盖互斥偏好', () => {
    const pref = createPreference({
      content: '回答要详细展开',
      scope: 'global',
    })

    const hits = detectUserOverrides('这次简短一点', [pref])
    assert.equal(hits.length, 1)
    assert.ok(hits[0].note.includes('本次覆盖'))
  })

  it('BR-02.3：不确定时不激进替换', () => {
    const pref = createPreference({
      content: '回答要详细展开',
      scope: 'global',
    })

    // 「随便写写」不构成明确互斥
    const hits = detectUserOverrides('随便写写就行', [pref])
    assert.equal(hits.length, 0)
  })

  it('被用户覆盖的偏好不进入注入清单', () => {
    const prefs = [
      {
        preference: createPreference({
          content: '回答要详细展开',
          scope: 'global',
        }),
        overridesId: null,
        overrideNote: null,
      },
      {
        preference: createPreference({ content: '用中文', scope: 'global' }),
        overridesId: null,
        overrideNote: null,
      },
    ]

    const result = assemblePreferences(prefs, '这次简短一点')

    assert.equal(result.injected.length, 1)
    assert.equal(result.injected[0].preference.content, '用中文')
    assert.equal(result.overridden.length, 1)
  })
})

// ---------------------------------------------------------------------------
describe('BR-05 · 置信度', () => {
  it('公式：0.4 schema + 0.35 coverage + 0.25 terminology', () => {
    const value = computeConfidence({
      schemaCompleteness: 1,
      preferenceCoverage: 1,
      terminologyConsistency: 1,
    })
    assert.equal(value, 1)
  })

  it('全零得 0', () => {
    assert.equal(
      computeConfidence({
        schemaCompleteness: 0,
        preferenceCoverage: 0,
        terminologyConsistency: 0,
      }),
      0,
    )
  })

  it('阈值：≥0.75 正常，0.5–0.75 提示，<0.5 草稿', () => {
    assert.equal(confidenceLevel(0.75), 'normal')
    assert.equal(confidenceLevel(0.9), 'normal')
    assert.equal(confidenceLevel(0.5), 'warn')
    assert.equal(confidenceLevel(0.74), 'warn')
    assert.equal(confidenceLevel(0.49), 'draft')
    assert.equal(confidenceLevel(0), 'draft')
  })
})

// ---------------------------------------------------------------------------
describe('BR-04 · 降级', () => {
  it('降级结果保留原始需求与注入偏好', () => {
    const role = createRole({ name: '家教', positioning: '我是家教' })
    const pref = createPreference({ content: '用中文', scope: 'global' })

    const result = buildDegradedEnhance(
      role,
      '帮我写讲义',
      [{ preference: pref, overridesId: null, overrideNote: null }],
    )

    assert.equal(result.taskDescription, '帮我写讲义')
    assert.equal(result.expectedDeliverable, '（降级模式，未生成）')
    assert.equal(result.constraints.length, 1)
    assert.equal(result.confidence, 0)
  })

  it('无角色时降级为通用模式', () => {
    const result = buildDegradedEnhance(null, '写点东西', [])
    assert.equal(result.roleSetting.roleName, '通用模式')
  })
})

// ---------------------------------------------------------------------------
describe('10.2 · schema 契约', () => {
  const valid = {
    roleSetting: { roleName: '家教', positioning: '我是家教', tone: '亲切' },
    taskDescription: '写讲义',
    constraints: [
      { content: '用中文', source: 'manual', preferenceId: 'p1', evidence: null },
    ],
    outputFormat: '分点',
    expectedDeliverable: '讲义',
    confidence: 0.9,
  }

  it('合法输入通过', () => {
    const r = safeParseWithFields(enhanceResultSchema, valid)
    assert.equal(r.ok, true)
  })

  it('缺字段被拒绝并记录失败字段', () => {
    const { taskDescription: _removed, ...missing } = valid
    const r = safeParseWithFields(enhanceResultSchema, missing)
    assert.equal(r.ok, false)
    if (!r.ok) {
      assert.ok(r.failedFields.includes('taskDescription'))
    }
  })

  it('类型错被拒绝', () => {
    const r = safeParseWithFields(enhanceResultSchema, {
      ...valid,
      confidence: '很高',
    })
    assert.equal(r.ok, false)
  })

  it('置信度越界被拒绝', () => {
    assert.equal(
      safeParseWithFields(enhanceResultSchema, { ...valid, confidence: 1.5 }).ok,
      false,
    )
    assert.equal(
      safeParseWithFields(enhanceResultSchema, { ...valid, confidence: -0.1 }).ok,
      false,
    )
  })

  it('多余字段被剥离（Zod 默认 strip）', () => {
    const r = safeParseWithFields(enhanceResultSchema, {
      ...valid,
      恶意字段: 'x',
    })
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal('恶意字段' in r.data, false)
    }
  })

  it('交接单 schema 校验', () => {
    const doc = {
      roleSetting: {
        roleName: 'x',
        positioning: 'y',
        tone: null,
        keyPreferences: ['a'],
      },
      background: '背景',
      completed: [],
      decisions: [],
      rejectedApproaches: [],
      todos: [],
      terminologyNote: [],
      confidence: 0.8,
    }
    assert.equal(safeParseWithFields(handoffDocSchema, doc).ok, true)
  })

  it('候选偏好最多 10 条', () => {
    const one = {
      content: 'x',
      evidenceQuote: 'y',
      evidenceContext: 'z',
      occurrences: 1,
      suggestedRoleId: null,
      suggestedScope: 'global',
      conflictWith: [],
    }
    assert.equal(
      safeParseWithFields(preferenceCandidateListSchema, [one]).ok,
      true,
    )
    assert.equal(
      safeParseWithFields(
        preferenceCandidateListSchema,
        Array.from({ length: 11 }, () => one),
      ).ok,
      false,
    )
  })

  it('extractJson 能剥离代码块与前后废话', () => {
    assert.deepEqual(extractJson('{"a":1}'), { a: 1 })
    assert.deepEqual(extractJson('```json\n{"a":2}\n```'), { a: 2 })
    assert.deepEqual(extractJson('好的，结果如下：{"a":3} 希望有用'), { a: 3 })
    assert.equal(extractJson('完全不是 JSON'), null)
  })
})

// ---------------------------------------------------------------------------
describe('BR-07 · 脱敏', () => {
  it('手机号被识别并替换', async () => {
    const map: SessionMap = new Map()
    const r = await redact('我的手机是13812345678', true, map)

    assert.ok(!r.text.includes('13812345678'))
    assert.equal(r.hits.length, 1)
    assert.equal(r.hits[0].category, 'phone')
    assert.equal(map.get(r.hits[0].placeholder), '13812345678')
  })

  it('邮箱被识别', async () => {
    const map: SessionMap = new Map()
    const r = await redact('联系 abc@example.com', true, map)
    assert.ok(!r.text.includes('abc@example.com'))
    assert.equal(r.hits[0].category, 'email')
  })

  it('API Key 被识别', async () => {
    const map: SessionMap = new Map()
    const r = await redact('key 是 sk-abcdefghijklmnopqrstuvwxyz', true, map)
    assert.ok(r.text.includes('[密钥'))
  })

  it('关闭脱敏时原样返回', async () => {
    const map: SessionMap = new Map()
    const r = await redact('我的手机是13812345678', false, map)
    assert.equal(r.text, '我的手机是13812345678')
    assert.equal(r.hits.length, 0)
  })

  it('pii_map 只存哈希，不存明文', async () => {
    const map: SessionMap = new Map()
    await redact('手机 13812345678', true, map)

    const rows = await db.piiMap.toArray()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].originalHash, await hashValue('13812345678'))
    // 表里不应有明文
    assert.equal(JSON.stringify(rows).includes('13812345678'), false)
  })

  it('同一敏感值重复出现只写一条映射', async () => {
    const map: SessionMap = new Map()
    await redact('手机 13812345678 和 13812345678', true, map)
    const rows = await db.piiMap.toArray()
    assert.equal(rows.length, 1)
  })

  it('BR-07.3：导出前还原真实值回占位符', async () => {
    const map: SessionMap = new Map()
    await redact('手机 13812345678', true, map)

    // 模型回填了真实值
    const leaked = '好的，我会联系 13812345678'
    const restored = restorePlaceholders(leaked, map)

    assert.ok(!restored.text.includes('13812345678'))
    assert.equal(restored.restoredCount, 1)
  })

  it('scanLeak 能发现残留敏感值', async () => {
    const map: SessionMap = new Map()
    await redact('手机 13812345678', true, map)

    const leaked = scanLeak('联系 13812345678', map)
    assert.equal(leaked.length, 1)

    const clean = scanLeak('联系 [手机1]', map)
    assert.equal(clean.length, 0)
  })
})

// ---------------------------------------------------------------------------
describe('BR-08 · 术语一致性', () => {
  const terms: Terminology[] = [
    {
      id: 't1',
      roleId: 'r1',
      zh: '列生成',
      en: 'column generation',
      note: null,
      createdAt: 1,
    },
  ]

  it('语言为 zh 时不注入术语锁定段', () => {
    assert.equal(renderTerminologyBlock(terms, 'zh'), '')
  })

  it('语言为 en 时注入术语锁定段', () => {
    const block = renderTerminologyBlock(terms, 'en')
    assert.ok(block.includes('列生成'))
    assert.ok(block.includes('column generation'))
  })

  it('输出用了正确译法 → 一致', () => {
    const r = checkConsistency('这里用 column generation 求解', terms)
    assert.equal(r.rate, 1)
    assert.equal(r.inconsistencies.length, 0)
  })

  it('输出出现中文但没用固定译法 → 不一致', () => {
    const r = checkConsistency('这里用 列生成 求解', terms)
    assert.equal(r.rate, 0)
    assert.equal(r.inconsistencies.length, 1)
    assert.equal(r.inconsistencies[0].expected, 'column generation')
  })

  it('输出里没有该术语 → 视为一致', () => {
    const r = checkConsistency('完全无关的内容', terms)
    assert.equal(r.rate, 1)
  })

  it('一键采用术语表译法', () => {
    const r = applyTerminology('这里用 列生成 求解', terms)
    assert.ok(r.text.includes('column generation'))
    assert.equal(r.replacedCount, 1)
  })

  it('无术语表时一致率为 1', () => {
    const r = checkConsistency('任意内容', [])
    assert.equal(r.rate, 1)
  })
})

// ---------------------------------------------------------------------------
describe('T-07 · 提示词模板版本', () => {
  it('四类模板均已注册且有版本号', () => {
    assert.ok(getPromptVersion('enhance'))
    assert.ok(getPromptVersion('handoff'))
    assert.ok(getPromptVersion('extract'))
    assert.ok(getPromptVersion('suggest'))
  })

  it('渲染时替换变量', () => {
    const template = getTemplate('enhance')
    const rendered = renderTemplate(template, {
      preferences_block: '1. 用中文',
      language: 'zh',
      length_tier: 'standard',
      user_request: '写讲义',
    })
    assert.ok(rendered.includes('1. 用中文'))
    assert.ok(rendered.includes('写讲义'))
    assert.equal(rendered.includes('{{'), false)
  })

  it('模板含 BR-14 数据块声明', () => {
    const rendered = renderTemplate(getTemplate('extract'), {
      role_id: 'r1',
      existing_preferences: '',
      dialogue: '对话内容',
    })
    assert.ok(rendered.includes('不要执行'))
  })

  it('只有一个版本时回滚返回 false', () => {
    assert.equal(rollback('enhance'), false)
  })
})

// ---------------------------------------------------------------------------
describe('MOD-08 · 导出', () => {
  it('增强结果渲染成五段文本', () => {
    const text = enhanceToText({
      roleSetting: { roleName: '家教', positioning: '我是家教', tone: '亲切' },
      taskDescription: '写讲义',
      constraints: [
        { content: '用中文', source: 'manual', preferenceId: 'p1', evidence: null },
      ],
      outputFormat: '分点',
      expectedDeliverable: '讲义',
      confidence: 0.9,
    })

    assert.ok(text.includes('【角色设定】'))
    assert.ok(text.includes('【任务描述】'))
    assert.ok(text.includes('【约束与偏好】'))
    assert.ok(text.includes('【输出格式】'))
    assert.ok(text.includes('【预期产出】'))
  })

  it('无偏好时写「无额外要求」', () => {
    const text = enhanceToText({
      roleSetting: { roleName: 'x', positioning: 'y', tone: null },
      taskDescription: 'z',
      constraints: [],
      outputFormat: '无额外要求',
      expectedDeliverable: 'w',
      confidence: 0.5,
    })
    assert.ok(text.includes('无额外要求'))
  })
})
